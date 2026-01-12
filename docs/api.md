# WorkHub Starter API仕様（v0.1 / OpenAPI風）

> **目的**：CodexがAPIサーバを実装できるように、エンドポイント・リクエスト/レスポンス・エラー・冪等性・ログ要件を定義する。  
> **前提**：顧客別分離（1顧客=1環境）なのでマルチテナントIDは不要（将来は追加可能）。

---

## 0. 共通ルール

### 0.1 認証（MVP）
- すべてのリクエストはヘッダに `X-API-Key` を含むこと
- 不正/欠落時は `401 Unauthorized`

**Request header**
- `X-API-Key: <env_api_key>`
- `Content-Type: application/json`

### 0.2 文字コード / 日付
- JSONはUTF-8
- 時刻はISO 8601（入力は +09:00 を基本、`Z` も受け付けてJSTに換算）  
  例: `2026-01-10T10:32:00+09:00` / `2026-01-10T01:32:00Z`
- DBセッションとジョブは `Asia/Tokyo` 固定で運用する

### 0.3 エラー形式（共通）
```json
{
  "error": {
    "code": "INVALID_ARGUMENT",
    "message": "due_at is required",
    "details": {
      "fields": [{ "field": "due_at", "message": "required" }]
    }
  }
}
```
**エラーコード**
- `INVALID_ARGUMENT`(400), `CONFLICT`(409), `NOT_FOUND`(404), `UNAUTHORIZED`(401), `RATE_LIMITED`(429), `INTERNAL`(500)

**error.details 標準キー**
- `fields`（配列: `{field, message}`）
- `resource` / `reason`
- `expected_updated_at` / `actual_updated_at`
- `retry_after_seconds`
- `limit` / `window_seconds`

### 0.4 ページング
- 一覧系は `limit`（default 50, max 200）と `offset` を受ける

### 0.5 OpsLog（必須要件）
- すべての重要な操作（取り込み、Work作成/更新、通知、AI実行、artifact処理）は `ops_log` に残す
- `component` と `action` を統一する（例：connector_gmail / intake_gateway / orchestrator / ai_worker）
- `result` は `OK|ERROR|SKIP`
- `meta` は最小限にし、PIIを保存しない

### 0.6 レート制限（MVP）
- APIキー単位で制限する
- `/intake-events`: 60 req/min
- `/artifacts/presign`: 30 req/min
- 超過時は 429 + `Retry-After`

### 0.7 APIバージョニング
- MVPは versioned パスを使わない（`/v1` なし）
- 破壊的変更は `openapi.yaml` の `info.version` 更新とリリースメモで告知

### 0.8 テキスト上限（MVP）
- 超過は切り詰めて保存し、`ops_log` に WARN を残す
- `subject`: 200
- `payload_text`: 4000
- `summary`: 500
- `next_action`: 500
- `closed_reason`: 200
- `customer_name`: 120

### 0.9 OpsLog の component/action
- component: `connector_gmail`, `connector_webform`, `connector_manual`, `intake_gateway`, `work_items`, `artifacts`, `orchestrator`, `notifier`, `ai_worker`, `admin_ui`
- action: `intake`, `work_create`, `work_update`, `artifact_presign`, `artifact_complete`, `artifact_link`, `artifact_download`, `notify_new`, `notify_overdue`, `notify_weekly`, `ai_run`, `job_daily_overdue`, `job_weekly_digest`, `config_update`
**OpsLog meta と PII**
- 本文/件名/メール本文は保存しない（`len` と `sha256` のみ保存）
- メールは `lower+trim` 後に `sha256` で `hash` を作成し、`hash` または `domain` のみ保存
- `meta` は `request_id/source/work_id/artifact_id/external_id/conversation_key/file_size/content_type/job_date/forced/duration_ms/error_code/count/actor_hash/actor_domain/diff_keys` に限定
- `job_date`: `YYYY-MM-DD`（JSTの日付）
- `error_code`: `SMTP_ERROR` / `SES_ERROR` / `DB_ERROR` / `NETWORK_ERROR` / `UNKNOWN`

### 0.10 検索仕様
- `q` は大小文字無視の部分一致（`customer_name/summary/next_action`）
- `owner` は大小文字無視の完全一致
- `q` は2文字以上、`offset` は最大 10,000（超過は 400）

---

## 1. Health

### GET /health
- 説明：プロセス稼働確認
- Response：200
```json
{ "ok": true }
```

