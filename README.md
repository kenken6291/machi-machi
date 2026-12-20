# machi-machi v2.0.1 セットアップ手順

## ファイル構成
| ファイル | 置き場所 |
|---|---|
| index.html / app.js / config.js | GitHub リポジトリ `machi-machi` の直下（上書き） |
| gas/Code.gs | Google Apps Script（GitHub には置かなくてOK） |

## 1. GAS（バックエンド）
1. データ用のスプレッドシートを作り、URL `https://docs.google.com/spreadsheets/d/【ID】/edit` の【ID】を控える
2. Apps Script プロジェクト（単体でも可）に `Code.gs` の中身をすべて貼り付けて保存
3. 「プロジェクトの設定 > スクリプト プロパティ」に追加
   | キー | 内容 |
   |---|---|
   | SPREADSHEET_ID | データ用スプレッドシートのID（必須） |
   | DRIVE_FOLDER_ID | 画像保存フォルダのID（任意・空なら setup で自動作成） |
   | GEMINI_API_KEY_1 | 第1優先のAPIキー（必須） |
   | GEMINI_API_KEY_2 | 第2優先（任意） |
   | GEMINI_API_KEY_3 | 第3優先（任意） |
   | APP_URL | https://kenken6291.github.io/machi-machi/ |
   | ADMIN_EMAILS | 管理者のメール（任意・カンマ区切り） |
   | GEMINI_MODEL_HELIUM / _NEON / _CARBON / GEMINI_TTS_MODEL | モデル名を変えたいときだけ（任意） |
4. 関数 `setup` を選んで実行 → 権限を承認（シート6枚・Driveフォルダ `machi-machi_data`・PEPPER を自動作成）
5. 「デプロイ > 新しいデプロイ > ウェブアプリ」　実行ユーザー：自分／アクセス：全員
6. 発行URL（…/exec）を `config.js` の `GAS_URL` に貼る

> ⚠ Code.gs を直したら「デプロイを管理 > 編集（鉛筆）> バージョン：新バージョン > デプロイ」をしないと反映されません。

## 2. フロント（GitHub Pages）
`index.html` `app.js` `config.js` をアップロードして上書き。
ログイン画面の左下に「Ver. 2.0.1 ／ GAS 2.0.1」と出れば接続OK。
「⚙ 接続設定」から、その端末だけ別の GAS URL でテストできます。

## 3. Google Earth Studio 背景（任意）
Earth Studio で書き出した mp4 をリポジトリに `bg.mp4` で置き、`config.js` の `BG_VIDEO_URL: 'bg.mp4'` にするとログイン画面の背景になります。
イベント詳細からは開催場所の KML を書き出せます（Earth Studio の Import KML 用）。

## 主な機能
- 会員登録（4項目の同意チェック必須）→ 仮パスワードをメール送信 → 初回ログインでパスワード変更
- パスワード再発行（仮パスワード）・表示/非表示切替・マイページから変更・5回失敗で15分ロック
- イベント：チラシ写真を Gemini が読み取って自動入力、音声入力（無音でも止まらない）
- 公開範囲：非公開（初期値）／全体公開（非会員OK）／会員限定／指定会員（家族・友人など複数）
- 公開管理画面：自分のイベントをワンタップで公開⇔非公開、公開相手リストをグループ管理
- LINE 共有（`?event=ID` リンク）、その他アプリ共有、リンクコピー
- イベントマッチ（AI提案／手動作成・参加/検討中/不参加の回答・マッチ成立でSNS表示）
- Gemini：モード（自動／日々の暮らし ヘリウム／詳細な分析 Neon／コードと複雑な作業 Carbon）と思考レベル（低／標準／高）、APIキー3本を優先順に自動切替
- Gemini TTS 読み上げ（指示文が読まれないよう除去）、AIナレーション、使い方の読み上げ

## 旧データについて
旧 GAS のコードがリポジトリに無かったため、データ構造を新しく作り直しています。
旧スプレッドシートのデータは引き継がれないので、新しいシートで運用を開始してください。
