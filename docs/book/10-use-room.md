# 第10章 `useRoom` を読む

`src/useRoom.ts` は232行で、画面側の難しいことのほとんどを引き受けています。この章では上から順に読みます。手元でファイルを開いておいてください。

`useRoom(code)` を呼ぶ側から見ると、話は簡単です。参加コードを渡すと、ルーム、質問の一覧、自分の投票、参加者数がいつも最新の状態で返ってきます。質問する、投票するといった操作も一緒に返ってきます。

中では、3つの処理が順に進みます。

```mermaid
flowchart LR
  A["1 利用者になる<br>user が null なら匿名サインイン"] -->|userId が決まる| B["2 参加する<br>join_room"]
  B -->|roomId が決まる| C["3 購読して取得する<br>subscribe → load"]
  C -->|SUBSCRIBED のたびに| C
```

矢印に関数の呼び出しはありません。`userId` という値が決まると、それに依存する `useEffect` が動き、`roomId` が決まると、次の `useEffect` が動きます。ログアウトや別のタブでのログインで `userId` が変われば、2からひとりでにやり直しになります。

## 状態は5つ

<!-- 引用: src/useRoom.ts -->
```ts
type Status = 'loading' | 'ready' | 'not-found' | 'error' | 'captcha-error'
```

`isLoading`、`hasError`、`isNotFound` のような真偽値を並べると、「読み込み中でありエラーでもある」という、ありえない組み合わせが書けてしまいます。1つの値にすれば、どれか1つにしかなりません。

これとは別に、`live` という真偽値があります。「今、放送を受け取れているか」です。通信が途切れても一覧は見せ続けたいので、`status` とは独立しています。画面には「再接続しています。最新の状態ではない可能性があります。」と出ます。

## 処理1: 利用者になる

<!-- 引用: src/useRoom.ts -->
```ts
useEffect(() => {
  if (user !== null) return
  const controller = new AbortController()
  ensureSession(controller.signal).catch((e) => {
    if (controller.signal.aborted) return
    console.error(e)
    setStatus(e instanceof CaptchaError ? 'captcha-error' : 'error')
  })
  return () => controller.abort()
}, [user])
```

`user !== null` で戻る条件に、`undefined`(確認中)が含まれているところに注意してください([第5章](05-identity.md))。確認が済んで、確かに未ログインだとわかったときだけ、匿名サインインに進みます。

結果を受け取っていないのは、書き忘れではありません。サインインが成功すると `useUser` の値が変わり、部品が描き直され、処理2が動きます。**結果は1つの道だけを通ります。**
`ensureSession` の中身は[第16章](16-session-and-captcha.md)で読みます。

## 処理2: 参加する

<!-- 引用: src/useRoom.ts -->
```ts
setStatus('loading')
setRoom(undefined)
if (!userId) return
let cancelled = false
```

最初の2行は、`userId` がなくても実行されます。別のタブで主催者がログアウトしたとき、このタブに非表示の質問が表示されたままになるのを防ぐためです。

`cancelled` は、React で通信をするときの定番です。返事を待つ間に、利用者が別のルームに移ったとします。古い返事があとから届いて、新しいルームの状態を上書きしたら困ります。片付けの関数で `cancelled = true` にしておき、返事が届いたときに確かめます。

## 処理3: 購読が先、取得が後

この章の山場です。放送を受け取ることと、今の一覧を取ってくることの、どちらを先にすべきでしょうか。

**取得を先にすると、取りこぼします。**

```mermaid
sequenceDiagram
  participant P as 画面
  participant D as DB
  P->>D: 一覧をください
  D-->>P: 質問 A
  Note over D: ここで質問 B が投稿される
  P->>D: 放送を聞かせてください
  Note over P: B は一覧にも放送にもない
```

**購読を先にすると、重なることはあっても、抜けません。** 重なりは、同じ ID の質問を置き換えるだけなので害がありません。

そこで、購読が始まったという知らせ(`SUBSCRIBED`)を受けてから `load()` を呼びます。

<!-- 引用: src/useRoom.ts -->
```ts
if (state === 'SUBSCRIBED') {
  void load()
  void channel.track({})
  return
}
```

通信が切れて自動でつなぎ直されたときも、`SUBSCRIBED` がもう一度来ます。だから、**再接続のための特別なコードはありません**。切れていた間の変化は、`load()` が一覧ごと取り直して埋めます。

## 取得中に届いた放送

購読を先にすると、別の問題が生まれます。`load()` が一覧を待っている間にも、放送は届きます。

1. `load()` が一覧を頼む。
2. DB が一覧を作る(この時点で質問 B はない)。
3. B が投稿され、放送が届く。画面に B が加わる。
4. 一覧が届く。B の入っていない一覧で上書きし、**B が消える**。

これを防ぐのが `buffer` です。

<!-- 引用: src/useRoom.ts -->
```ts
let buffer: QuestionEvent[] | null = null
```

<!-- 引用: src/useRoom.ts -->
```ts
function receive(event: QuestionEvent) {
  buffer?.push(event)
  setQuestions((list) => applyEvent(list, event, isHost))
}
```

取得中(`buffer` が `null` でない間)に届いた放送は、画面に反映しながら、控えも取っておきます。一覧が届いたら、その上に控えを順に適用し直します。

