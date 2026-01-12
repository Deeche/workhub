# WorkHub Starter 管理画面（MVP+）画面要件

> 目的：運用担当が「Workの更新」「設定」「通知ジョブ」「AI再実行」「監査ログ確認」をGUIで行えるようにする。  
> 前提：単一環境・内部運用。認証は `X-API-Key` を前提とする。

---

## 1. 画面一覧（ナビゲーション）
1) Work一覧  
2) Work詳細  
3) Config  
4) ジョブ実行  
5) AI再実行  
6) OpsLog

ワイヤーフレームは `docs/admin_ui_wireframe.md` を参照。

---

## 2. 共通ルール（UI）
- 表示時刻は JST 表記（入力は ISO 8601 か UIの日付ピッカー）
- エラーは API の `error.code/message` を表示
- 権限は 1段（管理者のみ）。ユーザー権限分離は対象外
- APIキーは UI で保持（ブラウザ保存はせず、サーバ/プロキシで注入）
  - ローテ時は環境変数更新＋再起動で反映
- 管理画面は API と同一オリジンで配信（CORS不要）
- 社内IP制限を推奨
- 管理画面は `/admin` 配下で配信する
- APIキー注入は逆プロキシ/管理画面用API（Route Handlers）が `X-API-Key` を付与する
- UIスタックは Next.js（App Router + Route Handlers）で固定
- 追加認証は社内IP制限 + Basic Auth（またはSSO）を推奨（IPのみで運用も可）
- 画面は日本語表記を基本とし、ステータス等は英語コードを併記

---

## 3. 画面別API呼び出し一覧
※ 管理画面はすべて 管理画面用API（Route Handlers）経由でAPIを呼ぶ。
| 画面 | エンドポイント | 用途/備考 |
|---|---|---|
| Work一覧 | `GET /work-items` | 一覧/検索/フィルタ/ソート |
| Work詳細 | `GET /work-items/{work_id}` | Workメタ/Intake/Artifacts/AI/OpsLogの取得 |
| Work詳細 | `PATCH /work-items/{work_id}` | Work更新 |
| 添付（Work詳細内） | `POST /artifacts/presign` | 添付アップロード開始 |
| 添付（Work詳細内） | `POST /artifacts/{artifact_id}/complete` | アップロード完了 |
| 添付（Work詳細内） | `POST /work-items/{work_id}/artifacts` | Workに紐付け |
| 添付（Work詳細内） | `GET /artifacts/{artifact_id}/download` | 署名URLでダウンロード |
| Config | `GET /config` | 設定の表示 |
| Config | `PUT /config` | 設定の更新 |
| ジョブ実行 | `POST /internal/jobs/daily-overdue` | 日次期限超過ジョブの手動実行 |
| ジョブ実行 | `POST /internal/jobs/weekly-digest` | 週次ダイジェストの手動実行 |
| AI再実行 | `POST /internal/ai/run` | AIの手動再実行 |
| OpsLog | `GET /ops-log` | 監査ログの検索/閲覧 |
| 手動Intake | `POST /intake-events` | `source=manual` で手動登録 |

---

## 4. UI入力ルール（画面要件に合わせた制約）
- 日時入力は JST 基準で入力/表示し、APIには ISO 8601 `+09:00` を送る
- `due_at` は空にできる（空の場合は `null` を送る）
- `status` を `TRIAGED` にする場合は `owner/due_at/next_action` 必須
- `DONE/CANCELED` は `closed_reason` を推奨（未入力は警告表示）
- `priority_hint` / `source_ref` は読み取り専用
- テキスト上限（超過はUIでブロック or 切り詰め）
  - `subject`: 200
  - `payload_text`: 4000
  - `summary`: 500
  - `next_action`: 500
  - `closed_reason`: 200
  - `customer_name`: 120
