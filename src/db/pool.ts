import { Pool } from 'pg';
import { env } from '../config/env.js';

export const pool = new Pool({
  connectionString: env.databaseUrl,
  options: '-c TimeZone=Asia/Tokyo',
});

export async function dbPing(): Promise<void> {
  await pool.query('select 1');
}
