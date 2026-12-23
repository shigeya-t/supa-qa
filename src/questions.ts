import type { Database } from './database.types.ts'

type Row = Database['public']['Tables']['questions']['Row']

/** 画面で扱う質問。author_id は DB の権限で読めないので含めない */
export type Question = Omit<Row, 'author_id'>
export const QUESTION_COLUMNS =
  'id, room_id, author_name, body, vote_count, created_at, is_answered, is_hidden'

/** 主催者が変更できる項目 */
export type Moderation = Partial<Pick<Question, 'is_answered' | 'is_hidden'>>

/** DB のトリガーから届く配信 */
export type QuestionEvent =
  | { type: 'question'; question: Question }
  | { type: 'question_hidden'; id: string }

export type SortKey = 'popular' | 'newest'

export function applyEvent(list: Question[], event: QuestionEvent, isHost: boolean): Question[] {
  if (event.type === 'question_hidden') {
    return isHost
      ? list.map((q) => (q.id === event.id ? { ...q, is_hidden: true } : q))
      : list.filter((q) => q.id !== event.id)
  }
  const { question } = event
  return list.some((q) => q.id === question.id)
    ? list.map((q) => (q.id === question.id ? question : q))
    : [...list, question]
}

/** 回答済みは常に後ろへまとめる */
export function sortQuestions(list: Question[], key: SortKey): Question[] {
  const time = (q: Question) => Date.parse(q.created_at)
  return list.toSorted(
    (a, b) =>
      Number(a.is_answered) - Number(b.is_answered) ||
      (key === 'popular'
        ? b.vote_count - a.vote_count || time(a) - time(b)
        : time(b) - time(a)),
  )
}
