import { pool } from '../db/pool.js';
import { truncate } from '../utils/validation.js';

const SOURCE_SET = new Set(['gmail', 'webform', 'manual']);
const MAX_ATTACHMENTS = 20;

export interface IntakeAttachmentInput {
  artifact_id: string;
  role?: string;
}

export interface IntakeInput {
  source: string;
  external_id: string;
  conversation_key: string;
  occurred_at: string;
  from_address?: string;
  subject?: string;
  payload_text?: string;
  customer_name?: string;
  source_ref?: string;
  attachments?: IntakeAttachmentInput[];
}

export interface IntakeResult {
  workId: string;
  newWork: boolean;
  skipped: boolean;
  linkedCount: number;
  truncatedFields: string[];
}

export class IntakeError extends Error {
  status: number;
  code: 'INVALID_ARGUMENT' | 'CONFLICT' | 'NOT_FOUND' | 'INTERNAL';
  details?: Record<string, unknown>;

  constructor(message: string, status: number, code: IntakeError['code'], details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function normalizePayloadText(value: string): string {
  const withoutTags = value.replace(/<[^>]+>/g, ' ');
  return withoutTags.replace(/\s+/g, ' ').trim();
}

function dedupeAttachments(attachments: IntakeAttachmentInput[]): IntakeAttachmentInput[] {
  const map = new Map<string, string>();
  for (const item of attachments) {
    const artifactId = String(item.artifact_id || '').trim();
    if (!artifactId) {
      throw new IntakeError('artifact_id is required', 400, 'INVALID_ARGUMENT', {
        fields: [{ field: 'attachments.artifact_id', message: 'required' }],
      });
    }
    if (!map.has(artifactId)) {
      map.set(artifactId, item.role ? String(item.role) : 'evidence');
    }
  }
  return Array.from(map.entries()).map(([artifact_id, role]) => ({ artifact_id, role }));
}

async function linkArtifactsForIntake(params: {
  client: Awaited<ReturnType<typeof pool.connect>>;
  workId: string;
  source: string;
  attachments: IntakeAttachmentInput[];
}): Promise<number> {
  if (params.attachments.length === 0) return 0;

  const artifactIds = params.attachments.map((item) => item.artifact_id);
  const artifactResult = await params.client.query(
    'select * from artifacts where artifact_id = any($1::uuid[])',
    [artifactIds],
  );
  if (artifactResult.rowCount !== artifactIds.length) {
    throw new IntakeError('artifact not found', 400, 'INVALID_ARGUMENT');
  }

  for (const artifact of artifactResult.rows) {
    if (artifact.status !== 'READY') {
      throw new IntakeError('artifact not ready', 409, 'CONFLICT');
    }
    if (artifact.source !== params.source) {
      throw new IntakeError('artifact source mismatch', 409, 'CONFLICT');
    }
  }

  const linkedResult = await params.client.query(
    'select artifact_id, work_id from work_artifacts where artifact_id = any($1::uuid[])',
    [artifactIds],
  );
  const linkedMap = new Map<string, string>();
  for (const row of linkedResult.rows) {
    linkedMap.set(row.artifact_id, row.work_id);
  }

  const toInsert: IntakeAttachmentInput[] = [];
  for (const attachment of params.attachments) {
    const linkedWork = linkedMap.get(attachment.artifact_id);
    if (linkedWork && linkedWork !== params.workId) {
      throw new IntakeError('artifact linked to another work', 409, 'CONFLICT');
    }
    if (!linkedWork) {
      toInsert.push(attachment);
    }
  }

  const countResult = await params.client.query(
    'select count(*)::int as count from work_artifacts where work_id = $1',
    [params.workId],
  );
  const currentCount = countResult.rows[0]?.count ?? 0;
  if (currentCount + toInsert.length > MAX_ATTACHMENTS) {
    throw new IntakeError('attachments exceed limit', 400, 'INVALID_ARGUMENT');
  }

  for (const attachment of toInsert) {
    await params.client.query(
      `insert into work_artifacts (work_id, artifact_id, role)
       values ($1, $2, $3)
       on conflict do nothing`,
      [params.workId, attachment.artifact_id, attachment.role ?? 'evidence'],
    );
  }

  return toInsert.length;
}

async function getConfigMapWithClient(client: Awaited<ReturnType<typeof pool.connect>>): Promise<Record<string, string>> {
  const result = await client.query('select key, value from config');
  const map: Record<string, string> = {};
  for (const row of result.rows) {
    map[row.key] = row.value;
  }
  return map;
}

export async function processIntake(input: IntakeInput): Promise<IntakeResult> {
  if (!input || typeof input !== 'object') {
    throw new IntakeError('body is required', 400, 'INVALID_ARGUMENT');
  }

  const source = String(input.source ?? '').trim();
  const externalId = String(input.external_id ?? '').trim();
  const conversationKey = String(input.conversation_key ?? '').trim();
  const occurredAtRaw = String(input.occurred_at ?? '').trim();
  const fromAddress = String(input.from_address ?? '').trim();
  const sourceRef = String(input.source_ref ?? '').trim();

  const fields: Array<{ field: string; message: string }> = [];
  if (!source) fields.push({ field: 'source', message: 'required' });
  if (!externalId) fields.push({ field: 'external_id', message: 'required' });
  if (!conversationKey) fields.push({ field: 'conversation_key', message: 'required' });
  if (!occurredAtRaw) fields.push({ field: 'occurred_at', message: 'required' });
  if (fields.length > 0) {
    throw new IntakeError('missing required fields', 400, 'INVALID_ARGUMENT', { fields });
  }
  if (!SOURCE_SET.has(source)) {
    throw new IntakeError('invalid source', 400, 'INVALID_ARGUMENT');
  }

  const occurredAt = new Date(occurredAtRaw);
  if (Number.isNaN(occurredAt.getTime())) {
    throw new IntakeError('occurred_at invalid', 400, 'INVALID_ARGUMENT');
  }

  const { value: subjectValue, truncated: subjectTruncated } = truncate(String(input.subject ?? '').trim(), 200);
  const payloadRaw = normalizePayloadText(String(input.payload_text ?? ''));
  const { value: payloadValue, truncated: payloadTruncated } = truncate(payloadRaw, 4000);

  if (subjectValue === '' && payloadValue === '') {
    throw new IntakeError('subject or payload_text required', 400, 'INVALID_ARGUMENT');
  }

  const customerCandidate = String(input.customer_name ?? '').trim();
  const { value: customerValue, truncated: customerTruncated } = truncate(customerCandidate, 120);
  const fallbackName = customerValue !== '' ? customerValue : fromAddress;
  if (!fallbackName) {
    throw new IntakeError('customer_name or from_address required', 400, 'INVALID_ARGUMENT');
  }

  const truncatedFields: string[] = [];
  if (subjectTruncated) truncatedFields.push('subject');
  if (payloadTruncated) truncatedFields.push('payload_text');
  if (customerTruncated) truncatedFields.push('customer_name');

  let attachments = Array.isArray(input.attachments) ? input.attachments : [];
  if (attachments.length > 0) {
    attachments = dedupeAttachments(attachments);
    if (attachments.length > MAX_ATTACHMENTS) {
      throw new IntakeError('attachments exceed limit', 400, 'INVALID_ARGUMENT');
    }
  }

  const client = await pool.connect();
  try {
    await client.query('begin');

    const existingResult = await client.query(
      'select work_id from intake_events where source = $1 and external_id = $2',
      [source, externalId],
    );
    if (existingResult.rowCount > 0) {
      await client.query('commit');
      return {
        workId: existingResult.rows[0].work_id,
        newWork: false,
        skipped: true,
        linkedCount: 0,
        truncatedFields,
      };
    }

    const workResult = await client.query(
      'select * from work_items where source_channel = $1 and conversation_key = $2',
      [source, conversationKey],
    );

    let work = workResult.rows[0] ?? null;
    let newWork = false;

    if (!work) {
      const config = await getConfigMapWithClient(client);
      const defaultSlaRaw = config.default_sla_hours ?? '0';
      const defaultSla = Number.parseInt(defaultSlaRaw, 10);
      if (Number.isNaN(defaultSla)) {
        throw new IntakeError('default_sla_hours invalid', 500, 'INTERNAL');
      }
      const summaryBase = subjectValue !== '' ? subjectValue : payloadValue.slice(0, 200);
      const { value: summaryValue, truncated: summaryTruncated } = truncate(summaryBase, 500);
      if (summaryTruncated) truncatedFields.push('summary');

      const dueAt = new Date(occurredAt.getTime() + defaultSla * 60 * 60 * 1000);

      const insertResult = await client.query(
        `insert into work_items (source_channel, conversation_key, customer_name, summary, status, owner, due_at, next_action, priority_hint, source_ref)
         values ($1, $2, $3, $4, 'NEW', '', $5, '', '', $6)
         on conflict (source_channel, conversation_key) do nothing
         returning *`,
        [source, conversationKey, fallbackName, summaryValue, dueAt.toISOString(), sourceRef],
      );

      if (insertResult.rowCount > 0) {
        work = insertResult.rows[0];
        newWork = true;
      } else {
        const existingWork = await client.query(
          'select * from work_items where source_channel = $1 and conversation_key = $2',
          [source, conversationKey],
        );
        work = existingWork.rows[0] ?? null;
      }
    }

    if (!work) {
      throw new IntakeError('work upsert failed', 500, 'INTERNAL');
    }

    const updateFields: string[] = [];
    const updateValues: Array<string> = [];
    if (work.customer_name === '' && fallbackName !== '') {
      updateFields.push(`customer_name = $${updateValues.length + 1}`);
      updateValues.push(fallbackName);
    }
    if (work.source_ref === '' && sourceRef !== '') {
      updateFields.push(`source_ref = $${updateValues.length + 1}`);
      updateValues.push(sourceRef);
    }
    if (updateFields.length > 0) {
      updateValues.push(work.work_id);
      await client.query(`update work_items set ${updateFields.join(', ')} where work_id = $${updateValues.length}`, updateValues);
    }

    await client.query(
      `insert into intake_events (source, external_id, conversation_key, occurred_at, work_id, subject, from_address, payload_text, raw_payload_ref)
       values ($1, $2, $3, $4, $5, $6, $7, $8, '')`,
      [source, externalId, conversationKey, occurredAt.toISOString(), work.work_id, subjectValue, fromAddress, payloadValue],
    );

    const linkedCount = await linkArtifactsForIntake({
      client,
      workId: work.work_id,
      source,
      attachments,
    });

    await client.query('commit');

    return {
      workId: work.work_id,
      newWork,
      skipped: false,
      linkedCount,
      truncatedFields,
    };
  } catch (error: unknown) {
    await client.query('rollback');
    if (error instanceof IntakeError) {
      throw error;
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      const retry = await pool.query('select work_id from intake_events where source = $1 and external_id = $2', [
        source,
        externalId,
      ]);
      if (retry.rowCount > 0) {
        return {
          workId: retry.rows[0].work_id,
          newWork: false,
          skipped: true,
          linkedCount: 0,
          truncatedFields,
        };
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
