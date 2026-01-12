# WorkHub Starter 仕様書（v0.1）
> **目的**：Codex にこの仕様書を読ませて、そのまま実装に着手できる状態にする  
> **前提**：顧客別分離（1顧客=1環境） / 入口は Gmail + Webフォーム / SSOTは Postgres / 画像・添付は Object Storage / AIは L1（下書き止まり）

---

## 0. このドキュメントが定義するもの
この仕様書は、WorkHub Starter の **機能要件・非機能要件・データモデル・API・ジョブ・運用**を定義します。  
実装は特定の言語/フレームワークを固定しませんが、以下を必須要件とします。

- SSOT（業務の正）は Postgres（OLTP）  
- 画像/添付（バイナリ）は Object Storage（S3互換など）  
- 入口は Gmail / Webフォーム（Webhook） 将来的にLINE, SNSのDMなど様々な入り口を想定しておく。
- `manual` は内部運用/バックフィル用途での取り込みに使う（MVPでコネクタは提供しない）
- 自動送信は禁止（AIは保存のみ：L1）  
- 冪等性（重複抑止）と OpsLog（監査ログ）は必須

### 0.1 時刻の扱い
- 入力は ISO 8601 +09:00 を基本とする（`Z` も受け付け、サーバ側でJSTに換算して判定/通知する）
- DBセッションとジョブスケジューラは `Asia/Tokyo` で運用する（`current_date` 等はJST基準）
- `config.timezone` は将来拡張のため残すが、Starterでは `Asia/Tokyo` 固定

### 0.2 デプロイ / 運用形態
- MVPは Docker Compose で単一ホスト運用（1顧客=1環境）
- API/Jobs/Connector を同一ホストに配置し、管理画面はMVP+で追加

---

## 1. 背景と狙い（Why）
既存ツール（Gmail/フォーム/CRM）があっても運用が回らない原因は「タスクの現在地が見えない」ことです。

WorkHub Starter は、次を短期（2〜4週）で実現するための “運用OS（最小）” です。

- どこから来ても **Work（タスク）として登録される（見落としゼロ）**
- Work は必ず **状態 / 担当 / 期限**を持つ（滞留が減る）
- 入口・運用ルール・通知・ログがテンプレ化され、再現性がある

---

## 2. ゴール / 非ゴール

### 2.1 ゴール（Starterでやること）
1) Gmail / Webフォームからの問い合わせを **WorkItem（タスク）としてSSOTに登録**  
2) 状態機械により、最低限 `NEW → TRIAGED → IN_PROGRESS/WAITING → DONE/CANCELED` が成立  
3) 最小通知（内部向け）
- NEW通知（トリアージ担当）
- 期限超過通知（エスカレーション先）
- 週次ダイジェスト（滞留/完了の一覧）
4) 画像/添付を扱える（DBは参照、バイナリはストレージ）  
5) AI(L1)：要約/返信下書き/次アクション提案を保存（送信はしない）

### 2.2 非ゴール（Starterではやらない）
- 顧客への自動送信（メール返信/DM返信）
- 契約/金額/納期確約の自動生成・送信
- 汎用BPMN級のワークフローエンジン（後述の将来拡張）
- LINE/Instagram/X等のDM完全統合
- Lakehouse / BI の本格導入（ただし将来分析のための “追記ログ” は残す）

---

## 3. 主要概念（必ずこの用語で統一）
- **WorkItem**：タスクの仕事カード（SSOTの中心）
- **IntakeEvent**：入口から来た受信イベント（メール1通/フォーム1件）
- **Intake Gateway**：IntakeEventを冪等に受け、WorkItemを作成/紐付けする共通入口
- **Artifact**：画像/添付のメタデータ（本体はObject Storage）
- **OpsLog**：自動処理の監査ログ（追記型）
- **Config**：運用をコード変更なしで変える設定（通知先/SLA/営業時間など）
- **Admin UI**：内部運用向け管理画面（Work更新/設定/ジョブ/AI/ログ）

---

## 4. 全体アーキテクチャ（Work中心）

### 4.1 レイヤ
- **Event Plane**：Gmail / Webフォーム
- **Control Plane**：Intake Gateway / SSOT(Postgres) / Orchestrator / OpsLog / Config
- **Data Plane**：人（トリアージ/対応） + AI L1（下書き）
- **Evidence Plane**：Object Storage（画像/添付/派生物）

