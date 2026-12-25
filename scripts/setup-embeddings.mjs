// DB の Vault に Edge Function の呼び出し先とキーを登録し、「似た質問をまとめる」を有効にする
//   node scripts/setup-embeddings.mjs                … ローカル
//   node scripts/setup-embeddings.mjs <project-ref>  … ホスト版
import { execFileSync } from 'node:child_process'

const ref = process.argv[2]
if (ref && !/^[a-z]{20}$/.test(ref)) throw new Error('project-ref は英小文字20文字です')

const supabase = (args, input) =>
  execFileSync('npx', ['supabase', ...args], { encoding: 'utf8', input: input ?? '', stdio: ['pipe', 'pipe', 'inherit'] })

const keys = supabase(
  ref
    ? ['projects', 'api-keys', `--remote=${ref}`, '--reveal', '--output-format', 'json']
    : ['status', '--output-format', 'json'],
)
const secretKey = keys.match(/sb_secret_[\w-]+/)?.[0]
if (!secretKey) throw new Error('Secret key(sb_secret_…)を取得できませんでした')
if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${secretKey}`)

const secrets = {
  embed_function_url: ref
    ? `https://${ref}.supabase.co/functions/v1/embed-questions`
    : 'http://api.supabase.internal:8000/functions/v1/embed-questions', // DB のコンテナから見た URL
  embed_function_key: secretKey,
}

// キーがエラー表示に載らないよう、SQL は引数ではなく標準入力で渡す
const query = (sql) => supabase(['db', 'query', ...(ref ? [`--remote=${ref}`, '--yes'] : [])], sql)
const names = Object.keys(secrets).map((name) => `'${name}'`).join(', ')
query(`delete from vault.secrets where name in (${names})`)
for (const [name, value] of Object.entries(secrets)) {
  query(`select vault.create_secret('${value}', '${name}')`)
}
console.log('似た質問をまとめる機能を有効にしました')
