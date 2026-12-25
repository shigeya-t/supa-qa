import { type FormEvent, useState } from 'react'
import { hoursFromNow, toLocalInput } from './time.ts'

/** 主催者用: 締め切り日時の変更、即時の締め切り、再開 */
export function DeadlineForm({ closesAt, closed, onChange }: {
  closesAt: string
  closed: boolean
  onChange: (closesAt: Date | 'now') => Promise<void>
}) {
  const [value, setValue] = useState(() => toLocalInput(closed ? hoursFromNow(1) : new Date(closesAt)))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function change(next: Date | 'now') {
    setBusy(true)
    setFailed(false)
    try {
      await onChange(next)
    } catch (e) {
      console.error(e)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void change(new Date(value))
  }

  return (
    <form className="card" onSubmit={submit}>
      <label htmlFor="deadline">{closed ? '受付を再開する(新しい締め切り)' : '自動で締め切る日時'}</label>
      <div className="row wrap">
        <input
          id="deadline"
          type="datetime-local"
          value={value}
          min={toLocalInput(new Date())}
          onChange={(e) => setValue(e.target.value)}
          required
        />
        <button className="secondary" disabled={busy || !value}>{closed ? '再開する' : '変更する'}</button>
        {!closed && (
          <button type="button" className="secondary" disabled={busy} onClick={() => change('now')}>
            今すぐ締め切る
          </button>
        )}
      </div>
      {failed && <p role="alert" className="error">反映できませんでした。もう一度お試しください。</p>}
    </form>
  )
}
