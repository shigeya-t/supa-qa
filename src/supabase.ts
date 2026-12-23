import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
if (!url || !key) {
  throw new Error('VITE_SUPABASE_URL と VITE_SUPABASE_PUBLISHABLE_KEY を .env.local に設定してください')
}

export const supabase = createClient<Database>(url, key)

let pending: Promise<void> | undefined

/** 既存のセッションを使い、なければ匿名ユーザーを作る。同時に呼ばれても作るのは1人だけ */
export function ensureSession(): Promise<void> {
  pending ??= (async () => {
    const { data, error } = await supabase.auth.getSession()
    if (error) throw error
    if (data.session) return
    const { error: signInError } = await supabase.auth.signInAnonymously()
    if (signInError) throw signInError
  })().finally(() => {
    pending = undefined
  })
  return pending
}
