import { describe, it, beforeAll, afterAll, beforeEach, expect, vi } from 'vitest';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeIf = hasDb ? describe : describe.skip;

vi.mock('../src/services/notifier.js', () => ({
  sendNotification: vi.fn().mockResolvedValue(undefined),
  parseEmailList: (value: string) =>
    value
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  getNotifierProvider: () => 'SMTP',
}));

describeIf('job notifications', () => {
  let pool: any;
  let applyMigrations: () => Promise<void>;
  let resetDatabase: () => Promise<void>;
  let seedConfig: () => Promise<void>;
  let runDailyOverdueJob: (input?: { force?: boolean }) => Promise<any>;
  let runWeeklyDigestJob: (input?: { force?: boolean }) => Promise<any>;
  let sendNotification: any;

  beforeAll(async () => {
    if (!hasDb) return;
    ({ pool } = await import('../src/db/pool.js'));
    ({ applyMigrations, resetDatabase, seedConfig } = await import('./helpers/db.js'));
    ({ runDailyOverdueJob, runWeeklyDigestJob } = await import('../src/services/jobs.js'));
    ({ sendNotification } = await import('../src/services/notifier.js'));
    await applyMigrations();
  });

  beforeEach(async () => {
    if (!hasDb) return;
    await resetDatabase();
    await seedConfig();
    if (sendNotification?.mockClear) {
      sendNotification.mockClear();
    }
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it('runs daily overdue job and logs notification', async () => {
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await pool.query(
      `insert into work_items (source_channel, conversation_key, customer_name, summary, status, owner, due_at)
       values ('manual', 'manual:overdue', 'Customer', 'Overdue item', 'TRIAGED', 'owner@example.com', $1)`,
      [past.toISOString()],
    );

    const result = await runDailyOverdueJob({ force: true });
    expect(result.result).toBe('OK');
    expect(sendNotification).toHaveBeenCalledTimes(1);

    const jobLog = await pool.query(
      `select count(*)::int as count from ops_log where action = 'job_daily_overdue' and result = 'OK'`,
    );
    const notifyLog = await pool.query(
      `select count(*)::int as count from ops_log where action = 'notify_overdue' and result = 'OK'`,
    );

    expect(jobLog.rows[0].count).toBe(1);
    expect(notifyLog.rows[0].count).toBe(1);
  });

  it('runs weekly digest job and logs notification', async () => {
    await pool.query(
      `insert into work_items (source_channel, conversation_key, customer_name, summary, status, owner)
       values ('manual', 'manual:done', 'Customer', 'Done item', 'DONE', 'owner@example.com')`,
    );

    const result = await runWeeklyDigestJob({ force: true });
    expect(result.result).toBe('OK');
    expect(sendNotification).toHaveBeenCalledTimes(1);

    const jobLog = await pool.query(
      `select count(*)::int as count from ops_log where action = 'job_weekly_digest' and result = 'OK'`,
    );
    const notifyLog = await pool.query(
      `select count(*)::int as count from ops_log where action = 'notify_weekly' and result = 'OK'`,
    );

    expect(jobLog.rows[0].count).toBe(1);
    expect(notifyLog.rows[0].count).toBe(1);
  });
});