### GET /health/db
- 説明：DB接続確認
- Response：200/500

---

## 2. Config

### GET /config
- Response：200
```json
{
  "items": [
    { "key": "timezone", "value": "Asia/Tokyo" },
    { "key": "triage_owner", "value": "ops@company.com" }
  ]
}
```

### PUT /config
- 説明：部分更新（未指定キーは保持）。更新後に必須キーが欠ける場合は 400
- Request（例：部分更新）
```json
{
  "timezone": "Asia/Tokyo",
  "business_hours": "09:00-18:00",
  "default_sla_hours": "24",
  "stale_escalation_days": "7",
  "triage_owner": "ops@company.com, lead@company.com",
  "notify_overdue_to": "owner@company.com, manager@company.com",
  "weekly_digest_day": "Mon",
  "ai_enabled": "true",
  "auto_send_enabled": "false"
}
```
- Response：200

**必須ガード**
- `auto_send_enabled` は Starter では常に `false`（trueが来たら 400）

**バリデーション（MVP）**
- `timezone` は `Asia/Tokyo` 固定
- `business_hours` は `HH:MM-HH:MM`（24h/開始<終了、夜間跨ぎは非対応）
- `weekly_digest_day` は `Mon..Sun`
- `ai_enabled` / `auto_send_enabled` は `"true"|"false"`
- `default_sla_hours` / `stale_warning_days` / `stale_escalation_days` は 0以上の整数文字列
- `triage_owner` / `notify_overdue_to` はカンマ区切りのメールアドレスを許容（カンマ前後の空白はトリム）
- 通知は To のみ（CC/BCCはMVP対象外）、宛先は大小文字同一扱いで重複排除
- `triage_owner` / `notify_overdue_to` は簡易メールバリデーションに通ること（無効があれば 400、結果が0件でも 400）
  - 例: `[^@\\s]+@[^@\\s]+\\.[^@\\s]+`
- 必須キー（マージ後に未設定なら 400）: `timezone`, `business_hours`, `default_sla_hours`, `triage_owner`, `notify_overdue_to`, `weekly_digest_day`
- 任意キー（未設定は default）: `ai_enabled=false`, `auto_send_enabled=false`, `stale_warning_days=0`, `stale_escalation_days=0`

---

## 3. WorkItems

### GET /work-items
Query:
- `status`（任意）
- `owner`（任意、大小文字無視の完全一致）
- `overdue=true|false`（任意、true時は `status in (TRIAGED, IN_PROGRESS, WAITING)` かつ `due_at < now()` で判定）
- `q`（任意：customer_name/summary/next_action、大小文字無視の部分一致）
  - `q` は2文字以上（未満は400）
- `order_by`（任意：`updated_at` / `due_at`、default: `updated_at`）
- `order`（任意：`asc` / `desc`、default: `desc`）
- `limit` `offset`（`offset` は最大 10,000）

Response：200
```json
{
  "items": [
    {
      "work_id": "uuid",
      "created_at": "2026-01-10T...",
      "updated_at": "2026-01-10T...",
      "source_channel": "gmail",
      "conversation_key": "gmail:THREAD_ID",
      "customer_name": "山田太郎",
      "summary": "見積依頼…",
      "status": "NEW",
      "owner": "",
      "due_at": "2026-01-11T09:00:00+09:00",
      "next_action": "",
      "priority_hint": "",
      "source_ref": "",
      "closed_reason": ""
    }
  ],
  "total": 1
}
```

### GET /work-items/{work_id}
Response：200
```json
{
  "work": { ...workItem },
  "intake_events": [ ... ],
  "artifacts": [ ... ],
  "ai_outputs": [ ... ]
}
```

### PATCH /work-items/{work_id}
- 更新可能フィールド（Starterの原則）
  - `status`
  - `owner`
  - `due_at`
  - `next_action`
  - `summary`
  - `closed_reason`（DONE/CANCELED時）
- 競合検知用に `expected_updated_at` を任意で受け付ける（Workの更新値ではない）

Request例：
```json
{
  "status": "TRIAGED",
  "expected_updated_at": "2026-01-10T10:32:00+09:00",
  "owner": "tanaka@company.com",
  "due_at": "2026-01-11T09:00:00+09:00",
  "next_action": "要件確認の返信を作成して送る",
  "summary": "見積依頼の概要を確認"
}
```

