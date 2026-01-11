# WorkHub Starter Runbook（運用手順 / v0.1）

> **目的**：WorkHub Starter を1顧客=1環境で運用するための手順、監視、トラブルシュート、保守の型をまとめる。

---

## 0. 役割（最小）
- 顧客（業務側）
  - トリアージ担当（NEWを毎日見る）
  - 業務オーナー（期限超過のエスカレーション先）
- あなた（WorkHub運用側）
  - 環境構築、コネクタ設定、監視、改善

---

## 1. 環境（顧客別分離）
1顧客につき以下を持つ。

- Postgres（DB）
- Object Storage（bucket）
- Secrets（APIキー、Gmail OAuth、AI APIキー等）
- Cron/Jobs（orchestrator/connector polling）

**メリット**：データ混在がなく説明・削除が簡単  
**注意**：環境数が増えるので IaC（Terraform等）やテンプレ化が重要

---

## 2. 必須設定（Config）
DB `config` のキーを設定する（例）。

- timezone（例：Asia/Tokyo）
- business_hours（例：09:00-18:00）
- triage_owner（例：ops@company.com）
- default_sla_hours（例：24）
- stale_warning_days（例：3）
- stale_escalation_days（例：7）
- notify_overdue_to（例：owner@company.com）
- weekly_digest_day（例：Mon）
- ai_enabled（true/false）
- auto_send_enabled（**false固定**）

---

## 3. 初期セットアップ手順（Gmail + Webフォーム）

### 3.1 DB準備
1) Postgresを用意（managed推奨）
2) migration/DDLを適用
3) `config` を投入

### 3.2 Object Storage準備
1) bucket作成（顧客専用）
2) アクセスキー/署名URL用設定
3) キー規約（例：`artifacts/{work_id}/{artifact_id}/...`）を統一

### 3.3 APIサーバ
1) 環境変数をセット
2) `GET /health/db` が200を返すことを確認
3) `X-API-Key` を発行し、クライアント（コネクタ）へ配布

### 3.4 Gmail Connector（ポーリング）
1) Gmail OAuth を設定
2) 取り込み対象ラベル（例：WORKHUB_INTAKE）を作る（推奨）
3) ポーリング間隔を設定（例：1〜5分）
4) `POST /intake-events` がSKIP/OKで動くことを確認
5) 添付があればストレージに保存→artifactsに紐付くことを確認

### 3.5 Webフォーム（Webhook）
1) Webhook URL を顧客フォームに設定（あなたのフォームなら自前）
2) （推奨）HMAC署名や共有シークレットで認証
3) submission_id を external_id として intake に渡す

---

## 4. オペレーション（毎日/毎週/毎月）

### 4.1 毎日（日次）
- 顧客：NEWをトリアージ（owner/due/next_actionを入れてTRIAGEDへ）
- Orchestrator：期限超過を検知しエスカレーション通知

### 4.2 毎週（週次）
- Orchestrator：週次ダイジェスト（滞留/完了/KPI簡易）
- 顧客：滞留の棚卸し（WAITINGが溜まっていないか）

### 4.3 毎月（月次）
- 棚卸し＆改善（Guardrail）
  - 権限/共有/入口増殖/通知の健全性
  - 例外増加・二重登録・SLA悪化の確認

---

## 5. 監視（Observability）
### 5.1 監視対象（最低限）
- `ops_log` の ERROR 件数（connector/intake/orchestrator/ai）
- コネクタの最終成功時刻（last_seen）
- overdue件数（増え続けるなら運用が詰まり）
- artifact の UPLOADING が一定時間残る（孤児/失敗）

### 5.2 アラート条件例
- 10分以上 connector 成功がない（Gmailポーリング停止）
- 期限超過通知ジョブが24h動いていない
- ops_log ERROR が連続N回（例：5回）

---

## 6. トラブルシュート（よくある）
### 6.1 Gmailが取り込めない
- OAuth期限切れ/権限不足
- ラベル条件が誤り
- Gmail API レート制限

対処：
- ops_log の connector_gmail を確認
- token refresh を確認
- ポーリング間隔を一時的に伸ばす

### 6.2 二重登録が起きる
- external_id が正しくない（messageIdではなくthreadIdを入れている等）
- unique制約が効いていない

対処：
- intake_events の (source, external_id) を確認
- Connectorが送る external_id を必ず “イベント一意” にする

### 6.3 添付が紐づかない
- storage_key が空
- artifact complete が呼ばれていない

対処：
- artifacts.status を確認（UPLOADINGのままか）
- ストレージにファイルが存在するか

### 6.4 期限超過通知が飛ばない
- due_at が入っていない
- timezone/cronの設定ミス
- jobが落ちている

対処：
- overdueクエリを直接実行して件数を確認
- ops_log の orchestrator を確認

---

## 7. バックアップ/復旧
### 7.1 バックアップ
- Postgres：毎日スナップショット（managedの自動バックアップ推奨）
- Object Storage：バージョニング or ライフサイクル設定（必要に応じて）

### 7.2 復旧
- まずDBを復旧 → SSOTが戻る
- artifacts が欠けた場合は storage_key を辿って再取り込み（可能なら）

---

## 8. セキュリティ（最低限）
- APIキーの定期ローテーション
- Gmail OAuth/Secretsは環境変数・Secret Managerで管理
- 添付へのアクセスは署名URL（期限付き）を推奨
- auto_send_enabled は常に false（Starter）

---

## 9. 環境変数（例）
実装に合わせて調整。

- DATABASE_URL
- API_KEY
- STORAGE_ENDPOINT / STORAGE_BUCKET / STORAGE_ACCESS_KEY / STORAGE_SECRET_KEY
- GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET / GMAIL_REFRESH_TOKEN
- AI_API_KEY（任意）
- CRON_ENABLED（true/false）

---

## 10. 変更管理（運用で死なないため）
- 変更は必ず「テスト→本番」
- ルール/閾値は config で変える（コード変更を減らす）
- 重大変更（通知先変更、SLA変更）は顧客合意

