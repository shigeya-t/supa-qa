// 公開中の画面に Turnstile のサイトキーが組み込まれているかを確かめる
//   node scripts/check-captcha.mjs <公開 URL>
const site = process.argv[2]

async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store' })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.text()
}

async function hasSiteKey() {
  const html = await get(site)
  for (const [, path] of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    if (/["'`]\dx[\w-]{20,}["'`]/.test(await get(new URL(path, site)))) return true
  }
  return false
}

// Vercel の公開が終わっていないこともあるので、少し待つ
for (let i = 0; i < 12; i++) {
  if (i > 0) await new Promise((resolve) => setTimeout(resolve, 10_000))
  if (await hasSiteKey().catch((e) => console.log(String(e)))) {
    console.log('画面は CAPTCHA に対応しています')
    process.exit(0)
  }
}
console.log('::error::公開中の画面に Turnstile のサイトキーがありません。Vercel の環境変数 VITE_TURNSTILE_SITE_KEY を登録し、公開し直してください')
process.exit(1)
