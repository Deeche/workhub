import { describe, it, beforeAll, afterAll, expect } from 'vitest';

const hasDb = Boolean(process.env.DATABASE_URL);

const describeIf = hasDb ? describe : describe.skip;

describeIf('intake idempotency', () => {
  let pool: any;
  let processIntake: (input: Record<string, unknown>) => Promise<any>;
  let applyMigrations: () => Promise<void>;
  let resetDatabase: () => Promise<void>;
  let seedConfig: () => Promise<void>;

  beforeAll(async () => {
    if (!hasDb) return;
    ({ pool } = await import('../src/db/pool.js'));
    ({ processIntake } = await import('../src/services/intake.js'));
    ({ applyMigrations, resetDatabase, seedConfig } = await import('./helpers/db.js'));
    await applyMigrations();
    await resetDatabase();
    await seedConfig();
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it('does not create duplicate work for same external_id', async () => {
    const base = {
      source: 'gmail',
      external_id: 'msg-1',
      conversation_key: 'gmail:thread-1',
      occurred_at: '2026-01-12T10:00:00+09:00',
      from_address: 'customer@example.com',
      subject: 'Hello',
      payload_text: 'Test message',
      customer_name: 'Customer',
    };

    const first = await processIntake(base);
    const second = await processIntake(base);

    expect(first.skipped).toBe(false);
    expect(second.skipped).toBe(true);

    const workCount = await pool.query('select count(*)::int as count from work_items');
    expect(workCount.rows[0].count).toBe(1);
  });
});
