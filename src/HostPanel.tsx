import type { User } from '@supabase/supabase-js'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { getCaptchaToken } from './captcha.ts'
import type { Database } from './database.types.ts'
import { deadlineRange, formatDateTime, hoursFromNow, parseDeadline, toLocalInput } from './time.ts'
import { clearLoginLinkFailed, loginLinkFailed, supabase, useUser } from './supabase.ts'

type Room = Database['public']['Tables']['rooms']['Row']

/** 主催者向け: メールのログインリンクと、ルームの作成・一覧 */
export function HostPanel() {
  const user = useUser()
  // ログイン済みなら知らせる必要はなく、未ログインなら下の LoginForm がもう読んでいる
  useEffect(() => {
    if (user !== undefined) clearLoginLinkFailed()
  }, [user])
  if (user === undefined) return null
  // 参加者として使った匿名ユーザーは、主催者としては未ログイン扱い
  return user && !user.is_anonymous ? <HostRooms user={user} /> : <LoginForm />
}

function LoginForm() {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(
    loginLinkFailed ? 'ログインリンクの期限が切れているか、すでに使われています。もう一度送信してください。' : '',
  )
  const captcha = useRef<AbortController>(undefined)
  useEffect(() => () => captcha.current?.abort(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSending(true)
    setError('')
    const { signal } = (captcha.current = new AbortController())
    let captchaToken: string | undefined
    try {
      captchaToken = await getCaptchaToken(signal)
    } catch (e) {
      if (signal.aborted) return
      console.error(e)
      setSending(false)
      setError('ロボットではないことを確認できませんでした。広告ブロックなどを無効にして、もう一度お試しください。')
      return
    }
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/`, captchaToken },
    })
    setSending(false)
    if (!error) {
      setSentTo(email)
      return
    }
    console.error(error)
    setError(
      error.status === 429
        ? '送信回数の上限に達しました。しばらく待ってからお試しください。'
        : 'メールを送信できませんでした。アドレスを確認して、もう一度お試しください。',
    )
  }

  if (sentTo) {
    return (
      <section className="card">
        <h2>メールを確認してください</h2>
        <p role="status">{sentTo} にログインリンクを送りました。</p>
        <button className="link" onClick={() => setSentTo('')}>別のアドレスで送り直す</button>
      </section>
    )
  }

  return (
    <form className="card" onSubmit={submit}>
      <label htmlFor="email">ルームを作るには(主催者ログイン)</label>
      <div className="row">
        <input
          id="email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          autoComplete="email"
          required
        />
        <button className="secondary" disabled={sending || !email}>
          {sending ? '送信中…' : 'リンクを送る'}
        </button>
      </div>
      <p className="muted hint">届いたメールのリンクを開くとログインできます。パスワードは不要です。</p>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  )
}

function HostRooms({ user }: { user: User }) {
  const navigate = useNavigate()
  const [rooms, setRooms] = useState<Room[]>([])
  const [title, setTitle] = useState('')
  const [closesAt, setClosesAt] = useState(() => toLocalInput(hoursFromNow(24)))
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    supabase
      .from('rooms')
      .select()
      .eq('host_id', user.id)
      .order('created_at', { ascending: false })
      .limit(20)
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          console.error(error)
          setError('ルームの一覧を読み込めませんでした。')
        } else setRooms(data)
      })
    return () => {
      cancelled = true
    }
  }, [user.id])

  async function create(event: FormEvent) {
    event.preventDefault()
    const deadline = parseDeadline(closesAt)
    if (!deadline) {
      setError('締め切りには、今より後の日時を選んでください。')
      return
    }
    setCreating(true)
    setError('')
    const { data, error } = await supabase.rpc('create_room', {
      title,
      closes_at: deadline.toISOString(),
    })
    if (error) {
      console.error(error)
      setError('ルームを作成できませんでした。時間をおいてもう一度お試しください。')
      setCreating(false)
      return
    }
    navigate(`/r/${data.code}`)
  }

  return (
    <section className="card">
      <form onSubmit={create}>
        <label htmlFor="title">新しいルームの名前</label>
        <input
          id="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="12月の勉強会"
          maxLength={80}
          required
        />
        <label className="second-label" htmlFor="closes-at">自動で締め切る日時</label>
        <div className="row wrap">
          <input
            id="closes-at"
            type="datetime-local"
            value={closesAt}
            {...deadlineRange()}
            onChange={(e) => setClosesAt(e.target.value)}
            required
          />
          <button className="secondary" disabled={creating || !title.trim() || !closesAt}>
            {creating ? '作成中…' : 'ルームを作る'}
          </button>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
      </form>

      {rooms.length > 0 && (
        <>
          <h2 className="rooms-heading">作ったルーム</h2>
          <ul className="rooms">
            {rooms.map((r) => (
              <li key={r.id}>
                <Link to={`/r/${r.code}`}>{r.title}</Link>
                <span className="muted">
                  {r.closed_at ? '締め切り済み' : `${formatDateTime(r.closes_at)} に締め切り`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="muted account">
        <span>{user.email} でログイン中</span>
        {/* 既定の global だと、ほかの端末からもログアウトしてしまう */}
        <button className="link" onClick={() => supabase.auth.signOut({ scope: 'local' })}>ログアウト</button>
      </p>
    </section>
  )
}
