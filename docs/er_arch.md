```mermaid
flowchart TB
  %% =========================================================
  %% WorkHub Starter - Overall Architecture (Customer-Isolated)
  %% =========================================================
  %% - SSOT: Postgres (work_items etc.) = operational truth ("now")
  %% - Evidence: Object Storage = binaries (images/attachments)
  %% - Lakehouse: optional analytics only (append/export)
  %% - AI: L1 draft-only, NO auto-send in Starter
  %% =========================================================

  %% ---------- External Sources (Event Plane) ----------
  subgraph External["External Sources (Event Plane)"]
    Gmail["Gmail Inbox"]
    WebForm["Webフォーム (Submit)"]
  end

  %% ---------- Customer Environment (Isolated Deployment) ----------
  subgraph Env["Customer Environment (Isolated Deployment)"]
    direction TB

    %% Connectors
    subgraph Connectors["Connectors"]
      GmailConn["Gmail Connector\n(polling)"]
      FormConn["Webform Connector\n(webhook receiver)"]
    end

    %% Control Plane
    subgraph Control["Control Plane (Work Orchestration)"]
      API["WorkHub API Server\n- Intake Gateway\n- Work API\n- Artifact API\n- Config API\n- OpsLog API"]
      Orchestrator["Orchestrator Jobs\n- daily overdue\n- weekly digest\n- (optional) triage reminder"]
      AIWorker["AI Worker (L1)\n- summary\n- reply draft\n- next actions\n(save only)"]
      Notifier["Notifier\n(internal email)"]
    end

    %% SSOT (OLTP)
    subgraph SSOT["SSOT (Postgres / OLTP)"]
      WorkItems[(work_items)]
      IntakeEvents[(intake_events)]
      ArtifactsMeta[(artifacts)]
      WorkArtifacts[(work_artifacts)]
      AiOutputs[(work_ai_outputs)]
      OpsLog[(ops_log)]
      Config[(config)]
    end

    %% Evidence Plane
    subgraph Evidence["Evidence Plane (Object Storage)"]
      Storage[(Object Storage\nimages/attachments/raw/derived)]
    end

    %% Operator UI (optional)
    subgraph UI["Operator UI (optional)"]
      WebUI["Admin UI\n- Triage (NEW)\n- List\n- Detail"]
      ManualIntake["Manual Intake Form\n(phone/DM memo etc.)"]
    end
  end

  %% ---------- Optional Analytics ----------
  subgraph Analytics["Optional: Lakehouse/Warehouse (Analytics Only)"]
    Lake["Lakehouse / BI / Reporting\n(append/export)"]
  end

  %% ---------- Event Flow ----------
  Gmail -->|"email message"| GmailConn
  WebForm -->|"submission"| FormConn

  GmailConn -->|"IntakeEvent JSON"| API
  FormConn -->|"IntakeEvent JSON"| API
  ManualIntake -->|"IntakeEvent JSON (source=manual)"| API

  %% ---------- Human-in-the-loop ----------
  WebUI <-->|"REST"| API

  %% ---------- Intake Gateway writes SSOT ----------
  API -->|"create/link Work"| WorkItems
  API -->|"append-only"| IntakeEvents
  API -->|"create meta"| ArtifactsMeta
  API -->|"link"| WorkArtifacts
  API -->|"write log"| OpsLog
  API -->|"read/write"| Config

  %% ---------- Evidence handling ----------
  GmailConn -->|"presign request"| API
  FormConn -->|"presign request"| API
  API -->|"presign (signed URL)"| Storage
  GmailConn -->|"upload via signed URL"| Storage
  FormConn -->|"upload via signed URL"| Storage
  ArtifactsMeta -->|"storage_key points to"| Storage

  %% ---------- Orchestrator ----------
  Orchestrator -->|"query status/due"| WorkItems
  Orchestrator -->|"read thresholds"| Config
  Orchestrator -->|"write log"| OpsLog
  Orchestrator -->|"send internal notice"| Notifier

  %% ---------- AI Worker (L1 drafts only) ----------
  AIWorker -->|"read context"| WorkItems
  AIWorker -->|"read latest events"| IntakeEvents
  AIWorker -->|"save drafts"| AiOutputs
  AIWorker -->|"write log"| OpsLog

  %% Starter Guardrail: NO auto-send by AI
  AIWorker -.->|"NO auto-send (Starter)"| Notifier

  %% ---------- Analytics export (optional) ----------
  IntakeEvents -.->|"export (append)"| Lake
  OpsLog -.->|"export (append)"| Lake
  WorkItems -.->|"snapshot (optional)"| Lake
```
