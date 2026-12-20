# machi-machi スプレッドシート構成案

スプレッドシート1冊に以下5シートを作成してください。
1行目はヘッダー行固定。GAS側は `SpreadsheetApp.getActive().getSheetByName('シート名')` で参照します。

---

## 1. Users（会員）

| 列 | カラム名 | 型/形式 | 説明 |
|---|---|---|---|
| A | userId | string (UUID) | 内部ユーザーID（主キー、システム内部処理専用） |
| B | memberNumber | string (例: MM-000001) | 会員番号。他会員への表示・相手指定（検索）はこちらを使用 |
| C | email | string | ログイン専用ID。他会員には非表示 |
| D | nickname | string | 表示名。他会員にはこれを表示 |
| E | passwordHash | string (SHA-256 hex) | パスワードハッシュ |
| F | snsLink | string | 連絡用SNSリンク（任意） |
| G | isAdmin | boolean (TRUE/FALSE) | 管理者フラグ |
| H | mustChangePassword | boolean (TRUE/FALSE) | 仮パスワード時はTRUE |
| I | sessionToken | string | ログイン中の有効トークン |
| J | sessionExpiry | datetime (ISO8601) | トークン有効期限 |
| K | agreedToTerms | boolean (TRUE/FALSE) | 免責事項同意 |
| L | createdAt | datetime (ISO8601) | 登録日時 |
| M | status | string | "active" / "suspended" |

---

## 2. Events（イベント）

| 列 | カラム名 | 型/形式 | 説明 |
|---|---|---|---|
| A | eventId | string (UUID) | イベントID（主キー） |
| B | organizerId | string (userId) | 企画者のuserId |
| C | title | string | イベントタイトル |
| D | description | string | 詳細説明 |
| E | eventDate | date (ISO8601) | 開催日 |
| F | location | string | エリア・場所 |
| G | budget | string | 予算目安 |
| H | capacity | number | 募集人数の上限（空欄なら無制限） |
| I | deadline | datetime (ISO8601) | 募集期限（空欄なら無期限） |
| J | createdAt | datetime (ISO8601) | 投稿日時（一覧の最新順ソート用） |
| K | updatedAt | datetime (ISO8601) | 更新日時 |
| L | status | string | "open" / "closed" / "deleted" |

※「募集終了」表示は、参加人数合計が`capacity`に達した場合、または現在日時が`deadline`を過ぎた場合に動的判定（ステータス列で固定管理しない）。

---

## 3. Participants（参加表明）

| 列 | カラム名 | 型/形式 | 説明 |
|---|---|---|---|
| A | participantId | string (UUID) | 主キー |
| B | eventId | string | 紐づくイベントID |
| C | userId | string | 参加者のuserId |
| D | partySize | number | 参加人数（本人＋同伴を含む合計） |
| E | joinedAt | datetime (ISO8601) | 参加表明日時 |

※ 一覧表示時は `userId` から Users シートを引いて `nickname` と `snsLink` を取得して返す（emailは返さない）。

---

## 4. MatchRequests（デートプラン・マッチング）

| 列 | カラム名 | 型/形式 | 説明 |
|---|---|---|---|
| A | matchId | string (UUID) | 主キー |
| B | userAId | string | 提案者A |
| C | userBId | string | 相手B |
| D | preferencesA | string (JSON) | Aの希望条件（ジャンル/予算/エリア/日時など） |
| E | preferencesB | string (JSON) | Bの希望条件 |
| F | generatedPlan | string (JSON) | Gemini生成プラン（タイトル/詳細/タイムスケジュール/おすすめポイント） |
| G | userAWantsToGo | boolean (TRUE/FALSE) | Aの「行きたい」 |
| H | userBWantsToGo | boolean (TRUE/FALSE) | Bの「行きたい」 |
| I | matchedAt | datetime (ISO8601) | 双方成立した日時（未成立は空） |
| J | createdAt | datetime (ISO8601) | プラン生成日時 |
| K | status | string | "pending" / "matched" / "declined" |

---

## 5. Logs（任意・運用ログ）

| 列 | カラム名 | 型/形式 | 説明 |
|---|---|---|---|
| A | timestamp | datetime (ISO8601) | ログ日時 |
| B | userId | string | 実行ユーザー（不明時は空） |
| C | action | string | "login" / "register" / "createEvent" など |
| D | detail | string | 補足情報 |

---

## スクリプトプロパティ（GAS側で設定。シートには含めない）

| キー | 内容 |
|---|---|
| GEMINI_API_KEY | Gemini API キー |
| ADMIN_EMAILS | 管理者として扱うメールアドレス（カンマ区切り） |
| SPREADSHEET_ID | 対象スプレッドシートのID |
| MAIL_FROM_NAME | 送信元表示名（例: machi-machi運営事務局） |
