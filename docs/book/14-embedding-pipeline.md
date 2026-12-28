# 第14章 埋め込みを作る流れ

前の章は「比べ方」の話でした。この章は、比べる材料を**確実に、重複なく、投稿を待たせずに**用意する話です。
外部のサービスを呼ぶ処理には、いつも同じ困りごとがあります。遅い、失敗する、二重に呼んでしまう、お金がかかる。その1つ1つに答えていきます。

## 全体の流れ

```mermaid
sequenceDiagram
  participant Q as questions
  participant DB as DB の関数
  participant F as Edge Function
  participant O as OpenAI
  Q->>DB: 追加(トリガー)
  DB-->>F: 呼び出しを予約(コミット後に送信)
  Note over Q: 投稿はここで完了
  F->>DB: get_pending_questions()
  DB-->>F: 未処理の質問(最大50件)
  F->>O: まとめて埋め込みに変える
  O-->>F: 1536個の数 × 件数
  F->>DB: save_question_embeddings()
  DB->>Q: 似ていれば similar_to を更新
  Note over DB,F: 毎分の Cron も同じ呼び出しをする
```

## 投稿を待たせない

DB から HTTP を呼ぶのは、`pg_net` という拡張です。`net.http_post()` は、その場で送信せず、「これを送って」という予約をテーブルに書くだけです。トランザクションがコミットされると、裏方の別の処理が送ります。

返事を待たないので、OpenAI が10秒かかっても、投稿は一瞬で終わります。予約もトランザクションの一部なので、投稿が取り消されれば、予約も消えます。

予約に失敗しても、投稿は止めません。

<!-- 引用: supabase/migrations/20261224161541_similar_questions.sql -->
```sql
exception when others then
  -- まとめる処理の不調で、質問の投稿まで失敗させない
  raise warning 'request_embeddings failed: %', sqlerrm;
  return null;
```

**おまけの機能が、本体の機能を壊してはいけません。**

## 「仕事」を渡さない

Edge Function を呼ぶとき、DB は「この質問を処理して」とは言いません。送るのは空の `{}` です。意味は「何かあるかもしれないから、見に来て」だけです。

呼ばれた側は、自分で未処理の質問を取りに行きます。

<!-- 引用: supabase/functions/embed-questions/index.ts -->
```ts
const { data: questions, error } = await ctx.supabaseAdmin.rpc('get_pending_questions')
if (error) return fail('get_pending_questions', error.message)
if (questions.length === 0) return Response.json({ embedded: 0 })
```

この形には、うれしい性質がいくつもあります。

- 呼び出しが1回消えても、次の呼び出しが拾います。
- 余分に呼んでも、仕事がなければ何もしません。
- 続けて投稿された質問を、1回でまとめて処理できます。
- 呼び出しの中に質問の本文が入らないので、通信の記録に残りません。

「未処理」は、専用の印ではなく、**埋め込みがまだない**ことで決まります。`private.pending_questions` というビューが、そういう質問を並べています。印を付け忘れたり、消し忘れたりする心配がありません。

## 何度でもやり直す

毎分の Cron `retry-embeddings` も、トリガーと同じ関数を呼びます。Edge Function が落ちていても、OpenAI が止まっていても、直れば次の1分で片付きます。失敗を記録して復旧させる特別な処理は書いていません。

ただし、無限にはやり直しません。投稿から1日を過ぎた質問は、未処理とみなしません。翌日にまとめても、会はもう終わっています。

> ⚠️ 1日という区切りは、初めて有効にしたときの保険にもなります。それまでにたまった何千件もの質問が、一度に OpenAI に送られることを防ぎます。

## 二重に頼まない

最初の版には、弱点がありました。Edge Function が OpenAI の返事を待っている間も、その質問にはまだ埋め込みがないので、「未処理」のままです。その間に別の質問が投稿されると、もう1つの Edge Function が動き、**同じ質問をもう一度** OpenAI に送ります。会場で一斉に質問が来ると、同じ質問に何度もお金を払うことになります。

今の版は、質問を渡すときに「いつまで貸し出すか」を記録します。

