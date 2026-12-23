# supasupa

Supabase の機能を活かしたサンプルアプリ「ライブQ&A」。
ルームを作って参加コードを共有すると、参加者は登録なしで質問と投票ができ、全員の画面にすぐ反映されます。

API サーバーはなく、ブラウザ(Vite + React)から Supabase に直接つなぎます。

## 動かし方

Node.js 22 以上と Docker が必要です。

```sh
npm install
npm run db:start              # ローカルの Supabase を起動し、マイグレーションを適用
cp .env.example .env.local    # db:start の出力にある Publishable key を書き込む
npm run dev                   # http://localhost:5173
```

複数人の動きを試すには、通常ウィンドウとシークレットウィンドウで同じルームを開きます。

| コマンド | 内容 |
|---|---|
| `npm test` | 画面側ロジックの単体テスト |
| `npm run db:test` | 権限・投票・配信の DB テスト(pgTAP) |
| `npm run db:reset` | ローカル DB を作り直す(データは消える) |
| `npm run db:types` | スキーマ変更後に `src/database.types.ts` を再生成 |
| `npm run build` | 型チェックと本番ビルド |

## 使っている Supabase の機能

| 機能 | 使いどころ |
|---|---|
| 匿名認証 | 登録なしで参加者を区別する(`src/supabase.ts`) |
| RLS + 列単位の権限 | コードで参加した人だけが読み書きできる。投稿者IDは誰にも見せない |
| DB 関数(RPC) | `create_room` / `join_room` |
| 制約とトリガー | 主キーで1人1票を保証し、票数を集計する |
| Realtime Broadcast | DB のトリガーから参加者限定の private チャンネルへ配信する |

DB 側の定義は `supabase/migrations/`、購読の処理は `src/useRoom.ts` にあります。

## ホスト版の Supabase で使うとき

- Authentication の設定で匿名サインインを有効にする。
- 匿名サインインには IP アドレスごとの回数制限がある。会場の Wi-Fi から一斉に参加すると同じ IP に見えるので、Rate Limits で上限を上げておく(ローカルでは `supabase/config.jsonc` で1時間1000回にしている)。
- Realtime の設定で public チャンネルへのアクセスを無効にし、private だけにする。
- 公開するなら、匿名ユーザーの大量作成を防ぐため CAPTCHA も有効にする。

## 今後の予定

1. ~~ルーム作成、匿名参加、質問、投票~~
2. 参加者数の表示、主催者による管理(回答済み、非表示)
3. 似た質問をまとめる(pgvector)
4. 終了したルームを自動で締め切る(Cron)

主催者も匿名ユーザーなので、ブラウザのデータを消すと主催者に戻れません。2 で主催者向けの機能を作るときに対応が必要です。
