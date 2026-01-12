import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { processIntake, IntakeError } from '../../services/intake.js';
import { applyIntakeSideEffects } from '../../services/intakeSideEffects.js';

export async function registerWebhookRoutes(app: FastifyInstance): Promise<void> {
  app.post('/webhooks/webform', async (request, reply) => {
    const body = request.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
    }

    const submissionId = String(body.submission_id ?? '').trim();
    const submittedAt = String(body.submitted_at ?? '').trim();
    if (!submissionId || !submittedAt) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'submission_id and submitted_at required'));
    }

    const email = String(body.email ?? body.from_address ?? '').trim();
    const name = String(body.name ?? body.customer_name ?? '').trim();
    const subject = String(body.subject ?? 'Webform submission').trim();
    const message = String(body.message ?? body.payload_text ?? '').trim();

    const attachments = Array.isArray(body.attachments)
      ? body.attachments.map((item) => ({ artifact_id: (item as any)?.artifact_id, role: (item as any)?.role }))
      : [];

    try {
      const intakeResult = await processIntake({
        source: 'webform',
        external_id: submissionId,
        conversation_key: `webform:${submissionId}`,
        occurred_at: submittedAt,
        from_address: email,
        subject,
        payload_text: message,
        customer_name: name,
        source_ref: `webform://submission/${submissionId}`,
        attachments,
      });

      await applyIntakeSideEffects({
        intake: intakeResult,
        source: 'webform',
        externalId: submissionId,
        conversationKey: `webform:${submissionId}`,
      });

      return { ok: true };
    } catch (error) {
      if (error instanceof IntakeError) {
        return reply
          .code(error.status)
          .send(errorResponse(error.code, error.message, error.details ?? {}));
      }
      request.log.error({ err: error }, 'webform intake failed');
      return reply.code(500).send(errorResponse('INTERNAL', 'webform intake failed'));
    }
  });
}
