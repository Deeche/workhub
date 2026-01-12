import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { writeOpsLog } from '../../services/opsLog.js';
import {
  createDownloadUrl,
  createPresignedArtifact,
  getArtifactById,
  isSupportedContentType,
} from '../../services/artifacts.js';
import { completeArtifact } from '../../services/artifacts.js';
import { pool } from '../../db/pool.js';

const SOURCE_SET = new Set(['gmail', 'webform', 'manual']);
const MAX_ATTACHMENTS = 20;

export async function registerArtifactRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/artifacts/presign',
    {
      config: {
        rateLimit: { max: 30, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const body = request.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
      }

      const source = String(body.source ?? '').trim();
      const contentType = String(body.content_type ?? '').trim();
      const filenameRaw = body.filename;
      const filename = String(filenameRaw ?? '').trim();

      if (!source || !contentType || filenameRaw === undefined) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'missing required fields'));
      }
      if (!SOURCE_SET.has(source)) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'invalid source'));
      }
      if (!isSupportedContentType(contentType)) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'unsupported content_type'));
      }

      try {
        const presign = await createPresignedArtifact({ source, contentType, filename });
        await writeOpsLog({
          component: 'artifacts',
          action: 'artifact_presign',
          result: 'OK',
          meta: { source, content_type: contentType, artifact_id: presign.artifact_id },
        });
        return presign;
      } catch (error) {
        await writeOpsLog({
          component: 'artifacts',
          action: 'artifact_presign',
          result: 'ERROR',
          message: error instanceof Error ? error.message : 'presign failed',
          meta: { source, content_type: contentType },
        });
        request.log.error({ err: error }, 'presign failed');
        return reply.code(500).send(errorResponse('INTERNAL', 'presign failed'));
      }
    },
  );

  app.post('/artifacts/:artifact_id/complete', async (request, reply) => {
    const { artifact_id } = request.params as { artifact_id: string };
    const body = request.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
    }
    const sizeBytes = Number(body.size_bytes);
    const sha256 = String(body.sha256 ?? '').trim();
    if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sha256 === '') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'invalid size_bytes or sha256'));
    }

    try {
      const result = await completeArtifact({ artifactId: artifact_id, sizeBytes, sha256 });
      if (!result) {
        return reply.code(404).send(errorResponse('NOT_FOUND', 'artifact not found'));
      }
      await writeOpsLog({
        component: 'artifacts',
        action: 'artifact_complete',
        result: 'OK',
        meta: { artifact_id, file_size: sizeBytes },
      });
      return result;
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
        await writeOpsLog({
          component: 'artifacts',
          action: 'artifact_complete',
          result: 'ERROR',
          message: 'artifact failed',
          meta: { artifact_id },
        });
        return reply.code(409).send(errorResponse('CONFLICT', 'artifact failed'));
      }
      await writeOpsLog({
        component: 'artifacts',
        action: 'artifact_complete',
        result: 'ERROR',
        message: error instanceof Error ? error.message : 'complete failed',
        meta: { artifact_id },
      });
      request.log.error({ err: error }, 'complete failed');
      return reply.code(500).send(errorResponse('INTERNAL', 'complete failed'));
    }
  });

  app.get('/artifacts/:artifact_id/download', async (request, reply) => {
    const { artifact_id } = request.params as { artifact_id: string };
    const artifact = await getArtifactById(artifact_id);
    if (!artifact) {
      return reply.code(404).send(errorResponse('NOT_FOUND', 'artifact not found'));
    }
    if (artifact.status !== 'READY') {
      await writeOpsLog({
        component: 'artifacts',
        action: 'artifact_download',
        result: 'ERROR',
        message: 'artifact not ready',
        meta: { artifact_id },
      });
      return reply.code(409).send(errorResponse('CONFLICT', 'artifact not ready'));
    }

    try {
      const downloadUrl = await createDownloadUrl(artifact);
      await writeOpsLog({
        component: 'artifacts',
        action: 'artifact_download',
        result: 'OK',
        meta: { artifact_id },
      });
      return { download_url: downloadUrl };
    } catch (error) {
      await writeOpsLog({
        component: 'artifacts',
        action: 'artifact_download',
        result: 'ERROR',
        message: error instanceof Error ? error.message : 'download failed',
        meta: { artifact_id },
      });
      request.log.error({ err: error }, 'download failed');
      return reply.code(500).send(errorResponse('INTERNAL', 'download failed'));
    }
  });

  app.get('/work-items/:work_id/artifacts', async (request, reply) => {
    const { work_id } = request.params as { work_id: string };
    const workResult = await pool.query('select 1 from work_items where work_id = $1', [work_id]);
    if (workResult.rowCount === 0) {
      return reply.code(404).send(errorResponse('NOT_FOUND', 'work not found'));
    }

    const listResult = await pool.query(
      `select a.*, wa.role
       from work_artifacts wa
       join artifacts a on wa.artifact_id = a.artifact_id
       where wa.work_id = $1
       order by wa.created_at desc`,
      [work_id],
    );

    return { items: listResult.rows, total: listResult.rowCount };
  });

  app.post('/work-items/:work_id/artifacts', async (request, reply) => {
    const { work_id } = request.params as { work_id: string };
    const body = request.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
    }
    const artifactId = String(body.artifact_id ?? '').trim();
    const role = String(body.role ?? 'evidence').trim() || 'evidence';
    if (!artifactId) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'artifact_id is required'));
    }

    const workResult = await pool.query('select source_channel from work_items where work_id = $1', [work_id]);
    if (workResult.rowCount === 0) {
      return reply.code(404).send(errorResponse('NOT_FOUND', 'work not found'));
    }
    const workSource = workResult.rows[0].source_channel;

    const artifact = await getArtifactById(artifactId);
    if (!artifact) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'artifact not found'));
    }
    if (artifact.status !== 'READY') {
      return reply.code(409).send(errorResponse('CONFLICT', 'artifact not ready'));
    }

    const linkedResult = await pool.query('select work_id from work_artifacts where artifact_id = $1', [artifactId]);
    if (linkedResult.rowCount > 0) {
      const linkedWork = linkedResult.rows[0].work_id;
      if (linkedWork !== work_id) {
        return reply.code(409).send(errorResponse('CONFLICT', 'artifact linked to another work'));
      }
      return { ok: true };
    }

    const countResult = await pool.query('select count(*)::int as count from work_artifacts where work_id = $1', [
      work_id,
    ]);
    const currentCount = countResult.rows[0]?.count ?? 0;
    if (currentCount + 1 > MAX_ATTACHMENTS) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'attachments exceed limit'));
    }

    await pool.query('insert into work_artifacts (work_id, artifact_id, role) values ($1, $2, $3)', [
      work_id,
      artifactId,
      role,
    ]);

    const mismatch = artifact.source !== workSource;
    await writeOpsLog({
      component: 'artifacts',
      action: 'artifact_link',
      result: 'OK',
      workId: work_id,
      message: mismatch ? 'source mismatch' : '',
      meta: { artifact_id: artifactId, source: artifact.source },
    });

    return { ok: true };
  });
}
