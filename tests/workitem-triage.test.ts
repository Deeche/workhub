import { describe, it, beforeAll, afterAll, expect } from 'vitest';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeIf = hasDb ? describe : describe.skip;

const API_KEY = 'test-key';

describeIf('work item triage validation', () => {
  let pool: any;
  let buildServer: (apiKey: string) => any;
  let applyMigrations: () => Promise<void>;
  let resetDatabase: () => Promise<void>;
  let seedConfig: () => Promise<void>;

  beforeAll(async () => {
    if (!hasDb) return;
    ({ pool } = await import('../src/db/pool.js'));
    ({ buildServer } = await import('../src/app/server.js'));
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

  it('rejects TRIAGED without due_at', async () => {
    const workResult = await pool.query(
      `insert into work_items (source_channel, conversation_key, customer_name, summary, status, owner)
       values ('manual', 'manual:1', 'Customer', 'Summary', 'NEW', '')
       returning work_id`,
    );
    const workId = workResult.rows[0].work_id;

    const app = buildServer(API_KEY);
    const response = await app.inject({
      method: 'PATCH',
      url: `/work-items/${workId}`,
      headers: { 'x-api-key': API_KEY },
      payload: {
        status: 'TRIAGED',
        owner: 'owner@example.com',
        next_action: 'Follow up',
      },
    });

    await app.close();

    expect(response.statusCode).toBe(400);
  });
});
