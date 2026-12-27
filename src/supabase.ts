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
export const loginLinkFailed = new URLSearchParams(location.hash.slice(1)).has('error')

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

let pending: Promise<void> | undefined

/** 既存のセッションを使い、なければ匿名ユーザーを作る。同時に呼ばれても作るのは1人だけ */
export function ensureSession(): Promise<void> {
  pending ??= (async () => {
    if (await hasSession()) return
    const captchaToken = await getCaptchaToken()
    // 確認に答えている間に、別タブでログインしていることがある
    if (await hasSession()) return
    const { error: signInError } = await supabase.auth.signInAnonymously({ options: { captchaToken } })
    if (signInError) throw signInError
  })().finally(() => {
    pending = undefined
  })
  return pending
}