- `business_hours` は `HH:MM-HH:MM`（24h/開始<終了、夜間跨ぎ不可）
- `weekly_digest_day` は `Mon..Sun` のみ
- `default_sla_hours` / `stale_warning_days` / `stale_escalation_days` は 0以上の整数文字列
- `triage_owner` / `notify_overdue_to` はカンマ区切りメール（空白トリム、大小文字同一扱いで重複排除）
- `owner` は lower+trim で正規化して保存
- `ai_enabled` / `auto_send_enabled` は `"true"|"false"`（auto_send_enabled は常に false 固定）
- `q` は `customer_name/summary/next_action` の大小文字無視の部分一致
- `q` は2文字以上（未満はUIでブロック）
- `offset` は最大 10,000（超過はUIでブロック）
- `order_by` は `updated_at` / `due_at`、`order` は `asc/desc`（default: updated_at desc）
- OpsLog の期間フィルタは ISO 8601 `+09:00` を送る
- 競合編集は `expected_updated_at` を送って検知（不一致は409で再取得を促す）
- 添付の制約: 最大 25MB、MIME は `image/*`, `application/pdf`, `text/plain`, `text/csv`
- presign の有効期限は 15分（失敗時は最大3回まで再取得）
- 添付は `artifact_id` 重複を除外し、合計 20件を超える場合は受付不可
- ファイル名は正規化（`/` と制御文字を除去、120文字上限、空は `file.bin`）
- 手動IntakeのIDはUIが自動生成（手入力不可）
  - `external_id=manual:<YYYYMMDDHHMMSS>:<uuid>`
  - `conversation_key=manual:<uuid>`
- `timezone` / `auto_send_enabled` は読み取り専用
- `ai_enabled` は ON/OFF 可
- `owner` は単一メールアドレスのみ許可（NEWでは空OK、TRIAGEDでは必須）
- `due_at` は `TRIAGED/IN_PROGRESS/WAITING` で必須（null不可）

---

## 5. 手動Intake（MVP+）
**目的**：UIからの手動登録（バックフィル/手動対応）。

**入力**
- `from_address` または `customer_name` は必須
- `subject` / `payload_text` は任意
  - どちらかが空なら警告（送信は可）
  - 両方空は不可（UIバリデーションでブロック）
- 追加Intakeでは `summary` / `next_action` は更新しない
  - `summary` 初期値は `subject` 優先（空なら `payload_text` 先頭200字）

**動作**
- `source=manual`
- `external_id` / `conversation_key` は UI が自動生成
  - `external_id=manual:<YYYYMMDDHHMMSS>:<uuid>`
  - `conversation_key=manual:<uuid>`
- `occurred_at` は現在時刻（JST）

**API**
- `POST /intake-events`

**権限**
- 管理画面利用者は全員実行可（ロールがないため）
- 環境フラグで画面自体を無効化できる

---

## 6. Work一覧
**目的**：トリアージ対象の一覧と進捗の把握。

**表示カラム（最低限）**
- status / overdue 旗
- customer_name
- summary（1行）
- owner
- due_at
- updated_at
- source_channel

**フィルタ**
- status / owner / overdue / q（customer_name/summary/next_action）
- ソート：updated_at / due_at（降順）

**操作**
- 行クリックで Work詳細へ遷移
- クイック検索（q）
- 自動更新は 60秒ポーリング。更新がある場合はトーストで通知
- 手動更新ボタンを提供
  - トーストは「新着N件」を表示し、クリックで再読み込み

**API**
- `GET /work-items?status=&owner=&overdue=&q=&limit=&offset=`

---

## 7. 一覧の既定値/自動更新
- 初期フィルタ: `NEW/TRIAGED/IN_PROGRESS/WAITING`
- 初期ソート: `updated_at desc`
- ページサイズ: 50
- 自動更新: 60秒間隔（任意）

---

## 8. Work詳細
**目的**：Workの内容確認と編集。

