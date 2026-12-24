import { expect, test } from 'vitest'
import { toLocalInput } from './time.ts'

test('datetime-local の文字列は、端末のタイムゾーンで同じ時刻に戻る', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(toLocalInput(date)).toBe('2026-01-02T03:04')
  expect(new Date(toLocalInput(date))).toEqual(date)
})
