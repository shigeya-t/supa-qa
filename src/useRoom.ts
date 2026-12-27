import { useCallback, useEffect, useState } from 'react'
import { CaptchaError } from './captcha.ts'
import type { Database } from './database.types.ts'
import {
  applyEvent,
  type Moderation,
  QUESTION_COLUMNS,
  type Question,
  type QuestionEvent,
} from './questions.ts'
import { fetchAll } from './fetchAll.ts'
import { ensureSession, supabase, useUser } from './supabase.ts'

type Room = Database['public']['Tables']['rooms']['Row']
type RoomChange = Pick<Room, 'closes_at' | 'closed_at'>
type Status = 'loading' | 'ready' | 'not-found' | 'error' | 'captcha-error'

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
  const roomId = room?.id
  const isHost = !!room && room.host_id === userId

  // 1. 未ログインなら匿名ユーザーになる。結果は useUser に届く
  useEffect(() => {
    if (user !== null) return
    const controller = new AbortController()
    ensureSession(controller.signal).catch((e) => {
      if (controller.signal.aborted) return
      console.error(e)
      setStatus(e instanceof CaptchaError ? 'captcha-error' : 'error')
    })
    return () => controller.abort()
  }, [user])

  // 2. ルームに参加する。別タブでのログインなどでユーザーが変わったら参加し直す
  useEffect(() => {
    // ログアウトしたときも、前のユーザーに見えていた内容を残さない
    setStatus('loading')
    setRoom(undefined)
    if (!userId) return
    let cancelled = false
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
    if (!roomId || !userId) return
    let cancelled = false
    // 取得中に届いた配信。取得結果で上書きしないよう、後から適用し直す
    let buffer: QuestionEvent[] | null = null
    let roomChange: Partial<RoomChange> = {}

    async function load() {
      const received: QuestionEvent[] = []
      buffer = received
      roomChange = {}
      const [roomResult, questionsResult, votesResult] = await Promise.all([
        supabase.from('rooms').select().eq('id', roomId!).single(),
        fetchAll(
          (after, limit) =>
            supabase.from('questions').select(QUESTION_COLUMNS).eq('room_id', roomId!)
              .gt('id', after).order('id').limit(limit),
          (q) => q.id,
        ),
        // ルームでは絞らない。質問と結合すると、非表示の質問への票が RLS で落ち、再表示されたときに未投票に見える
        fetchAll(
          (after, limit) =>
            supabase.from('votes').select('question_id').gt('question_id', after).order('question_id').limit(limit),
          (v) => v.question_id,
        ),
      ])
      // 再接続でより新しい取得が始まっていたら、古い結果は捨てる
      if (cancelled || buffer !== received) return
      buffer = null
      if (roomResult.error || questionsResult.error || votesResult.error) {
        console.error(roomResult.error ?? questionsResult.error ?? votesResult.error)
        setStatus((s) => (s === 'ready' ? s : 'error'))
        return
      }
      setRoom({ ...roomResult.data, ...roomChange })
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
      .on('broadcast', { event: 'room' }, ({ payload }) => {
        // realtime.send() は payload に配信自体の id を足すので、丸ごと混ぜると room.id が壊れる
        const { closes_at, closed_at } = payload as RoomChange
        const change = { closes_at, closed_at }
        roomChange = change
        setRoom((r) => r && { ...r, ...change })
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
  }, [roomId, userId, isHost])

  const ask = useCallback(
    async (body: string, authorName: string) => {
      if (!roomId) return
      const { data, error } = await supabase
        .from('questions')
        .insert({ room_id: roomId, body: body.trim(), author_name: authorName.trim() || null })
        .select(QUESTION_COLUMNS)
        .single()
      if (error) throw error
      // 配信が先に届いていたら、票数が進んでいるかもしれないのでそちらを優先する
      setQuestions((list) => (list.some((q) => q.id === data.id) ? list : [...list, data]))
    },
    [roomId],
  )

  const setVoted = useCallback(async (questionId: string, voted: boolean) => {
    if (voted) {
      const { error } = await supabase.from('votes').insert({ question_id: questionId })
      // 別タブで投票済みなら、目的の状態にはなっている
      if (error && error.code !== UNIQUE_VIOLATION) throw error
    } else {
      const { error } = await supabase.from('votes').delete().eq('question_id', questionId)
      if (error) throw error
      // 締め切り後の取り消しは RLS で0行になるだけでエラーにならないので、残っていないか確かめる
      const { data, error: checkError } = await supabase
        .from('votes')
        .select('question_id')
        .eq('question_id', questionId)
      if (checkError) throw checkError
      if (data.length > 0) throw new Error('票を取り消せませんでした')
    }
    // 票数は DB が集計して配信するので、ここでは自分の投票状態だけ更新する
    setVotedIds((ids) => {
      const next = new Set(ids)
      if (voted) next.add(questionId)
      else next.delete(questionId)
      return next
    })
  }, [])

  /** 主催者用。権限がなければ RLS で0行になるので、エラーとして扱う */
  const moderate = useCallback(async (questionIds: string[], change: Moderation) => {
    const { data, error } = await supabase
      .from('questions')
      .update(change)
      .in('id', questionIds)
      .select('id')
    if (error) throw error
    if (data.length === 0) throw new Error('質問を更新できませんでした')
    setQuestions((list) => list.map((q) => (questionIds.includes(q.id) ? { ...q, ...change } : q)))
  }, [])

  /** 主催者用。似た質問のまとまりから外す */
  const separate = useCallback(async (questionId: string) => {
    const { error } = await supabase.rpc('separate_question', { question_id: questionId })
    if (error) throw error
    setQuestions((list) => list.map((q) => (q.id === questionId ? { ...q, similar_to: null } : q)))
  }, [])

  /** 主催者用。過去や現在なら即時に締め切り、未来なら受付中になる */
  const setDeadline = useCallback(
    async (closesAt: Date | 'now') => {
      if (!roomId) return
      const { data, error } = await supabase
        .from('rooms')
        // 'now' は Postgres が DB の現在時刻として解釈する。端末の時計のずれに左右されない
        .update({ closes_at: closesAt === 'now' ? 'now' : closesAt.toISOString() })
        .eq('id', roomId)
        .select()
        .single()
      if (error) throw error
      setRoom(data)
    },
    [roomId],
  )

  return { status, live, room, isHost, onlineCount, questions, votedIds, ask, setVoted, moderate, separate, setDeadline }
}
