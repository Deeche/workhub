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
- 時刻はISO 8601（UTC推奨） `2026-01-10T10:32:00Z`

### 0.3 エラー形式（共通）
```json
{
  "error": {
    "code": "INVALID_ARGUMENT",
    "message": "due_at is required",
    "details": {}
  }
}
```

### 0.4 ページング
- 一覧系は `limit`（default 50, max 200）と `offset` を受ける

### 0.5 OpsLog（必須要件）
- すべての重要な操作（取り込み、Work作成/更新、通知、AI実行、artifact処理）は `ops_log` に残す
- `component` と `action` を統一する（例：connector_gmail / intake_gateway / orchestrator / ai_worker）
- `result` は `OK|ERROR|SKIP`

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
- 説明：キー全更新 or 部分更新（実装都合でどちらでも）
- Request（例：部分更新）
```json
{
  "timezone": "Asia/Tokyo",
  "business_hours": "09:00-18:00",
  "default_sla_hours": "24",
  "stale_escalation_days": "7",
  "triage_owner": "ops@company.com",
  "notify_overdue_to": "owner@company.com",
  "weekly_digest_day": "Mon",
  "ai_enabled": "true",
  "auto_send_enabled": "false"
}
```
- Response：200

**必須ガード**
- `auto_send_enabled` は Starter では常に `false`（trueが来たら 400）

---

## 3. WorkItems

### GET /work-items
Query:
- `status`（任意）
- `owner`（任意）
- `overdue=true|false`（任意）
- `q`（任意：customer_name/summary/next_action）
- `limit` `offset`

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
      "due_at": "2026-01-11T09:00:00Z",
      "next_action": "",
      "priority_hint": "HIGH?"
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
  - `closed_reason`（DONE/CANCELED時）

Request例：
```json
{
  "status": "TRIAGED",
  "owner": "tanaka@company.com",
  "due_at": "2026-01-11T09:00:00Z",
  "next_action": "要件確認の返信を作成して送る"
}
```

Validation:
- status は enum（NEW/TRIAGED/IN_PROGRESS/WAITING/DONE/CANCELED）
- `TRIAGED` へ遷移するには `owner,due_at,next_action` が揃っていること（最低ライン）
- `DONE/CANCELED` には `closed_reason` が推奨（必須にしても可）

Response：200

Errors:
- 404：work_id不存在
- 400：状態遷移/必須不足

---

## 4. Intake Gateway（共通入口）

### POST /intake-events
> Connector が呼ぶ共通入口。冪等に intake_events を記録し、WorkItemを作成/紐付けする。

Request：
```json
{
  "source": "gmail",
  "external_id": "GMAIL_MESSAGE_ID",
  "conversation_key": "gmail:THREAD_ID",
  "occurred_at": "2026-01-10T10:32:00Z",
  "from_address": "customer@example.com",
  "subject": "お問い合わせ",
  "payload_text": "本文（プレーンテキスト、短縮可）",
  "customer_name": "山田太郎",
  "source_ref": "gmail://messageId/...",
  "attachments": [
    {
      "external_id": "ATTACHMENT_ID",
      "filename": "photo.jpg",
      "content_type": "image/jpeg",
      "size_bytes": 12345,
      "storage_key": "artifacts/<work_id>/<artifact_id>/photo.jpg",
      "sha256": "..."
    }
  ]
}
```

Gateway処理（必須）:
1) `intake_events(source, external_id)` が既にある場合  
   - response: `{ result: "OK", skipped: true, created: false, work_id: <existing> }`
2) `work_items(source_channel, conversation_key)` を検索  
   - なければ作成（status=NEW, summaryはsubjectでも良い、owner空）
3) `intake_events` を追加し `work_id` を紐付け  
4) attachmentsがあれば
   - `artifacts` 作成（storage_key必須）
   - `work_artifacts` で紐付け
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
- 400：必須不足（source/external_id/conversation_key/occurred_at/customer_name）
- 409：unique制約競合（実装上は409を返しても良いが、通常はSKIPで吸収する）

---

## 5. Artifacts（画像/添付）

### POST /artifacts/presign
- 目的：DB先行（UPLOADING）でartifact_idを発行し、署名URLでアップロードさせる

Request：
```json
{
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

### POST /work-items/{work_id}/artifacts
Request：
```json
{
  "artifact_id": "uuid",
  "role": "evidence"
}
```
Response：200

### GET /work-items/{work_id}/artifacts
Response：200

---

## 6. Webhooks

### POST /webhooks/webform
- 目的：Webフォームからの送信を受け、内部的に /intake-events を呼ぶ
- 認証：署名（HMAC）またはAPIキー（簡易）を推奨

Request例（自由。実装側で mapping する）：
```json
{
  "submission_id": "sub_123",
  "submitted_at": "2026-01-10T10:32:00Z",
  "name": "山田太郎",
  "email": "customer@example.com",
  "message": "相談内容...",
  "attachments": [
    { "artifact_id": "uuid", "filename": "photo.jpg" }
  ]
}
```

Response：200

---

## 7. 通知API（任意）
MVPでは内部で完結しても良いが、将来の通知チャンネル拡張のためインターフェースを分離推奨。

- `POST /internal/notify`（or queue）

---

## 8. AI Worker API（任意）
- `POST /internal/ai/run`（or queue）

---

## 9. 監査・デバッグのためのログ閲覧（任意）
### GET /ops-log
Query: component, work_id, limit, offset

---

## 10. ステータスコード一覧
- 200 OK
- 201 Created（必須ではない）
- 400 Bad Request（バリデーション）
- 401 Unauthorized（APIキー）
- 404 Not Found
- 409 Conflict（冪等性/unique競合）
- 500 Internal Server Error

