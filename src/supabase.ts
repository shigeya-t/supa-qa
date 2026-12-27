import { createClient, type User } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { getCaptchaToken } from './captcha.ts'
import type { Database } from './database.types.ts'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
if (!url || !key) {
  throw new Error('VITE_SUPABASE_URL と VITE_SUPABASE_PUBLISHABLE_KEY を .env.local に設定してください')
}

/** 期限切れなどで失敗したログインリンクから来たか。createClient が URL を処理する前に読む */
export let loginLinkFailed = new URLSearchParams(location.hash.slice(1)).has('error')

/** 一度知らせたら、画面の移動や再読み込みで繰り返さないように消す */
export function clearLoginLinkFailed() {
  if (!loginLinkFailed) return
  loginLinkFailed = false
  history.replaceState(history.state, '', location.pathname + location.search)
}

export const supabase = createClient<Database>(url, key)

/** 現在のユーザー。確認中は undefined、未ログインは null。別タブでのログインにも追従する */
export function useUser(): User | null | undefined {
  const [user, setUser] = useState<User | null>()
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
    })
    return () => data.subscription.unsubscribe()
  }, [])
  return user
}

async function hasSession(): Promise<boolean> {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data.session !== null
}

async function signIn(signal: AbortSignal): Promise<void> {
  if (await hasSession()) return
  const captchaToken = await getCaptchaToken(signal)
  // 確認に答えている間に、別タブでログインしていることがある
  if (await hasSession()) return
  // 画面を離れたあとに、使われない匿名ユーザーを作らない
  signal.throwIfAborted()
  const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken } })
  if (error) throw error
}

let pending: { promise: Promise<void>; controller: AbortController } | undefined
let waiting = 0

/**
 * 既存のセッションを使い、なければ匿名ユーザーを作る。同時に呼ばれても作るのは1人だけ。
 * 呼び出し側は不要になったら必ず signal を中断する。待つ人がいなくなると、CAPTCHA の表示も消える
 */
export function ensureSession(signal: AbortSignal): Promise<void> {
  waiting++
  signal.addEventListener('abort', () => {
    waiting--
    // StrictMode では中断の直後に呼び直されるので、少し待ってから判断する
    setTimeout(() => {
      if (waiting > 0) return
      pending?.controller.abort()
      pending = undefined
    })
  }, { once: true })

  if (!pending) {
    const controller = new AbortController()
    const current = {
      controller,
      promise: signIn(controller.signal).finally(() => {
        if (pending === current) pending = undefined
      }),
    }
    pending = current
  }
  return pending.promise
}
