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

- **運用形態**：MVPは Docker Compose で単一ホスト運用（1顧客=1環境）
- **配置**：API/Jobs/Connector を同一ホストで運用（管理画面はMVP+で追加）
- Postgres（DB）
- Object Storage（bucket）
- Secrets（APIキー、Gmail OAuth、AI APIキー等）
- Cron/Jobs（orchestrator/connector polling）

**メリット**：データ混在がなく説明・削除が簡単  
**注意**：環境数が増えるので IaC（Terraform等）やテンプレ化が重要

---

## 2. 必須設定（Config）
DB `config` のキーを設定する（必須/任意）。

**必須**
- timezone（`Asia/Tokyo` 固定）
- business_hours（例：09:00-18:00）
- default_sla_hours（例：24）
- triage_owner（例：ops@company.com, lead@company.com）
- notify_overdue_to（例：owner@company.com, manager@company.com）
- weekly_digest_day（例：Mon）

**任意（MVPのデフォルト）**
- ai_enabled（true/false, default: false）
- auto_send_enabled（**false固定**）
- stale_warning_days（default: 0）
- stale_escalation_days（default: 0）

**共通ルール**
- `triage_owner` / `notify_overdue_to` はカンマ区切り（空白トリム、大小文字同一扱いで重複排除）
- 簡易メールバリデーションに通ること（無効があれば設定エラー）
- `business_hours` は夜間跨ぎ非対応（開始<終了）

---

## 3. 初期セットアップ手順（Gmail + Webフォーム）

### 3.1 DB準備
1) Postgresを用意（managed推奨）
2) migration/DDLを適用
3) `config` を投入

### 3.2 Object Storage準備
1) bucket作成（顧客専用）
2) アクセスキー/署名URL用設定
3) キー規約（例：`artifacts/{artifact_id}/{filename}`）を統一
4) UPLOADING が 24時間以上のものは FAILED にして削除候補（GC）
   - 既定は DBのみ更新、ストレージ削除は `STORAGE_DELETE_ON_GC=true` の場合のみ実行
   - ジョブは毎日 03:30 JST に実行

### 3.3 APIサーバ
1) 環境変数をセット
2) `GET /health/db` が200を返すことを確認
3) `X-API-Key` を発行し、クライアント（コネクタ）へ配布
4) DBセッション timezone を `Asia/Tokyo` に固定
5) `config` の必須キーを投入（未設定の場合は起動エラーにする）
6) APIキーは単一で運用（環境変数で設定、ローテ時は更新→再起動）

### 3.4 Gmail Connector（ポーリング）
1) Gmail OAuth を設定
2) 取り込み対象ラベル（例：WORKHUB_INTAKE）を作る（推奨）
3) ポーリング間隔を設定（例：1〜5分）
4) `POST /intake-events` がSKIP/OKで動くことを確認
5) 添付があれば `/artifacts/presign → upload → complete → intake` で紐付くことを確認
6) エラー時の再試行ポリシー
   - 5xx/timeout: 指数バックオフ+ジッタ（2s→4s→8s→16s→最大30s、最大5回）
   - 429: `Retry-After` 優先
   - 400: リトライしない
   - 401: 停止してアラート
   - 409: SKIP扱い
   - 最大滞留は24hで打ち切り

### 3.5 Webフォーム（Webhook）
1) Webhook URL を顧客フォームに設定（あなたのフォームなら自前）
2) `X-API-Key` で認証
3) submission_id を external_id として intake に渡す
4) エラー時の再試行ポリシー
   - 5xx/timeout: 指数バックオフ+ジッタ（2s→4s→8s→16s→最大30s、最大5回）
   - 429: `Retry-After` 優先
   - 400: リトライしない
   - 401: 停止してアラート
   - 409: SKIP扱い
   - 最大滞留は24hで打ち切り

### 3.6 Notifier（SMTP標準 / SESオプション）
1) `NOTIFIER_PROVIDER` を設定（`SMTP` または `SES`）
2) `NOTIFY_FROM` を設定
3) 宛先は To のみ（CC/BCC はMVP対象外）

---

## 4. オペレーション（毎日/毎週/毎月）

### 4.1 毎日（日次）
- 顧客：NEWをトリアージ（owner/due/next_actionを入れてTRIAGEDへ）
- Orchestrator：期限超過を検知しエスカレーション通知（`business_hours` 開始時刻に送信）
  - business_hours外のジョブ実行は SKIP（次回開始時刻に送信）

### 4.2 毎週（週次）
- Orchestrator：週次ダイジェスト（滞留/完了/KPI簡易、送信先は `notify_overdue_to`。`weekly_digest_day` の `business_hours` 開始時刻に送信）
- 顧客：滞留の棚卸し（WAITINGが溜まっていないか）

**週次ダイジェスト内容（固定）**
- ステータス別件数サマリ（NEW/TRIAGED/IN_PROGRESS/WAITING/DONE）
- overdue 上位N件（N=20）
- DONEの直近7日分 上位N件（N=20）
- stale_warning_days 超過の上位N件（N=20、stale_warning_days=0 の場合は含めない）