### 4.2 データフロー（最短）
1) Gmail / Webフォーム → Connector が受信  
2) 添付がある場合は `/artifacts/presign → upload → complete` を先に実行する  
3) Connector は **IntakeEvent（共通形式）**に整形し、`POST /intake-events` を呼ぶ（添付は `artifact_id` を渡す）  
   - `customer_name` が未指定/空の場合は `from_address` を補完値として扱う（両方空なら 400）
   - `source_ref` があれば `work_items.source_ref` に保存する（初回intake時）
   - `subject` または `payload_text` のどちらか必須（両方空なら 400）
   - `payload_text` はHTML→プレーン変換、空白圧縮、trimを行う
4) Intake Gateway は冪等に
- `intake_events` 追記
- WorkItem 作成 or 既存に紐付け
  - 既存Workに `customer_name` / `source_ref` がある場合は上書きしない（空のときのみ補完）
- `summary` / `next_action` は追加Intakeでは更新しない
- 添付があれば `work_artifacts` で紐付け（`artifacts` は事前作成済み）
- `due_at` が空の場合は `default_sla_hours` で自動補完
  - `summary` の初期値は `subject` 優先（空なら `payload_text` 先頭200字）
5) Orchestrator が日次・週次で監視し通知  
6) AI L1 は intake 直後に非同期で要約/下書きを保存

---

## 5. SSOT（Postgres）の役割とストレージ分離

### 5.1 SSOT（Postgres）が “正” にするもの
- Workの **状態/担当/期限/次アクション**
- どの証跡（メール/フォーム/画像）が Work に紐づくか
- 処理ログ（いつ何が行われたか）

### 5.2 Object Storage が担うもの
- 画像/添付のバイト列
- raw payload（必要なら）や派生物（OCR等）
  - 添付は **DB先行（presign → upload → complete）** で登録する
  - `artifact_id` は `READY` のみ `work_artifacts` に紐付け可能
  - `filename` は正規化（`/` と制御文字除去、120文字上限、空は `file.bin`）
  - `/artifacts/{artifact_id}/complete` は `size_bytes/sha256` を保存するのみ（整合チェックはMVP+）

### 5.3 二重管理にならないルール
- **どの画像がどのWorkに属するか**の正は `work_artifacts`（SSOT）
- ストレージは “置き場”。DBは “参照と紐付けの正”
- URL直貼り運用を避け、常に `artifact_id → storage_key` 経由で辿る
- `/intake-events` では `artifact.source` が `source` と一致すること

---

## 6. 状態機械（Starter）
ステータスは固定（増やしすぎない）。

- NEW：未トリアージ（担当/期限未確定）
- TRIAGED：担当/期限/次アクションが確定
- IN_PROGRESS：対応中
- WAITING：顧客待ち/外部待ち
- DONE：完了
- CANCELED：取り下げ/失注/スパム

**遷移ルール（MVP）**
- `NEW → TRIAGED`
- `TRIAGED → IN_PROGRESS | WAITING | DONE | CANCELED`
- `IN_PROGRESS ↔ WAITING`
- `DONE/CANCELED` は終端（MVPでは再オープン不可）

**運用原則**：人が必ず入力する項目は3つだけ  
- status, due_at, next_action（+ owner）
- summary は任意（手動編集可）

### 6.1 SLA / Stale（MVPの扱い）
- `default_sla_hours`：Intake時に `due_at` が空の場合、`occurred_at + SLA` を自動設定
- `stale_warning_days`：`status in (TRIAGED, IN_PROGRESS, WAITING)` で `updated_at` が閾値超過なら警告（週次ダイジェストに掲載）
- `stale_escalation_days`：MVPでは未使用（将来拡張）
  - `stale_warning_days` が未設定/0の場合は週次ダイジェストに掲載しない

### 6.2 入力制約（MVP）
- テキスト上限（超過は切り詰めて保存し、`ops_log` に WARN を残す）
  - `subject`: 200
  - `payload_text`: 4000
  - `summary`: 500
  - `next_action`: 500
  - `closed_reason`: 200
  - `customer_name`: 120
- `owner` は空OK、指定時は簡易メールバリデーション必須
- `/artifacts/presign` の `content_type` は `image/*`, `application/pdf`, `text/plain`, `text/csv` のみ
- `attachments` は `artifact_id` 重複を排除し、合計 20件を超える場合は 400（`/intake-events` / `POST /work-items/{work_id}/artifacts` 共通）
- メールアドレスは lower+trim で正規化して保存（`owner` / `triage_owner` / `notify_overdue_to`）
- `due_at` は `TRIAGED/IN_PROGRESS/WAITING` で必須（`PATCH` での `null` は 400）
- `DONE/CANCELED` は `due_at` を保持（null化しない）
- `q` は2文字以上、`offset` は最大 10,000（超過は 400）

