import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'
import { ensureSession, supabase } from './supabase.ts'

export function HomePage() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  function join(event: FormEvent) {
    event.preventDefault()
    navigate(`/r/${encodeURIComponent(code.trim().toUpperCase())}`)
  }

  async function create(event: FormEvent) {
    event.preventDefault()
    setCreating(true)
    setError('')
    try {
      await ensureSession()
      const { data, error } = await supabase.rpc('create_room', { title })
      if (error) throw error
      navigate(`/r/${data.code}`)
    } catch (e) {
      console.error(e)
      setError('ルームを作成できませんでした。時間をおいてもう一度お試しください。')
      setCreating(false)
    }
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
            placeholder="ABC234"
            autoComplete="off"
            autoCapitalize="characters"
            required
          />
          <button disabled={!code.trim()}>参加する</button>
        </div>
      </form>

      <form className="card" onSubmit={create}>
        <label htmlFor="title">新しいルームの名前</label>
        <div className="row">
          <input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="12月の勉強会"
            maxLength={80}
            required
          />
          <button className="secondary" disabled={creating || !title.trim()}>
            {creating ? '作成中…' : 'ルームを作る'}
          </button>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
      </form>
    </main>
  )
}
