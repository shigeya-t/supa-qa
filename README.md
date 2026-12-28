# supa-qa

Supabase の機能を活かしたサンプルアプリ「ライブQ&A」。
主催者がルームを作って参加コードを共有すると、参加者は登録なしで質問と投票ができ、全員の画面にすぐ反映されます。
主催者は質問を「回答済み」や「非表示」にできます。
ルームは決めた日時に自動で締め切られ、その後は閲覧だけになります。
似た質問は自動でまとまります(OpenAI の API キーが必要。なくてもほかの機能は使えます)。

API サーバーはなく、ブラウザ(Vite + React)から Supabase に直接つなぎます。
全体の構成と処理の流れは [全体概要](docs/overview.md) にまとめています。

## 動かし方

Node.js 22 以上と Docker が必要です。

```sh
npm install
npm run db:start              # ローカルの Supabase を起動し、マイグレーションを適用
cp .env.example .env.local    # db:start の出力にある Publishable key を書き込む
npm run dev                   # http://localhost:5173
```

ルームを作るには、トップページでメールアドレスを入力してログインします。ローカルではメールは実際には送られず、
http://127.0.0.1:54324 (Mailpit)に届くので、そこでリンクを開きます。アドレスは `me@example.com` など何でも構いません。

複数人の動きを試すには、通常ウィンドウとシークレットウィンドウで同じルームを開きます。

以前の版を動かしていた場合は、`npm run db:stop` と `npm run db:start` で設定を読み直し、`npm run db:migrate` で DB を更新します(データは残ります)。

### 他の PC やスマホから開く

同じネットワークの端末から、主催者のログインも参加もできます。`.env.local` を次のように変えます(`<PC名>` は、アプリを動かす PC の名前)。

```sh
VITE_SUPABASE_URL=http://<PC名>.local:54321
# ログインメールのリンクの行き先
SUPABASE_AUTH_EXTERNAL_URL=http://<PC名>.local:54321/auth/v1
```

```sh
npm run db:stop && npm run db:start   # 設定を読み直す(データは残る)
npm run dev:lan                       # http://<PC名>.local:5173
```

- ログインメールは http://<PC名>.local:54324 で開きます。
- 名前ではなく IP アドレスで開くと、参加はできますが、主催者のログインはできません。
- つながらないときは、アプリを動かす PC のファイアウォールで 5173、54321、54324 番を許可します。
- ローカルの Supabase は、`npm run dev` のときも DB(54322)とメール画面(54324)を LAN に公開し、DB のパスワードは初期値のままです。メール画面を開ける人は誰でも主催者としてログインできるので、信頼できるネットワークだけで使い、共用の Wi-Fi では `npm run db:stop` で止めておきます。

### 似た質問をまとめる(任意)

質問文を OpenAI の `text-embedding-3-large` で埋め込みに変えて比べます。質問文は OpenAI に送られます(名前は送りません)。質問の入力欄にも、その旨を表示しています。

```sh
cp supabase/functions/.env.example supabase/functions/.env   # OPENAI_API_KEY を書き込む
npm run db:stop && npm run db:start                          # キーを読み込む
npm run ai:setup                                             # DB から Edge Function を呼べるようにする
```

`npm run db:reset` のあとは、もう一度 `npm run ai:setup` を実行します。
まとまらないときは `docker logs supabase_edge_runtime_supasupa` にエラーが出ます。

判定の厳しさは、DB 関数 `private.similarity_threshold()` の値で決まります。日本語の質問で測ったところ、同じ意図の質問のうち自動でまとまるのは7割ほどでした。誤ってまとめることを避けるため、厳しめの値にしています。

### コマンド

| コマンド | 内容 |
|---|---|
| `npm run dev:lan` | 他の PC からも開ける状態で起動 |
| `npm test` | 画面側ロジックの単体テスト |
| `npm run db:test` | 権限・投票・管理・締め切り・配信の DB テスト(pgTAP) |
| `npm run db:migrate` | 新しいマイグレーションだけを適用(データは残る) |
| `npm run db:reset` | ローカル DB を作り直す(データは消える) |
| `npm run db:types` | スキーマ変更後に `src/database.types.ts` を再生成 |
| `npm run build` | 型チェックと本番ビルド |
| `npm run book:pdf` | [くわしい説明書](docs/book/README.md)を1つの PDF(`supa-qa-book.pdf`)にまとめる。Chrome が必要 |

## 使っている Supabase の機能

| 機能 | 使いどころ |
|---|---|
| 匿名認証 | 登録なしで参加者を区別する(`src/supabase.ts`) |
| メールのログインリンク | 主催者を別の端末でも同じ人として扱う(`src/HostPanel.tsx`) |
| RLS + 列単位の権限 | コードで参加した人だけが読み書きできる。投稿者IDは誰にも見せない。非表示の質問は主催者だけが読め、管理用の2列だけを更新できる |
| DB 関数(RPC) | `create_room` / `join_room` |
| 制約とトリガー | 主キーで1人1票を保証し、票数を集計する。質問の連投を制限する |
| Realtime Broadcast | DB のトリガーから参加者限定の private チャンネルへ配信する |
| Realtime Presence | 参加者数を表示する |
| Cron | 期限を過ぎたルームを毎分締め切り、開いている画面に知らせる。失敗した埋め込みも再試行する |
| pgvector | 質問どうしの意味の近さを比べる |
| Edge Functions + pg_net + Vault | 投稿をきっかけに DB から関数を呼び、OpenAI で埋め込みを作る(`supabase/functions/embed-questions/`) |

