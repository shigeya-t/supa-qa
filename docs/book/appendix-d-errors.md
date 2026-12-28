# 付録 D エラーと困ったとき

## 画面に出る言葉から引く

| 画面の言葉 | 意味 | することは |
|---|---|---|
| ルームが見つかりません | コードが違う | コードを確かめる。ルームが消された可能性もある |
| ロボットではないことを確認できませんでした | Turnstile を読み込めない、または失敗した | 広告ブロックを切って再読み込み。公開版で全員に出るなら、サイトキーと Hostname の設定を確かめる |
| 接続できませんでした | 参加か、最初の取得に失敗した | 回線を確かめる。全員に出るなら Console のコードを下の表で引く |
| 再接続しています。… | 配信の線が切れている | 待てば自動でつながる |
| 送信できませんでした | 質問の投稿に失敗した | 締め切られていないか確かめる |
| 続けて送れる質問は1分に5件までです | 連投の制限 | 少し待つ |
| 反映できませんでした | 投票や管理の操作に失敗した | 締め切りや、別の人の操作と重なった可能性がある |
| ログインリンクの期限が切れているか、すでに使われています | リンクは1時間、1回だけ | もう一度送信する |
| 送信回数の上限に達しました | メールの上限(429) | 待つ。続くなら `email_sent` を見直す |
| メールを送信できませんでした | そのほかのログインの失敗 | アドレスを確かめる。公開版なら SMTP の設定を確かめる |

画面が真っ白なら、開発者ツールの Console を見てください。`.env.local` の設定漏れなら、そう書いてあります。

## コードから引く

| コード | HTTP | 意味 | よくある原因 |
|---|---|---|---|
| `42501` permission denied for table … | 403(身分証なしは401) | GRANT がない | `select()` や `insert().select()` に列を書いていない。新しい列に GRANT を足していない |
| `42501` new row violates row-level security policy | 403 | ポリシーの `with check` に反した | 参加していない。締め切り後 |
| `42501` login required | 403 | 匿名でルームを作ろうとした | – |
| `42501` not allowed | 403 | 主催者でないのに、まとめを外そうとした | – |
| `23505` | 409 | 重複 | 2票目 |
| `23514` | 400 | `check` に反した | 空白だけ、長すぎる |
| `22P02` | 400 | 値の形が違う | ID が UUID でない |
| `PT429` | 429 | 連投の制限 | – |
| `PGRST202` | 404 | 関数が見つからない | 引数の名前が違う。`private` の関数を呼んだ。マイグレーションを適用していない |

**エラーが出ないのに変わらない**ときは、RLS で0行になっています([第6章](06-permissions.md))。

## 手元の環境で困ったとき

**`address already in use` で起動しない** — 54321〜54324 番のどれかを、別のプログラムか、別の Supabase のプロジェクトが使っています。そちらを止めてください。GitHub Actions で出たときは、たまたま重なっただけのことが多く、もう一度実行すると通ります。

**マイグレーションを足したのに反映されない** — `npm run db:start` は、すでにある DB には新しいマイグレーションを適用しません。`npm run db:migrate` を実行します。

**`config.jsonc` を変えたのに反映されない** — `npm run db:stop && npm run db:start` で読み直します。データは残ります。

**ログインメールが届かない** — 手元では本物のメールは飛びません。http://127.0.0.1:54324 を開きます。

**別の端末から開くとログインできない** — IP アドレスで開いていませんか。`<PC名>.local` で開く必要があります。[README](../../README.md#他の-pc-やスマホから開く) を見てください。

## 似た質問がまとまらないとき

上から順に確かめます。

1. **設定はあるか。** 2行返れば、Vault には入っています。なければ `npm run ai:setup` を実行します。`db:reset` のあとは必ず必要です。

   ```sql
   select name from vault.secrets where name like 'embed_function_%';
   ```

2. **埋め込みは作られているか。** `embedded` が真なら、作るところまでは成功しています。4へ進みます。

   ```sql
   select q.body, e.question_id is not null as embedded, a.attempts, a.retry_at
   from questions q
   left join private.question_embeddings e on e.question_id = q.id
   left join private.embedding_attempts a on a.question_id = q.id
   order by q.created_at desc limit 10;
   ```

   `attempts` が空なら、Edge Function が質問を取りに来ていません。増えているなら、取りに来たあとで失敗しています。

3. **Edge Function は何と言っているか。** 手元では次のコマンドで見られます。

   ```bash
   docker logs supabase_edge_runtime_supasupa
   ```

   DB から見た返事は、こちらで見られます。

   ```sql
   select status_code, content, error_msg, created
   from net._http_response order by created desc limit 5;
   ```

4. **本当に似ているか。** 類似度を直接計算します。0.72に届いていなければ、それが理由です。

   ```sql
   select a.body, b.body, round((1 - (x.embedding <=> y.embedding))::numeric, 3) as similarity
   from private.question_embeddings x
   join private.question_embeddings y on x.question_id < y.question_id
   join questions a on a.id = x.question_id
   join questions b on b.id = y.question_id and b.room_id = a.room_id
   order by similarity desc limit 10;
   ```

5. **条件に合っているか。** 相手が回答済み、非表示、またはすでに別の質問にまとまっているなら、近くてもまとまりません。

## 締め切られないとき

```sql
select jobname, active from cron.job;
select start_time, status, return_message from cron.job_run_details
order by start_time desc limit 5;
```

`status` が `failed` なら、`return_message` に理由があります。1件も記録がなければ、`pg_cron` が動いていません。
