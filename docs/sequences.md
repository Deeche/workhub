# WorkHub Starter シーケンス図（v0.1）

このファイルは、**WorkHub Starter** の主要フローを **Mermaid（sequenceDiagram）** で表したものです。  
Codex が実装時に「処理の責務」「データの書き込み先」「冪等性」「ログ」「通知」を迷わないための補助資料です。

---

## 1) Gmail取り込み（thread単位）→ Intake Gateway → SSOT

> ポイント
> - Gmail Connector は **polling** で新着を拾う（MVP）
> - 取り込みの冪等性は `intake_events(source, external_id)` の UNIQUE で担保
> - Workの会話キーは **threadId**（`conversation_key = gmail:<threadId>`）
> - 添付は `/artifacts/presign → upload → complete` で登録し、SSOTは **参照（artifact_id）** を保存
> - 新規 Work 作成時のみ NEW 通知（内部向け）を送る

```mermaid
sequenceDiagram
autonumber
participant GAPI as Gmail API
participant Conn as Gmail Connector<br/>(polling)
participant S3 as Object Storage
participant API as WorkHub API<br/>(Intake Gateway)
participant DB as Postgres (SSOT)
participant N as Notifier<br/>(internal email)
participant L as ops_log (DB)

Note over Conn: last_seen を保持し、差分をポーリング

Conn->>GAPI: List messages since last_seen (label/query)
GAPI-->>Conn: messageId/threadId list

loop each new message
  Conn->>GAPI: Get message (headers/body/attachment meta)
  GAPI-->>Conn: message payload

  alt attachments exist
    loop each attachment
      Conn->>GAPI: Download attachment bytes
      GAPI-->>Conn: bytes
      Conn->>API: POST /artifacts/presign (source=gmail, content_type, filename)
      API-->>Conn: {artifact_id, upload_url, storage_key}
      Conn->>S3: PUT upload_url (bytes)
      S3-->>Conn: 200 OK
      Conn->>API: POST /artifacts/{artifact_id}/complete (size_bytes, sha256)
      API-->>Conn: 200 OK
    end
  end

  Conn->>API: POST /intake-events<br/>source=gmail, external_id=messageId,<br/>conversation_key=gmail:threadId,<br/>attachments=[artifact_id...]
  API->>DB: INSERT intake_events (UNIQUE source+external_id)

  alt duplicate (already ingested)
    DB-->>API: conflict / already exists
    API->>L: INSERT ops_log(result=SKIP, action="intake")
    API-->>Conn: 200 {skipped:true, created:false, work_id}
  else new intake_event
    API->>DB: SELECT/UPSERT work_items by (source_channel, conversation_key)
    DB-->>API: work_id

    API->>DB: UPDATE intake_events.work_id = work_id
    opt if attachments
      API->>DB: INSERT work_artifacts (link)
    end

    API->>L: INSERT ops_log(result=OK, action="intake")

    opt NEW work created
      API->>L: INSERT ops_log(result=OK, action="work_create")
      API->>N: Send NEW notification to triage_owner
      N-->>API: OK
      API->>L: INSERT ops_log(result=OK, action="notify_new")
    end

    API-->>Conn: 200 {created:true, skipped:false, work_id}
  end
end
```

---

## 2) 画像/添付アップロード（DB先行：presign → upload → complete → link）

> ポイント
> - DBとストレージはトランザクションが跨げないため、**DB先行**で整合性を担保
> - `artifacts.status = UPLOADING → READY` の遷移で「孤児」を減らす
> - Workとの紐付けは `work_artifacts` が正（SSOT）

```mermaid
sequenceDiagram
autonumber
participant UI as WebUI/Client
participant API as WorkHub API
participant DB as Postgres (SSOT)
participant S3 as Object Storage

UI->>API: POST /artifacts/presign<br/>(source, content_type, filename)
API->>DB: INSERT artifacts(status=UPLOADING, storage_key)
DB-->>API: artifact_id
API-->>UI: {artifact_id, storage_key, upload_url}

UI->>S3: PUT upload_url (bytes)
S3-->>UI: 200 OK

UI->>API: POST /artifacts/{artifact_id}/complete<br/>(size_bytes, sha256)
API->>DB: UPDATE artifacts SET status=READY,size,sha256
DB-->>API: updated artifact
API-->>UI: artifact meta

UI->>API: POST /work-items/{work_id}/artifacts<br/>(artifact_id, role)
API->>DB: INSERT work_artifacts(work_id, artifact_id, role)
API-->>UI: {ok:true}
```

