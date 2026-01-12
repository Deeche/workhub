import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { runAiForWork, AiError } from '../../services/ai.js';

export async function registerAiRoutes(app: FastifyInstance): Promise<void> {
  app.post('/internal/ai/run', async (request, reply) => {
    const body = request.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
    }
    const workId = String(body.work_id ?? '').trim();
    if (!workId) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'work_id is required'));
    }
    const types = Array.isArray(body.types) ? body.types.map((value) => String(value)) : undefined;

    try {
      const result = await runAiForWork({ workId, types });
      return result;
    } catch (error) {
      if (error instanceof AiError) {
        const code = error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'INVALID_ARGUMENT';
        return reply.code(error.status).send(errorResponse(code, error.message));
      }
      request.log.error({ err: error }, 'ai run failed');
      return reply.code(500).send(errorResponse('INTERNAL', 'ai run failed'));
    }
  });
}
