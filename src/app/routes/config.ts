import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { getConfigMap, upsertConfig, validateConfig } from '../../services/config.js';
import { writeOpsLog } from '../../services/opsLog.js';
import { sha256Hex } from '../../utils/hash.js';

export async function registerConfigRoutes(app: FastifyInstance): Promise<void> {
  app.get('/config', async () => {
    const map = await getConfigMap();
    const items = Object.entries(map).map(([key, value]) => ({ key, value }));
    return { items };
  });

  app.put('/config', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body !== 'object') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
    }

    const input: Record<string, string> = {};
    for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
      if (typeof value !== 'string') {
        return reply.code(400).send(
          errorResponse('INVALID_ARGUMENT', 'config values must be strings', {
            fields: [{ field: key, message: 'must be string' }],
          }),
        );
      }
      input[key] = value;
    }

    const existing = await getConfigMap();
    const validation = validateConfig(input, existing);
    if (!validation.ok) {
      return reply.code(400).send(
        errorResponse('INVALID_ARGUMENT', 'invalid config', {
          fields: validation.errors,
        }),
      );
    }

    await upsertConfig(validation.normalized);

    const actorRaw = request.headers['x-admin-user'];
    const actor = typeof actorRaw === 'string' && actorRaw.trim() !== '' ? actorRaw.trim().toLowerCase() : 'admin';
    const actorHash = sha256Hex(actor);
    const actorDomain = actor.includes('@') ? actor.split('@')[1] : 'unknown';

    await writeOpsLog({
      component: 'admin_ui',
      action: 'config_update',
      result: 'OK',
      meta: {
        actor_hash: actorHash,
        actor_domain: actorDomain,
        diff_keys: Object.keys(input),
      },
    });

    const items = Object.entries(validation.normalized).map(([key, value]) => ({ key, value }));
    return { items };
  });
}