**表示セクション**
- Workメタ（status/owner/due_at/next_action/summary/closed_reason/priority_hint/source_ref）
- IntakeEvents（時刻・subject・from・payload）
- Artifacts（一覧・リンク）
- AI outputs（summary/next_action/reply_draft/classification/handoff_note、各タイプ最新＋履歴は直近5件を折りたたみ表示）
- OpsLog（直近）

**編集**
- 編集対象：`status` / `owner` / `due_at` / `next_action` / `summary` / `closed_reason`
- `TRIAGED` へ遷移時は `owner/due_at/next_action` 必須
- `DONE/CANCELED` は `closed_reason` を推奨

**API**
- `GET /work-items/{work_id}`
- `PATCH /work-items/{work_id}`

---

## 9. 添付アップロード（Work詳細内）
**目的**：GUIから添付を登録し、Workに紐付ける。

**フロー**
1) presign 取得  
2) アップロード  
3) complete  
4) link

**制約**
- `READY` のみリンク可
- 既に別Workに紐付いている場合は 409

**API**
- `POST /artifacts/presign`
- `POST /artifacts/{artifact_id}/complete`
- `POST /work-items/{work_id}/artifacts`
- `GET /artifacts/{artifact_id}/download`（署名URL取得）

**ダウンロード権限・期限**
- 管理画面利用者のみダウンロード可（`X-API-Key` 認証）
- 署名URLは 15分有効（期限切れは再取得）
- `READY` のみダウンロード可（`UPLOADING/FAILED` はUIで無効化）
- 画像はインライン表示、PDFは新規タブ、それ以外はダウンロード
- セキュリティ要件によりプレビュー無効化フラグを許可
- サムネイル生成は行わない（MVP+対象外）

---

## 10. Config
**目的**：運用設定の閲覧/更新。

**表示**
- key/value の一覧

**編集**
- `PUT /config` にて更新（部分更新OK、必須キーはマージ後必須）
- バリデーションは API 仕様に準拠
- `timezone` / `auto_send_enabled` は読み取り専用
- `ai_enabled` は ON/OFF 可

**API**
- `GET /config`
- `PUT /config`

---

## 11. ジョブ実行（MVP+）
**目的**：日次/週次通知を手動で実行。

**操作**
- daily_overdue / weekly_digest の手動実行
- `force=true` のスイッチ（スケジュール無視）

**API**
- `POST /internal/jobs/daily-overdue`
- `POST /internal/jobs/weekly-digest`

---

## 12. AI再実行（MVP+）
**目的**：必要なWorkに対してAIを再実行する。

**操作**
- 対象Work選択
- types選択（未指定なら全タイプ）
- `ai_enabled=false` の場合は実行不可（SKIP表示）
- 同一Work/同一typeは 60秒クールダウン（UIで一時無効化）

**API**
- `POST /internal/ai/run`

---

## 13. OpsLog
**目的**：処理の監査・エラー確認。

**表示**
- component / action / result / created_at / message / meta
- meta は折りたたみ（展開でJSON表示）

**フィルタ**
- component / work_id / result / 期間
- 既定期間は直近7日
- 1ページ 50件、最大 200件
- クエリ全体の上限は 1000件まで

**API**
- `GET /ops-log`

---

## 14. UI操作ログ（OpsLog）
管理画面からの操作は `ops_log` に記録する。

**共通**
- component: `admin_ui`
- actor: `X-Admin-User` は lower+trim のうえ `ops_log.meta.actor_hash` / `actor_domain` に記録（未設定時は `admin` 固定のhash/domain）
- meta は `work_id` / `diff_keys` / `forced` などを記録

**action の例**
- `intake`
- `work_update`
- `config_update`
- `job_daily_overdue`
- `job_weekly_digest`
- `ai_run`
- `artifact_presign`
- `artifact_complete`
- `artifact_link`
- `artifact_download`

---

## 15. 非ゴール
- エンドユーザー向けポータル
- 権限ロールの細分化
- 大規模ダッシュボード/KPIの可視化

---

