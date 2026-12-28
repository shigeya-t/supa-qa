# 第3章 手元で動かす

この本は、横で動かしながら読むといちばんよくわかります。壊しても作り直せるので、遠慮はいりません。

## 起動する

Node.js 22 以上と Docker が必要です。

```bash
npm install
```

```bash
npm run db:start
```

初回は Docker のイメージを取得するので、数分かかります。終わると、URL やキーが表示されます。

```bash
cp .env.example .env.local
```

`.env.local` を開き、`VITE_SUPABASE_PUBLISHABLE_KEY=` の右に、表示された `sb_publishable_` で始まるキーを貼り付けます。表示を見失ったら `npm run db:status` で出せます。

```bash
npm run dev
```

http://localhost:5173 を開きます。

> ⚠️ 表示されるキーは2種類あります。`sb_publishable_…` は公開してよいキーで、ブラウザに配るものです。`sb_secret_…` は DB の行単位の制限を無視できるキーで、**絶対にブラウザに渡してはいけません**。`VITE_` で始まる環境変数は、すべてビルド結果に埋め込まれて誰でも読めるようになるので、秘密のキーに `VITE_` を付けてはいけない、と覚えてください。

## 1人で主催者と参加者を演じる

1. トップページの下の欄に、適当なアドレス(`me@example.com` など)を入れて送信します。
2. 本物のメールは飛びません。http://127.0.0.1:54324 を開くと、Mailpit という受信箱に届いています。
3. リンクを開くとログインできます。ルームを作ります。
4. シークレットウィンドウで同じルームの URL を開きます。こちらが参加者です。

通常のウィンドウをもう1枚開くだけでは、参加者にはなれません。同じブラウザはログイン状態を共有するので、2枚とも主催者になります。

2枚のウィンドウを並べて、片方で質問し、もう片方に現れるのを見てください。ここから先の章は、いま見たことの説明です。

## DB を直接のぞく

`psql` があれば、次のコマンドで DB に入れます。

```bash
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres
```

ブラウザがよければ、Studio(http://127.0.0.1:54323)の SQL Editor でも同じことができます。

<!-- 実験 -->
```sql
select r.code, q.body, q.vote_count, q.author_id
from questions q join rooms r on r.id = q.room_id
order by q.created_at desc limit 5;
```

`author_id` まで見えました。ここでは DB の管理者として入っているからです。利用者の目で見るには、もうひと手間かけて「なりすまし」ます。

## 利用者になりすます

PostgreSQL の中では、利用者は2つのもので決まります。

- **ロール**: ログインした人は、匿名でも主催者でも、みな `authenticated` というロールになります。
- **JWT の中身**: 誰なのかは、`request.jwt.claims` という設定値に入った JSON で区別します。

Data API は、HTTP の要求が来るたびにこの2つを設定してから SQL を実行します。同じことを手でやってみましょう。
`<利用者のID>` は、`select id, email, is_anonymous from auth.users;` で出てくるものを入れます。

```sql
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub": "<利用者のID>", "role": "authenticated"}', true);

select body, vote_count from questions;   -- 参加しているルームの質問だけが見える
select author_id from questions;          -- ERROR:  permission denied for table questions
rollback;
```

`rollback` で終えたので、何をしても跡は残りません。この `begin` … `rollback` の形は、この本の実験で何度も使います。DB テストもまったく同じ仕掛けです。

> ⚠️ エラーが1回起きると、そのトランザクションの残りの文はすべて `current transaction is aborted` で失敗します。続けて試したいときは、途中に `savepoint s;` を置き、エラーの後で `rollback to s;` とします。

## よく使うコマンド

| コマンド | いつ使うか |
|---|---|
| `npm test` | `src/` の計算の部分を直したとき。1秒で終わります |
| `npm run db:test` | SQL を直したとき |
| `npm run build` | 型の間違いを探すとき。公開用のファイルも作られます |
| `npm run db:migrate` | 新しいマイグレーションを足したとき。データは残ります |
| `npm run db:reset` | DB を最初から作り直すとき。**データは消えます** |
| `npm run db:types` | テーブルや関数の形を変えたとき。`src/database.types.ts` を作り直します |
| `npm run db:stop` | 終わるとき。データは残ります |

## 似た質問をまとめる機能を試す

この機能だけは OpenAI の API キーが必要で、質問文が OpenAI に送られ、少額の費用がかかります。

```bash
cp supabase/functions/.env.example supabase/functions/.env
```

`.env` にキーを書いたら、設定を読み直し、DB に Edge Function の場所を教えます。

```bash
npm run db:stop && npm run db:start
```

```bash
npm run ai:setup
```

最後のコマンドが何をしているかは、[第14章](14-embedding-pipeline.md)で説明します。`db:reset` をすると DB が忘れるので、もう一度実行してください。

## 練習問題

**3.1** `npm run dev` で動かしている画面を、同じ PC の別のブラウザで開くと、主催者でしょうか、参加者でしょうか。

**3.2** `psql` で「利用者になりすます」手順を試し、`set local role authenticated;` だけを実行して `set_config` を省くと、`select body from questions;` の結果はどうなるでしょうか。エラーでしょうか、0行でしょうか。

**3.3** `.env.local` の `VITE_SUPABASE_URL` を書き忘れると何が起きますか。`src/supabase.ts` を読んで答えてください。
