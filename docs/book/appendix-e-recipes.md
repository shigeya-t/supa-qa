# 付録 E 改造のレシピ

よくありそうな改造を、変える場所と一緒にまとめました。SQL は、ローカルの DB で動くことを確かめています。画面の変更まで試したのは「ピン留め」だけです。

## 共通の手順

1. マイグレーションのファイルを作る。

   ```bash
   npx supabase migration new add_pin
   ```

2. SQL を書き、適用する。

   ```bash
   npm run db:migrate
   ```

3. 型を作り直す。

   ```bash
   npm run db:types
   ```

4. 画面を直す。
5. `supabase/tests/live_qa.test.sql` に、「できること」と「**できないこと**」の確認を足す。`plan(90)` の数も直す。
6. すべてのテストを通す。

   ```bash
   npm run db:test && npm test && npm run build
   ```

適用済みのマイグレーションのファイルは、書き換えないでください。変えたい関数は、新しいファイルの中で `create or replace` します。

## 数字を変える

| 変えたいもの | 変える場所 |
|---|---|
| 連投の上限(1分5件) | `private.limit_questions()` を定義し直す。`RoomPage.tsx` の案内文、README、DB テストも |
| 質問の長さ(300) | `questions_body_check`。`RoomPage.tsx` の `maxLength` |
| 名前の長さ(30) | `questions_author_name_check`。`RoomPage.tsx` の `maxLength` |
| 締め切りの初期値(24時間) | `create_room` と `rooms.closes_at` の初期値。画面の初期値は `HostPanel.tsx` |
| 似ていると判定する線(0.72) | `private.similarity_threshold()` |
| 埋め込みのモデル | `index.ts` の `MODEL` と `DIMENSIONS`、列の `vector(1536)`、しきい値。既存の埋め込みは消して作り直す |
| メールの上限(30通) | `config.jsonc` の `remotes` にある `email_sent` |

> ⚠️ しきい値は、勘で変えないでください。[第13章](13-similarity.md)のとおり、少しの差で、まとまる質問が大きく変わります。[付録 D](appendix-d-errors.md#似た質問がまとまらないとき) の類似度を出す SQL で、実際の質問がどう並ぶかを見てから決めます。

## 質問をピン留めする

主催者が選んだ質問を、一覧の先頭に固定します。列を1つ足すときの、ひととおりの手順がわかる例です。

**DB**

```sql
alter table public.questions add column is_pinned boolean not null default false;
grant select (is_pinned), update (is_pinned) on public.questions to authenticated;
```

続けて、`private.broadcast_question()` を `create or replace` で定義し直し、放送の中身に `'is_pinned', new.is_pinned` を足します。**忘れやすいのはここです。** 忘れると、再読み込みしたときだけピン留めが見えます。

ポリシーは変えなくて済みます。「主催者は質問を管理できる」が、行の条件をもう決めているからです。

**画面**(型を作り直したあと)

`questions.ts` の3か所です。

```ts
export const QUESTION_COLUMNS =
  'id, room_id, author_name, body, vote_count, created_at, is_answered, is_hidden, is_pinned, similar_to'

export type Moderation = Partial<Pick<Question, 'is_answered' | 'is_hidden' | 'is_pinned'>>

// sortGroups の、回答済みの比較のすぐ後
Number(b.question.is_pinned) - Number(a.question.is_pinned) ||
```

`RoomPage.tsx` に操作を足します。

```ts
const pin: Action = {
  label: question.is_pinned ? 'ピン留めを外す' : 'ピン留めする',
  run: () => host!.moderate([question.id], { is_pinned: !question.is_pinned }),
}
// …
{item(question, [answer, pin, hide(question)])}
```

型の確認と単体テストが通り、DB では、主催者の変更が1行、参加者の変更が0行になることを確かめました。

> ⚠️ この作りでは、似た質問としてまとまっている1件をピン留めしても、先頭には来ません。並べ替えは代表だけを見るからです。操作も代表にだけ付けています。

## 主催者の質問に印を付ける

「講師」と名乗る偽物([第19章](19-security.md))への対策です。投稿者の ID を見せずに、主催者かどうかだけを見せます。

```sql
alter table public.questions add column by_host boolean not null default false;
grant select (by_host) on public.questions to authenticated;

create function private.mark_host()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.by_host := exists (
    select 1 from public.rooms r
    where r.id = new.room_id and r.host_id = new.author_id
  );
  return new;
end;
$$;
revoke execute on function private.mark_host() from public;

create trigger mark_host
  before insert on public.questions
  for each row execute function private.mark_host();
```

書く許可を与えていないので、参加者が `by_host` に `true` を入れて投稿すると、403で断られます。主催者の投稿は自動で `true`、参加者の投稿は `false` になることを確かめました。

あとはピン留めと同じで、放送の中身と `QUESTION_COLUMNS` に足し、画面で印を表示します。

## 自分の質問を取り消せるようにする

```sql
grant delete on public.questions to authenticated;

create policy "投稿者は受付中に自分の質問を取り消せる" on public.questions
  for delete to authenticated
  using (author_id = (select auth.uid()) and private.is_room_open(room_id));

create function private.broadcast_question_deleted()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('id', old.id), 'question_deleted', 'room:' || old.room_id, true
  );
  return null;
end;
$$;
revoke execute on function private.broadcast_question_deleted() from public;

create trigger broadcast_question_deleted
  after delete on public.questions
  for each row execute function private.broadcast_question_deleted();
```

`author_id` を読む許可がなくても、ポリシーの中では使えます。自分の質問だけが消え、他人の質問は0行になることを確かめました。

気をつけることが3つあります。

- **連投の制限をすり抜けられます。** 制限は、残っている質問を数えるからです。投稿と取り消しを交互に12回繰り返すと、すべて通りました。投稿の記録を別のテーブルに残して数えるか、消す代わりに旗を立てる必要があります。
- **画面には、どれが自分の質問かわかりません。** `author_id` を隠しているからです。投稿の返事で受け取った `id` をブラウザに覚えておくか、「自分の質問か」を返す関数を作ります。
- **入っていた票も消えます。** まとめ先の質問なら、まとまりは解けます。

## 参加コードを8文字にする

```sql
alter table public.rooms drop constraint rooms_code_check;
alter table public.rooms add constraint rooms_code_check
  check (code ~ '^[A-HJ-NP-Z2-9]{6}([A-HJ-NP-Z2-9]{2})?$');
```

`create_room` を定義し直し、`gen_random_bytes(6)` を8に、`generate_series(0, 5)` を `(0, 7)` に変えます。すでにある6文字のコードも使えるように、`check` は両方を許しています。画面の入力欄には文字数の制限がないので、そのままで動きます。DB テストの「参加コードは6文字」は直してください。

## 管理者として片付ける

画面にない操作です。**元に戻せません。** 必ず `begin;` で始め、消える件数を見てから `commit;` か `rollback;` を選んでください。

ルームを1つ消します。質問、票、参加者の記録も消えます。

```sql
begin;
delete from public.rooms where code = 'P3LVBA';
-- DELETE 1 と出たことを確かめてから
commit;
```

30日以上前に作られ、質問も票もない匿名の利用者を消します。

```sql
begin;
delete from auth.users u
where u.is_anonymous
  and u.created_at < now() - interval '30 days'
  and not exists (select 1 from public.questions q where q.author_id = u.id)
  and not exists (select 1 from public.votes v where v.user_id = u.id);
-- 件数を確かめてから
commit;
```

> ⚠️ 質問や票のある利用者を消すと、過去のルームの一覧から、それらが抜け落ちます([第4章](04-tables.md))。
