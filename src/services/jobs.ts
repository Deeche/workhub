import { pool } from '../db/pool.js';
import { getConfigMap } from './config.js';
import { getNotifierProvider, parseEmailList, sendNotification } from './notifier.js';
import { writeOpsLog } from './opsLog.js';
import { formatJst, getJstParts, isWithinBusinessHours } from '../utils/time.js';

const OVERDUE_STATUSES = ['TRIAGED', 'IN_PROGRESS', 'WAITING'] as const;

function getErrorCode(err: unknown): string {
  try {
    const provider = getNotifierProvider();
    if (provider === 'SMTP') return 'SMTP_ERROR';
    if (provider === 'SES') return 'SES_ERROR';
  } catch {
    return 'UNKNOWN';
  }
  return 'UNKNOWN';
}

function requireConfigValue(map: Record<string, string>, key: string): string {
  const value = map[key];
  if (!value || value.trim() === '') {
    throw new Error(`config ${key} is required`);
  }
  return value;
}

async function alreadyNotified(action: string, jobDate: string): Promise<boolean> {
  const result = await pool.query(
    `select 1 from ops_log where action = $1 and result = 'OK' and meta->>'job_date' = $2 limit 1`,
    [action, jobDate],
  );
  return result.rowCount > 0;
}

function formatWorkList(rows: Array<Record<string, unknown>>, dateKey: 'due_at' | 'updated_at'): string {
  if (rows.length === 0) return '- none';
  return rows
    .map((row) => {
      const due = row[dateKey] instanceof Date ? formatJst(row[dateKey] as Date) : '';
      const summary = String(row.summary ?? '').trim();
      const owner = String(row.owner ?? '').trim();
      const workId = String(row.work_id ?? '').trim();
      const ownerLabel = owner ? `owner=${owner}` : 'owner=unassigned';
      return `- ${summary || '(no summary)'} | ${ownerLabel} | ${dateKey}=${due || 'n/a'} | ${workId}`;
    })
    .join('\n');
}

export async function runDailyOverdueJob(input: { force?: boolean } = {}): Promise<{ result: 'OK' | 'SKIP'; message?: string }> {
  const config = await getConfigMap();
  const businessHours = requireConfigValue(config, 'business_hours');
  const notifyTargets = parseEmailList(requireConfigValue(config, 'notify_overdue_to'));

  const { date, timeMinutes } = getJstParts();
  if (!input.force && !isWithinBusinessHours(timeMinutes, businessHours)) {
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_daily_overdue',
      result: 'SKIP',
      message: 'outside schedule',
      meta: { job_date: date, forced: Boolean(input.force) },
    });
    return { result: 'SKIP', message: 'outside schedule' };
  }

  if (!input.force && (await alreadyNotified('job_daily_overdue', date))) {
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_daily_overdue',
      result: 'SKIP',
      message: 'already notified today',
      meta: { job_date: date, forced: Boolean(input.force) },
    });
    return { result: 'SKIP', message: 'already notified today' };
  }

  const countResult = await pool.query(
    `select count(*)::int as count from work_items
     where status = any($1::text[]) and due_at is not null and due_at < now()`,
    [OVERDUE_STATUSES],
  );
  const overdueCount = countResult.rows[0]?.count ?? 0;
  if (overdueCount === 0) {
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_daily_overdue',
      result: 'SKIP',
      message: 'no overdue',
      meta: { job_date: date, forced: Boolean(input.force), count: overdueCount },
    });
    return { result: 'SKIP', message: 'no overdue' };
  }

  const listResult = await pool.query(
    `select work_id, summary, owner, due_at
     from work_items
     where status = any($1::text[]) and due_at is not null and due_at < now()
     order by due_at asc
     limit 20`,
    [OVERDUE_STATUSES],
  );

  const body = [
    `Overdue items (${overdueCount} total, top 20):`,
    formatWorkList(listResult.rows, 'due_at'),
    '',
    `Generated at ${formatJst(new Date())} JST`,
  ].join('\n');

  try {
    await sendNotification({
      to: notifyTargets,
      subject: '[WorkHub] OVERDUE',
      text: body,
    });

    await writeOpsLog({
      component: 'notifier',
      action: 'notify_overdue',
      result: 'OK',
      meta: { count: overdueCount, job_date: date },
    });

    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_daily_overdue',
      result: 'OK',
      message: 'sent',
      meta: { job_date: date, count: overdueCount, forced: Boolean(input.force) },
    });

    return { result: 'OK', message: 'sent' };
  } catch (error) {
    const errorCode = getErrorCode(error);
    await writeOpsLog({
      component: 'notifier',
      action: 'notify_overdue',
      result: 'ERROR',
      message: error instanceof Error ? error.message : 'notify failed',
      meta: { error_code: errorCode, job_date: date },
    });
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_daily_overdue',
      result: 'ERROR',
      message: 'notify failed',
      meta: { error_code: errorCode, job_date: date, forced: Boolean(input.force) },
    });
    throw error;
  }
}