DB 側の定義は `supabase/migrations/`、購読の処理は `src/useRoom.ts` にあります。

## 公開する

画面は Vercel、DB と Edge Function は GitHub Actions(`.github/workflows/ci.yml`)が、`main` への取り込みごとに反映します。最初に一度だけ、次の設定をします。

自分用に公開したい人は、先にこのリポジトリをフォークし、フォークの Actions タブで実行を有効にしてください。Secrets と Variables はフォークに引き継がれないので、すべて自分のものを登録します。何も登録しなければ、テストだけが動きます。手元で動かすだけなら、フォークもこの設定も要りません。

1. **Supabase**: [新しいプロジェクト](https://supabase.com/dashboard/new)を作る。リージョンは Northeast Asia (Tokyo)。
2. **Vercel**: [このリポジトリを取り込み](https://vercel.com/new)、Environment Variables に次の2つを入れて公開する。
   - `VITE_SUPABASE_URL`: `https://<Project ID>.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`: Supabase の Settings → API Keys にある Publishable key(`sb_publishable_` で始まるほう)
3. **Resend**(任意。自分以外も主催者にするとき): [ドメインを追加](https://resend.com/domains)し、表示された DNS レコードを登録して確認を済ませる。`mail.example.com` のようなサブドメインがおすすめ。リンクが書き換わるのを防ぐため、クリックの計測(Click Tracking)は無効のままにする。続けて API キーを作る。
4. **GitHub**: リポジトリの Settings → Secrets and variables → Actions に登録する。

   | 種類 | 名前 | 値 |
   |---|---|---|
   | Variables | `SUPABASE_PROJECT_REF` | Supabase の Project ID(英小文字20文字) |
   | Variables | `SITE_URL` | Vercel の公開 URL。`https://example.vercel.app` の形で、末尾の `/` は付けない |
   | Secrets | `SUPABASE_ACCESS_TOKEN` | [Supabase のアクセストークン](https://supabase.com/dashboard/account/tokens) |
   | Secrets | `SMTP_PASS` | 任意。[Resend の API キー](https://resend.com/api-keys) |
   | Secrets | `SMTP_FROM` | `SMTP_PASS` を入れるなら必要。差出人のアドレス。`noreply@mail.example.com` のように、Resend で確認したドメインのもの |
   | Secrets | `OPENAI_API_KEY` | 任意。似た質問をまとめるときだけ |

5. GitHub の Actions →「テストと公開」→ Run workflow で反映する。

`SMTP_PASS` がなければ、Supabase 標準のメール送信を使います。ログインメールが届くのは Supabase の組織のメンバーだけで、1時間に2通まで、文面は英語です。いったん SMTP で反映したあとに `SMTP_PASS` を消しても、標準には戻りません。戻すには、Supabase の管理画面で SMTP を無効にします。

認証の設定(匿名サインイン、回数制限など)は `supabase/config.jsonc` の内容で上書きされるので、管理画面ではなくこのファイルで変えます。

### 広く公開する前に

- **メール送信**: Resend を設定する。送れるのは全体で1時間に30通まで。増やすには `supabase/config.jsonc` の `remotes` にある `email_sent` を変える。Resend 側の上限(無料プランは1日100通)にも注意する。
- **CAPTCHA**: 匿名ユーザーの大量作成を防ぐため、下の手順で有効にする。
- **Realtime**: Settings で public チャンネルへのアクセスを無効にし、private だけにする。

### CAPTCHA を有効にする

Cloudflare Turnstile(無料)を使います。参加とログインのときに自動で確認し、疑わしいときだけ画面の中央に確認が表示されます。手元では使いません。

1. [Cloudflare の Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile) でウィジェットを作る。Hostname は公開 URL のホスト名(`example.vercel.app`)、Mode は Managed にする。
2. Vercel の Environment Variables に、Site Key を `VITE_TURNSTILE_SITE_KEY` として登録し、公開し直す。
3. GitHub の Secrets に、Secret Key を `TURNSTILE_SECRET_KEY` として登録し、Actions の「テストと公開」を実行する。

必ずこの順番で行います。画面が未対応のまま Supabase 側を有効にすると誰も参加できなくなるので、公開中の画面にサイトキーがなければ反映の前に止まります。

やめるときは、先に Supabase の管理画面の Authentication で CAPTCHA を無効にし、それから2つのキーを消します。`TURNSTILE_SECRET_KEY` を消すだけでは無効になりません。

## 今後の予定

1. ~~ルーム作成、匿名参加、質問、投票~~
2. ~~参加者数の表示、主催者による管理(回答済み、非表示)~~
3. ~~似た質問をまとめる(pgvector)~~
4. ~~終了したルームを自動で締め切る(Cron)~~

## 仕様上の割り切り

- 似た質問の判定は外れることがある。主催者は「まとめから外す」で直せるが、手動でまとめることはできない。
- 回答済みの質問には、新しい質問をまとめない(埋もれるのを防ぐため)。
- 自動締め切りは毎分の実行なので、指定した日時から最大1分ほど遅れることがある。
- 連投を防ぐため、質問は1人1分5件まで(すべてのルームの合計。主催者も同じ)。件数は DB 関数 `private.limit_questions()` で決まる。
- 似た質問の処理に失敗すると、1分から10分まで間隔を延ばしながら、投稿から1日のあいだ再試行する。
- 参加者数はブラウザの自己申告(Presence)なので、目安として扱う。
- 参加者として使っていたブラウザで主催者ログインすると別のユーザーになり、匿名のときの投票は取り消せなくなる。

## ライセンス

[MIT License](LICENSE)
