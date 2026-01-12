import { pool } from '../db/pool.js';
import { getConfigMap } from './config.js';
import { writeOpsLog } from './opsLog.js';

const DEFAULT_TYPES = ['summary', 'classification', 'next_action', 'reply_draft'] as const;
const ALL_TYPES = ['summary', 'classification', 'next_action', 'reply_draft', 'handoff_note'] as const;

type AiType = (typeof ALL_TYPES)[number];

export class AiError extends Error {
  status: number;
  code: 'NOT_FOUND' | 'INVALID_ARGUMENT' | 'INTERNAL';

  constructor(message: string, status: number, code: 'NOT_FOUND' | 'INVALID_ARGUMENT' | 'INTERNAL') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function normalizeTypes(types?: string[]): AiType[] {
  if (!types || types.length === 0) {
    return [...DEFAULT_TYPES];
  }
  const filtered: AiType[] = [];
  for (const type of types) {
    if (ALL_TYPES.includes(type as AiType)) {
      filtered.push(type as AiType);
    } else {
      throw new AiError(`invalid type: ${type}`, 400, 'INVALID_ARGUMENT');
    }
  }
  return Array.from(new Set(filtered));
}

function buildSummary(workSummary: string, subject: string, payload: string): string {
  if (workSummary.trim()) return workSummary.trim();
  if (subject.trim()) return subject.trim();
  if (payload.trim()) return payload.trim().slice(0, 200);
  return 'Summary pending.';
}

function buildNextAction(workNext: string): string {
  if (workNext.trim()) return workNext.trim();
  return 'Follow up with the customer and clarify the request.';
}

function buildReplyDraft(customerName: string): string {
  const greeting = customerName.trim() ? `Hello ${customerName.trim()},` : 'Hello,';
  return [
    greeting,
    '',
    'Thanks for reaching out. We have received your request and will review it shortly.',
    'We will follow up with next steps as soon as possible.',
    '',
    'Regards,',
    'WorkHub Team',
  ].join('\n');
}

export async function runAiForWork(input: {
  workId: string;
  types?: string[];
}): Promise<{ result: 'OK' | 'SKIP'; workId: string; message?: string }> {
  const config = await getConfigMap();
  const aiEnabled = (config.ai_enabled ?? 'false').toLowerCase() === 'true';
  if (!aiEnabled) {
    await writeOpsLog({
      component: 'ai_worker',
      action: 'ai_run',
      result: 'SKIP',
      workId: input.workId,
      message: 'ai disabled',
    });
    return { result: 'SKIP', workId: input.workId, message: 'ai disabled' };
  }

  const workResult = await pool.query('select * from work_items where work_id = $1', [input.workId]);
  if (workResult.rowCount === 0) {
    throw new AiError('work not found', 404, 'NOT_FOUND');
  }
  const work = workResult.rows[0];

  const intakeResult = await pool.query(
    'select * from intake_events where work_id = $1 order by created_at desc limit 1',
    [input.workId],
  );
  const intake = intakeResult.rows[0] ?? { subject: '', payload_text: '', from_address: '' };

  const types = normalizeTypes(input.types);
  const outputs: Array<{ type: AiType; content: string }> = [];

  for (const type of types) {
    if (type === 'summary') {
      outputs.push({
        type,
        content: buildSummary(work.summary ?? '', intake.subject ?? '', intake.payload_text ?? ''),
      });
    } else if (type === 'next_action') {
      outputs.push({ type, content: buildNextAction(work.next_action ?? '') });
    } else if (type === 'reply_draft') {
      outputs.push({ type, content: buildReplyDraft(work.customer_name ?? '') });
    } else if (type === 'classification') {
      outputs.push({ type, content: 'general' });
    } else if (type === 'handoff_note') {
      outputs.push({ type, content: 'handoff pending' });
    }
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const output of outputs) {
      await client.query(
        `insert into work_ai_outputs (work_id, model, type, content, meta)
         values ($1, $2, $3, $4, $5)`,
        [input.workId, 'stub-v0', output.type, output.content, {}],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }

  await writeOpsLog({
    component: 'ai_worker',
    action: 'ai_run',
    result: 'OK',
    workId: input.workId,
    meta: { count: outputs.length },
  });

  return { result: 'OK', workId: input.workId };
}