Validation:
- status は enum（NEW/TRIAGED/IN_PROGRESS/WAITING/DONE/CANCELED）
- 遷移ルール（MVP）: `NEW→TRIAGED`, `TRIAGED→IN_PROGRESS|WAITING|DONE|CANCELED`, `IN_PROGRESS↔WAITING`、`DONE/CANCELED` は終端
- `TRIAGED` へ遷移するには `owner,due_at,next_action` が揃っていること（最低ライン）
- `DONE/CANCELED` には `closed_reason` が推奨（必須にしても可）
- `summary` は任意（TRIAGED必須には含めない）
- `expected_updated_at` が指定されており、現在値と不一致の場合は 409
- `owner` が空でない場合は簡易メールバリデーションに通ること
- `owner` は lower+trim で正規化して保存
- `due_at` は `TRIAGED/IN_PROGRESS/WAITING` で必須、`null` は 400

Response：200

Errors:
- 404：work_id不存在
- 400：状態遷移/必須不足
- 409：競合（`expected_updated_at` 不一致）

---

## 4. Intake Gateway（共通入口）

### POST /intake-events
> Connector が呼ぶ共通入口。冪等に intake_events を記録し、WorkItemを作成/紐付けする。
> 管理画面の手動Intakeも同じエンドポイントを使う（`source=manual`）。

Request：
```json
{
  "source": "gmail",
  "external_id": "GMAIL_MESSAGE_ID",
  "conversation_key": "gmail:THREAD_ID",
  "occurred_at": "2026-01-10T10:32:00+09:00",
  "from_address": "customer@example.com",
  "subject": "お問い合わせ",
  "payload_text": "本文（プレーンテキスト、短縮可）",
  "customer_name": "山田太郎",
  "source_ref": "gmail://messageId/...",
  "attachments": [
    {
      "artifact_id": "uuid",
      "role": "evidence"
    }
  ]
}
```
- `source_ref`：元データへの参照（例: `gmail://messageId/<id>`）
- `raw_payload_ref`：生データ保存先への参照（MVPは空でOK）
  - MVPではリクエストに含めず、サーバ側で空のまま運用する
  - `source_ref` があれば `work_items.source_ref` に保存する（初回intake時）
- `subject` または `payload_text` のどちらか必須（両方空は400）
- `payload_text` はHTML→プレーン変換、空白圧縮、trimを行う

Gateway処理（必須）:
1) `intake_events(source, external_id)` が既にある場合  
   - response: `{ result: "OK", skipped: true, created: false, work_id: <existing> }`
2) `work_items(source_channel, conversation_key)` を検索  
   - なければ作成（status=NEW, summaryはsubjectでも良い、owner空）
    - `due_at` が空の場合は `default_sla_hours` で自動補完
    - 既存Workに `customer_name` / `source_ref` がある場合は上書きしない（空のときのみ補完）
    - `summary` / `next_action` は追加Intakeでは更新しない
    - `summary` の初期値は `subject` 優先（空なら `payload_text` 先頭200字）
3) `intake_events` を追加し `work_id` を紐付け  
4) attachmentsがあれば
   - `artifact_id` は存在し `READY` のものだけ許可
   - `artifact.source` は `source` と一致すること
   - 既に別Workに紐付いた `artifact_id` は 409
   - 同一Workへの再リンクは OK（冪等）
   - `artifact_id` の重複は排除し、合計 20件を超える場合は 400
   - `work_artifacts` で紐付け（`artifacts` は presign で事前作成済み）
5) NEW作成時：トリアージ担当へ通知（実装は同期でも非同期でも可）
6) `ops_log` 記録

Response：200
```json
{
  "result": "OK",
  "work_id": "uuid",
  "created": true,
  "skipped": false
}
```

Errors:
- 400：必須不足（source/external_id/conversation_key/occurred_at）
  - `customer_name` が未指定/空の場合は `from_address` を補完値として扱う（両方空なら 400）
- 400：`subject` と `payload_text` が両方空
- 400：`artifact_id` が存在しない
- 409：`artifact_id` が `UPLOADING`/`FAILED`、`artifact.source` が不一致、または別Workに紐付いている
- 409：unique制約競合（実装上は409を返しても良いが、通常はSKIPで吸収する）
- 429：レート制限

---

## 5. Artifacts（画像/添付）

### POST /artifacts/presign
- 目的：DB先行（UPLOADING）でartifact_idを発行し、署名URLでアップロードさせる
- 制約（MVP）
  - 1ファイル最大 25MB
  - 1 Work あたり最大 20件（実際の上限チェックはリンク時）
  - `content_type` は `image/*`, `application/pdf`, `text/plain`, `text/csv` のみ
  - `filename` は正規化（`/` と制御文字除去、120文字上限、空は `file.bin`）