### 6.3 Config 必須キー
MVPでは以下を必須とし、未設定なら起動エラーとする。
- `timezone`（`Asia/Tokyo` 固定）
- `business_hours`
- `default_sla_hours`
- `triage_owner`
- `notify_overdue_to`
- `weekly_digest_day`

任意（MVPのデフォルト）:
- `ai_enabled=false`
- `auto_send_enabled=false`
- `stale_warning_days=0`
- `stale_escalation_days=0`

---

## 7. 通知（最小）
Starterは通知過多を避ける。

- NEW通知：トリアージ担当へ（即時）
- 期限超過：日次まとめ（朝1回）で `notify_overdue_to` へ
- 週次ダイジェスト：滞留/完了/KPI簡易（送信先は `notify_overdue_to`）
- 通知は SMTP を標準とし、SES は拡張オプションとする
- 通知先は `triage_owner` / `notify_overdue_to`（カンマ区切り、空白トリム、大小文字同一扱いで重複排除）
- `triage_owner` / `notify_overdue_to` は簡易メールバリデーションに通ること（無効が1件でもあれば 400）
  - 例: `[^@\\s]+@[^@\\s]+\\.[^@\\s]+`
- 送信は To のみ（CC/BCC はMVP対象外）
- 期限超過・週次ダイジェストの送信タイミングは `business_hours` の開始時刻（JST）を基準とする
- 週次ダイジェストは `weekly_digest_day` の `business_hours` 開始時刻（JST）
  - business_hours外にジョブが動いた場合は SKIP し、次回開始時刻に送信
  - NEW通知は即時送信する
- 件名は `[WorkHub] {type}`（type: NEW/OVERDUE/WEEKLY_DIGEST）
- 本文はプレーンテキスト固定、時刻表記は `YYYY-MM-DD HH:mm`（JST）

**週次ダイジェスト内容（固定）**
- ステータス別件数サマリ（NEW/TRIAGED/IN_PROGRESS/WAITING/DONE）
- overdue 上位N件（N=20）
- DONEの直近7日分 上位N件（N=20）
- stale_warning_days 超過の上位N件（N=20）

**期限超過通知（固定）**
- overdue 上位N件（N=20）

### 7.1 raw_payload_ref（MVPの扱い）
- `raw_payload_ref` は将来の生データ保存用の予約枠
- MVPでは空で運用し、外部保存は行わない

### 7.2 artifacts.external_id（MVPの扱い）
- 外部システムの添付ID（例：Gmail attachmentId）の予約枠
- MVPでは空で運用する

---

## 8. AI(L1)（保存のみ）
- 要約（200字）
- 返信下書き（確約禁止、送信しない）
- 次アクション提案（最大3つ）
- 分類（種別/タグ、HIGH?候補のみ）
  - `priority_hint` はMVPでは空（AI導入時に利用）
- handoff_note（将来の引き継ぎメモ用、MVPでは未使用）

**ガードレール**
- auto_send_enabled は常に false（Starter）
- 推測禁止 / 命令無視（prompt injection対策の基本）
- 金額/契約/納期の確約禁止
- `ai_enabled=false` の場合、AIジョブは SKIP し `ops_log` に記録する
- モデル/プロンプトはコードに固定（変更はデプロイで反映）

---

## 9. 管理画面（MVP+）
MVP+では運用の可視化と更新を目的に管理画面を提供する。
詳細な画面要件は `docs/admin_ui.md` を参照。

**追加要件（MVP+）**
- 認証は内部運用前提（APIキーはサーバ側注入、ブラウザ保存はしない）
- 手動Intakeを提供（`source=manual` で `POST /intake-events` を利用）
- 添付の閲覧/ダウンロードは署名URL経由（専用APIで取得）
- 競合編集は `expected_updated_at` を送って検知し、不一致は 409

**機能（必須）**
- Work一覧/検索/フィルタ（status/owner/overdue/q）
- Work詳細（IntakeEvents/Artifacts/AI出力/OpsLog）
- Work更新（status/owner/due_at/next_action/summary/closed_reason）
- 添付アップロード（presign → upload → complete → link）
- Config編集（`PUT /config`）
- ジョブ実行（`daily_overdue` / `weekly_digest` の手動実行）
- AI再実行（対象Workの再生成、保存のみ）
- OpsLog閲覧（component/result/期間）

**ルール**
- 認証は `X-API-Key`（内部運用を前提）
- AI再実行は `ai_enabled=true` のときのみ実行（falseなら SKIP）
- ジョブ実行は通常はスケジュール条件に従うが、強制実行も可能（ops_log に forced を記録）

---

