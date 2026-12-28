# 第4章 テーブル

アプリのデータは、4つのテーブルに収まっています。

```mermaid
erDiagram
  users ||--o{ rooms : "主催する"
  users ||--o{ room_members : ""
  rooms ||--o{ room_members : "参加者"
  rooms ||--o{ questions : ""
  users ||--o{ questions : "投稿する"
  questions ||--o{ votes : ""
  users ||--o{ votes : "投票する"
  questions |o--o{ questions : "similar_to(まとめ先)"
  rooms {
    uuid id PK
    text code "参加コード"
    text title
    uuid host_id FK
    timestamptz closes_at "締め切りの予定"
    timestamptz closed_at "実際に締め切った日時"
  }
  room_members {
    uuid room_id PK
    uuid user_id PK
  }
  questions {
    uuid id PK
    uuid room_id FK
    uuid author_id FK "誰にも見せない"
    text author_name "本人が名乗った名前"
    text body
    int vote_count
    bool is_answered
    bool is_hidden
    uuid similar_to FK
  }
  votes {
    uuid question_id PK
    uuid user_id PK
  }
```

`users` は Supabase の Auth が持つ `auth.users` です。supa-qa は中身に触れず、ID で指すだけです。

このほかに、似た質問の機能が使う裏方のテーブルが2つあります([第14章](14-embedding-pipeline.md))。

## 「入れない」という約束

テーブルの定義には、列の名前と型のほかに、**守られるべき約束**が書かれています。`rooms` を見てみましょう。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
create table public.rooms (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  title      text not null check (title ~ '[^[:space:]]' and char_length(title) <= 80),
  host_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
```

`check` は、合わない行を断る約束です。`title ~ '[^[:space:]]'` は「空白でない文字が1つ以上ある」という意味で、空欄や、スペースだけの名前を断ります。

同じ確認は画面にもあります。`<input maxLength={80} required />` がそうです。二重に書くのは無駄に見えますが、役目が違います。
**画面の確認は親切のため、DB の確認は正しさのため**です。画面の確認は、利用者が間違いに早く気づけるようにします。DB の確認は、画面を通らない要求も断ります。

なお、`code` の約束はあとのマイグレーションで変わり、今は6文字か8文字です。新しいコードは8文字で、6文字は以前に作ったルームのために残しています。理由は[第19章](19-security.md)で説明します。

実際に、スペースだけの質問を API に直接送ると、こう断られます。

```json
{ "status": 400, "code": "23514",
  "message": "new row for relation \"questions\" violates check constraint \"questions_body_check\"" }
```

> ⚠️ `author_name` の約束は `check (author_name ~ '[^[:space:]]' and char_length(author_name) <= 30)` ですが、`not null` が付いていません。名前が `null` のとき、`check` の式の値は「真」でも「偽」でもなく `null`(不明)になります。`check` が断るのは「偽」のときだけなので、`null` は通ります。名乗らない人は `null`、名乗る人は空白以外を1文字以上、という約束がこの1行で書けています。

## 主キーに仕事をさせる

`votes` の定義には、アプリでいちばん有名な決まりが隠れています。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
create table public.votes (
  question_id uuid not null references public.questions (id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (question_id, user_id)
);
```

主キーは `(question_id, user_id)` の組です。主キーは重複できないので、同じ人が同じ質問に入れられる票は1つだけです。
「1人1票」のために書いたコードはこれだけで、`if` 文は1つもありません。

`if` 文で書くと、「もう投票したか調べる」と「票を入れる」の間に隙間ができます。ボタンを素早く2回押すか、2台の端末から同時に押せば、両方が「まだ投票していない」と判断して2票入るかもしれません。主キーにはこの隙間がありません。

`votes` に `id` 列がないのも同じ理由です。票を指すのに必要なのは「どの質問の、誰の」だけで、番号を付けても使い道がありません。

## 数を2か所に持つ

票の数は、`votes` の行を数えればわかります。それなのに、`questions` には `vote_count` という列もあります。同じ事実を2か所に持つのは、普通は避けるべきです。ずれるからです。

それでも持っているのは、次の理由からです。

1. **他人の票は見せたくない。** `votes` は自分の行しか読めないようにしています([第6章](06-permissions.md))。すると、参加者には票を数えられません。数だけを見せる場所が必要です。
2. **配信したい。** 票が入るたびに、その質問の最新の姿を1行で送れます。

ずれを防ぐため、`vote_count` を書き換えられるのはトリガーだけにしています。利用者にも、主催者にも書けません。

> ⚠️ 管理者として `votes` を手で消しても、トリガーは働くので `vote_count` は合います。合わなくなるのは、トリガーを止めて操作したときか、`truncate` で一気に消したときです。疑わしいときは次の SQL で調べられます。
>
> ```sql
> select q.id, q.vote_count, count(v.*) as actual
> from questions q left join votes v on v.question_id = q.id
> group by q.id having q.vote_count <> count(v.*);
> ```

## 消えるときの約束

`on delete cascade` は、「親が消えたら一緒に消える」という約束です。ルームを消せば、参加者、質問、票が消えます。利用者を消せば、その人が主催したルーム、送った質問、入れた票が消えます。

`similar_to` だけは `on delete set null` です。まとめ先の質問が消えたとき、似た質問まで道連れにせず、独立した1件に戻します。

> ⚠️⚠️ 利用者を消すと、その人の質問に**ほかの人が入れた票**も消えます。匿名の利用者がたまったので古いものを掃除しよう、というときに効いてきます。過去のルームの一覧から質問が抜け落ちるからです。掃除するなら、ルームが古いかどうかで選ぶか、質問のない利用者だけを選んでください。

## インデックス

主キーと `unique` には、自動でインデックスが付きます。それ以外に、外部キーの列に1つずつ付けています。
PostgreSQL は、外部キーの**参照する側**の列には自動でインデックスを付けません。付けないと、親を消すたびに子のテーブルを全部読むことになります。

1つだけ変わった形のものがあります。

<!-- 引用: supabase/migrations/20261224072628_close_rooms.sql -->
```sql
create index on public.rooms (closes_at) where closed_at is null;
```

これは、条件に合う行だけを載せる**部分インデックス**です。毎分の締め切り処理は「まだ締め切っていないルームのうち、期限を過ぎたもの」を探します。締め切ったルームは増え続けますが、このインデックスには載らないので、探す手間は受付中のルームの数だけで決まります。

## 練習問題

**4.1** 票を取り消して、もう一度入れ直すことはできますか。主キーの約束と矛盾しませんか。

**4.2** 参加コードの `check` は、決まった32種類の文字で6文字か8文字であることを求めます。`create_room` がこの形のコードしか作らないなら、この `check` は要らないのでは?

**4.3** `questions` には `check (similar_to <> id)` があります。これで防げる間違いと、防げない間違いを1つずつ挙げてください。

**4.4** `author_id` と `author_name` は、どちらも投稿者を表しているように見えます。違いは何ですか。