Errors:
- 429：レート制限
- 400：`content_type` 不正

Request：
```json
{
  "source": "gmail",
  "content_type": "image/jpeg",
  "filename": "photo.jpg"
}
```

Response：200
```json
{
  "artifact_id": "uuid",
  "storage_key": "artifacts/<artifact_id>/photo.jpg",
  "upload_url": "https://..."
}
```

### POST /artifacts/{artifact_id}/complete
Request：
```json
{
  "size_bytes": 12345,
  "sha256": "..."
}
```
Response：200
Notes:
- MVPでは `size_bytes/sha256` を保存のみ（整合チェックはMVP+）
Errors:
- 404：artifact_id 不存在
- 409：artifact が FAILED の場合は完了不可（復旧は別操作）
- 200：READY 済みの再実行は冪等OK

### GET /artifacts/{artifact_id}/download
Response：200
```json
{
  "download_url": "https://..."
}
```
- `READY` のみ取得可能（`UPLOADING/FAILED` は 409）
- 署名URLは 15分有効（期限切れは再取得）

### POST /work-items/{work_id}/artifacts
Request：
```json
{
  "artifact_id": "uuid",
  "role": "evidence"
}
```
- `artifact_id` は存在し `READY` のものだけ許可
- `artifact_id` が `UPLOADING`/`FAILED` の場合は 409
- 既に別Workに紐付いている `artifact_id` は 409
- 同一Workへの再リンクは OK（冪等）
- Work内の合計が 20件を超える場合は 400
- `artifact.source` が `work_items.source_channel` と不一致でもリンクは許可（MVP）。  
  ただし `ops_log` は `result=OK` のまま `message`/`meta` に警告を残す。
Response：200

Errors:
- 400：`artifact_id` が存在しない
- 404：work_id 不存在
- 409：`artifact_id` が `UPLOADING`/`FAILED`、または別Workに紐付いている

### GET /work-items/{work_id}/artifacts
Response：200
- role は `work_artifacts.role` を返す

---

## 6. Webhooks

### POST /webhooks/webform
- 目的：Webフォームからの送信を受け、内部的に /intake-events を呼ぶ
- 認証：`X-API-Key`
  - 添付は `/artifacts/presign → upload → complete` 済みの `artifact_id` を渡す

Request例（自由。実装側で mapping する）：
```json
{
  "submission_id": "sub_123",
  "submitted_at": "2026-01-10T10:32:00+09:00",
  "name": "山田太郎",
  "email": "customer@example.com",
  "message": "相談内容...",
  "attachments": [
    { "artifact_id": "uuid" }
  ]
}
```

Response：200

---

## 7. 通知API（任意）
MVPでは内部で完結しても良いが、将来の通知チャンネル拡張のためインターフェースを分離推奨。

- `POST /internal/notify`（or queue）

---

## 8. ジョブ実行API（MVP+）
管理画面からの手動実行に使用する。通常はスケジュール条件に従う。

### POST /internal/jobs/daily-overdue
Request：
```json
{ "force": false }
```
- `force=true` の場合はスケジュール条件を無視して実行する（ops_log.meta に `forced=true` を記録）

Response：200
```json
{ "result": "OK", "message": "sent" }
```

### POST /internal/jobs/weekly-digest
Request：
```json
{ "force": false }
```
Response：200
```json
{ "result": "OK", "message": "sent" }
```

---

## 9. AI Worker API（MVP+）
### POST /internal/ai/run
Request：
```json
{
  "work_id": "uuid",
  "types": ["summary", "next_action"],
  "force": false
}
```
- `types` 未指定なら全タイプ
- `ai_enabled=false` の場合は `result=SKIP`

Response：200
```json
{ "result": "OK", "work_id": "uuid" }
```

Errors:
- 404：work_id 不存在

---

## 10. 監査・デバッグのためのログ閲覧（任意）
### GET /ops-log
Query: component, action, result, work_id, from, to, limit, offset

---

## 11. ステータスコード一覧
- 200 OK
- 201 Created（必須ではない）
- 400 Bad Request（バリデーション）
- 401 Unauthorized（APIキー）
- 404 Not Found
- 409 Conflict（冪等性/unique競合）
- 429 Too Many Requests（レート制限）
- 500 Internal Server Error
