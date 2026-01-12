import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
  const sqlPath = path.resolve(__dirname, '../../migrations/0001_init.sql');
  const sql = await readFile(sqlPath, 'utf-8');
  await pool.query(sql);
  console.log('migrations applied');
}

main()
  .catch((error) => {
    console.error('migration failed', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
