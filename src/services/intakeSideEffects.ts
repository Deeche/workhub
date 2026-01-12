import { pool } from '../db/pool.js';
import { getConfigMap } from './config.js';
import { runAiForWork } from './ai.js';
import { getNotifierProvider, parseEmailList, sendNotification } from './notifier.js';
import { writeOpsLog } from './opsLog.js';
import type { IntakeResult } from './intake.js';

export async function applyIntakeSideEffects(params: {
  intake: IntakeResult;
  source: string;
  externalId: string;
  conversationKey: string;
}): Promise<void> {
  const { intake } = params;
  const message =
    intake.truncatedFields.length > 0 ? `truncated fields: ${intake.truncatedFields.join(',')}` : '';

  await writeOpsLog({
    component: 'intake_gateway',
    action: 'intake',
    result: intake.skipped ? 'SKIP' : 'OK',
    workId: intake.workId,
    message,
    meta: {
      source: params.source,
      external_id: params.externalId,
      conversation_key: params.conversationKey,
    },
  });

  if (!intake.skipped && intake.linkedCount > 0) {
    await writeOpsLog({
      component: 'artifacts',
      action: 'artifact_link',
      result: 'OK',
      workId: intake.workId,
      meta: { count: intake.linkedCount },
    });
  }

  if (!intake.skipped) {
    setImmediate(() => {
      runAiForWork({ workId: intake.workId }).catch(async (error) => {
        await writeOpsLog({
          component: 'ai_worker',
          action: 'ai_run',
          result: 'ERROR',
          workId: intake.workId,
          message: error instanceof Error ? error.message : 'ai failed',
          meta: { error_code: 'UNKNOWN' },
        });
      });
    });
  }

  if (intake.newWork) {
    await writeOpsLog({
      component: 'work_items',
      action: 'work_create',
      result: 'OK',
      workId: intake.workId,
    });

    try {
      const config = await getConfigMap();
      const to = parseEmailList(config.triage_owner ?? '');
      if (to.length > 0) {
        const workResult = await pool.query('select * from work_items where work_id = $1', [intake.workId]);
        const work = workResult.rows[0];
        const bodyText = [
          'New work item created.',
          `work_id: ${intake.workId}`,
          `customer: ${work?.customer_name ?? ''}`,
          `summary: ${work?.summary ?? ''}`,
        ].join('\n');

        await sendNotification({
          to,
          subject: '[WorkHub] NEW',
          text: bodyText,
        });

        await writeOpsLog({
          component: 'notifier',
          action: 'notify_new',
          result: 'OK',
          workId: intake.workId,
        });
      }
    } catch (error) {
      let errorCode = 'UNKNOWN';
      try {
        const provider = getNotifierProvider();
        errorCode = provider === 'SMTP' ? 'SMTP_ERROR' : 'SES_ERROR';
      } catch {
        errorCode = 'UNKNOWN';
      }
      await writeOpsLog({
        component: 'notifier',
        action: 'notify_new',
        result: 'ERROR',
        workId: intake.workId,
        message: error instanceof Error ? error.message : 'notify failed',
        meta: { error_code: errorCode },
      });
    }
  }
}