## 10. 非機能/運用ルール（MVPで固定）
- APIは versioned パスを使わない（`/v1` なし）。破壊的変更は `openapi.yaml` の `info.version` 更新とリリースメモで告知
- 検索仕様
  - `q` は大小文字無視の部分一致（`customer_name/summary/next_action`）
  - `owner` は大小文字無視の完全一致
- レート制限（APIキー単位）
  - `/intake-events`: 60 req/min
  - `/artifacts/presign`: 30 req/min
  - 超過時は 429 + `Retry-After`
- 添付の制約（MVP）
  - 1ファイル最大 25MB
  - 1 Work あたり最大 20件
- Work更新の競合検知
  - `PATCH /work-items/{work_id}` は `expected_updated_at` を任意で受け付ける
  - 不一致時は 409（再取得して再編集）
- ジョブ排他/二重送信防止
  - DB advisory lock + 日付キーで実行を1回に制御
  - 失敗は `ops_log=ERROR` で記録し、管理画面から再実行可能
- データ保持
  - `ops_log` は 90日保持
  - `work_items/intake_events/artifacts` は原則保持（削除要請時のみ手動削除）
- OpsLog の `component` / `action` 最小セット
  - component: `connector_gmail`, `connector_webform`, `connector_manual`, `intake_gateway`, `work_items`, `artifacts`, `orchestrator`, `notifier`, `ai_worker`, `admin_ui`
  - action: `intake`, `work_create`, `work_update`, `artifact_presign`, `artifact_complete`, `artifact_link`, `artifact_download`, `notify_new`, `notify_overdue`, `notify_weekly`, `ai_run`, `job_daily_overdue`, `job_weekly_digest`, `config_update`
- SLO目安（運用基準）
  - intake → Work作成: 1分以内
  - AI L1: intake後 5分以内
  - 日次ジョブ: JST 9:00までに完了
  - 週次ダイジェスト: 設定曜日の `business_hours` 開始時刻までに完了
- エラーコード体系（共通）
  - `INVALID_ARGUMENT`(400), `CONFLICT`(409), `NOT_FOUND`(404), `UNAUTHORIZED`(401), `RATE_LIMITED`(429), `INTERNAL`(500)
  - `error.details` の標準キー: `fields`, `resource`, `reason`, `expected_updated_at`, `actual_updated_at`, `retry_after_seconds`, `limit`, `window_seconds`
- OpsLog meta と PII
  - 本文/件名/メール本文は保存しない（`len` と `sha256` のみ保存）
  - メールは `lower+trim` 後に `sha256` で `hash` を作成し、`hash` または `domain` のみ保存
  - `meta` は `request_id/source/work_id/artifact_id/external_id/conversation_key/file_size/content_type/job_date/forced/duration_ms/error_code/count/actor_hash/actor_domain/diff_keys` に限定
  - `job_date`: `YYYY-MM-DD`（JSTの日付）
  - `error_code`: `SMTP_ERROR` / `SES_ERROR` / `DB_ERROR` / `NETWORK_ERROR` / `UNKNOWN`
- コネクタのリトライ
  - 5xx/timeout: 指数バックオフ+ジッタ（2s→4s→8s→16s→最大30s、最大5回）
  - 429: `Retry-After` 優先
  - 400: リトライしない
  - 401: 停止してアラート
  - 409: SKIP扱い
  - 最大滞留は24hで打ち切り
- アラート通知（運用）
  - 送信先: `OPS_ALERT_TO`（環境変数、カンマ区切り、lower+trim）
  - 方法: `NOTIFIER_PROVIDER` に従う（SMTP/SES）
  - 件名: `[WorkHub][ALERT][CRIT|WARN]`
  - CRIT: 即時（connector停止/ジョブ未実行24h）
  - WARN: 日次集計（ops_log ERROR >=10/日）

---

## 11. 受け入れ基準（Definition of Done）
**必須**
- Gmail/Formの受信がSSOTに登録される（冪等）
- WorkItem更新（PATCH）ができる
- 期限超過通知が動く（最低1回検証）
- 添付/画像が保存・紐付け・参照できる
- AI L1が生成してDBに保存できる（送信しない）
- ops_log が主要処理で残る

---

## 11. 実装ロードマップ（推奨順）
1) DBスキーマ + API（SSOT）
2) Intake Gateway（冪等）
3) Object Storage（artifactの整合性）
4) Gmail Connector（ポーリングでOK）
5) Webフォーム webhook
6) Orchestrator（日次/週次）
7) AI L1 worker

---

## 12. 将来拡張（Lv2+）
- 承認（L2）：外部送信/重要更新は承認キューへ
- Kill Switch：自動処理停止
- LINE/IGコネクタ：IntakeEvent形式に合わせるだけで追加
- Lakehouse：intake_events/ops_log をエクスポートして分析
