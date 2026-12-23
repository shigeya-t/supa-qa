import { useCallback, useEffect, useState } from 'react'
import type { Database } from './database.types.ts'
import {
  applyEvent,
  type Moderation,
  QUESTION_COLUMNS,
  type Question,
  type QuestionEvent,
} from './questions.ts'
import { ensureSession, supabase, useUser } from './supabase.ts'

type Room = Database['public']['Tables']['rooms']['Row']
type Status = 'loading' | 'ready' | 'not-found' | 'error'

const UNIQUE_VIOLATION = '23505'

/** コードでルームに参加し、質問一覧と参加者数をリアルタイムに保つ */
export function useRoom(code: string) {
  const user = useUser()
  const userId = user?.id
  const [status, setStatus] = useState<Status>('loading')
  const [live, setLive] = useState(false)
  const [room, setRoom] = useState<Room>()
  const [questions, setQuestions] = useState<Question[]>([])
  const [votedIds, setVotedIds] = useState<ReadonlySet<string>>(new Set())
  const [onlineCount, setOnlineCount] = useState(0)
  const isHost = !!room && room.host_id === userId

  // 1. 未ログインなら匿名ユーザーになる。結果は useUser に届く
  useEffect(() => {
    if (user !== null) return
    ensureSession().catch((e) => {
      console.error(e)
      setStatus('error')
    })
  }, [user])

  // 2. ルームに参加する。別タブでのログインなどでユーザーが変わったら参加し直す
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    setStatus('loading')
    setRoom(undefined)
    ;(async () => {
      const { data, error } = await supabase.rpc('join_room', { room_code: code }).maybeSingle()
      if (error) throw error
      if (cancelled) return
      if (data) setRoom(data)
      else setStatus('not-found')
    })().catch((e) => {
      console.error(e)
      if (!cancelled) setStatus('error')
    })
    return () => {
      cancelled = true
    }
  }, [code, userId])

  // 3. 購読してから一覧を取得する。
  //    逆順だと、取得から購読開始までの間の変更を取りこぼす。
  //    再接続時にも SUBSCRIBED が来るので、切断中の変更はここで取り戻せる。
  useEffect(() => {
    if (!room || !userId) return
    const roomId = room.id
    let cancelled = false
    // 取得中に届いた配信。取得結果で上書きしないよう、後から適用し直す
    let buffer: QuestionEvent[] | null = null

    async function load() {
      const received: QuestionEvent[] = []
      buffer = received
      const [questionsResult, votesResult] = await Promise.all([
        supabase.from('questions').select(QUESTION_COLUMNS).eq('room_id', roomId),
        supabase.from('votes').select('question_id'),
      ])
      // 再接続でより新しい取得が始まっていたら、古い結果は捨てる
      if (cancelled || buffer !== received) return
      buffer = null
      if (questionsResult.error || votesResult.error) {
        console.error(questionsResult.error ?? votesResult.error)
        setStatus((s) => (s === 'ready' ? s : 'error'))
        return
      }
      setQuestions(received.reduce((list, e) => applyEvent(list, e, isHost), questionsResult.data))
      setVotedIds(new Set(votesResult.data.map((v) => v.question_id)))
      setStatus('ready')
    }

    function receive(event: QuestionEvent) {
      buffer?.push(event)
      setQuestions((list) => applyEvent(list, event, isHost))
    }

    // キーをユーザーIDにして、同じ人が複数タブを開いても1人と数える
    const channel = supabase.channel(`room:${roomId}`, {
      config: { private: true, presence: { key: userId } },
    })
    channel
      .on('broadcast', { event: 'question' }, ({ payload }) => {
        receive({ type: 'question', question: payload as Question })
      })
      .on('broadcast', { event: 'question_hidden' }, ({ payload }) => {
        receive({ type: 'question_hidden', id: payload.id })
      })
      .on('presence', { event: 'sync' }, () => {
        setOnlineCount(Object.keys(channel.presenceState()).length)
      })
      .subscribe((state, error) => {
        if (cancelled) return
        setLive(state === 'SUBSCRIBED')
        if (state === 'SUBSCRIBED') {
          void load()
          void channel.track({})
          return
        }
        if (error) console.error(error)
        // 再接続は自動で試みられ、成功すれば load() が ready に戻す
        setStatus((s) => (s === 'loading' ? 'error' : s))
      })

    return () => {
      cancelled = true
      void supabase.removeChannel(channel)
    }
  }, [room, userId, isHost])

  const ask = useCallback(
    async (body: string, authorName: string) => {
      if (!room) return
      const { data, error } = await supabase
        .from('questions')
        .insert({ room_id: room.id, body: body.trim(), author_name: authorName.trim() || null })
        .select(QUESTION_COLUMNS)
        .single()
      if (error) throw error
      // 配信が先に届いていたら、票数が進んでいるかもしれないのでそちらを優先する
      setQuestions((list) => (list.some((q) => q.id === data.id) ? list : [...list, data]))
    },
    [room],
  )

  const setVoted = useCallback(async (questionId: string, voted: boolean) => {
    const { error } = voted
      ? await supabase.from('votes').insert({ question_id: questionId })
      : await supabase.from('votes').delete().eq('question_id', questionId)
    // 別タブで投票済みなら、目的の状態にはなっている
    if (error && error.code !== UNIQUE_VIOLATION) throw error
    // 票数は DB が集計して配信するので、ここでは自分の投票状態だけ更新する
    setVotedIds((ids) => {
      const next = new Set(ids)
      if (voted) next.add(questionId)
      else next.delete(questionId)
      return next
    })
  }, [])

  /** 主催者用。権限がなければ RLS で0行になり、single() がエラーにする */
  const moderate = useCallback(async (questionId: string, change: Moderation) => {
    const { error } = await supabase
      .from('questions')
      .update(change)
      .eq('id', questionId)
      .select('id')
      .single()
    if (error) throw error
    setQuestions((list) => list.map((q) => (q.id === questionId ? { ...q, ...change } : q)))
  }, [])

  return { status, live, room, isHost, onlineCount, questions, votedIds, ask, setVoted, moderate }
}
