# AGENTS.md — WorkHub Starter（Codex開発ガイド）

> このファイルは **Codex（自動実装エージェント）** が、WorkHub Starter を安全かつ一貫した方針で開発するためのルール・手順・制約をまとめたものです。  
> 迷ったらこのファイルの **MUST / MUST NOT** を優先してください。

---

## 0. プロジェクト概要

**WorkHub Starter（Lv1）** は「Work（タスク）中心」に問い合わせ・作業を **SSOT（Single Source of Truth）** に集約し、漏れ/滞留を減らすための運用OSです。

- **提供形態**：顧客別分離（1顧客=1環境）
- **入口（MVP）**：Gmail / Webフォーム
- **SSOT**：Postgres（OLTP）
- **添付/画像**：Object Storage（S3互換など） ※DBにはバイナリを入れない
- **AI**：L1（要約/下書き/次アクション）※**保存のみ**、自動送信禁止
- **オーケストレーション**：状態機械 + スケジューラ + ルール（Config駆動）

---

## 1. Source of Truth（参照すべき仕様）

Codexは最初に以下を読み、実装と整合させること。

- `docs/spec.md`：仕様（スコープ/概念/非ゴール）
- `docs/api.md`：API詳細（リクエスト/レスポンス/バリデーション）
- `openapi.yaml`：OpenAPI定義（Swagger/生成の基準）
- `docs/db.md`：DB/制約/冪等性
- `docs/runbook.md`：運用・監視・トラブルシュート
- `docs/er_arch.md`：全体アーキ図（Mermaid）
- `docs/er_db.md`：DB ER図（Mermaid）
- `docs/sequences.md`：シーケンス図（Gmail取り込み/画像/期限超過）

> **MUST**：実装が仕様に合わない場合は、勝手に仕様を変えず「どこが違うか」を明示し、必要なら仕様書側も更新する。  
> **MUST**：`openapi.yaml` と実装のズレは最小化する（後で破綻するため）。

---

## 2. 非交渉（Hard Constraints）

### 2.1 MUST NOT（絶対にやらない）
- **顧客への自動送信**（メール返信/DM返信/外部通知）
- **契約・金額・納期確約**を自動で作って送る
- DBに画像/添付の **バイナリ本体** を保存（BLOB保存）
- 冪等性をアプリの if 文だけに依存（**DB制約を必ず使う**）

### 2.2 MUST（必ず守る）
- **冪等性（重複抑止）**  
  - `intake_events(source, external_id)` UNIQUE  
  - `work_items(source_channel, conversation_key)` UNIQUE
- **OpsLog（監査ログ）**  
  - 主要処理（取り込み/Work作成/Work更新/通知/AI/添付）は必ず `ops_log` に記録
- **AIは保存のみ**  
  - `work_ai_outputs` に保存し、外部送信はしない
- **Gmailはthread単位で会話キー**  
  - `conversation_key = "gmail:<threadId>"`

---

## 3. MVP Definition of Done（受け入れ基準）

MVP（Starterの最小完成）に必要な要件：

1) `POST /intake-events` が冪等に動作する（重複取り込みでWorkが増えない）  
2) WorkItemが `NEW` で作成され、`PATCH /work-items/{id}` で更新できる  
3) 期限超過（overdue）通知ジョブが日次で動く（最低1回動作確認）  
4) 添付/画像が保存され、SSOT（artifacts + work_artifacts）で参照できる  
5) AI L1 が summary / reply_draft / next_action を生成して保存できる（送信しない）  
6) `ops_log` が重要操作で残る（OK/ERROR/SKIP）

---

## 4. 推奨リポジトリ構造（最小で拡張可能）

以下は推奨。必須ではないが、拡張性と作業分担が良い。

```
/
├─ docs/
│  ├─ spec.md
│  ├─ api.md
│  ├─ db.md
│  ├─ runbook.md
│  ├─ er_arch.md
│  ├─ er_db.md
│  └─ sequences.md
├─ openapi.yaml
├─ src/
│  ├─ app/                # HTTP server / routing
│  ├─ db/                 # schema, migrations, queries
│  ├─ services/
│  │  ├─ intake/          # Intake Gateway core (idempotent)
│  │  ├─ workitems/       # WorkItem read/write
│  │  ├─ artifacts/       # presign/complete/link
│  │  ├─ opslog/          # log helper
│  │  ├─ notify/          # internal notify (email)
│  │  └─ ai/              # AI L1 (draft-only)
│  ├─ jobs/               # orchestrator cron jobs
│  └─ connectors/
│     ├─ gmail/           # polling connector (optional separate process)
│     └─ webform/         # webhook receiver mapping
├─ tests/
└─ docker-compose.yml     # Postgres + (optional) MinIO
```

> **MUST**：ConnectorとAPIを分離しても良いが、`POST /intake-events` を必ず経由させる（SSOTへの書き込みを一箇所に集める）。

---

## 5. 実装方針（技術選定は柔軟）

