// ローカル DB の Vault に Edge Function の呼び出し先とキーを登録し、「似た質問をまとめる」を有効にする
import { execFileSync } from 'node:child_process'

const supabase = (...args) =>
  execFileSync('npx', ['supabase', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

const { SECRET_KEY } = JSON.parse(supabase('status', '--output-format', 'json'))
if (!/^[\w-]+$/.test(SECRET_KEY ?? '')) throw new Error('ローカルの Secret key を取得できませんでした')

const secrets = {
  // DB のコンテナから見た API の URL
  embed_function_url: 'http://api.supabase.internal:8000/functions/v1/embed-questions',
  embed_function_key: SECRET_KEY,
}
const names = Object.keys(secrets).map((name) => `'${name}'`).join(', ')
supabase('db', 'query', `delete from vault.secrets where name in (${names})`)
for (const [name, value] of Object.entries(secrets)) {
  supabase('db', 'query', `select vault.create_secret('${value}', '${name}')`)
}
console.log('似た質問をまとめる機能を有効にしました')