<!-- 引用: supabase/migrations/20261227140000_limit_requests.sql -->
```sql
    insert into private.embedding_attempts as a (question_id, retry_at)
    select p.id, now() + interval '1 minute' from picked p
    on conflict (question_id) do update set
      attempts = a.attempts + 1,
      retry_at = now() + interval '1 minute' * least(10, 2 ^ least(a.attempts, 4))
    returning a.question_id
```

`retry_at` までは、`pending_questions` に出てきません。その間に埋め込みが保存されれば、それで終わりです。保存されなければ、失敗したとみなされ、時刻が来るとまた出てきます。

「失敗しました」と報告する必要がないのが、この方法の強みです。Edge Function が突然止まって何も言えなくても、時間が解決します。

貸し出しの時間は、失敗が続くほど延びます。

| 渡した回数 | 次に渡せるまで |
|---|---|
| 1回目 | 1分 |
| 2回目 | 2分 |
| 3回目 | 4分 |
| 4回目 | 8分 |
| 5回目以降 | 10分 |

OpenAI が1時間止まっても、1件につき10回ほどしか呼びません。同じ間隔で呼び続けると60回です。

> ⚠️ 1分という最初の長さには根拠があります。Edge Function は OpenAI を20秒で諦め(`AbortSignal.timeout(20_000)`)、DB からの呼び出しは30秒で諦めます。1分あれば、成功していれば必ず保存が終わっています。もし10秒にしていたら、遅いけれど成功する処理と、やり直しの処理が重なります。

> ⚠️⚠️ `least(10, 2 ^ least(a.attempts, 4))` の内側の `least` は、一見、余分です。外側で10に抑えているのですから。しかし、これがないと、失敗が何百回も続いたときに `2 ^ attempts` が大きくなりすぎます。DB テストは `attempts` を100にして、エラーにならず、間隔が10分のままであることを確かめています。

> ⚠️ この記録を `questions` の列にしなかった理由は、コメントにあります。`questions` を更新すると、そのたびに参加者全員に放送されるからです。**テーブルを分けると、放送も分けられます。** 埋め込みが `private.question_embeddings` にあるのも、1つには同じ理由です。

## 札を取って並ぶ

複数の Edge Function が同時に動いても安全なように、2か所でアドバイザリロック([第8章](08-asking-and-voting.md))を使っています。

- **`get_pending_questions`**: 2人が同時に取りに来たら、1人ずつ順に渡す。後の人には、前の人に渡した分を除いて渡す。
- **`save_question_embeddings`**: 保存と判定を1人ずつ行う。

2つめがないと、こうなります。同じ意味の質問 X と Y が、別々の Edge Function で同時に保存されます。X は「似た質問はまだない」、Y も「まだない」と判断し、両方が代表になります。順番に行えば、後のほうが先のほうを見つけます。

## 同じ人が2度来ても

保存の処理は、同じ質問が2回来ても大丈夫です。

<!-- 引用: supabase/migrations/20261224162701_embedding_3_large.sql -->
```sql
    insert into private.question_embeddings (question_id, embedding)
      values (item.id, item.embedding)
      on conflict do nothing;
    continue when not found; -- 重複して呼ばれ、すでに処理済み
```

2回目は何も追加されないので `found` が偽になり、判定も飛ばします。主催者がまとまりから外した質問が、2回目の処理で戻ってしまうこともありません。

このあとに、もう1つ条件があります。

<!-- 引用: supabase/migrations/20261224162701_embedding_3_large.sql -->
```sql
    -- 埋め込みの作り直しで、すでにまとまっている質問がもう一度来ることがある。
    -- まとめ先が別のまとまりに入ると2段の入れ子になり、画面に出なくなるので動かさない
    continue when target.similar_to is not null
      or exists (select 1 from public.questions c where c.similar_to = target.id);
```

モデルを切り替えたとき、古い埋め込みを全部消して作り直しました。そのとき、すでに代表になっている質問が、別の質問の下に入ってしまうことが起こりえます。すると、代表の代表という2段の形になります。画面は1段しか考えていないので、いちばん下の質問が**どこにも表示されなくなります**。それを防ぐ条件です。

