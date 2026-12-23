import { useCallback, useEffect, useState } from 'react'
import type { Database } from './database.types.ts'
import { QUESTION_COLUMNS, type Question, upsertQuestion } from './questions.ts'
import { ensureSession, supabase } from './supabase.ts'

type Room = Database['public']['Tables']['rooms']['Row']
type Status = 'loading' | 'ready' | 'not-found' | 'error'

const UNIQUE_VIOLATION = '23505'

/** コードでルームに参加し、質問一覧をリアルタイムに保つ */
export function useRoom(code: string) {
  const [status, setStatus] = useState<Status>('loading')
  const [live, setLive] = useState(false)
  const [room, setRoom] = useState<Room>()
  const [questions, setQuestions] = useState<Question[]>([])
  const [votedIds, setVotedIds] = useState<ReadonlySet<string>>(new Set())

  // 1. 匿名ユーザーとして参加する
  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    setRoom(undefined)
    ;(async () => {
      await ensureSession()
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
  }, [code])

  // 2. 購読してから一覧を取得する。
  //    逆順だと、取得から購読開始までの間の変更を取りこぼす。
  //    再接続時にも SUBSCRIBED が来るので、切断中の変更はここで取り戻せる。
  useEffect(() => {
    if (!room) return
    const roomId = room.id
    let cancelled = false
    // 取得中に届いた配信。取得結果で上書きしないよう、後から適用し直す
    let buffer: Question[] | null = null

    async function load() {
      const received: Question[] = []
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
      setQuestions(received.reduce(upsertQuestion, questionsResult.data))
      setVotedIds(new Set(votesResult.data.map((v) => v.question_id)))
      setStatus('ready')
    }

    const channel = supabase
      .channel(`room:${roomId}`, { config: { private: true } })
      .on('broadcast', { event: 'question' }, ({ payload }) => {
        const question = payload as Question
        buffer?.push(question)
        setQuestions((list) => upsertQuestion(list, question))
      })
      .subscribe((state, error) => {
        if (cancelled) return
        setLive(state === 'SUBSCRIBED')
        if (state === 'SUBSCRIBED') {
          void load()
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
  }, [room])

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

  return { status, live, room, questions, votedIds, ask, setVoted }
}
