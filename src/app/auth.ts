import type { FastifyInstance } from 'fastify';

const UNAUTHORIZED = {
  error: {
    code: 'UNAUTHORIZED',
    message: 'invalid api key',
    details: {},
  },
} as const;

export function registerApiKeyAuth(app: FastifyInstance, apiKey: string): void {
  app.addHook('onRequest', async (request, reply) => {
    if (request.url === '/health' || request.url === '/health/db') {
      return;
    }
    const key = request.headers['x-api-key'];
    if (typeof key !== 'string' || key !== apiKey) {
      return reply.code(401).send(UNAUTHORIZED);
    }
  });
}
