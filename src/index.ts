import { env } from './config/env.js';
import { buildServer } from './app/server.js';
import { pool } from './db/pool.js';
import { getConfigMap, validateConfig } from './services/config.js';

const app = buildServer(env.apiKey);

const configMap = await getConfigMap();
const validation = validateConfig({}, configMap);
if (!validation.ok) {
  const message = validation.errors.map((entry) => `${entry.field}:${entry.message}`).join(', ');
  throw new Error(`config invalid: ${message}`);
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({
  port: env.port,
  host: '0.0.0.0',
});
