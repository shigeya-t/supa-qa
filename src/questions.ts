import type { Database } from './database.types.ts'

type Row = Database['public']['Tables']['questions']['Row']

/** 画面で扱う質問。author_id は DB の権限で読めないので含めない */
export type Question = Omit<Row, 'author_id'>
export const QUESTION_COLUMNS = 'id, room_id, author_name, body, vote_count, created_at'

export type SortKey = 'popular' | 'newest'

export function upsertQuestion(list: Question[], next: Question): Question[] {
  return list.some((q) => q.id === next.id)
    ? list.map((q) => (q.id === next.id ? next : q))
    : [...list, next]
}

export function sortQuestions(list: Question[], key: SortKey): Question[] {
  const time = (q: Question) => Date.parse(q.created_at)
  return list.toSorted((a, b) =>
    key === 'popular'
      ? b.vote_count - a.vote_count || time(a) - time(b)
      : time(b) - time(a),
  )
}
