import { readFile } from 'node:fs/promises';
import { pool } from '../../src/db/pool.js';
import { upsertConfig } from '../../src/services/config.js';

export async function applyMigrations(): Promise<void> {
  const sql = await readFile(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8');
  const client = await pool.connect();
  const lockId = 9283401;
  try {
    await client.query('select pg_advisory_lock($1)', [lockId]);
    await client.query(sql);
  } finally {
    await client.query('select pg_advisory_unlock($1)', [lockId]);
    client.release();
  }
}

export async function resetDatabase(): Promise<void> {
  await pool.query(
    `truncate table work_artifacts, intake_events, work_ai_outputs, ops_log, artifacts, work_items, config restart identity cascade`,
  );
}

export async function seedConfig(): Promise<void> {
  await upsertConfig({
    timezone: 'Asia/Tokyo',
    business_hours: '09:00-18:00',
    default_sla_hours: '24',
    triage_owner: 'ops@example.com',
    notify_overdue_to: 'ops@example.com',
    weekly_digest_day: 'Mon',
    ai_enabled: 'false',
    auto_send_enabled: 'false',
    stale_warning_days: '0',
    stale_escalation_days: '0',
  });
}
