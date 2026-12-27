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
// Edge Function が受け付けるのは default という名前のキーだけ。ローカルには1つしかない
const secretKey = ref
  ? JSON.parse(keys).keys.find((k) => k.type === 'secret' && k.name === 'default')?.api_key
  : keys.match(/sb_secret_[\w-]+/)?.[0]
if (!/^sb_secret_[\w-]+$/.test(secretKey)) throw new Error('Secret key(default の sb_secret_…)を取得できませんでした')
if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${secretKey}`)

const secrets = {
  embed_function_url: ref
    ? `https://${ref}.supabase.co/functions/v1/embed-questions`
    : 'http://api.supabase.internal:8000/functions/v1/embed-questions', // DB のコンテナから見た URL
  embed_function_key: secretKey,
}

// キーがエラー表示に載らないよう、SQL は引数ではなく標準入力で渡す。
// 途中で失敗して設定が消えたままにならないよう、1つの文にまとめる(複数の文は受け付けられない)
const names = Object.keys(secrets).map((name) => `'${name}'`).join(', ')
const creates = Object.entries(secrets).map(([name, value]) => `perform vault.create_secret('${value}', '${name}');`)
supabase(
  ['db', 'query', ...(ref ? [`--remote=${ref}`, '--yes'] : [])],
  `do $$ begin delete from vault.secrets where name in (${names}); ${creates.join(' ')} end $$`,
)
console.log('似た質問をまとめる機能を有効にしました')
