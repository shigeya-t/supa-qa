export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 時刻。今日でなければ日付も付ける */
export function formatTime(iso: string): string {
  const date = new Date(iso)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
    : formatDateTime(iso)
}

/** <input type="datetime-local"> 用の、端末のタイムゾーンでの文字列。new Date() でそのまま戻せる */
export function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/** 締め切りの入力欄に付ける範囲。上限がないと、年に5桁以上を入れられて日時として読めなくなる */
export function deadlineRange() {
  return { min: toLocalInput(new Date(Date.now() + 60_000)), max: '9999-12-31T23:59' }
}

/**
 * 締め切りの入力を日時に直す。今より後でなければ undefined。
 * 入力欄の min は表示したときの時刻なので、送信時にも確かめる
 */
export function parseDeadline(local: string): Date | undefined {
  const date = new Date(local)
  return date.getTime() > Date.now() ? date : undefined
}

export function hoursFromNow(hours: number): Date {
  return new Date(Date.now() + hours * 60 * 60 * 1000)
}
