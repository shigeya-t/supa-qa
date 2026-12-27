import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { deadlineRange, formatTime, parseDeadline, toLocalInput } from './time.ts'

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 0, 2, 14, 0, 30) })
})
afterEach(() => {
  vi.useRealTimers()
})

test('datetime-local の文字列は、端末のタイムゾーンで同じ時刻に戻る', () => {
  const date = new Date(2026, 0, 2, 3, 4)
  expect(toLocalInput(date)).toBe('2026-01-02T03:04')
  expect(new Date(toLocalInput(date))).toEqual(date)
})

test('締め切りは、次の分から選べる', () => {
  expect(deadlineRange().min).toBe('2026-01-02T14:01')
  expect(parseDeadline('2026-01-02T14:01')).toEqual(new Date(2026, 0, 2, 14, 1))
})

test.each(['2026-01-02T14:00', '2025-12-31T00:00', '', '20261-01-01T00:00'])(
  '締め切りにできない入力: %j',
  (value) => {
    expect(parseDeadline(value)).toBeUndefined()
  },
)

test('今日の質問は時刻だけ、別の日の質問は日付も表示する', () => {
  expect(formatTime(new Date(2026, 0, 2, 9, 5).toISOString())).toBe('09:05')
  expect(formatTime(new Date(2026, 0, 1, 9, 5).toISOString())).toBe('1/1 09:05')
})
