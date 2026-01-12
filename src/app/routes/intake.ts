import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { processIntake, IntakeError } from '../../services/intake.js';
import { applyIntakeSideEffects } from '../../services/intakeSideEffects.js';
import { writeOpsLog } from '../../services/opsLog.js';

export async function registerIntakeRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/intake-events',
    {
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const body = request.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
      }

      try {
        const intakeResult = await processIntake(body as any);
        await applyIntakeSideEffects({
          intake: intakeResult,
          source: String(body.source ?? ''),
          externalId: String(body.external_id ?? ''),
          conversationKey: String(body.conversation_key ?? ''),
        });

        return {
          result: 'OK',
          work_id: intakeResult.workId,
          created: intakeResult.newWork,
          skipped: intakeResult.skipped,
        };
      } catch (error) {
        if (error instanceof IntakeError) {
          await writeOpsLog({
            component: 'intake_gateway',
            action: 'intake',
            result: 'ERROR',
            message: error.message,
            meta: {
              source: String(body.source ?? ''),
              external_id: String(body.external_id ?? ''),
              conversation_key: String(body.conversation_key ?? ''),
            },
          });
          return reply
            .code(error.status)
            .send(errorResponse(error.code, error.message, error.details ?? {}));
        }
        await writeOpsLog({
          component: 'intake_gateway',
          action: 'intake',
          result: 'ERROR',
          message: error instanceof Error ? error.message : 'intake failed',
          meta: {
            source: String(body.source ?? ''),
            external_id: String(body.external_id ?? ''),
            conversation_key: String(body.conversation_key ?? ''),
          },
        });
        request.log.error({ err: error }, 'intake failed');
        return reply.code(500).send(errorResponse('INTERNAL', 'intake failed'));
      }
    },
  );
}
