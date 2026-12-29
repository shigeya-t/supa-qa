# 付録 B DB の一覧

すべてのマイグレーションを適用したあとの、今の姿です。ローカルの DB のカタログから取り出しました(PostgreSQL 17.12)。

## テーブル

### `public.rooms`

| 列 | 型 | 初期値 | 約束 |
|---|---|---|---|
| `id` | `uuid` | ランダム | 主キー |
| `code` | `text` | – | 重複不可。`I`、`O`、`0`、`1` を除く英大文字と数字で、8文字(以前のものは6文字) |
| `title` | `text` | – | 空白だけは不可。80文字まで |
| `host_id` | `uuid` | – | `auth.users` を指す。利用者が消えると一緒に消える |
| `created_at` | `timestamptz` | `now()` | – |
| `closes_at` | `timestamptz` | 24時間後 | 締め切りの予定 |
| `closed_at` | `timestamptz` | – | 締め切った日時。受付中は `null` |

### `public.room_members`

| 列 | 型 | 初期値 | 約束 |
|---|---|---|---|
| `room_id` | `uuid` | – | 主キーの一部。ルームが消えると一緒に消える |
| `user_id` | `uuid` | – | 主キーの一部。利用者が消えると一緒に消える |
| `joined_at` | `timestamptz` | `now()` | – |

### `public.questions`

| 列 | 型 | 初期値 | 約束 |
|---|---|---|---|
| `id` | `uuid` | ランダム | 主キー |
| `room_id` | `uuid` | – | ルームが消えると一緒に消える |
| `author_id` | `uuid` | `auth.uid()` | 投稿者。**誰にも見せない**。利用者が消えると一緒に消える |
| `author_name` | `text` | – | `null` は匿名。空白だけは不可。30文字まで |
| `body` | `text` | – | 空白だけは不可。300文字まで |
| `vote_count` | `integer` | 0 | 0以上。トリガーだけが書く |
| `created_at` | `timestamptz` | `now()` | – |
| `is_answered` | `boolean` | `false` | – |
| `is_hidden` | `boolean` | `false` | – |
| `similar_to` | `uuid` | – | まとめ先の質問。自分自身は不可。まとめ先が消えると `null` |

### `public.votes`

| 列 | 型 | 初期値 | 約束 |
|---|---|---|---|
| `question_id` | `uuid` | – | 主キーの一部。質問が消えると一緒に消える |
| `user_id` | `uuid` | `auth.uid()` | 主キーの一部。利用者が消えると一緒に消える |
| `created_at` | `timestamptz` | `now()` | – |

### `private` のテーブルとビュー

HTTP からは見えません。

| 名前 | 中身 |
|---|---|
| `question_embeddings` | 質問の ID、埋め込み(`vector(1536)`)、作成日時 |
| `embedding_attempts` | 質問の ID、渡した回数(`attempts`)、次に渡してよい日時(`retry_at`) |
| `pending_questions`(ビュー) | 埋め込みがまだなく、今渡してよい、1日以内の質問 |

### インデックス

主キーと `code` のほかに、次のものがあります。

| テーブル | 列 |
|---|---|
| `rooms` | `host_id`、`closes_at`(受付中のルームだけ) |
| `room_members` | `user_id` |
| `questions` | `room_id`、`author_id`、`similar_to` |
| `votes` | `user_id` |

## 権限(GRANT)

`authenticated`(匿名を含む、サインインした人すべて)に許しているのは、これだけです。

| テーブル | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `rooms` | 全部の列 | – | `closes_at` | – |
| `room_members` | – | – | – | – |
| `questions` | `author_id` 以外 | `room_id`、`author_name`、`body` | `is_answered`、`is_hidden` | – |
| `votes` | 全部の列 | `question_id` | – | ○ |

- `anon`(身分証のない人)には、どの行の読み書きも許していません。
- `service_role`(秘密のキー)にも、手元の環境では、この4つのテーブルの行を読み書きする許可がありません。専用の関数を使います。

## ポリシー(RLS)

| テーブル | 操作 | 名前 | 条件 |
|---|---|---|---|
| `rooms` | SELECT | 参加者はルームを読める | 参加者である |
| `rooms` | UPDATE | 主催者は締め切り日時を変えられる | `host_id` が自分 |
| `questions` | SELECT | 参加者は質問を読める(非表示は主催者だけ) | 参加者で、非表示でないか、自分が主催者 |
| `questions` | INSERT | 参加者は受付中に質問を投稿できる | 参加者で、受付中 |
| `questions` | UPDATE | 主催者は質問を管理できる | 主催者である |
| `votes` | SELECT | 自分の票だけ読める | `user_id` が自分 |
| `votes` | INSERT | 参加者は投票できる | 自分の票で、`can_vote_on` が真 |
| `votes` | DELETE | 自分の票だけ受付中に取り消せる | 自分の票で、`can_vote_on` が真 |
| `realtime.messages` | SELECT | 参加者はルームの配信と在席状況を受信できる | `broadcast` か `presence` で、ルームが見える |
| `realtime.messages` | INSERT | 参加者は自分の在席を知らせられる | `presence` で、ルームが見える |

