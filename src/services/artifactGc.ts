import { pool } from '../db/pool.js';
import { writeOpsLog } from './opsLog.js';
import { deleteStorageObject } from './storage.js';

const GC_THRESHOLD_HOURS = 24;

function shouldDeleteStorage(): boolean {
  return (process.env.STORAGE_DELETE_ON_GC ?? 'false').toLowerCase() === 'true';
}

export async function runArtifactGc(): Promise<{ result: 'OK' | 'SKIP'; count: number }> {
  const staleResult = await pool.query(
    `select artifact_id, storage_key
     from artifacts
     where status = 'UPLOADING'
       and created_at < now() - ($1 || ' hours')::interval`,
    [String(GC_THRESHOLD_HOURS)],
  );

  if (staleResult.rowCount === 0) {
    await writeOpsLog({
      component: 'artifacts',
      action: 'artifact_gc',
      result: 'SKIP',
      message: 'no stale artifacts',
      meta: { count: 0 },
    });
    return { result: 'SKIP', count: 0 };
  }

  const ids = staleResult.rows.map((row) => row.artifact_id);
  await pool.query(
    `update artifacts
     set status = 'FAILED', error_message = 'GC: upload expired'
     where artifact_id = any($1::uuid[]) and status = 'UPLOADING'`,
    [ids],
  );

  if (shouldDeleteStorage()) {
    for (const row of staleResult.rows) {
      try {
        await deleteStorageObject(row.storage_key);
      } catch (error) {
        await writeOpsLog({
          component: 'artifacts',
          action: 'artifact_gc',
          result: 'ERROR',
          message: error instanceof Error ? error.message : 'storage delete failed',
          meta: { artifact_id: row.artifact_id },
        });
      }
    }
  }

  await writeOpsLog({
    component: 'artifacts',
    action: 'artifact_gc',
    result: 'OK',
    meta: { count: staleResult.rowCount },
  });

  return { result: 'OK', count: staleResult.rowCount };
}
