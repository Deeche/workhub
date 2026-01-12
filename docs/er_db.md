```mermaid
erDiagram
  WORK_ITEMS ||--o{ INTAKE_EVENTS : "has"
  WORK_ITEMS ||--o{ WORK_AI_OUTPUTS : "has"
  WORK_ITEMS |o--o{ OPS_LOG : "logs"
  WORK_ITEMS ||--o{ WORK_ARTIFACTS : "links"
  ARTIFACTS ||--o| WORK_ARTIFACTS : "linked_by (MVP)"

  WORK_ITEMS {
    UUID work_id PK
    TIMESTAMPTZ created_at
    TIMESTAMPTZ updated_at
    TEXT source_channel
    TEXT conversation_key
    TEXT customer_name
    TEXT summary
    TEXT status
    TEXT owner
    TIMESTAMPTZ due_at
    TEXT next_action
    TEXT priority_hint
    TEXT source_ref
    TEXT closed_reason
  }

  INTAKE_EVENTS {
    UUID event_id PK
    TIMESTAMPTZ created_at
    TEXT source
    TEXT external_id "UNIQUE (source, external_id)"
    TEXT conversation_key
    TIMESTAMPTZ occurred_at
    UUID work_id FK
    TEXT subject
    TEXT from_address
    TEXT payload_text
    TEXT raw_payload_ref
  }

  ARTIFACTS {
    UUID artifact_id PK
    TIMESTAMPTZ created_at
    TEXT source
    TEXT external_id
    TEXT storage_key
    TEXT content_type
    BIGINT size_bytes
    TEXT sha256
    TEXT status
    TEXT error_message
  }

  WORK_ARTIFACTS {
    UUID work_id FK
    UUID artifact_id FK
    TEXT role
    TIMESTAMPTZ created_at
  }

  %% MVP note: an artifact links to only one work (re-link to same work is OK).

  WORK_AI_OUTPUTS {
    UUID id PK
    TIMESTAMPTZ created_at
    UUID work_id FK
    TEXT model
    TEXT type
    TEXT content
    JSONB meta
  }

  OPS_LOG {
    UUID log_id PK
    TIMESTAMPTZ created_at
    UUID work_id FK
    TEXT component
    TEXT action
    TEXT result
    TEXT message
    JSONB meta
  }

  CONFIG {
    TEXT key PK
    TEXT value
    TIMESTAMPTZ updated_at
  }
```