### 4.3 毎月（月次）
- 棚卸し＆改善（Guardrail）
  - 権限/共有/入口増殖/通知の健全性
  - 例外増加・二重登録・SLA悪化の確認

---

## 5. 監視（Observability）
### 5.0 監視設計の前提
- **MVPは単一ホスト + Docker Compose** を前提に、まずは「死活」「ジョブ実行」「ERROR増加」を確実に検知する
- **アプリログ（stdout）と `ops_log` を分けて運用**する（ログ=障害調査、ops_log=業務イベント）
- 監視は **JST基準** で判断する（ジョブ/期限超過の基準と一致させる）

### 5.1 監視対象（最低限）
- APIの死活（`GET /health`）
- DB接続の死活（`GET /health/db`）
- `ops_log` の ERROR 件数（connector/intake/orchestrator/ai）
- コネクタの最終成功時刻（last_seen）
- overdue件数（増え続けるなら運用が詰まり）
- artifact の UPLOADING が一定時間残る（孤児/失敗）
- `ops_log` は 90日保持（MVP運用）

### 5.2 アラート条件例
- 10分以上 connector 成功がない（Gmailポーリング停止）
- `GET /health` が連続で失敗（API停止）
- `GET /health/db` が連続で失敗（DB接続異常）
- 期限超過通知ジョブが24h動いていない
- `artifact_gc` が48h動いていない
- ops_log ERROR が 1日で 10件以上

### 5.2.1 アラート通知先/方法
- 送信先: `OPS_ALERT_TO`（環境変数、カンマ区切り、lower+trim）
- 方法: `NOTIFIER_PROVIDER` に従う（SMTP/SES）
- 件名: `[WorkHub][ALERT][CRIT|WARN]`
- CRIT: 即時（connector停止/ジョブ未実行24h）
- WARN: 日次集計（ops_log ERROR >=10/日）

### 5.2.2 監視用SQL（例）
```
-- ops_log ERROR の集計（直近24h）
select component, action, count(*) as errors
from ops_log
where result = 'ERROR'
  and created_at >= now() - interval '24 hours'
group by component, action
order by errors desc;

-- 日次/週次ジョブの最終成功
select max(created_at) as last_daily_overdue_ok
from ops_log
where action = 'job_daily_overdue' and result = 'OK';

select max(created_at) as last_weekly_digest_ok
from ops_log
where action = 'job_weekly_digest' and result = 'OK';

-- GCの最終成功
select max(created_at) as last_artifact_gc_ok
from ops_log
where action = 'artifact_gc' and result = 'OK';

-- UPLOADINGが残っている件数（24h超）
select count(*) as stale_uploading
from artifacts
where status = 'UPLOADING'
  and created_at < now() - interval '24 hours';
```

### 5.3 SLO目安（運用基準）
- intake → Work作成: 1分以内
- AI L1: intake後 5分以内
- 日次ジョブ: JST 9:00までに完了
- 週次ダイジェスト: 設定曜日の `business_hours` 開始時刻までに完了

### 5.4 データ保持/削除
- `ops_log` は 90日保持（既定）
- `work_items/intake_events/artifacts` は原則保持
- 削除依頼時のみ手動削除（DB削除 + ストレージ削除をセットで実施）

### 5.5 ログ集約（推奨）
- **ログ形式**：API/Jobs/ConnectorはJSONログ（stdout）を前提
- **最低要件**：検索可能 / 14〜30日保持 / `work_id`・`component`・`action` で追えること
- **推奨構成（単一ホスト）**：
  - 方式A: Docker logging driver → CloudWatch Logs（AWS運用時）
  - 方式B: Promtail → Grafana Loki（オンプレ/小規模）
- **注意**：`ops_log` は業務イベントの追跡用であり、アプリログの代替ではない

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
- Postgres：毎日スナップショット（7日保持、managedの自動バックアップ推奨）
- Object Storage：バージョニング or ライフサイクル設定（必要に応じて）
- 添付は **DBがSSOT** だが、復旧時間短縮のためストレージ側も保持する

### 7.2 バックアップ実行例（単一ホスト）
```
# Postgres（ローカル/Compose想定）
pg_dump -Fc -h localhost -U workhub -d workhub > /backups/workhub_$(date +%F).dump

# 直近7日だけ残す例
find /backups -name 'workhub_*.dump' -type f -mtime +7 -delete
```

### 7.3 復旧
- まずDBを復旧 → SSOTが戻る
- artifacts が欠けた場合は storage_key を辿って再取り込み（可能なら）

### 7.4 バックアップ検証
- 月1回は **実際に復元できるか** を検証する（別環境でリストア）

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
- NOTIFIER_PROVIDER=SMTP|SES
- NOTIFY_FROM
- NOTIFY_REPLY_TO（任意）
- SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_SECURE（SMTP利用時）
- AWS_REGION / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY（SES利用時）
- SES_CONFIGURATION_SET（任意）
- OPS_ALERT_TO
- STORAGE_DELETE_ON_GC（true/false）

---

## 10. 変更管理（運用で死なないため）
- 変更は必ず「テスト→本番」
- ルール/閾値は config で変える（コード変更を減らす）
- 重大変更（通知先変更、SLA変更）は顧客合意
