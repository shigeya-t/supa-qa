import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { HostPanel } from './HostPanel.tsx'

export function HomePage() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')

  function join(event: FormEvent) {
    event.preventDefault()
    navigate(`/r/${encodeURIComponent(code.trim().toUpperCase())}`)
  }

  return (
    <main className="home">
      <h1>ライブQ&A</h1>
      <p className="lead">登録なしで質問して、聞きたい質問に投票できます。</p>

      <form className="card" onSubmit={join}>
        <label htmlFor="code">参加コード</label>
        <div className="row">
          <input
            id="code"
            className="code-input"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ABCD2345"
            autoComplete="off"
            autoCapitalize="characters"
            required
          />
          <button disabled={!code.trim()}>参加する</button>
        </div>
      </form>

      <HostPanel />
    </main>
  )
}
