# 第7章 ルームを作る、入る

`rooms` にも `room_members` にも、利用者が行を追加する許可はありません。ルームを作ることと入ることは、2つの関数だけが行います。

- `create_room(title, closes_at)`: ルームを作り、作った人を参加者にして、ルームを返す
- `join_room(room_code)`: コードが合えば参加者にして、ルームを返す

`public` スキーマの関数は、Data API から呼べます。画面からは `supabase.rpc('join_room', { room_code: code })` と書きます。RPC と呼びますが、実体は `POST /rest/v1/rpc/join_room` という HTTP です。

## なぜ関数にするのか

質問の投稿は、テーブルに直接追加させています。ルームの作成だけ関数にしているのには、理由があります。

1. **コードを DB に決めさせたい。** 利用者に選ばせると、`AAAAAA` を取り合ったり、他人のコードを予想したりできます。
2. **2つのテーブルに書く。** ルームを作った人が参加者になっていないと、自分のルームを読めません。片方だけ成功することがあってはいけません。
3. **参加は、コードを知っていることの証明。** 「`room_members` に自分を追加してよい」という許可を与えると、コードを知らなくてもルームの ID だけで入れます。

使い分けの目安は、「1つのテーブルへの追加で、規則が列と行の条件で書けるならテーブルに直接。複数のテーブルにまたがるか、条件が行に収まらないなら関数」です。

## コードの作り方

<!-- 引用: supabase/migrations/20261228193000_longer_room_codes.sql -->
```sql
  loop
    bytes := extensions.gen_random_bytes(8);
    select string_agg(substr(alphabet, get_byte(bytes, i) % 32 + 1, 1), '')
      into new_code
      from generate_series(0, 7) as i;

    insert into public.rooms (code, title, host_id, closes_at)
      values (
        new_code,
        btrim(create_room.title),
        (select auth.uid()),
        coalesce(create_room.closes_at, now() + interval '24 hours')
      )
      on conflict (code) do nothing
      returning * into new_room;
    exit when found;
  end loop;
```

ランダムな8バイトを取り、1バイトごとに文字を1つ選びます。文字は `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` の32種類です。

**32という数がきれいに効いています。** 1バイトは0〜255の256通りで、256は32で割り切れます。だから `% 32` で余りを取っても、どの文字も同じ確率で出ます。もし文字が33種類なら、一部の文字が少しだけ出やすくなり、コードが予想しやすくなります。

たまたま同じコードがあったら、`on conflict (code) do nothing` で追加は静かに見送られ、`found` が偽になるので、もう一度作り直します。
「先に重複を調べてから追加する」と書いていないことに注目してください。主キーの投票の話([第4章](04-tables.md))と同じで、調べることと追加することを1つにまとめ、隙間をなくしています。

> ⚠️ `gen_random_bytes` は暗号に使える乱数です。よくある `random()` は、出てきた値をいくつか観察すると続きを予想できる可能性があるので、秘密の代わりになる値には使えません。参加コードは「知っていれば入れる」ので、弱い合言葉の役目をしています。

> ⚠️ `create_room.title` という書き方は、「この関数の引数の `title`」という意味です。単に `title` と書くと、テーブルの列とも引数とも読めてしまうので、区別しています。

## 匿名の人を断る

関数の最初に、確認があります。

<!-- 引用: supabase/migrations/20261228193000_longer_room_codes.sql -->
```sql
  -- 匿名ユーザーのロールも authenticated なので、JWT の is_anonymous で見分ける
  if (select auth.uid()) is null
    or coalesce((select auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'login required' using errcode = '42501';
  end if;
```

`errcode = '42501'` は PostgreSQL の「権限がない」の番号です。Data API はこの番号を見て、HTTP の403で返します。

`security definer` の関数の中では、RLS も GRANT も働きません。**だから、最初の確認を書き忘れると、門のない裏口になります。** 関数を1つ増やすたびに、この数行を自分で書く責任が生まれます。

## 入る

`join_room` は、もっと短い関数です。

<!-- 引用: supabase/migrations/20261223135705_live_qa.sql -->
```sql
  select * into target from public.rooms r where r.code = upper(btrim(room_code));
  if not found then
    return;
  end if;

  insert into public.room_members (room_id, user_id)
    values (target.id, (select auth.uid()))
    on conflict do nothing;

  return next target;
```

- `upper(btrim(…))` で、小文字や前後の空白を許します。会場でスマホに打ち込む人への配慮です。
- 2回目以降の参加は `on conflict do nothing` で何も起きません。**何度呼んでも結果が同じ**なので、画面は「もう参加済みだっけ」と考えずに、開くたびに呼べます。
- コードが違うときは、エラーではなく**0行**を返します。

画面側は `.maybeSingle()` で受けます。「0行か1行のはず」という意味で、0行なら `data` が `null` になります。`null` なら「ルームが見つかりません」、エラーなら「接続できませんでした」と、2つの状況を分けて案内できます。

締め切ったルームにも入れます。入った人は一覧を読むだけです。

## 出る方法はない

`room_members` から自分を外す操作はありません。ブラウザを閉じても参加者のままで、「参加中」の人数だけが減ります。人数は `room_members` ではなく、今つながっている画面の数え上げから出しているからです([第9章](09-realtime.md))。

> ⚠️⚠️ コードが漏れても、コードを変える操作はありません。すでに参加した人を外す操作もありません。困ったときは、新しいルームを作って移ってもらうのが確実です。

## 練習問題

**7.1** 32種類・8文字のコードで、ルームが1万個あるとき、新しく作ったコードがたまたま既存のものと重なる確率はどのくらいですか。

**7.2** `create_room` に、過去の日時を `closes_at` として渡すとどうなりますか。画面では選べませんが、API からは渡せます。

**7.3** `create_room` から `insert into public.room_members …` の行を消すと、主催者の画面はどうなりますか。

**7.4** `join_room` が、コードの間違いをエラーで返すようにしたとします。画面のコードはどう変わりますか。どちらがよいと思いますか。
