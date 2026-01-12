# WorkHub Starter MVP 開発計画（詳細タスク）

このドキュメントは実装の進捗を管理するための計画表です。  
各タスクの Status を更新して運用します（Not started / In progress / Blocked / Done / Deferred）。

---

## 0. 参照ドキュメント（常に参照）
- `AGENTS.md`
- `docs/spec.md`
- `docs/api.md`
- `openapi.yaml`
- `docs/db.md`
- `docs/runbook.md`
- `docs/sequences.md`
- `docs/tech_stack.md`
- `docs/admin_ui.md`（MVP+）
- `docs/admin_ui_wireframe.md`（MVP+）

---

## 1. 進捗管理ルール
- Status は各タスク行で更新する
- Blocked の場合は Notes に理由を書く
- 完了条件（DoD）は Notes に短く記録する

---

## 2. マイルストーン
- M1: API/DB/Intake/Artifact/WorkItems が動作
- M2: 日次/週次ジョブ + 通知が動作
- M3: AI L1 保存が動作
- M4: 管理画面（MVP+）が動作

---

## 3. タスク一覧（MVP）

### P0. 初期セットアップ
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P0-1 | リポジトリ構成と環境変数方針の確定 | Done | - | `AGENTS.md`, `docs/tech_stack.md`, `docs/runbook.md` | DoD: package.json/tsconfig/.env.example 作成 |
| P0-2 | docker-compose（Postgres/MinIO）雛形 | Done | P0-1 | `AGENTS.md`, `docs/runbook.md` | DoD: `docker-compose.yml` 作成 |
| P0-3 | README起動手順（API/Jobs/DB） | Done | P0-2 | `docs/runbook.md` | DoD: Quick Start 追記 |

### P1. DBスキーマ/マイグレーション
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P1-1 | DB拡張（uuid等）と初期マイグレーション設計 | Done | P0-1 | `docs/db.md` | |
| P1-2 | tables/index/constraints 作成 | Done | P1-1 | `docs/db.md` | |
| P1-3 | seed（最小config） | Done | P1-2 | `docs/spec.md`, `docs/runbook.md` | |

### P2. API基盤
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P2-1 | Fastify初期化/共通ミドルウェア | Done | P0-1 | `docs/tech_stack.md`, `docs/api.md` | DoD: server起動/health追加 |
| P2-2 | APIキー認証 | Done | P2-1 | `docs/api.md` | DoD: `X-API-Key` 必須化 |
| P2-3 | エラーハンドリング/共通レスポンス | Done | P2-1 | `docs/api.md` | |
| P2-4 | レート制限（/intake-events, /artifacts/presign） | Done | P2-1 | `docs/spec.md`, `docs/api.md` | |
| P2-5 | ops_logユーティリティ（action/component/meta/PIIルール） | Done | P2-1 | `docs/spec.md`, `docs/api.md` | |

### P3. Artifactsフロー
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P3-1 | `POST /artifacts/presign`（UPLOADING生成） | Done | P2-2, P1-2 | `docs/api.md`, `docs/spec.md`, `docs/db.md` | |
| P3-2 | `POST /artifacts/{id}/complete`（READY） | Done | P3-1 | `docs/api.md`, `docs/spec.md` | |
| P3-3 | `GET /artifacts/{id}/download` | Done | P3-2 | `docs/api.md`, `docs/spec.md` | |
| P3-4 | `POST /work-items/{id}/artifacts` link | Done | P1-2 | `docs/api.md`, `docs/spec.md` | |
| P3-5 | GC方針（UPLOADING→FAILED/削除） | Done | P3-2 | `docs/runbook.md` | |

### P4. Intake Gateway
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P4-1 | `POST /intake-events` 入力/バリデーション | Done | P2-2, P1-2 | `docs/api.md`, `openapi.yaml` | |
| P4-2 | 冪等性（intake_events unique） | Done | P4-1 | `docs/db.md` | |
| P4-3 | Work作成/補完/summary初期値 | Done | P4-1 | `docs/spec.md`, `docs/api.md` | |
| P4-4 | 添付リンク検証（READY/source/上限） | Done | P3-4 | `docs/api.md`, `docs/spec.md` | |
| P4-5 | NEW通知/ops_log記録 | Done | P4-3 | `docs/spec.md`, `docs/sequences.md` | |

### P5. WorkItems
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P5-1 | `GET /work-items`（検索/ソート/制限） | Done | P2-2, P1-2 | `docs/api.md`, `openapi.yaml` | |
| P5-2 | `GET /work-items/{id}` 詳細 | Done | P5-1 | `docs/api.md` | |
| P5-3 | `PATCH /work-items/{id}` 遷移/必須/競合 | Done | P5-1 | `docs/api.md`, `docs/spec.md` | |

### P6. ジョブ/通知
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P6-1 | SMTP/SES Notifier 実装 | Done | P2-2 | `docs/spec.md`, `docs/runbook.md` | |
| P6-2 | 日次 overdue ジョブ | Done | P6-1, P5-1 | `docs/spec.md`, `docs/sequences.md`, `docs/runbook.md` | |
| P6-3 | 週次 digest ジョブ | Done | P6-1 | `docs/spec.md`, `docs/sequences.md`, `docs/runbook.md` | |
| P6-4 | 二重送信防止キー/ops_log | Done | P6-2 | `docs/spec.md`, `docs/sequences.md` | |

### P7. AI L1（保存のみ）
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P7-1 | AI実行ワーカー（非同期） | Done | P2-5, P4-3 | `docs/spec.md`, `docs/api.md` | |
| P7-2 | `work_ai_outputs` 保存 | Done | P7-1 | `docs/db.md` | |

### P8. テスト/検証
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P8-1 | Intake冪等性テスト | Done | P4-2 | `docs/spec.md` | |
| P8-2 | TRIAGED必須バリデーションテスト | Done | P5-3 | `docs/spec.md` | |
| P8-3 | 添付linkテスト | Done | P3-4 | `docs/spec.md` | |
| P8-4 | ジョブ通知テスト | Done | P6-2 | `docs/spec.md`, `docs/runbook.md` | |

---

## 4. 管理画面（MVP+）
| ID | Task | Status | Dependencies | References | Notes |
|---|---|---|---|---|---|
| P9-1 | Next.js App Router 基盤 | In progress | M1 | `docs/tech_stack.md`, `docs/admin_ui.md` | |
| P9-2 | Route Handlers（BFF） | In progress | P9-1 | `docs/admin_ui.md`, `docs/api.md` | |
| P9-3 | 画面（一覧/詳細/設定/ジョブ/AI/OpsLog） | In progress | P9-2 | `docs/admin_ui.md`, `docs/admin_ui_wireframe.md` | |
| P9-4 | 入力ルール/エラー表示の実装 | In progress | P9-3 | `docs/admin_ui.md` | |

---

## 5. 進捗ログ
更新日と変更点を短く残す。

```
2026-01-12: P0-1/P0-2/P0-3 完了（DoD: 初期構成/compose/README）
2026-01-12: P2-1/P2-2 完了（DoD: Fastify起動/health/APIキー認証）
2026-01-12: P1/P2/P3/P4/P6/P7 実装更新（Intake/Artifacts/Jobs/AI まで反映）
2026-01-12: P1-3/P3-5/P8 テスト雛形追加（seed/GC/テスト作成）
2026-01-12: P8-4 ジョブ通知テスト追加
2026-01-12: P9 管理画面実装着手（Next.js/BFF/画面）
```
