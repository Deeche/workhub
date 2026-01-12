import type { FastifyInstance } from 'fastify';
import { dbPing } from '../../db/pool.js';

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async () => ({ ok: true }));

  app.get('/health/db', async (_request, reply) => {
    try {
      await dbPing();
      return { ok: true };
    } catch (error) {
      app.log.error({ error }, 'db health check failed');
      reply.code(500);
      return { ok: false };
    }
  });
}
