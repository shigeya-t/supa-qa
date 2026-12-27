import { getTheme } from './theme.ts'

// Cloudflare Turnstile。人が確認に答えるのは、疑わしいと判定されたときだけ
interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string
  remove(widgetId: string): void
}
declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

/** 人であることを確認できなかった。広告ブロックなどで Turnstile が動かないときもこれになる */
export class CaptchaError extends Error {}

const siteKey: string | undefined = import.meta.env.VITE_TURNSTILE_SITE_KEY

let loading: Promise<Turnstile> | undefined

function load(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new CaptchaError('Turnstile がありません')))
    script.onerror = () => {
      script.remove()
      reject(new CaptchaError('Turnstile を読み込めませんでした'))
    }
    document.head.append(script)
  }).catch((e) => {
    loading = undefined // 次の操作で読み込み直す
    throw e
  })
  return loading
}

/**
 * ログインに添えるトークン。1回しか使えないので毎回取得する。サイトキーがなければ CAPTCHA は使わない。
 * 確認の表示は画面を移っても残るので、不要になったら signal で消す
 */
export async function getCaptchaToken(signal: AbortSignal): Promise<string | undefined> {
  if (!siteKey) return undefined
  const turnstile = await load()
  signal.throwIfAborted()
  const container = document.createElement('div')
  container.className = 'captcha'
  document.body.append(container)
  let widgetId: string | undefined
  try {
    return await new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      widgetId = turnstile.render(container, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        language: 'ja',
        theme: getTheme(),
        retry: 'never',
        callback: resolve,
        'error-callback': (code: string) => {
          reject(new CaptchaError(`Turnstile: ${code}`))
          return true
        },
        'unsupported-callback': () => reject(new CaptchaError('Turnstile に対応していないブラウザです')),
      })
    })
  } finally {
    if (widgetId) turnstile.remove(widgetId)
    container.remove()
  }
}
