import { expect, test } from 'vitest'
import { applyEvent, groupQuestions, type Question, type SortKey, sortGroups, totalVotes } from './questions.ts'

const q = (id: string, vote_count: number, minute: number, rest: Partial<Question> = {}): Question => ({
  id,
  vote_count,
  room_id: 'room',
  author_name: null,
  body: id,
  created_at: `2026-01-01T00:0${minute}:00+00:00`,
  is_answered: false,
  is_hidden: false,
  similar_to: null,
  ...rest,
})
const ids = (list: Question[]) => list.map((x) => x.id)
const sorted = (list: Question[], key: SortKey) => sortGroups(groupQuestions(list), key).map((g) => g.question.id)

test('配信された質問は、未知なら足し、既知なら置き換える', () => {
  const list = applyEvent([q('a', 0, 1)], { type: 'question', question: q('b', 0, 2) }, false)
  expect(ids(list)).toEqual(['a', 'b'])
  expect(applyEvent(list, { type: 'question', question: q('a', 3, 1) }, false)).toEqual([q('a', 3, 1), q('b', 0, 2)])
})

test('非表示の配信で、参加者からは消え、主催者には印を付けて残る', () => {
  const list = [q('a', 0, 1), q('b', 0, 2)]
  expect(ids(applyEvent(list, { type: 'question_hidden', id: 'a' }, false))).toEqual(['b'])
  expect(applyEvent(list, { type: 'question_hidden', id: 'a' }, true)).toEqual([
    q('a', 0, 1, { is_hidden: true }),
    q('b', 0, 2),
  ])
})

test('人気順は票数の多い順、同数なら先に投稿された順', () => {
  expect(sorted([q('a', 1, 3), q('b', 1, 1), q('c', 5, 2)], 'popular')).toEqual(['c', 'b', 'a'])
})

test('新着順', () => {
  expect(sorted([q('a', 9, 1), q('b', 0, 3), q('c', 0, 2)], 'newest')).toEqual(['b', 'c', 'a'])
})

test('回答済みは並び順によらず後ろ', () => {
  const list = [q('a', 9, 3, { is_answered: true }), q('b', 0, 1)]
  expect(sorted(list, 'popular')).toEqual(['b', 'a'])
  expect(sorted(list, 'newest')).toEqual(['b', 'a'])
})

test('似た質問をまとめ、合計票数で並べる', () => {
  const list = [q('a', 1, 1), q('b', 2, 2), q('a2', 2, 3, { similar_to: 'a' })]
  const groups = sortGroups(groupQuestions(list), 'popular')
  expect(groups.map((g) => [g.question.id, ids(g.similar), totalVotes(g)])).toEqual([
    ['a', ['a2'], 3],
    ['b', [], 2],
  ])
  expect(sorted(list, 'newest')).toEqual(['a', 'b'])
})

test('まとめ先が見えない・非表示・回答状況が違うときは単独にする', () => {
  const child = q('a2', 0, 2, { similar_to: 'a' })
  expect(sorted([child], 'popular')).toEqual(['a2'])
  expect(sorted([q('a', 0, 1, { is_hidden: true }), child], 'popular')).toEqual(['a', 'a2'])
  expect(sorted([q('a', 0, 1), { ...child, is_hidden: true }], 'popular')).toEqual(['a', 'a2'])
  expect(sorted([q('a', 0, 1, { is_answered: true }), child], 'popular')).toEqual(['a2', 'a'])
})