`room_members` は、RLS が有効で、ポリシーがありません。

## 関数

「権限」の「作成者」は `security definer`、「呼んだ人」は `security invoker` です。

### 利用者が呼べるもの

| 関数 | 権限 | 説明 |
|---|---|---|
| `public.create_room(title, closes_at)` → `rooms` | 作成者 | 匿名は不可。`closes_at` を省くと24時間後 |
| `public.join_room(room_code)` → `rooms` の0行か1行 | 作成者 | 大文字と小文字、前後の空白は区別しない |
| `public.separate_question(question_id)` | 作成者 | 主催者だけ |
| `private.is_room_member(uuid)` → `boolean` | 作成者 | ポリシーの中で使う。HTTP からは呼べない |
| `private.is_room_host(uuid)` → `boolean` | 作成者 | 同上 |
| `private.is_room_open(uuid)` → `boolean` | 作成者 | 同上 |
| `private.can_vote_on(uuid)` → `boolean` | 作成者 | 同上。参加者で、受付中で、質問が非表示でない |

### Edge Function が呼ぶもの(`service_role` だけ)

| 関数 | 説明 |
|---|---|
| `public.get_pending_questions()` → `id`、`body` | 未処理の質問を最大50件渡し、貸し出しを記録する |
| `public.save_question_embeddings(items)` | 埋め込みを保存し、まとめ先を決める |

### 内部だけで使うもの

| 関数 | 使われる場所 |
|---|---|
| `private.apply_deadline()` | `rooms` のトリガー。`closes_at` から `closed_at` を決める。権限は「呼んだ人」 |
| `private.broadcast_room()` | `rooms` のトリガー。締め切りの変化を放送する |
| `private.limit_questions()` | `questions` のトリガー。1人1分5件 |
| `private.broadcast_question()` | `questions` のトリガー。質問の変化を放送する |
| `private.on_question_asked()` | `questions` のトリガー。`request_embeddings` を呼ぶ |
| `private.sync_vote_count()` | `votes` のトリガー。票数を合わせる |
| `private.request_embeddings()` | 未処理の質問があり、Vault に設定があれば、Edge Function の呼び出しを予約する |
| `private.close_expired_rooms()` | Cron |
| `private.similarity_threshold()` → 0.72 | `save_question_embeddings`。権限は「呼んだ人」 |

## トリガー

| テーブル | 名前 | いつ |
|---|---|---|
| `rooms` | `apply_deadline` | 追加と、`closes_at` の変更の**前**。行ごと |
| `rooms` | `broadcast_room` | 変更の後。`closes_at` か `closed_at` が変わったときだけ |
| `questions` | `limit_questions` | 追加の**前**。行ごと |
| `questions` | `broadcast_question` | 追加と変更の後。行ごと |
| `questions` | `on_question_asked` | 追加の後。**文ごと** |
| `votes` | `sync_vote_count` | 追加と削除の後。行ごと |

## 定期実行(Cron)

時刻は UTC です。

| 名前 | いつ | 内容 |
|---|---|---|
| `close-expired-rooms` | 毎分 | 期限を過ぎたルームを締め切る |
| `retry-embeddings` | 毎分 | 未処理の質問があれば、Edge Function を呼ぶ |
| `purge-cron-history` | 毎日 3:17 | 7日より古い実行の記録を消す |

## 拡張

| 名前 | 使いみち |
|---|---|
| `pgcrypto` | 参加コードの乱数 |
| `pg_cron` | 定期実行 |
| `pg_net` | DB から HTTP を呼ぶ |
| `supabase_vault` | 秘密の値の保存 |
| `vector`(pgvector) | 埋め込みの保存と比較 |
| `pgtap` | DB テスト(テストのときだけ) |

## マイグレーションの歴史

| ファイル(日時は省略) | 内容 |
|---|---|
| `live_qa` | 4つのテーブル、権限、投票、放送 |
| `host_moderation` | メールでのログイン、回答済みと非表示、Presence |
| `close_rooms` | 締め切り |
| `similar_questions` | 似た質問のまとめ(しきい値 0.6) |
| `tune_similarity` | しきい値を 0.66 に |
| `embedding_3_large` | モデルを変え、しきい値を 0.72 に |
| `limit_requests` | 連投の制限(ルームごと)と、再試行の間隔 |
| `limit_questions_per_user` | 連投の制限を、全部のルームの合計に |
| `longer_room_codes` | 新しい参加コードを8文字に |

## 自分で調べる

この付録が古くなっていたら、DB に聞いてください。

<!-- 実験 -->
```sql
-- ポリシーの一覧
select tablename, cmd, policyname, qual, with_check
from pg_policies where schemaname in ('public', 'realtime');

-- 利用者に許している列
select table_name, privilege_type, string_agg(column_name, ', ')
from information_schema.column_privileges
where grantee = 'authenticated' and table_schema = 'public'
  and privilege_type in ('SELECT', 'INSERT', 'UPDATE')
group by 1, 2 order by 1, 2;

-- 関数の今の定義
select pg_get_functiondef('private.limit_questions()'::regprocedure);
```