---

## 3) 期限超過通知（Orchestrator 日次ジョブ）

> ポイント
> - Starterは通知過多を避け、**期限超過（overdue）だけは必須**にする
> - “同じ日に同じ通知を二重送信しない”ために、`ops_log.meta` で日付キーを持つ（または専用テーブル）
> - 失敗しても運用が止まらないよう、必ず `ops_log` に残す
> - DBセッションとスケジューラは `Asia/Tokyo` 固定（`current_date` はJST基準）
> - business_hours外の実行は SKIP し、次回開始時刻に送信する
> - weekly_digest_day の週次ダイジェストも同様に business_hours開始時刻で送信する

```mermaid
sequenceDiagram
autonumber
participant Cron as Scheduler (cron)
participant Orch as Orchestrator Job
participant DB as Postgres (SSOT)
participant N as Notifier (internal email)
participant L as ops_log (DB)

Cron->>Orch: Run daily-overdue job

Orch->>DB: Read config (timezone, notify_overdue_to, business_hours)
DB-->>Orch: config values

Orch->>DB: Query overdue work_items<br/>status in (TRIAGED,IN_PROGRESS,WAITING)<br/>and due_at < now()
DB-->>Orch: overdue list

alt overdue list is empty
  Orch->>L: INSERT ops_log(result=SKIP, action="job_daily_overdue", message="no overdue")
else overdue exists
  Orch->>DB: Check ops_log for today's already-notified key
  DB-->>Orch: not notified yet (or already notified)

  alt already notified today
    Orch->>L: INSERT ops_log(result=SKIP, action="job_daily_overdue", message="already notified today")
  else not notified yet
    Orch->>N: Send overdue summary email (top N=20 + link)
    alt notify success
      N-->>Orch: OK
      Orch->>L: INSERT ops_log(result=OK, action="notify_overdue")
      Orch->>L: INSERT ops_log(result=OK, action="job_daily_overdue", meta={job_date,count})
    else notify failure
      N-->>Orch: ERROR
      Orch->>L: INSERT ops_log(result=ERROR, action="notify_overdue")
      Orch->>L: INSERT ops_log(result=ERROR, action="job_daily_overdue", meta={error_code})
    end
  end
end
```

---

## 4) 週次ダイジェスト（Orchestrator 週次ジョブ）

> ポイント
> - 送信先は `notify_overdue_to`
> - `weekly_digest_day` の `business_hours` 開始時刻（JST）に送信
> - business_hours外の実行は SKIP し、次回開始時刻に送信する
> - 失敗しても運用が止まらないよう、必ず `ops_log` に残す

```mermaid
sequenceDiagram
autonumber
participant Cron as Scheduler (cron)
participant Orch as Orchestrator Job
participant DB as Postgres (SSOT)
participant N as Notifier (internal email)
participant L as ops_log (DB)

Cron->>Orch: Run weekly-digest job

Orch->>DB: Read config (timezone, weekly_digest_day, business_hours, notify_overdue_to)
DB-->>Orch: config values

alt not weekly_digest_day or outside business_hours
  Orch->>L: INSERT ops_log(result=SKIP, action="job_weekly_digest", message="outside schedule")
else in schedule
  Orch->>DB: Query summary counts + overdue top N + done last 7 days + stale list (skip stale if stale_warning_days=0)
  DB-->>Orch: digest data
  Orch->>N: Send weekly digest email (top N)
  alt notify success
    N-->>Orch: OK
    Orch->>L: INSERT ops_log(result=OK, action="notify_weekly")
    Orch->>L: INSERT ops_log(result=OK, action="job_weekly_digest", meta={job_date,count})
  else notify failure
    N-->>Orch: ERROR
    Orch->>L: INSERT ops_log(result=ERROR, action="notify_weekly")
    Orch->>L: INSERT ops_log(result=ERROR, action="job_weekly_digest", meta={error_code})
  end
end
```

---

## 補足：この図を見て実装時に守るべき“最低ライン”
- Intakeの冪等性は **DB制約で担保**（アプリ側のifだけに頼らない）
- Object Storage は “置き場” で、SSOTは **参照と紐付けの正**
- AIは **保存のみ**（Notiferへ自動送信しない）
- 主要処理はすべて `ops_log` に残す（運用とデバッグの生命線）
