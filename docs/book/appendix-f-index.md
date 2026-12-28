# 付録 F 索引

用語の短い説明と、くわしく書いた章です。

## 用語

| 用語 | 意味 | 章 |
|---|---|---|
| アドバイザリロック | 「同じ合言葉の処理は1つずつ」という順番待ちの札 | [8](08-asking-and-voting.md)、[14](14-embedding-pipeline.md) |
| 埋め込み | 文の意味を表す数の列。近い意味の文は近い向きになる | [13](13-similarity.md) |
| 確率の偏り | 256が32で割り切れるので、コードの文字は偏らない | [7](07-rooms.md) |
| 結果整合性 | 一瞬古くても、最後には必ず正しくなる性質 | [10](10-use-room.md) |
| コサイン類似度 | 2本の矢印の向きの近さ。同じ向きで1 | [13](13-similarity.md) |
| サイトキー、シークレットキー | Turnstile の公開用と秘密のキー | [16](16-session-and-captcha.md) |
| しきい値 | まとめるかどうかの線。0.72 | [13](13-similarity.md) |
| 主催者 | `rooms.host_id` が自分である人 | [5](05-identity.md) |
| 代表(まとめ先) | 似た質問のまとまりの先頭。`similar_to` が `null` の質問 | [13](13-similarity.md) |
| チャンネル | 配信の宛先。`room:<ルームのID>` | [9](09-realtime.md) |
| 匿名サインイン | 名前もメールもない利用者を作ること | [5](05-identity.md)、[16](16-session-and-captcha.md) |
| トランザクション | 全部成功するか、全部なかったことになるか、のまとまり | [8](08-asking-and-voting.md) |
| トリガー | 行の変化をきっかけに動く関数 | [2](02-big-picture.md)、[8](08-asking-and-voting.md)、[付録 B](appendix-b-schema.md) |
| 部分インデックス | 条件に合う行だけを載せるインデックス | [4](04-tables.md) |
| ポリシー | RLS の規則 | [6](06-permissions.md)、[付録 B](appendix-b-schema.md) |
| マイグレーション | DB の定義の変更を、順に積み重ねたもの | [2](02-big-picture.md)、[18](18-deploy.md) |
| 身分証(JWT) | 利用者が誰かを示す、署名の付いた文字列 | [5](05-identity.md) |
| Broadcast | チャンネルの全員への放送 | [9](09-realtime.md) |
| CAPTCHA | プログラムでなさそうかを確かめる仕組み | [16](16-session-and-captcha.md) |
| Cron | 定期実行。`pg_cron` | [11](11-deadline.md)、[14](14-embedding-pipeline.md) |
| Data API | HTTP を SQL に変える部品。PostgREST | [2](02-big-picture.md) |
| Edge Function | DB の外で動く小さなプログラム | [14](14-embedding-pipeline.md) |
| GRANT | ロールごとの、テーブルと列の許可 | [6](06-permissions.md) |
| pgTAP | DB テストの道具 | [17](17-testing.md) |
| Presence | 今つながっている人の名簿 | [9](09-realtime.md) |
| RLS | 行ごとの許可 | [6](06-permissions.md) |
| RPC | 関数を HTTP で呼ぶこと | [7](07-rooms.md) |
| `security definer` | 作った人の権限で動く関数 | [6](06-permissions.md) |
| Vault | 秘密の値を暗号化して保存する場所 | [14](14-embedding-pipeline.md) |

## 名前から引く

| 名前 | 章 |
|---|---|
| `applyEvent` | [10](10-use-room.md)、[15](15-screen.md) |
| `apply_deadline` | [11](11-deadline.md) |
| `auth.uid()` | [5](05-identity.md)、[6](06-permissions.md) |
| `author_id` | [4](04-tables.md)、[6](06-permissions.md)、[9](09-realtime.md) |
| `broadcast_question` | [8](08-asking-and-voting.md)、[9](09-realtime.md) |
| `buffer` | [10](10-use-room.md) |
| `can_vote_on` | [6](06-permissions.md)、[12](12-moderation.md) |
| `CaptchaError` | [16](16-session-and-captcha.md) |
| `check-captcha.mjs` | [16](16-session-and-captcha.md)、[18](18-deploy.md) |
| `closes_at`、`closed_at` | [11](11-deadline.md) |
| `create_room` | [7](07-rooms.md) |
| `DeadlineForm` | [11](11-deadline.md) |
| `embedding_attempts` | [14](14-embedding-pipeline.md) |
| `ensureSession` | [16](16-session-and-captcha.md) |
| `fetchAll` | [10](10-use-room.md) |
| `get_pending_questions` | [14](14-embedding-pipeline.md) |
| `groupQuestions` | [15](15-screen.md) |
| `is_room_member` | [6](06-permissions.md) |
| `join_room` | [7](07-rooms.md)、[19](19-security.md) |
| `limit_questions` | [8](08-asking-and-voting.md) |
| `moderate` | [6](06-permissions.md)、[12](12-moderation.md) |
| `QUESTION_COLUMNS` | [6](06-permissions.md) |
| `question_hidden` | [9](09-realtime.md)、[12](12-moderation.md) |
| `realtime.send` | [2](02-big-picture.md)、[9](09-realtime.md) |
| `save_question_embeddings` | [13](13-similarity.md)、[14](14-embedding-pipeline.md) |
| `separate_question` | [12](12-moderation.md) |
| `setup-embeddings.mjs` | [14](14-embedding-pipeline.md) |
| `similar_to` | [4](04-tables.md)、[13](13-similarity.md)、[15](15-screen.md) |
| `sortGroups` | [15](15-screen.md) |
| `useRoom` | [10](10-use-room.md) |
| `useUser` | [5](05-identity.md) |
| `vote_count` | [4](04-tables.md)、[8](08-asking-and-voting.md) |

## 「なぜ」から引く

| 疑問 | 章 |
|---|---|
| なぜ API サーバーがないのか | [2](02-big-picture.md) |
| なぜ票数を2か所に持つのか | [4](04-tables.md) |
| なぜ `select *` が失敗するのか | [6](06-permissions.md) |
| なぜエラーではなく0行になるのか | [6](06-permissions.md) |
| なぜコードに `O` や `1` がないのか | [1](01-tour.md)、[7](07-rooms.md) |
| なぜ数字を画面で足さないのか | [8](08-asking-and-voting.md)、[12](12-moderation.md) |
| なぜ購読してから取得するのか | [10](10-use-room.md) |
| なぜ自分の票をルームで絞らないのか | [10](10-use-room.md) |
| なぜ `'now'` という文字列を送るのか | [11](11-deadline.md) |
| なぜ締め切りが1分遅れることがあるのか | [11](11-deadline.md) |
| なぜ似ていない質問がまとまることがあるのか | [13](13-similarity.md) |
| なぜ Edge Function に質問を渡さないのか | [14](14-embedding-pipeline.md) |
| なぜ画面が先、Auth が後なのか | [16](16-session-and-captcha.md) |
| なぜ厳密な1人1票にならないのか | [19](19-security.md) |