## 16. 画面別エラーハンドリング例
**共通**
- 400: 入力バリデーションエラー。該当フィールドをハイライトし `error.message` を表示
- 401: APIキー不正。再ログイン or 設定の再確認を促す
- 404: 対象が存在しない。リストへ戻す導線を表示
- 409: 競合/状態不整合。現在状態の再取得を促す
- フィールドエラーは各入力欄の直下、全体エラーはトースト表示

**Work詳細**
- 400: TRIAGED必須不足（owner/due_at/next_action）を明示
- 409: 添付リンクの競合（別Workに紐付け済み / status不正）は再取得後に再試行案内

**手動Intake**
- 400: `customer_name/from_address` 不足は必須入力を強調表示

**Config**
- 400: バリデーション失敗（business_hours/メール形式/必須キー欠落）を項目別に表示

**ジョブ実行 / AI再実行**
- 200 SKIP: `ai_enabled=false` やスケジュール外は「SKIP理由」を表示

---

## 17. 画面フロー（遷移図）
```mermaid
flowchart LR
  A[Work一覧] -->|行クリック| B[Work詳細]
  B -->|タブ切替| B1[IntakeEvents]
  B -->|タブ切替| B2[Artifacts]
  B -->|タブ切替| B3[AI Outputs]
  B -->|タブ切替| B4[OpsLog]

  A --> C[Config]
  A --> D[ジョブ実行]
  A --> E[AI再実行]
  A --> F[OpsLog]

  C -->|保存| C
  D -->|実行| D
  E -->|実行| E
  F -->|検索| F
```

---

## 18. 開発ルール（管理画面）
**フォルダ構成（例）**
- `apps/admin/src/app`：画面（一覧/詳細/設定/ジョブ/AI/OpsLog）
- `apps/admin/src/app/api/*`：管理画面用API（Route Handlers）
- `apps/admin/src/lib/*`：APIクライアント/バリデーション/共通UI

**管理画面用API（Route Handlers）の責務**
- 外部APIへの中継（`X-API-Key` 注入）
- リクエスト/レスポンスの整形（UI向けに最小化）
- 409/400 などのエラーをUIにそのまま透過
- 管理画面は Route Handlers 経由でのみ API を呼ぶ（ブラウザから直呼びしない）

**管理画面の環境変数**
- `WORKHUB_API_BASE_URL`（例: `http://localhost:3000`）
- `WORKHUB_API_KEY`（APIキー注入用）

**管理画面用API（Route Handlers）のリクエスト/レスポンス例**

Work一覧  
Request: `GET /admin/api/work-items?status=NEW&order_by=updated_at&order=desc`  
Response:
```json
{
  "items": [{ "work_id": "uuid", "status": "NEW" }],
  "total": 1
}
```

Work更新  
Request: `PATCH /admin/api/work-items/{work_id}`
```json
{
  "status": "TRIAGED",
  "expected_updated_at": "2026-01-10T10:32:00+09:00",
  "owner": "ops@company.com",
  "due_at": "2026-01-11T09:00:00+09:00",
  "next_action": "返信"
}
```
Response:
```json
{ "work_id": "uuid", "status": "TRIAGED" }
```

ジョブ実行  
Request: `POST /admin/api/jobs/daily-overdue`
```json
{ "force": false }
```
Response:
```json
{ "result": "OK", "message": "sent" }
```

AI再実行  
Request: `POST /admin/api/ai/run`
```json
{ "work_id": "uuid", "types": ["summary"], "force": false }
```
Response:
```json
{ "result": "OK", "work_id": "uuid" }
```

手動Intake  
Request: `POST /admin/api/intake-events`
```json
{
  "source": "manual",
  "external_id": "manual:20260110103200:uuid",
  "conversation_key": "manual:uuid",
  "occurred_at": "2026-01-10T10:32:00+09:00",
  "from_address": "customer@example.com",
  "subject": "手動登録",
  "payload_text": "内容..."
}
```
Response:
```json
{ "result": "OK", "work_id": "uuid", "created": true, "skipped": false }
```
