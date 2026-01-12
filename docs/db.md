# WorkHub Starter DB仕様（v0.1）
> **目的**：SSOT（Postgres）のスキーマ、関係、制約、冪等性、運用上の注意点をまとめる。

---

## 0. 設計原則（重要）
1) **SSOTの正は WorkItems**  
   - “いま” の状態（status/owner/due/next_action）が正
2) **intake_events と ops_log は追記型（append-only）**  
   - 監査・復元・分析のため
3) **冪等性は unique 制約で担保**  
   - intake_events: (source, external_id) unique  
   - work_items: (source_channel, conversation_key) unique
4) **画像/添付のバイナリはDBに入れない**  
   - artifacts はメタデータと storage_key のみ
5) **時刻はJST運用**  
   - DBセッション timezone は `Asia/Tokyo` 固定  
   - 日次判定は `current_date`（JST）を使う
6) **raw_payload_ref は任意**  
   - 生データ保存先を参照するためのフィールド（MVPは空でOK）
7) **source_ref は任意**  
   - 初回intake時に `work_items.source_ref` へ保存する

---

## 1. ER図（簡易）

```
work_items (1) ───< intake_events (many)
    |
    | (one-to-many via work_artifacts)
    v
work_artifacts >─── (1) artifacts

work_items (1) ───< work_ai_outputs (many)
work_items (0..1) ───< ops_log (many)
```

---

## 2. テーブル一覧（MVP）
- work_items
- intake_events
- artifacts
- work_artifacts
- work_ai_outputs
- ops_log
- config

---

## 3. DDL（推奨）

> NOTE：migration管理は Prisma/Drizzle/Flyway など任意。  
> DDLは最新の仕様書（spec.md）と整合すること。

```sql
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE work_items (
  work_id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_channel    TEXT NOT NULL CHECK (source_channel IN ('gmail', 'webform', 'manual')),
  conversation_key  TEXT NOT NULL,
  customer_name     TEXT NOT NULL,
  summary           TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL CHECK (status IN ('NEW','TRIAGED','IN_PROGRESS','WAITING','DONE','CANCELED')),
  owner             TEXT NOT NULL DEFAULT '',
  due_at            TIMESTAMPTZ,
  next_action       TEXT NOT NULL DEFAULT '',
  priority_hint     TEXT NOT NULL DEFAULT '',
  source_ref        TEXT NOT NULL DEFAULT '',
  closed_reason     TEXT NOT NULL DEFAULT '',
  UNIQUE (source_channel, conversation_key)
);

CREATE INDEX idx_work_items_status_due ON work_items (status, due_at);
CREATE INDEX idx_work_items_updated_at ON work_items (updated_at);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER trg_work_items_updated
BEFORE UPDATE ON work_items
FOR EACH ROW EXECUTE PROCEDURE set_updated_at();


CREATE TABLE intake_events (
  event_id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  source            TEXT NOT NULL CHECK (source IN ('gmail','webform','manual')),
  external_id       TEXT NOT NULL,
  conversation_key  TEXT NOT NULL,
  occurred_at       TIMESTAMPTZ NOT NULL,
  work_id           UUID REFERENCES work_items(work_id),
  subject           TEXT NOT NULL DEFAULT '',
  from_address      TEXT NOT NULL DEFAULT '',
  payload_text      TEXT NOT NULL DEFAULT '',
  raw_payload_ref   TEXT NOT NULL DEFAULT '',
  UNIQUE (source, external_id)
);

CREATE INDEX idx_intake_events_work ON intake_events (work_id, created_at);
CREATE INDEX idx_intake_events_conv ON intake_events (conversation_key);


CREATE TABLE artifacts (
  artifact_id       UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  source            TEXT NOT NULL CHECK (source IN ('gmail','webform','manual')),
  external_id       TEXT NOT NULL DEFAULT '',
  storage_key       TEXT NOT NULL,
  content_type      TEXT NOT NULL,
  size_bytes        BIGINT NOT NULL DEFAULT 0,
  sha256            TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL CHECK (status IN ('UPLOADING','READY','FAILED')) DEFAULT 'UPLOADING',
  error_message     TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_artifacts_created ON artifacts (created_at);


CREATE TABLE work_artifacts (
  work_id           UUID NOT NULL REFERENCES work_items(work_id) ON DELETE CASCADE,
  artifact_id       UUID NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
  role              TEXT NOT NULL DEFAULT 'evidence',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (work_id, artifact_id),
  UNIQUE (artifact_id)
);


CREATE TABLE work_ai_outputs (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  work_id          UUID NOT NULL REFERENCES work_items(work_id) ON DELETE CASCADE,
  model            TEXT NOT NULL DEFAULT '',
  type             TEXT NOT NULL CHECK (type IN ('summary','classification','next_action','reply_draft','handoff_note')),
  content          TEXT NOT NULL,
  meta             JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_ai_outputs_work ON work_ai_outputs (work_id, created_at);


CREATE TABLE ops_log (
  log_id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  work_id          UUID REFERENCES work_items(work_id),
  component        TEXT NOT NULL,
  action           TEXT NOT NULL,
  result           TEXT NOT NULL CHECK (result IN ('OK','ERROR','SKIP')),
  message          TEXT NOT NULL DEFAULT '',
  meta             JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_ops_log_work ON ops_log (work_id, created_at);
CREATE INDEX idx_ops_log_component ON ops_log (component, created_at);


CREATE TABLE config (
  key              TEXT PRIMARY KEY,
  value            TEXT NOT NULL DEFAULT '',
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## 4. 冪等性（最重要）
### 4.1 intake_events の冪等性
- 同じ Gmail messageId / form submissionId は **同一 external_id** として扱う
- `UNIQUE(source, external_id)` により二重取り込みを防止

### 4.2 work_items の“会話キー”
- Gmailは message単位ではなく **thread単位**で work をまとめる  
  → `conversation_key = gmail:<threadId>`
- フォームは通常1送信=1work  
  → `conversation_key = webform:<submissionId>`

**制約**
- `UNIQUE(source_channel, conversation_key)` により work 重複を防止

---

## 5. 添付（artifacts）の整合性
DBとストレージはトランザクションが跨げないため、次の型を推奨。

- DB先行：artifacts(status=UPLOADING) → アップロード → completeでREADY
- 孤児ファイル掃除（GC）：
  - UPLOADING のまま一定時間経過したものは FAILED にし、ストレージも削除候補にする
- `work_artifacts` の紐付けは `READY` のみ
- intake 経由の紐付けでは `artifact.source` の一致を要求する
- MVPでは `artifact_id` は単一Workにのみ紐付け（同一Workへの再リンクはOK）

---

## 6. 典型クエリ（運用）
### 6.1 NEW一覧
```sql
SELECT * FROM work_items WHERE status='NEW' ORDER BY created_at DESC LIMIT 100;
```

### 6.2 期限超過
```sql
SELECT * FROM work_items
WHERE status IN ('TRIAGED','IN_PROGRESS','WAITING')
  AND due_at IS NOT NULL AND due_at < now()
ORDER BY due_at ASC;
```
注: DBセッション timezone を Asia/Tokyo に固定して評価する

### 6.3 週次完了
```sql
SELECT * FROM work_items
WHERE status='DONE' AND updated_at >= now() - interval '7 days'
ORDER BY updated_at DESC;
```

---

## 7. マイグレーション方針
- schema変更は必ず migration で管理
- 破壊的変更（列削除/型変更）は後方互換の段階を踏む
- production では migration をCI/CDで自動適用する場合、ロックとロールバック方針を用意する