<!-- 引用: src/useRoom.ts -->
```ts
setRoom({ ...roomResult.data, ...roomChange })
setQuestions(received.reduce((list, e) => applyEvent(list, e, isHost), questionsResult.data))
```

締め切りの放送も同じ考えで `roomChange` に控えます。こちらは最後の1つだけあれば足りるので、配列ではありません。

> ⚠️ 控えの放送が、届いた一覧より**古い**こともあります。票が3になった放送を控えたあと、4になってから DB が一覧を作った場合です。控えを適用すると、4が3に戻ります。
> それでも最後には正しくなります。4になったときの放送が、必ずこのあとに届くからです。放送は変化の順に並ぶので([第8章](08-asking-and-voting.md))、最後に届いたものが最新です。「一瞬古くなることはあるが、必ず追いつく」という性質を、**結果整合性**と呼びます。

## 取得が重なったとき

不安定な回線では、`load()` の途中で切れ、つなぎ直して、2回目の `load()` が始まることがあります。1回目の返事が2回目より遅れて届くと、古い一覧で上書きされます。

<!-- 引用: src/useRoom.ts -->
```ts
// 再接続でより新しい取得が始まっていたら、古い結果は捨てる
if (cancelled || buffer !== received) return
```

`load()` は始まるたびに新しい配列を作り、`buffer` に入れます。返事が来たとき、`buffer` が自分の作った配列と**同じもの**でなければ、自分より新しい `load()` が始まっているということです。番号を振る代わりに、配列そのものを名札にしています。

## 1000件の壁

Data API は、1回に最大1000行しか返しません(設定の `max_rows`)。怖いのは、1001件あっても**エラーにならない**ことです。何も言わずに1000件だけが返ります。

`fetchAll` は、1000件ずつ、なくなるまで取りに行きます。

<!-- 引用: src/fetchAll.ts -->
```ts
for (let after = LOWEST_UUID; ; ) {
  const { data, error } = await fetchPage(after, PAGE_SIZE)
  if (error) return { data: null, error }
  rows.push(...data)
  if (data.length < PAGE_SIZE) return { data: rows, error: null }
  after = idOf(data.at(-1)!)
}
```

「1001件目から」ではなく「**この ID より後**」と頼んでいるのが要点です。件数で数えると、取っている途中で前のほうの行が消えたとき、1行ずれて、読み飛ばしが起きます。ID で続きを指せば、増えても減ってもずれません。

ID はランダムな UUID なので、この順番に意味はありません。全部を取るための目印に使っているだけで、表示の順は画面が決めます。

> ⚠️ ランダムな ID の順に読むので、取得中に投稿された質問は、もう読み終わった範囲に入ることも、これから読む範囲に入ることもあります。前者は一覧から漏れますが、`buffer` の控えに入っています。後者は両方に入りますが、置き換えるだけです。2つの仕組みが組になって、初めて漏れがなくなります。

## 自分の票の取得

`votes` を取るとき、ルームで絞っていません。過去に参加したすべてのルームの票を取ってきます。無駄に見えますが、理由がコメントにあります。

> ルームでは絞らない。質問と結合すると、非表示の質問への票が RLS で落ち、再表示されたときに未投票に見える

`votes` にはルームの ID がないので、絞るには `questions` と結びつける必要があります。すると、`questions` のポリシーが働き、非表示の質問は「存在しない」ことになって、そこへの票も一緒に消えます。
あとで主催者が再表示すると、放送で質問は戻りますが、票の情報はないままです。自分が投票した質問が未投票に見え、押すと二重投票のエラーになります。

**実験。** 自分が投票した質問を非表示にして、2通りで取りました。`votes` だけなら1行、`questions!inner(id)` と結びつけると0行でした。

## 質問を送った直後

<!-- 引用: src/useRoom.ts -->
```ts
// 配信が先に届いていたら、票数が進んでいるかもしれないのでそちらを優先する
setQuestions((list) => (list.some((q) => q.id === data.id) ? list : [...list, data]))
```

自分の質問は、2つの道から届きます。投稿の返事と、放送です。どちらが先かは決まっていません。返事が後なら、放送の内容のほうが新しいかもしれないので、返事は捨てます。

放送だけに任せれば、この行は要りません。それでも返事を使うのは、放送の線が切れているときでも、自分の質問がすぐ見えるようにするためです。

> ⚠️⚠️ 依存の配列が `[roomId, userId, isHost]` なのも見ておいてください。`isHost` は `room.host_id === userId` で決まり、`roomId` と同時に決まるので、つなぎ直しが余分に起きることはありません。`room` そのものを依存に入れると、締め切りが変わるたびに購読がやり直しになります。

## 練習問題

**10.1** `load()` は、ルーム、質問、票の3つを `Promise.all` で同時に取ります。票だけが失敗したら、画面はどうなりますか。初回と、再接続のときに分けて答えてください。

**10.2** 質問がちょうど1000件のとき、`fetchAll` は何回通信しますか。

**10.3** `receive` で、控えに入れるだけにして画面への反映をやめると(`setQuestions` を消すと)、何が変わりますか。

**10.4** 主催者がタブを2枚開いています。1枚目で質問を非表示にし、続けて「回答済み」にしました。2枚目はどう見えますか。`broadcast_question` と `applyEvent` を読んで考えてください。