export async function runWeeklyDigestJob(input: { force?: boolean } = {}): Promise<{ result: 'OK' | 'SKIP'; message?: string }> {
  const config = await getConfigMap();
  const businessHours = requireConfigValue(config, 'business_hours');
  const notifyTargets = parseEmailList(requireConfigValue(config, 'notify_overdue_to'));
  const weeklyDigestDay = requireConfigValue(config, 'weekly_digest_day');
  const staleDays = Number.parseInt(config.stale_warning_days ?? '0', 10);

  const { date, timeMinutes, weekday } = getJstParts();
  if (!input.force && weekday !== weeklyDigestDay) {
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_weekly_digest',
      result: 'SKIP',
      message: 'outside schedule',
      meta: { job_date: date, forced: Boolean(input.force) },
    });
    return { result: 'SKIP', message: 'outside schedule' };
  }

  if (!input.force && !isWithinBusinessHours(timeMinutes, businessHours)) {
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_weekly_digest',
      result: 'SKIP',
      message: 'outside schedule',
      meta: { job_date: date, forced: Boolean(input.force) },
    });
    return { result: 'SKIP', message: 'outside schedule' };
  }

  if (!input.force && (await alreadyNotified('job_weekly_digest', date))) {
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_weekly_digest',
      result: 'SKIP',
      message: 'already notified today',
      meta: { job_date: date, forced: Boolean(input.force) },
    });
    return { result: 'SKIP', message: 'already notified today' };
  }

  const statusResult = await pool.query('select status, count(*)::int as count from work_items group by status');
  const statusLines = statusResult.rows
    .map((row) => `- ${row.status}: ${row.count}`)
    .sort()
    .join('\n');

  const overdueResult = await pool.query(
    `select work_id, summary, owner, due_at
     from work_items
     where status = any($1::text[]) and due_at is not null and due_at < now()
     order by due_at asc
     limit 20`,
    [OVERDUE_STATUSES],
  );

  const doneResult = await pool.query(
    `select work_id, summary, owner, updated_at
     from work_items
     where status = 'DONE' and updated_at >= now() - interval '7 days'
     order by updated_at desc
     limit 20`,
  );

  let staleSection = 'Stale warning: disabled';
  let staleList: Array<Record<string, unknown>> = [];
  if (!Number.isNaN(staleDays) && staleDays > 0) {
    const staleResult = await pool.query(
      `select work_id, summary, owner, updated_at
       from work_items
       where status = any($1::text[]) and updated_at < now() - ($2 || ' days')::interval
       order by updated_at asc
       limit 20`,
      [OVERDUE_STATUSES, String(staleDays)],
    );
    staleList = staleResult.rows;
    staleSection = `Stale warning (${staleDays} days, top 20):\n${formatWorkList(staleResult.rows, 'updated_at')}`;
  }

  const totalIncluded = overdueResult.rows.length + doneResult.rows.length + staleList.length;

  const body = [
    `Weekly digest (${date})`,
    '',
    'Status counts:',
    statusLines || '- none',
    '',
    'Overdue (top 20):',
    formatWorkList(overdueResult.rows, 'due_at'),
    '',
    'Done in last 7 days (top 20):',
    formatWorkList(doneResult.rows, 'updated_at'),
    '',
    staleSection,
    '',
    `Generated at ${formatJst(new Date())} JST`,
  ].join('\n');

  try {
    await sendNotification({
      to: notifyTargets,
      subject: '[WorkHub] WEEKLY_DIGEST',
      text: body,
    });

    await writeOpsLog({
      component: 'notifier',
      action: 'notify_weekly',
      result: 'OK',
      meta: { count: totalIncluded, job_date: date },
    });

    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_weekly_digest',
      result: 'OK',
      message: 'sent',
      meta: { job_date: date, count: totalIncluded, forced: Boolean(input.force) },
    });

    return { result: 'OK', message: 'sent' };
  } catch (error) {
    const errorCode = getErrorCode(error);
    await writeOpsLog({
      component: 'notifier',
      action: 'notify_weekly',
      result: 'ERROR',
      message: error instanceof Error ? error.message : 'notify failed',
      meta: { error_code: errorCode, job_date: date },
    });
    await writeOpsLog({
      component: 'orchestrator',
      action: 'job_weekly_digest',
      result: 'ERROR',
      message: 'notify failed',
      meta: { error_code: errorCode, job_date: date, forced: Boolean(input.force) },
    });
    throw error;
  }
}
