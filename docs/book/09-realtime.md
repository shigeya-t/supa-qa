# 第9章 全員の画面に届ける

ブラウザとサーバーの普通のやりとりは、ブラウザが聞き、サーバーが答える形です。サーバーから「変わりましたよ」と言うことはできません。
Realtime は、ブラウザとの間に WebSocket という線をつなぎっぱなしにして、いつでもサーバーから送れるようにします。

supa-qa は、Realtime の機能を2つ使います。

- **Broadcast**: 「このルームの全員へ」という放送。質問と締め切りの変化を送る
- **Presence**: 今つながっている人の名簿。参加者数に使う

## チャンネル

放送には**チャンネル**が要ります。ルームごとに `room:<ルームのID>` という名前のチャンネルが1つあります。

<!-- 引用: src/useRoom.ts -->
```ts
const channel = supabase.channel(`room:${roomId}`, {
  config: { private: true, presence: { key: userId } },
})
```

`private: true` が重要です。付けると、Realtime は「この人をこのチャンネルに入れてよいか」を DB に尋ねます。付けなければ、名前を知っている人は誰でも入れるチャンネルになります。

> ⚠️ `private` は画面側が付ける印です。悪意のある人は、付けずに同じ名前の public チャンネルを開けます。しかし、DB からの放送は private 宛てに送っているので、そこには流れてきません。そこで起きうるのは、public チャンネルに入った人どうしで勝手な話をすることだけです。それも防ぐため、README は公開前に public チャンネルを無効にするよう勧めています。

## 放送局は DB だけ

放送するのは、画面ではなく DB のトリガーです。

<!-- 引用: supabase/migrations/20261224161541_similar_questions.sql -->
```sql
  if new.is_hidden then
    perform realtime.send(
      jsonb_build_object('id', new.id),
      'question_hidden',
      'room:' || new.room_id,
      true
    );
  else
```

`realtime.send()` の引数は順に、中身、出来事の名前、チャンネル、private かどうか、です。中身は、`realtime.messages` という普通のテーブルに1行追加されるだけです。Realtime のサーバーは、そのテーブルへの追加を見張っていて、見つけると配ります。

普通のテーブルへの追加なので、質問の追加と同じトランザクションに入ります。質問が取り消されれば、放送も取り消されます。

流れる出来事は3種類です。

| 名前 | いつ | 中身 |
|---|---|---|
| `question` | 質問が増えた、または変わった | 質問の最新の姿。`author_id` 以外のすべて |
| `question_hidden` | 非表示の質問が変わった | `id` だけ |
| `room` | 締め切りが変わった | `closes_at` と `closed_at` |

「投票された」「回答済みになった」という出来事はありません。**何が起きたかではなく、今どうなっているかを送ります。** 受け取った側は、同じ ID の質問を置き換えるだけです。同じものが2度届いても、結果は変わりません。

`question_hidden` が `id` だけなのは、チャンネルに参加者もいるからです。非表示にした質問の本文を「これを隠してください」と全員に送っては、隠したことになりません。

> ⚠️ Supabase には、行をまるごと放送する `realtime.broadcast_changes()` という便利な関数もあります。使わない理由は、マイグレーションのコメントに書いてあります。行には `author_id` が入っているからです。
> GRANT で列を隠しても、放送には効きません。放送の中身は、管理者の権限で動くトリガーが作るからです。**データの出口が2つ(読み取りと放送)あるので、隠すべき列は両方で隠す必要があります。**

> ⚠️ 中身に `id` がないとき、`realtime.send()` は放送自体の ID を `id` として書き足します。`room` の実際の中身はこうでした。
>
> ```json
> { "id": "2d26dd3a-…", "closed_at": "2026-12-28T18:37:58…", "closes_at": "2026-12-28T18:37:58…" }
> ```
>
> この `id` はルームの ID ではありません。`{ ...room, ...payload }` と丸ごと混ぜると、`room.id` が放送の ID にすり替わり、以降の操作がすべて失敗します。`useRoom` が `closes_at` と `closed_at` だけを取り出しているのは、このためです。