## 誰が呼べるのか

Edge Function には、インターネットから届く URL があります。誰でも呼べると、困ります。関数は次のように、秘密のキーを持つ呼び出しだけを受け付けます。

<!-- 引用: supabase/functions/embed-questions/index.ts -->
```ts
fetch: withSupabase({ auth: 'secret' }, async (_req, ctx) => {
```

手元で確かめた結果です。

| 送ったキー | 結果 |
|---|---|
| なし | 401 `MISSING_CREDENTIALS` |
| `sb_publishable_…`(公開用) | 401 `INVALID_API_KEY` |
| `sb_secret_…` | 200 `{"embedded":11}`、もう一度呼ぶと `{"embedded":0}` |

設定ファイルでは `"verify_jwt": false` になっています。守りを外しているように見えますが、そうではありません。この設定は「JWT の形の身分証を入口で確かめるか」というもので、`sb_secret_…` は JWT ではないため、有効にすると正しい呼び出しまで断られます。代わりに、関数の中で `apikey` を確かめています。

### DB は、どうやってキーを知るのか

DB が Edge Function を呼ぶには、URL と秘密のキーが必要です。マイグレーションに書くと、Git に残ってしまいます。

そこで **Vault** という、暗号化して保存する場所に入れます。入れるのは `npm run ai:setup`(`scripts/setup-embeddings.mjs`)です。

DB は、Vault に2つの値がそろっていなければ、何もせずに終わります。これが、「OpenAI のキーがなくても、ほかの機能は使える」の正体です。「機能が有効か」という設定はなく、**必要なものがそろっているか**だけで決まります。

> ⚠️ `setup-embeddings.mjs` には、秘密を扱うときの工夫が詰まっています。
>
> - SQL をコマンドの引数ではなく標準入力で渡します。引数は、失敗したときのエラー表示や、プロセスの一覧に出てしまうからです。
> - GitHub Actions の中では `::add-mask::` で、以後のログからキーを伏せ字にします。
> - 古い値の削除と新しい値の登録を `do $$ … $$` の1つの文にまとめています。途中で失敗しても、「消えただけ」の状態になりません。
> - キーが `sb_secret_` で始まる形か確かめてから SQL に埋め込みます。想定外の文字列が SQL に混ざりません。

> ⚠️⚠️ 秘密のキーがもし漏れたら、何をされるでしょう。このキーは RLS を無視できるので、何でもできそうです。ところが手元の環境では、`questions` を読もうとしても403で断られます。`service_role` に GRANT を与えていないからです([第6章](06-permissions.md)の練習問題6.5)。できるのは、専用の2つの関数を呼ぶことと、Auth の管理(利用者の一覧や作成)です。後者があるので、漏れて平気なキーでは決してありません。漏れたら、すぐに無効にして作り直してください。

## 費用

OpenAI の料金は、送った文字の量(トークン数)で決まります。5つの短い質問を、前置き付きで送ったときは101トークンでした。1問あたり約20トークンです。300文字いっぱいの質問でも、数百トークンの見込みです。

1人1分5件の制限があるので、1人が1時間に送れるのは最大300件です。悪意のある人が何人いるか、で上限を見積もれます。正確な単価は変わるので、OpenAI の料金表で確かめてください。

## 練習問題

**14.1** Edge Function が、OpenAI の返事を受け取った直後、保存する前に止まりました。その質問はどうなりますか。お金はどうなりますか。

**14.2** 60件の質問が一斉に投稿されました。Edge Function は何回呼ばれ、質問はどう分けられますか。

**14.3** `OPENAI_API_KEY` を設定せずに `ai:setup` だけを実行すると、どうなりますか。

**14.4** `similarity_threshold()` を変えると、すでにあるまとまりは変わりますか。

**14.5** ⚠️ `get_pending_questions` は、質問を「読む」関数なのに、`volatile` で、表に書き込みもします。これを `GET` で呼べるようにしたら、何がまずいでしょうか。
