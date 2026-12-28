# 第6章 できること、できないこと

この章は、本書でいちばん大事な章です。
画面のコードを信用しないと決めたので、守りはすべてここにあります。

## 2つの門

利用者の要求は、2つの門を順に通ります。

1. **GRANT**: このロールは、このテーブルの、この**列**に、この操作をしてよいか。
2. **RLS(行レベルセキュリティ)**: この人は、この**行**に、その操作をしてよいか。

1つめは「誰でも同じ」規則、2つめは「人によって違う」規則です。
たとえば「投稿者の ID は誰にも見せない」は1つめの門で、「参加しているルームの質問だけ見える」は2つめの門で守ります。

両方を通らないと、何もできません。

## 1つめの門: まず全部閉める

最初のマイグレーションは、許可を与える前に、全部取り上げています。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
revoke all on public.rooms, public.room_members, public.questions, public.votes
  from anon, authenticated;
```

それから、必要な分だけを列の単位で開けます。`questions` は次のとおりです。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
grant select (id, room_id, author_name, body, vote_count, created_at)
  on public.questions to authenticated;
grant insert (room_id, author_name, body) on public.questions to authenticated;
```

`select` の列に `author_id` がありません。`insert` の列に `vote_count` や `author_id` がありません。書かれていないことが、そのまま禁止になります。

後のマイグレーションで足された分も含めると、`authenticated` にできることは次の表がすべてです。

| テーブル | 読める列 | 追加で書ける列 | 変更できる列 | 削除 |
|---|---|---|---|---|
| `rooms` | 全部 | – | `closes_at` | – |
| `room_members` | – | – | – | – |
| `questions` | `author_id` 以外 | `room_id`、`author_name`、`body` | `is_answered`、`is_hidden` | – |
| `votes` | 全部 | `question_id` | – | できる |

`–` の欄は、主催者を含めて誰にもできません。主催者でも質問の本文は変えられず、ルームの名前も変えられません。

実際に、参加者の身分で API を呼んでみた結果です。

| 試したこと | 結果 |
|---|---|
| `author_id` を読む | 403、`42501` permission denied for table questions |
| `select=*` で全部の列を読む | 403、同じ |
| `author_id` に他人の ID を入れて投稿 | 403、同じ |
| 主催者が `body` を書き換える | 403、同じ |
| 主催者が `closed_at` を直接書く | 403、`42501` permission denied for table rooms |

> ⚠️ 2行目に注意してください。読めない列が1つでもあると、`select *` は読める列だけを返すのではなく、**全体が失敗します**。`supabase-js` で `.select()` と引数なしで書くと `*` の意味になるので、`questions` では必ず列を並べる必要があります。`src/questions.ts` の `QUESTION_COLUMNS` はそのためのものです。
> 追加のあとに `.select()` を続けて結果を受け取る場合も同じです。`*` のままだと、行を返せないだけでなく、追加そのものが取り消されます。

> ⚠️ では、投稿者の ID はどうやって入るのでしょう。列の初期値が `default auth.uid()` なので、書かなければ自分の ID が入ります。書こうとすると、門1で断られます。「他人になりすませない」を、確認の条件ではなく、**そもそも書く手段がない**形で守っています。

## 2つめの門: 行ごとの規則

RLS を有効にしたテーブルには、**ポリシー**という規則を付けます。質問を読むときのポリシーはこうです。

<!-- 引用: supabase/migrations/20261223163152_host_moderation.sql -->
```sql
create policy "参加者は質問を読める(非表示は主催者だけ)" on public.questions
  for select to authenticated
  using (
    private.is_room_member(room_id)
    and (not is_hidden or private.is_room_host(room_id))
  );
```

`using` の中が真になる行だけが、その人にとって「存在する」行になります。参加者が `select body from questions` とだけ書いても、自分が参加しているルームの、非表示でない質問しか返りません。`where` を書き忘れても漏れません。

ポリシーには2種類の条件があります。

- `using`: 今ある行のうち、どれが見えるか、どれを変えたり消したりできるか。
- `with check`: 書き込んだ後の行が、許される形か。

質問の投稿には「今ある行」がないので、`with check` だけです。

<!-- 引用: supabase/migrations/20261224072628_close_rooms.sql -->
```sql
create policy "参加者は受付中に質問を投稿できる" on public.questions
  for insert to authenticated
  with check (private.is_room_member(room_id) and private.is_room_open(room_id));
```

## 断られ方が2通りある

ここは間違えやすいところです。RLS に引っかかったとき、**エラーになる場合と、黙って0行になる場合**があります。

- `with check` に反する書き込みは、エラーになります(403、`42501`)。
- `using` に反する行は、見えないだけです。だから、それを変えようとしても、消そうとしても、「対象が0行」という**成功**になります。

実測です。参加者が、権限のない操作をしました。

