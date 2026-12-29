# supa-qa 全体概要

supa-qa は、勉強会や講演で使う「ライブQ&A」の Web アプリです。参加者は登録なしで質問と投票ができ、結果は全員の画面にすぐ反映されます。Supabase の機能を活かすサンプルでもあり、専用の API サーバーは置いていません。

## 使う人とできること

| | 参加者 | 主催者 |
|---|---|---|
| 入り方 | 8文字の参加コードか、ルームのリンク | メールに届くログインリンク(パスワードなし) |
| できること | 質問する、投票する、投票を取り消す | ルームを作る、質問を「回答済み」「非表示」にする、締め切り日時を変える、似た質問のまとまりから外す |
| 締め切り後 | 閲覧だけ | 閲覧と管理。締め切りを未来の日時に変えると受付を再開できる |

主催者は、参加者と同じように質問や投票もできます。

## 全体の構成

ブラウザは Supabase に直接つながり、権限も処理も DB が受け持ちます。

```mermaid
flowchart TB
  browser["ブラウザの画面(React + Vite)<br>公開版は Vercel から配る"]
  subgraph supabase["Supabase"]
    auth["認証(Auth)<br>参加者は匿名ユーザー<br>主催者はメールのリンク"]
    db["DB(Postgres)<br>ルーム・質問・票を保存<br>RLS で読み書きを制限<br>Cron で自動締め切り"]
    realtime["Realtime<br>変更と参加者数を画面に届ける"]
    fn["Edge Function<br>似た質問を探す準備をする"]
  end
  openai["OpenAI(任意)<br>質問文を埋め込みに変える"]

  browser -->|参加・ログイン| auth
  browser -->|質問・投票・管理| db
  db -->|変更を通知| realtime
  realtime -->|全員に配信| browser
  db -->|質問が入ると呼ぶ| fn
  fn -->|埋め込みを保存| db
  fn <-->|"質問文だけを送る(名前は送らない)"| openai
```

質問を1件投稿すると、次の順に処理が進みます。

1. 画面が質問を DB に直接書き込む。DB は、投稿者がそのルームの参加者か、ルームが受付中か、連投していないかを確かめる。
2. DB のトリガーが質問を Realtime に流し、ルームを開いている全員の画面に表示される。投稿者の ID は配信に含めない。
3. DB が Edge Function を呼び、OpenAI で質問文を埋め込み(意味を表す数値の列)に変える。
4. DB が同じルームの質問と近さを比べ、似ていれば1つにまとめて、もう一度配信する。

3 と 4 は投稿のあとに裏で進むので、投稿を待たせません。OpenAI のキーがなければこの2つを省き、ほかの機能はそのまま使えます。

## 主な機能とコードの場所

アプリの決まりごとの多くは、画面ではなく [`supabase/migrations/`](../supabase/migrations/) の SQL にあります。

| 機能 | 仕組み | 主なファイル |
|---|---|---|
| 参加と入室 | 匿名ユーザーを作り、コードが合えばルームの参加者に加える | [`src/supabase.ts`](../src/supabase.ts)、[`src/useRoom.ts`](../src/useRoom.ts) |
| 質問と投票 | 1人1票は DB の主キーで保証。質問は1人1分5件まで | [`src/RoomPage.tsx`](../src/RoomPage.tsx)、[`src/questions.ts`](../src/questions.ts) |
| リアルタイム更新 | 先に購読を始めてから一覧を取り、取りこぼしを防ぐ | [`src/useRoom.ts`](../src/useRoom.ts) |
| 主催者のログインとルーム作成 | メールのリンクでログインした人だけがルームを作れる | [`src/HostPanel.tsx`](../src/HostPanel.tsx) |
| 自動締め切り | 毎分の Cron が、期限を過ぎたルームを締め切る | [`src/DeadlineForm.tsx`](../src/DeadlineForm.tsx)、[`supabase/migrations/`](../supabase/migrations/) |
| 似た質問のまとめ | 質問どうしの近さが 0.72 以上なら、1つにまとめる | [`supabase/functions/embed-questions/`](../supabase/functions/embed-questions/) |
| CAPTCHA(任意) | 参加とログインのときに Cloudflare Turnstile で確認する | [`src/captcha.ts`](../src/captcha.ts) |

テストは、画面側のロジックが `src/*.test.ts`、DB の権限や投票が [`supabase/tests/live_qa.test.sql`](../supabase/tests/live_qa.test.sql) です。

## 動かし方と公開

手元で動かすには Node.js 22 以上と Docker が必要です。`npm install`、`npm run db:start` の順に実行し、`.env.example` を写した `.env.local` に Publishable key を書いてから、`npm run dev` で起動します。

公開版は、`main` に取り込むたびに更新されます。画面は Vercel が、DB と Edge Function はテストに通ったあと GitHub Actions が反映します。最初に一度だけ、Supabase、Vercel、GitHub の設定が必要です。詳しい手順は [README](../README.md) にあります。

## 知っておきたい制約

- 似た質問の判定は外れることがある。主催者はまとまりから外せるが、手動でまとめることはできない。
- 自動締め切りは、指定した日時から最大1分ほど遅れることがある。
- 参加者数はブラウザの自己申告なので、目安として扱う。
- 広く公開するなら、ログインメールを送る Resend と CAPTCHA を設定し、Realtime の public チャンネルを無効にする。Resend がないと、ログインメールは Supabase の組織のメンバーにしか届かない。
