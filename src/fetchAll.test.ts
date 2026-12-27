import { expect, test } from 'vitest'
import { fetchAll } from './fetchAll.ts'

const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ id: String(i + 1).padStart(36, '0') }))
const table = (all: { id: string }[]) => async (after: string, limit: number) => ({
  data: all.filter((r) => r.id > after).slice(0, limit),
  error: null,
})

test.each([0, 1, 999, 1000, 1001, 2500])('%i 件を、漏れも重複もなく取得する', async (count) => {
  const all = rows(count)
  expect(await fetchAll(table(all), (r) => r.id)).toEqual({ data: all, error: null })
})

test('途中で失敗したら、一部だけを返さずエラーにする', async () => {
  const all = table(rows(1500))
  const error = new Error('x')
  let calls = 0
  const result = await fetchAll(
    async (after, limit) => (++calls === 2 ? { data: null, error } : all(after, limit)),
    (r) => r.id,
  )
  expect(result).toEqual({ data: null, error })
})