| 試したこと | 結果 |
|---|---|
| 部外者が質問を投稿 | 403、`42501` new row violates row-level security policy |
| 参加者が質問を非表示にする | 200、変わった行は0 |
| 参加者が締め切りを変える | 200、変わった行は0 |
| 締め切り後に票を取り消す | 200、消えた行は0 |

守りとしてはどちらも同じです。ただ、画面を書く人にとっては大違いです。成功の返事を信じて「非表示にしました」と表示すると、嘘になります。
そのため `useRoom` の `moderate` は、変わった行を受け取って、0行ならエラーとして扱っています。

<!-- 引用: src/useRoom.ts -->
```ts
if (data.length === 0) throw new Error('質問を更新できませんでした')
```

## 名簿は1つ

「参加者かどうか」は、`room_members` に行があるかどうかだけで決まります。判定は1つの関数に集めています。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
create function private.is_room_member(target_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_members m
    where m.room_id = target_room_id and m.user_id = (select auth.uid())
  );
$$;
```

`room_members` には、ポリシーも許可も1つもありません。つまり、利用者は直接には読むことも書くこともできません。名簿に載る方法は、参加コードを添えて `join_room` を呼ぶことだけです。

利用者が読めない名簿を、なぜこの関数は読めるのでしょうか。`security definer` が付いているからです。普通の関数は呼んだ人の権限で動きますが、これが付いた関数は**作った人**(ここでは管理者)の権限で動きます。

**実験。** `security definer` を外すとどうなるか、確かめました。

```sql
alter function private.is_room_member(uuid) security invoker;
set local role authenticated;
select * from public.rooms;
-- ERROR:  permission denied for table room_members
```

ルームを読もうとしただけなのに、名簿の権限で止まりました。ポリシーの中の処理も、読もうとした本人の権限で動くからです。

> ⚠️ `security definer` は強い道具なので、使うときの作法が3つあります。supa-qa の関数はすべて守っています。
>
> 1. **`set search_path = ''` を付ける。** テーブル名を探す場所を空にして、`public.room_members` のように必ず場所付きで書かせます。付けないと、利用者が同じ名前の偽物を用意し、管理者の権限で読ませることができるかもしれません。
> 2. **実行できる人を絞る。** PostgreSQL の関数は、作った直後は誰でも実行できます。`revoke execute … from public` で閉めてから、必要なロールにだけ開けます。
> 3. **引数を疑う。** 引数は利用者が決めます。`is_room_member` は「**自分が**参加しているか」だけを答え、「〇〇さんが参加しているか」は答えません。

> ⚠️ 判定の関数は `private` スキーマに置いています。Data API が公開しているのは `public` スキーマだけなので([設定](../../supabase/config.jsonc)の `api.schemas`)、`private` の関数やテーブルは、HTTP からは呼び出しようがありません。`public` に置いた関数は、そのまま API の一部になります。

> ⚠️⚠️ `auth.uid()` を、そのまま書かずに `(select auth.uid())` と書いているのは、速さのためです。PostgreSQL は、行に関係のない副問い合わせを、文ごとに1回だけ実行して使い回します。そのまま書くと、行ごとに呼び出すことがあります。`votes` を1000行読むとき、1回と1000回の違いになります。

## 守りを重ねる

`votes` への追加のポリシーを見てください。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
create policy "参加者は投票できる" on public.votes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.can_vote_on(question_id));
```

`user_id = (select auth.uid())` は、実は今のところ余分です。`user_id` を書く許可がないので、必ず自分の ID が入るからです。それでも残してあるのは、将来誰かが GRANT を緩めたときのためです。門が2つあるなら、片方が壊れても、もう片方で止まるようにしておきます。

## 名前を日本語で付ける

ポリシーの名前は `"参加者は質問を読める(非表示は主催者だけ)"` のように、そのまま読める文です。PostgreSQL は名前の中身を気にしません。
名前が規則そのものを言い表していれば、条件式と見比べるだけで、書き間違いに気づけます。

## 練習問題

**6.1** 新しい列 `is_pinned` を `questions` に足しました。GRANT を何も書かなければ、参加者には見えますか。画面はどうなりますか。

**6.2** 主催者がほかの人のルームの質問を非表示にしようとすると、エラーになりますか、0行になりますか。

**6.3** `"主催者は質問を管理できる"` のポリシーには `using` と `with check` の両方があります。`with check` がなかったら、何ができてしまうでしょうか。(ヒント: GRANT も見ること)

**6.4** `rooms` は全部の列が読めるので、参加者は `host_id` も見られます。これは問題でしょうか。

**6.5** ⚠️ `service_role` は RLS を無視できるロールです。では、`sb_secret_…` のキーを使えば、手元の環境で `GET /rest/v1/questions` は成功するでしょうか。[付録 B](appendix-b-schema.md) の権限の表を見て答えてください。
