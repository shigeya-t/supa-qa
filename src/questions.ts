import type { Database } from './database.types.ts'

type Row = Database['public']['Tables']['questions']['Row']

/** 画面で扱う質問。author_id は DB の権限で読めないので含めない */
export type Question = Omit<Row, 'author_id'>
export const QUESTION_COLUMNS =
  'id, room_id, author_name, body, vote_count, created_at, is_answered, is_hidden, similar_to'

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

/** 似た質問のまとまり。似た質問がなければ similar は空 */
export type QuestionGroup = { question: Question; similar: Question[] }

/**
 * similar_to に従ってまとめる。まとめ先が見えないときや、回答済みかどうかが違うときは単独で表示する。
 * 非表示の質問は主催者にしか見えないので、参加者と表示がずれないよう常に単独にする。
 */
export function groupQuestions(list: Question[]): QuestionGroup[] {
  const visible = new Map(list.filter((q) => !q.is_hidden).map((q) => [q.id, q]))
  const parentOf = (q: Question) => {
    const parent = q.is_hidden || !q.similar_to ? undefined : visible.get(q.similar_to)
    return parent?.is_answered === q.is_answered ? parent : undefined
  }
  return list
    .filter((q) => !parentOf(q))
    .map((question) => ({
      question,
      similar: list.filter((q) => parentOf(q)?.id === question.id).toSorted((a, b) => time(a) - time(b)),
    }))
}

export function totalVotes({ question, similar }: QuestionGroup): number {
  return similar.reduce((sum, q) => sum + q.vote_count, question.vote_count)
}

/** 人気順は合計票数、新着順はまとまりの中で最も新しい質問で比べる。回答済みは常に後ろへ */
export function sortGroups(groups: QuestionGroup[], key: SortKey): QuestionGroup[] {
  const latest = (g: QuestionGroup) => Math.max(time(g.question), ...g.similar.map(time))
  return groups.toSorted(
    (a, b) =>
      Number(a.question.is_answered) - Number(b.question.is_answered) ||
      (key === 'popular'
        ? totalVotes(b) - totalVotes(a) || time(a.question) - time(b.question)
        : latest(b) - latest(a)),
  )
}

function time(q: Question): number {
  return Date.parse(q.created_at)
}
