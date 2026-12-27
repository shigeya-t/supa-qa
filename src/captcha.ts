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

const siteKey: string | undefined = import.meta.env.VITE_TURNSTILE_SITE_KEY

let loading: Promise<Turnstile> | undefined

function load(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile がありません')))
    script.onerror = () => {
      script.remove()
      reject(new Error('Turnstile を読み込めませんでした'))
    }
    document.head.append(script)
  }).catch((e) => {
    loading = undefined // 次の操作で読み込み直す
    throw e
  })
  return loading
}

/** ログインに添えるトークン。1回しか使えないので毎回取得する。サイトキーがなければ CAPTCHA は使わない */
export async function getCaptchaToken(): Promise<string | undefined> {
  if (!siteKey) return undefined
  const turnstile = await load()
  const container = document.createElement('div')
  container.className = 'captcha'
  document.body.append(container)
  let widgetId: string | undefined
  try {
    return await new Promise<string>((resolve, reject) => {
      widgetId = turnstile.render(container, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        language: 'ja',
        retry: 'never',
        callback: resolve,
        'error-callback': (code: string) => {
          reject(new Error(`Turnstile: ${code}`))
          return true
        },
        'unsupported-callback': () => reject(new Error('Turnstile に対応していないブラウザです')),
      })
    })
  } finally {
    if (widgetId) turnstile.remove(widgetId)
    container.remove()
  }
}