### 5.1 言語/フレームワーク（推奨）
- Node.js / TypeScript で実装するのが早い（推奨）
- HTTP：Fastify / Express / NestJS いずれでも可
- DB：Postgres + migration（Prisma / Drizzle / Knex / Flyway等）
- Storage：S3互換（MinIO でローカル検証可）
- Cron：node-cron / bullmq / system cron など

> **MUST**：どの技術を選んでも `openapi.yaml` と `docs/db.md` の制約を満たすこと。

### 5.2 MVP固定スタック
MVP開始時点で固定する推奨構成。
- Runtime：Node.js 20 LTS + TypeScript
- API：Fastify
- OpenAPI/型：openapi-typescript
- DB：PostgreSQL 15 + Drizzle ORM + drizzle-kit migrations
- Storage：AWS SDK v3（S3互換、ローカルはMinIO）
- Scheduler：node-cron
- Mail：nodemailer（SMTP）+ SESはAWS SDKで拡張
- Test：Vitest + supertest/undici
- Integration：docker-compose（Postgres + MinIO）
- Tooling：ESLint + Prettier + Docker
- 管理画面：Next.js（App Router + Route Handlers）

---

## 6. 重要ユースケース（実装優先度）

### 6.1 Intake Gateway（最優先）
- `POST /intake-events` は必ず **以下の順**で実装すること：
  1. `intake_events` の UNIQUE で重複検出（SKIP扱い）
  2. `work_items` を `(source_channel, conversation_key)` で upsert（なければ作る）
  3. `intake_events.work_id` を埋める
  4. 添付があれば `artifacts` と `work_artifacts` 作成
  5. ops_log に OK/ERROR/SKIP を残す
  6. 新規Workのときだけ NEW通知

> **MUST**：Gmailは `conversation_key` を threadId にする（メール1通ごとにWorkを分割しない）。

### 6.2 Artifact（画像/添付）の整合性
- DBとストレージはトランザクションが跨げないため、**DB先行（presign → upload → complete）** を推奨
- `artifacts.status = UPLOADING/READY/FAILED` を活用し孤児を減らす

### 6.3 Orchestrator（日次/週次）
- 日次：期限超過（overdue）検出 → 通知（内部向け）
- 週次：ダイジェスト
- **二重通知防止**：同日に同じ通知を送らない（ops_log.metaに日付キー等）

### 6.4 AI（L1）
- 入力：WorkItem + 最新IntakeEvent（必要なら）
- 出力：`work_ai_outputs` に保存
- **MUST NOT**：Notifierへ送らない（自動送信禁止）

---

## 7. セキュリティ / プライバシー

- Secrets はコードに埋めない（環境変数 or Secret Manager）
- 添付アクセスは署名URL（期限付き）を推奨
- APIキーはローテ可能な設計にする（runbookに手順を追記）

---

## 8. テスト方針（最低限）

### 8.1 ユニットテスト（MUST）
- Intake Gateway の冪等性  
  - 同じ `(source, external_id)` を2回投げても Work が増えない
- TRIAGEDへの遷移バリデーション  
  - owner/due_at/next_actionが無いと 400
- Artifact link  
  - work_artifacts に紐付けられる

### 8.2 結合テスト（推奨）
- Postgres + MinIO（docker-compose）で
  - presign → upload → complete → link の流れ確認
  - overdue job が通知を生成する

---

## 9. ローカル実行（推奨）

> 実装に合わせてREADMEに具体コマンドを記載すること。

推奨：
- `docker compose up -d` で Postgres + MinIO
- `npm run dev`（API）
- `npm run jobs`（cron）※同一プロセスでも可

---

## 10. コミット / PR ルール（簡易）

- 1コミット=1目的（例：Intake Gateway MVP、Artifact presign、Overdue job）
- 変更のたびに `openapi.yaml` と実装の整合を確認
- 大きな仕様変更が必要なら `docs/` も同PRで更新する

---

## 11. Codex向け「作業の進め方」

Codexは以下の手順で作業すること：

1) `docs/spec.md` と `openapi.yaml` を読んでスコープ確認  
2) DB migration を作成（`docs/db.md` のDDLベース）  
3) `/intake-events` を最初に実装（冪等 + ops_log）  
4) `/work-items` の GET/PATCH を実装  
5) Artifact（presign/complete/link）を実装  
6) Orchestrator（日次/週次）を実装（通知の二重防止）  
7) AI L1 worker を実装（保存のみ）

---

## 12. よくある落とし穴（回避）

- **Workの分割単位を間違える**：Gmailは messageIdではなく threadIdでまとめる  
- **通知過多**：Starterは期限超過中心。NEW通知も必要最小限  
- **二重送信/二重登録**：DB unique + ops_logによる日次キーで防ぐ  
- **添付が孤児化**：DB先行アップロードを採用し、UPLOADING監視/GCを用意する  
- **AIが勝手に送る**：送信機能自体を作らない（MUST NOT）

---

## 13. 追記：初期Configキー（最低限）

Starterの最低限キー：

- `timezone`
- `business_hours`
- `triage_owner`
- `default_sla_hours`
- `stale_warning_days`
- `stale_escalation_days`
- `notify_overdue_to`
- `weekly_digest_day`
- `ai_enabled`
- `auto_send_enabled`（**必ず false**）

---

以上。
