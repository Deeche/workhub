CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS work_items (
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

CREATE INDEX IF NOT EXISTS idx_work_items_status_due ON work_items (status, due_at);
CREATE INDEX IF NOT EXISTS idx_work_items_updated_at ON work_items (updated_at);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ language 'plpgsql';

DROP TRIGGER IF EXISTS trg_work_items_updated ON work_items;
CREATE TRIGGER trg_work_items_updated
BEFORE UPDATE ON work_items
FOR EACH ROW EXECUTE PROCEDURE set_updated_at();

CREATE TABLE IF NOT EXISTS intake_events (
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

CREATE INDEX IF NOT EXISTS idx_intake_events_work ON intake_events (work_id, created_at);
CREATE INDEX IF NOT EXISTS idx_intake_events_conv ON intake_events (conversation_key);

CREATE TABLE IF NOT EXISTS artifacts (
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

CREATE INDEX IF NOT EXISTS idx_artifacts_created ON artifacts (created_at);

CREATE TABLE IF NOT EXISTS work_artifacts (
  work_id           UUID NOT NULL REFERENCES work_items(work_id) ON DELETE CASCADE,
  artifact_id       UUID NOT NULL REFERENCES artifacts(artifact_id) ON DELETE CASCADE,
  role              TEXT NOT NULL DEFAULT 'evidence',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (work_id, artifact_id),
  UNIQUE (artifact_id)
);

CREATE TABLE IF NOT EXISTS work_ai_outputs (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  work_id          UUID NOT NULL REFERENCES work_items(work_id) ON DELETE CASCADE,
  model            TEXT NOT NULL DEFAULT '',
  type             TEXT NOT NULL CHECK (type IN ('summary','classification','next_action','reply_draft','handoff_note')),
  content          TEXT NOT NULL,
  meta             JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ai_outputs_work ON work_ai_outputs (work_id, created_at);

CREATE TABLE IF NOT EXISTS ops_log (
  log_id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  work_id          UUID REFERENCES work_items(work_id),
  component        TEXT NOT NULL,
  action           TEXT NOT NULL,
  result           TEXT NOT NULL CHECK (result IN ('OK','ERROR','SKIP')),
  message          TEXT NOT NULL DEFAULT '',
  meta             JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ops_log_work ON ops_log (work_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ops_log_component ON ops_log (component, created_at);

CREATE TABLE IF NOT EXISTS config (
  key              TEXT PRIMARY KEY,
  value            TEXT NOT NULL DEFAULT '',
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
