import { pool } from '../db/pool.js';

const ALLOWED_META_KEYS = new Set([
  'request_id',
  'source',
  'work_id',
  'artifact_id',
  'external_id',
  'conversation_key',
  'file_size',
  'content_type',
  'job_date',
  'forced',
  'duration_ms',
  'error_code',
  'count',
  'actor_hash',
  'actor_domain',
  'diff_keys',
]);

export type OpsResult = 'OK' | 'ERROR' | 'SKIP';
export type OpsComponent =
  | 'connector_gmail'
  | 'connector_webform'
  | 'connector_manual'
  | 'intake_gateway'
  | 'work_items'
  | 'artifacts'
  | 'orchestrator'
  | 'notifier'
  | 'ai_worker'
  | 'admin_ui';

export type OpsAction =
  | 'intake'
  | 'work_create'
  | 'work_update'
  | 'artifact_presign'
  | 'artifact_complete'
  | 'artifact_link'
  | 'artifact_download'
  | 'artifact_gc'
  | 'notify_new'
  | 'notify_overdue'
  | 'notify_weekly'
  | 'ai_run'
  | 'job_daily_overdue'
  | 'job_weekly_digest'
  | 'config_update';

export interface OpsLogInput {
  component: OpsComponent;
  action: OpsAction;
  result: OpsResult;
  message?: string;
  workId?: string | null;
  meta?: Record<string, unknown>;
}

function sanitizeMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!meta) return {};
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (ALLOWED_META_KEYS.has(key)) {
      filtered[key] = value;
    }
  }
  return filtered;
}

export async function writeOpsLog(input: OpsLogInput): Promise<void> {
  const meta = sanitizeMeta(input.meta);
  await pool.query(
    `insert into ops_log (work_id, component, action, result, message, meta)
     values ($1, $2, $3, $4, $5, $6)`,
    [input.workId ?? null, input.component, input.action, input.result, input.message ?? '', meta],
  );
}
