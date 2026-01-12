import { describe, it, beforeAll, afterAll, expect } from 'vitest';

const hasDb = Boolean(process.env.DATABASE_URL);
const describeIf = hasDb ? describe : describe.skip;

const API_KEY = 'test-key';

describeIf('artifact link', () => {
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

  it('links READY artifact to a work item', async () => {
    const workResult = await pool.query(
      `insert into work_items (source_channel, conversation_key, customer_name, summary, status, owner)
       values ('manual', 'manual:1', 'Customer', 'Summary', 'NEW', '')
       returning work_id`,
    );
    const workId = workResult.rows[0].work_id;

    const artifactResult = await pool.query(
      `insert into artifacts (source, storage_key, content_type, status)
       values ('manual', 'artifacts/test/file.txt', 'text/plain', 'READY')
       returning artifact_id`,
    );
    const artifactId = artifactResult.rows[0].artifact_id;

    const app = buildServer(API_KEY);
    const response = await app.inject({
      method: 'POST',
      url: `/work-items/${workId}/artifacts`,
      headers: { 'x-api-key': API_KEY },
      payload: { artifact_id: artifactId, role: 'evidence' },
    });

    await app.close();

    expect(response.statusCode).toBe(200);
    const linkResult = await pool.query('select count(*)::int as count from work_artifacts');
    expect(linkResult.rows[0].count).toBe(1);
  });
});
