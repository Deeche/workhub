import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { runDailyOverdueJob, runWeeklyDigestJob } from '../../services/jobs.js';

function parseForce(body: Record<string, unknown> | undefined): boolean {
  if (!body || typeof body !== 'object') return false;
  return Boolean(body.force);
}

export async function registerJobRoutes(app: FastifyInstance): Promise<void> {
  app.post('/internal/jobs/daily-overdue', async (request, reply) => {
    try {
      const force = parseForce(request.body as Record<string, unknown> | undefined);
      const result = await runDailyOverdueJob({ force });
      return result;
    } catch (error) {
      request.log.error({ err: error }, 'daily overdue job failed');
      return reply.code(500).send(errorResponse('INTERNAL', 'daily overdue failed'));
    }
  });

  app.post('/internal/jobs/weekly-digest', async (request, reply) => {
    try {
      const force = parseForce(request.body as Record<string, unknown> | undefined);
      const result = await runWeeklyDigestJob({ force });
      return result;
    } catch (error) {
      request.log.error({ err: error }, 'weekly digest job failed');
      return reply.code(500).send(errorResponse('INTERNAL', 'weekly digest failed'));
    }
  });
}
