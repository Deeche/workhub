import type { FastifyInstance } from 'fastify';
import { errorResponse } from '../errors.js';
import { pool } from '../../db/pool.js';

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

export async function registerOpsLogRoutes(app: FastifyInstance): Promise<void> {
  app.get('/ops-log', async (request, reply) => {
    const query = request.query as Record<string, string>;
    const { component, action, result, work_id, from, to, limit, offset } = query;

    const filters: string[] = [];
    const values: Array<string | number> = [];

    if (component) {
      values.push(component);
      filters.push(`component = $${values.length}`);
    }
    if (action) {
      values.push(action);
      filters.push(`action = $${values.length}`);
    }
    if (result) {
      values.push(result);
      filters.push(`result = $${values.length}`);
    }
    if (work_id) {
      values.push(work_id);
      filters.push(`work_id = $${values.length}`);
    }
    if (from) {
      const parsed = Date.parse(from);
      if (Number.isNaN(parsed)) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'from invalid'));
      }
      values.push(from);
      filters.push(`created_at >= $${values.length}`);
    }
    if (to) {
      const parsed = Date.parse(to);
      if (Number.isNaN(parsed)) {
        return reply.code(400).send(errorResponse('INVALID_ARGUMENT', 'to invalid'));
      }
      values.push(to);
      filters.push(`created_at <= $${values.length}`);
    }

    const where = filters.length > 0 ? `where ${filters.join(' and ')}` : '';

    const limitValue = parseLimit(limit, 50, 200);
    const offsetValue = parseOffset(offset);

    const totalResult = await pool.query(`select count(*)::int as count from ops_log ${where}`, values);

    values.push(limitValue, offsetValue);
    const listResult = await pool.query(
      `select * from ops_log ${where} order by created_at desc limit $${values.length - 1} offset $${values.length}`,
      values,
    );

    return { items: listResult.rows, total: totalResult.rows[0]?.count ?? 0 };
  });
}
