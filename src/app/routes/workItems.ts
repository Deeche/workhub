import type { FastifyInstance } from 'fastify';
import { pool } from '../../db/pool.js';
import { errorResponse } from '../errors.js';
import { isValidEmail, normalizeEmail, truncate } from '../../utils/validation.js';
import { writeOpsLog } from '../../services/opsLog.js';

const STATUSES = ['NEW', 'TRIAGED', 'IN_PROGRESS', 'WAITING', 'DONE', 'CANCELED'] as const;
const STATUS_SET = new Set(STATUSES);

function parseLimit(value: unknown, defaultValue: number, max: number): number {
  if (value === undefined) return defaultValue;
  const parsed = Number.parseInt(String(value), 10);
  if (Number.isNaN(parsed) || parsed <= 0) return defaultValue;
  return Math.min(parsed, max);
}

function parseOffset(value: unknown): number {
  if (value === undefined) return 0;
  const parsed = Number.parseInt(String(value), 10);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return parsed;
}

export async function registerWorkItemRoutes(app: FastifyInstance): Promise<void> {
  app.get('/work-items', async (request, reply) => {
    const { status, owner, overdue, q, order_by, order, limit, offset } = request.query as Record<
      string,
      string
    >;

    if (q && q.length < 2) {
      return reply.code(400).send(
        errorResponse('INVALID_ARGUMENT', 'q must be at least 2 characters', {
          fields: [{ field: 'q', message: 'min length 2' }],
        }),
      );
    }

    const offsetValue = parseOffset(offset);
    if (offsetValue > 10000) {
      return reply.code(400).send(
        errorResponse('INVALID_ARGUMENT', 'offset exceeds max', {
          fields: [{ field: 'offset', message: 'max 10000' }],
        }),
      );
    }

    const limitValue = parseLimit(limit, 50, 200);
    const orderBy = order_by === 'due_at' ? 'due_at' : 'updated_at';
    const orderDir = order === 'asc' ? 'asc' : 'desc';

    const filters: string[] = [];
    const values: Array<string | number | boolean> = [];

    if (status) {
      if (!STATUS_SET.has(status as (typeof STATUSES)[number])) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'invalid status'));
      }
      values.push(status);
      filters.push(`status = $${values.length}`);
    }

    if (owner) {
      values.push(owner.toLowerCase());
      filters.push(`lower(owner) = $${values.length}`);
    }

    if (overdue === 'true') {
      filters.push("status in ('TRIAGED','IN_PROGRESS','WAITING') and due_at is not null and due_at < now()");
    }

    if (q) {
      values.push(`%${q.toLowerCase()}%`);
      const idx = values.length;
      filters.push(`(lower(customer_name) like $${idx} or lower(summary) like $${idx} or lower(next_action) like $${idx})`);
    }

    const where = filters.length > 0 ? `where ${filters.join(' and ')}` : '';

    const totalResult = await pool.query(
      `select count(*)::int as count from work_items ${where}`,
      values,
    );

    values.push(limitValue, offsetValue);
    const listResult = await pool.query(
      `select * from work_items ${where} order by ${orderBy} ${orderDir} limit $${
        values.length - 1
      } offset $${values.length}`,
      values,
    );

    return { items: listResult.rows, total: totalResult.rows[0]?.count ?? 0 };
  });

  app.get('/work-items/:work_id', async (request, reply) => {
    const { work_id } = request.params as { work_id: string };
    const workResult = await pool.query('select * from work_items where work_id = $1', [work_id]);
    if (workResult.rowCount === 0) {
      return reply.code(404).send(errorResponse('NOT_FOUND', 'work not found'));
    }

    const intakeResult = await pool.query(
      'select * from intake_events where work_id = $1 order by created_at desc',
      [work_id],
    );

    const artifactsResult = await pool.query(
      `select a.*, wa.role
       from work_artifacts wa
       join artifacts a on wa.artifact_id = a.artifact_id
       where wa.work_id = $1
       order by wa.created_at desc`,
      [work_id],
    );

    const aiResult = await pool.query(
      'select * from work_ai_outputs where work_id = $1 order by created_at desc',
      [work_id],
    );

    return {
      work: workResult.rows[0],
      intake_events: intakeResult.rows,
      artifacts: artifactsResult.rows,
      ai_outputs: aiResult.rows,
    };
  });

  app.patch('/work-items/:work_id', async (request, reply) => {
    const { work_id } = request.params as { work_id: string };
    const body = request.body as Record<string, unknown> | undefined;

    if (!body || typeof body !== 'object') {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'body is required'));
    }

    const currentResult = await pool.query('select * from work_items where work_id = $1', [work_id]);
    if (currentResult.rowCount === 0) {
      return reply.code(404).send(errorResponse('NOT_FOUND', 'work not found'));
    }
    const current = currentResult.rows[0];

    const expectedUpdatedAt = body.expected_updated_at;
    if (expectedUpdatedAt !== undefined) {
      const expectedTime = Date.parse(String(expectedUpdatedAt));
      const actualTime = Date.parse(String(current.updated_at));
      if (Number.isNaN(expectedTime)) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'expected_updated_at invalid'));
      }
      if (expectedTime !== actualTime) {
        return reply.code(409).send(
          errorResponse('CONFLICT', 'expected_updated_at mismatch', {
            expected_updated_at: expectedUpdatedAt,
            actual_updated_at: current.updated_at,
          }),
        );
      }
    }

    const updates: string[] = [];
    const values: Array<string | number | null> = [];
    const diffKeys: string[] = [];
    const truncatedFields: string[] = [];

    const nextStatus = body.status ?? current.status;
    if (body.status !== undefined) {
      if (!STATUS_SET.has(String(body.status) as (typeof STATUSES)[number])) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'invalid status'));
      }
      updates.push(`status = $${updates.length + 1}`);
      values.push(String(body.status));
      diffKeys.push('status');
    }

    const statusValue = String(nextStatus);
    const requiresDueAt = ['TRIAGED', 'IN_PROGRESS', 'WAITING'].includes(statusValue);

    if (body.owner !== undefined) {
      const ownerValue = String(body.owner).trim();
      if (ownerValue !== '' && !isValidEmail(ownerValue)) {
        return reply
          .code(400)
          .send(errorResponse('INVALID_ARGUMENT', 'owner must be an email', {
            fields: [{ field: 'owner', message: 'invalid email' }],
          }));
      }
      const normalizedOwner = ownerValue === '' ? '' : normalizeEmail(ownerValue);
      updates.push(`owner = $${updates.length + 1}`);
      values.push(normalizedOwner);
      diffKeys.push('owner');
    }

    if (body.due_at !== undefined) {
      if (body.due_at === null) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'due_at cannot be null'));
      }
      updates.push(`due_at = $${updates.length + 1}`);
      values.push(String(body.due_at));
      diffKeys.push('due_at');
    }

    if (body.next_action !== undefined) {
      const { value, truncated } = truncate(String(body.next_action), 500);
      updates.push(`next_action = $${updates.length + 1}`);
      values.push(value);
      diffKeys.push('next_action');
      if (truncated) truncatedFields.push('next_action');
    }

    if (body.summary !== undefined) {
      const { value, truncated } = truncate(String(body.summary), 500);
      updates.push(`summary = $${updates.length + 1}`);
      values.push(value);
      diffKeys.push('summary');
      if (truncated) truncatedFields.push('summary');
    }

    if (body.closed_reason !== undefined) {
      const { value, truncated } = truncate(String(body.closed_reason), 200);
      updates.push(`closed_reason = $${updates.length + 1}`);
      values.push(value);
      diffKeys.push('closed_reason');
      if (truncated) truncatedFields.push('closed_reason');
    }

    if (updates.length === 0) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'no fields to update'));
    }

    const nextDueAt = body.due_at !== undefined ? body.due_at : current.due_at;
    if (requiresDueAt && (nextDueAt === null || nextDueAt === undefined || nextDueAt === '')) {
      return reply.code(400).send(
        errorResponse('INVALID_ARGUMENT', 'due_at is required', {
          fields: [{ field: 'due_at', message: 'required' }],
        }),
      );
    }

    const currentStatus = current.status as string;
    if (body.status !== undefined && !isValidTransition(currentStatus, statusValue)) {
      return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'invalid status transition'));
    }

    values.push(work_id);
    const updateResult = await pool.query(
      `update work_items set ${updates.join(', ')} where work_id = $${values.length} returning *`,
      values,
    );

    await writeOpsLog({
      component: 'work_items',
      action: 'work_update',
      result: 'OK',
      workId: work_id,
      message: truncatedFields.length > 0 ? `truncated fields: ${truncatedFields.join(',')}` : '',
      meta: {
        diff_keys: diffKeys,
      },
    });

    return updateResult.rows[0];
  });
}

function isValidTransition(current: string, next: string): boolean {
  if (current === next) return true;
  if (current === 'NEW') return next === 'TRIAGED';
  if (current === 'TRIAGED') return ['IN_PROGRESS', 'WAITING', 'DONE', 'CANCELED'].includes(next);
  if (current === 'IN_PROGRESS') return ['WAITING', 'DONE', 'CANCELED'].includes(next);
  if (current === 'WAITING') return ['IN_PROGRESS', 'DONE', 'CANCELED'].includes(next);
  return false;
}
