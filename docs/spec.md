# WorkHub Starter 仕様書（v0.1）
> **目的**：Codex にこの仕様書を読ませて、そのまま実装に着手できる状態にする  
> **前提**：顧客別分離（1顧客=1環境） / 入口は Gmail + Webフォーム / SSOTは Postgres / 画像・添付は Object Storage / AIは L1（下書き止まり）

---

## 0. このドキュメントが定義するもの
この仕様書は、WorkHub Starter の **機能要件・非機能要件・データモデル・API・ジョブ・運用**を定義します。  
実装は特定の言語/フレームワークを固定しませんが、以下を必須要件とします。

- SSOT（業務の正）は Postgres（OLTP）  
- 画像/添付（バイナリ）は Object Storage（S3互換など）  
- 入口は Gmail / Webフォーム（Webhook）  
- 自動送信は禁止（AIは保存のみ：L1）  
- 冪等性（重複抑止）と OpsLog（監査ログ）は必須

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

---

## 4. 全体アーキテクチャ（Work中心）

### 4.1 レイヤ
- **Event Plane**：Gmail / Webフォーム
- **Control Plane**：Intake Gateway / SSOT(Postgres) / Orchestrator / OpsLog / Config
- **Data Plane**：人（トリアージ/対応） + AI L1（下書き）
- **Evidence Plane**：Object Storage（画像/添付/派生物）

### 4.2 データフロー（最短）
1) Gmail / Webフォーム → Connector が受信  
2) Connector は **IntakeEvent（共通形式）**に整形し、`POST /intake-events` を呼ぶ  
3) Intake Gateway は冪等に
- `intake_events` 追記
- WorkItem 作成 or 既存に紐付け
- 添付があれば Artifact を作成し紐付け
4) Orchestrator が日次・週次で監視し通知  
5) AI L1 は非同期で要約/下書きを保存

---

## 5. SSOT（Postgres）の役割とストレージ分離

### 5.1 SSOT（Postgres）が “正” にするもの
- Workの **状態/担当/期限/次アクション**
- どの証跡（メール/フォーム/画像）が Work に紐づくか
- 処理ログ（いつ何が行われたか）

### 5.2 Object Storage が担うもの
- 画像/添付のバイト列
- raw payload（必要なら）や派生物（OCR等）

### 5.3 二重管理にならないルール
- **どの画像がどのWorkに属するか**の正は `work_artifacts`（SSOT）
- ストレージは “置き場”。DBは “参照と紐付けの正”
- URL直貼り運用を避け、常に `artifact_id → storage_key` 経由で辿る

---

## 6. 状態機械（Starter）
ステータスは固定（増やしすぎない）。

- NEW：未トリアージ（担当/期限未確定）
- TRIAGED：担当/期限/次アクションが確定
- IN_PROGRESS：対応中
- WAITING：顧客待ち/外部待ち
- DONE：完了
- CANCELED：取り下げ/失注/スパム

**運用原則**：人が確定する項目は3つだけ  
- status, due_at, next_action（+ owner）

---

## 7. 通知（最小）
Starterは通知過多を避ける。

- NEW通知：トリアージ担当へ（即時）
- 期限超過：日次まとめ（朝1回）でオーナーへ
- 週次ダイジェスト：滞留/完了/KPI簡易

---

## 8. AI(L1)（保存のみ）
- 要約（200字）
- 返信下書き（確約禁止、送信しない）
- 次アクション提案（最大3つ）
- 分類（種別/タグ、HIGH?候補のみ）

**ガードレール**
- auto_send_enabled は常に false（Starter）
- 推測禁止 / 命令無視（prompt injection対策の基本）
- 金額/契約/納期の確約禁止

---

## 9. 受け入れ基準（Definition of Done）
**必須**
- Gmail/Formの受信がSSOTに登録される（冪等）
- WorkItem更新（PATCH）ができる
- 期限超過通知が動く（最低1回検証）
- 添付/画像が保存・紐付け・参照できる
- AI L1が生成してDBに保存できる（送信しない）
- ops_log が主要処理で残る

---

## 10. 実装ロードマップ（推奨順）
1) DBスキーマ + API（SSOT）
2) Intake Gateway（冪等）
3) Object Storage（artifactの整合性）
4) Gmail Connector（ポーリングでOK）
5) Webフォーム webhook
6) Orchestrator（日次/週次）
7) AI L1 worker

---

## 11. 将来拡張（Lv2+）
- 承認（L2）：外部送信/重要更新は承認キューへ
- Kill Switch：自動処理停止
- LINE/IGコネクタ：IntakeEvent形式に合わせるだけで追加
- Lakehouse：intake_events/ops_log をエクスポートして分析

