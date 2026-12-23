import { expect, test } from 'vitest'
import { type Question, sortQuestions, upsertQuestion } from './questions.ts'

const q = (id: string, vote_count: number, minute: number): Question => ({
  id,
  vote_count,
  room_id: 'room',
  author_name: null,
  body: id,
  created_at: `2026-01-01T00:0${minute}:00+00:00`,
})
const ids = (list: Question[]) => list.map((x) => x.id)

test('upsert は未知の質問を足し、既知の質問を置き換える', () => {
  const list = upsertQuestion([q('a', 0, 1)], q('b', 0, 2))
  expect(ids(list)).toEqual(['a', 'b'])
  expect(upsertQuestion(list, q('a', 3, 1))).toEqual([q('a', 3, 1), q('b', 0, 2)])
})

test('人気順は票数の多い順、同数なら先に投稿された順', () => {
  expect(ids(sortQuestions([q('a', 1, 3), q('b', 1, 1), q('c', 5, 2)], 'popular'))).toEqual(['c', 'b', 'a'])
})

test('新着順', () => {
  expect(ids(sortQuestions([q('a', 9, 1), q('b', 0, 3), q('c', 0, 2)], 'newest'))).toEqual(['b', 'c', 'a'])
})