## 誰が受け取れるか

private チャンネルに入ろうとすると、Realtime は、その人の身分で `realtime.messages` を読めるかを試します。つまり、許可は RLS のポリシーで書きます。

<!-- 引用: supabase/migrations/20261223163152_host_moderation.sql -->
```sql
create policy "参加者はルームの配信と在席状況を受信できる" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and exists (
      select 1 from public.rooms r
      where 'room:' || r.id = (select realtime.topic())
    )
  );
```

`realtime.topic()` は、今入ろうとしているチャンネルの名前です。「その名前のルームが存在するか」としか聞いていないのに、なぜ参加者だけに絞れるのでしょうか。
`public.rooms` を読むときに、`rooms` のポリシーが働くからです。参加していない人には、そのルームは存在しません。**規則が規則を使っています。**「参加者とは誰か」の定義は、ここでも `room_members` の1か所だけです。

部外者が入ろうとすると、こう断られました。

```text
CHANNEL_ERROR Unauthorized: You do not have permissions to read from this Channel topic: room:e19c1675-…
```

## 誰が送れるか

書き込む側のポリシーは、`presence` だけを許しています。

<!-- 引用: supabase/migrations/20261223163152_host_moderation.sql -->
```sql
-- 送信できるのは自分の在席状況(presence)だけ。broadcast は許可しない
create policy "参加者は自分の在席を知らせられる" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'presence'
```

これがなければ、参加者は「偽の質問」を放送できてしまいます。DB には何もないのに、全員の画面に現れる質問です。

**実験。** 参加者 A の `supabase-js` から、`channel.send({ type: 'broadcast', event: 'question', … })` で偽の質問を送ってみました。A への返事は `ok` でした。しかし、同じルームにいる B には、1.5秒待っても何も届きませんでした。

> ⚠️ 返事の `ok` は「送り出した」という意味で、「届いた」ではありません。断られたことは、送った本人にはわかりません。

## 人数を数える

Presence は、つながっている画面がそれぞれ「ここにいます」と名乗り、サーバーがその名簿を全員に配る仕組みです。

<!-- 引用: src/useRoom.ts -->
```ts
.on('presence', { event: 'sync' }, () => {
  setOnlineCount(Object.keys(channel.presenceState()).length)
})
```

名簿は `key` ごとにまとまります。`key` を利用者の ID にしているので、同じ人がタブを3枚開いても1人です。タブを閉じるか、通信が切れると、しばらくして名簿から消えます。

`key` は画面が自分で決めます。でたらめな `key` をたくさん名乗れば、人数を水増しできます。防ぐには DB で数える仕組みが必要ですが、人数はただの目安なので、そこまではしていません。
**どこまで正しければよいかを決め、それ以上の手間をかけない**のも設計です。

## 量を見積もる

放送は、1回の変化につき、つながっている人数分の配達になります。

100人のルームで、1人が平均5票を入れたとします。放送は500回、配達は500 × 100で5万通です。票を2回に1回取り消す人がいれば、もっと増えます。
人数が2倍になると、票の数も配達先も2倍になり、配達は**4倍**になります。大きな会場で使う前に、契約しているプランの Realtime の上限(同時接続数、1秒あたりと1か月あたりのメッセージ数)を確かめてください。

減らすには、票の配信だけを0.5秒ごとにまとめる方法などがあります。今はしていません。

## 練習問題

**9.1** ある質問に票が入ると、その質問の本文も毎回放送されます。票数だけを送れば量を減らせます。なぜそうしていないと思いますか。

**9.2** 参加者のうち1人が、あとから `room_members` の行を(管理者の手で)消されました。すでに開いている画面には、放送が届き続けるでしょうか。

**9.3** 利用者が自分の端末で、放送を1つだけ捨てるようにコードを書き換えました。困るのは誰ですか。

**9.4** `question` の中身に `is_hidden` が入っています。`question` は非表示でないときにしか送られないので、必ず `false` のはずです。なぜ入れてあるのでしょう。
