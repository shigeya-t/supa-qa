import { type FormEvent, useState } from 'react'
import { Link, useParams } from 'react-router'
import {
  groupQuestions, type Moderation, type Question, type QuestionGroup, type SortKey, sortGroups, totalVotes,
} from './questions.ts'
import { DeadlineForm } from './DeadlineForm.tsx'
import { formatDateTime, formatTime } from './time.ts'
import { useRoom } from './useRoom.ts'

/** DB の private.limit_questions() が返すエラーコード */
const TOO_MANY_QUESTIONS = 'PT429'

export function RoomPage() {
  const { code = '' } = useParams()
  const {
    status, live, room, isHost, onlineCount, questions, votedIds,
    ask, setVoted, moderate, separate, setDeadline,
  } = useRoom(code)
  const [sortKey, setSortKey] = useState<SortKey>('popular')

  if (status === 'not-found') {
    return (
      <Message title="ルームが見つかりません">
        参加コード「{code}」を確認して、<Link to="/">もう一度入力してください</Link>。
      </Message>
    )
  }
  if (status === 'captcha-error') {
    return (
      <Message title="ロボットではないことを確認できませんでした">
        広告ブロックなどを無効にして、<button className="link" onClick={() => location.reload()}>再読み込みしてください</button>。
      </Message>
    )
  }
  if (status === 'error') {
    return (
      <Message title="接続できませんでした">
        通信状況を確認して、<button className="link" onClick={() => location.reload()}>再読み込みしてください</button>。
      </Message>
    )
  }
  if (status === 'loading' || !room) return <main><p className="muted">読み込み中…</p></main>

  const closed = room.closed_at !== null
  return (
    <main>
      <Link className="home-link" to="/">ライブQ&A</Link>
      <header className="room-header">
        <div>
          <h1>{room.title}</h1>
          <p className="muted">
            参加コード <strong className="code">{room.code}</strong>
            {!closed && <>・{formatDateTime(room.closes_at)} に締め切り</>}
            {live && onlineCount > 0 && <>・{onlineCount}人が参加中</>}
            {isHost && <>・<span className="nowrap">あなたが主催者です</span></>}
          </p>
        </div>
        <CopyLinkButton />
      </header>
      {!live && <p role="status" className="notice">再接続しています。最新の状態ではない可能性があります。</p>}

      {closed ? (
        <p role="status" className="notice">
          このルームは締め切られました。質問と投票はできませんが、一覧は引き続き見られます。
        </p>
      ) : (
        <AskForm onAsk={ask} />
      )}
      {isHost && (
        // 状態が変わったら入力欄の初期値を入れ直す
        <DeadlineForm
          key={`${room.closes_at} ${closed}`}
          closesAt={room.closes_at}
          closed={closed}
          onChange={setDeadline}
        />
      )}

      <div className="list-header">
        <h2>質問 {questions.filter((q) => !q.is_hidden).length}件</h2>
        <div className="sort" role="group" aria-label="並び順">
          <button aria-pressed={sortKey === 'popular'} onClick={() => setSortKey('popular')}>人気順</button>
          <button aria-pressed={sortKey === 'newest'} onClick={() => setSortKey('newest')}>新着順</button>
        </div>
      </div>
      {questions.length === 0 ? (
        <p className="empty">{closed ? '質問はありませんでした。' : 'まだ質問がありません。最初の質問を送ってみましょう。'}</p>
      ) : (
        <ul className="questions">
          {sortGroups(groupQuestions(questions), sortKey).map((group) => (
            <QuestionGroupItem
              key={group.question.id}
              group={group}
              votedIds={votedIds}
              closed={closed}
              onVote={setVoted}
              host={isHost ? { moderate, separate } : undefined}
            />
          ))}
        </ul>
      )}
    </main>
  )
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main>
      <h1>{title}</h1>
      <p>{children}</p>
    </main>
  )
}

function CopyLinkButton() {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // クリップボードは http の LAN 内アクセスなどで使えない
      prompt('このURLをコピーしてください', location.href)
    }
  }

  return (
    <button className="secondary" onClick={copy}>
      {copied ? 'コピーしました' : '参加URLをコピー'}
    </button>
  )
}

function AskForm({ onAsk }: { onAsk: (body: string, authorName: string) => Promise<void> }) {
  const [body, setBody] = useState('')
  const [authorName, setAuthorName] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSending(true)
    setError('')
    try {
      await onAsk(body, authorName)
      setBody('')
    } catch (e) {
      console.error(e)
      setError(
        (e as { code?: string }).code === TOO_MANY_QUESTIONS
          ? '続けて送れる質問は1分に5件までです。少し待ってから、もう一度お試しください。'
          : '送信できませんでした。もう一度お試しください。',
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <label htmlFor="body">質問する</label>
      <textarea
        id="body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="聞いてみたいことを書いてください"
        maxLength={300}
        rows={3}
        aria-describedby="body-note"
        required
      />
      <div className="row">
        <input
          aria-label="名前(任意)"
          value={authorName}
          onChange={(e) => setAuthorName(e.target.value)}
          placeholder="名前(任意・空欄なら匿名)"
          maxLength={30}
        />
        <button disabled={sending || !body.trim()}>{sending ? '送信中…' : '送信'}</button>
      </div>
      <p id="body-note" className="muted hint">
        質問は参加者全員に表示され、似た質問をまとめるために外部の AI(OpenAI)へ送られることがあります。個人情報や機密情報は書かないでください。
      </p>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  )
}

type HostActions = {
  moderate: (ids: string[], change: Moderation) => Promise<void>
  separate: (id: string) => Promise<void>
}
type Action = { label: string; run: () => Promise<void> }

function QuestionGroupItem({ group, votedIds, closed, onVote, host }: {
  group: QuestionGroup
  votedIds: ReadonlySet<string>
  closed: boolean
  onVote: (id: string, voted: boolean) => Promise<void>
  /** 主催者のときだけ渡す */
  host?: HostActions
}) {
  const { question, similar } = group
  const { is_answered, is_hidden } = question

  const hide = (q: Question): Action => ({
    label: q.is_hidden ? '再表示する' : '非表示にする',
    run: () => host!.moderate([q.id], { is_hidden: !q.is_hidden }),
  })
  // 回答済みは、似た質問もまとめて切り替える
  const answer: Action = {
    label: is_answered ? '未回答に戻す' : '回答済みにする',
    run: () => host!.moderate([question, ...similar].map((q) => q.id), { is_answered: !is_answered }),
  }
  const separate = (q: Question): Action => ({ label: 'まとめから外す', run: () => host!.separate(q.id) })

  const item = (q: Question, actions: Action[]) => (
    <QuestionItem
      question={q}
      voted={votedIds.has(q.id)}
      closed={closed}
      onVote={onVote}
      actions={host ? actions : []}
    />
  )
  return (
    <li className={`card${is_answered || is_hidden ? ' done' : ''}`}>
      {item(question, [answer, hide(question)])}
      {similar.length > 0 && (
        <details className="similar">
          <summary>似た質問 {similar.length}件(合計{totalVotes(group)}票)</summary>
          <ul>
            {similar.map((q) => (
              <li key={q.id}>{item(q, [separate(q), hide(q)])}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

function QuestionItem({ question, voted, closed, onVote, actions }: {
  question: Question
  voted: boolean
  closed: boolean
  onVote: (id: string, voted: boolean) => Promise<void>
  actions: Action[]
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const { id, is_answered, is_hidden } = question

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch (e) {
      console.error(e)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="question">
      <button
        className="vote"
        aria-pressed={voted}
        aria-label={`「${question.body}」に投票(現在${question.vote_count}票)`}
        disabled={busy || is_hidden || closed}
        onClick={() => run(() => onVote(id, !voted))}
      >
        <span aria-hidden>▲</span>
        {question.vote_count}
      </button>
      <div className="content">
        <p className="body">{question.body}</p>
        <p className="muted">
          {question.author_name ?? '匿名'}・{formatTime(question.created_at)}
          {is_answered && <span className="tag">回答済み</span>}
          {is_hidden && <span className="tag">非表示中(主催者だけに見えています)</span>}
        </p>
        {actions.length > 0 && (
          <div className="actions">
            {actions.map(({ label, run: action }) => (
              <button key={label} className="link" disabled={busy} onClick={() => run(action)}>{label}</button>
            ))}
          </div>
        )}
        {failed && <p role="alert" className="error">反映できませんでした。もう一度お試しください。</p>}
      </div>
    </div>
  )
}
