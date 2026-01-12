import { pool } from '../db/pool.js';

const REQUIRED_KEYS = [
  'timezone',
  'business_hours',
  'default_sla_hours',
  'triage_owner',
  'notify_overdue_to',
  'weekly_digest_day',
] as const;

const OPTIONAL_DEFAULTS: Record<string, string> = {
  ai_enabled: 'false',
  auto_send_enabled: 'false',
  stale_warning_days: '0',
  stale_escalation_days: '0',
};

const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type ConfigMap = Record<string, string>;

export async function getConfigMap(): Promise<ConfigMap> {
  const result = await pool.query('select key, value from config');
  const map: ConfigMap = {};
  for (const row of result.rows) {
    map[row.key] = row.value;
  }
  return map;
}

export async function upsertConfig(values: ConfigMap): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const [key, value] of Object.entries(values)) {
      await client.query(
        `insert into config (key, value, updated_at)
         values ($1, $2, now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [key, value],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

export interface ConfigValidationResult {
  ok: boolean;
  errors: { field: string; message: string }[];
  normalized: ConfigMap;
}

export function validateConfig(input: ConfigMap, existing: ConfigMap): ConfigValidationResult {
  const merged: ConfigMap = { ...existing, ...input };
  const errors: { field: string; message: string }[] = [];
  const normalized: ConfigMap = { ...merged };

  for (const key of REQUIRED_KEYS) {
    if (!merged[key] || merged[key].trim() === '') {
      errors.push({ field: key, message: 'required' });
    }
  }

  if (merged.timezone && merged.timezone !== 'Asia/Tokyo') {
    errors.push({ field: 'timezone', message: 'must be Asia/Tokyo' });
  }

  if (merged.business_hours) {
    const match = /^([0-9]{2}):([0-9]{2})-([0-9]{2}):([0-9]{2})$/.exec(merged.business_hours);
    if (!match) {
      errors.push({ field: 'business_hours', message: 'invalid format' });
    } else {
      const start = Number(match[1]) * 60 + Number(match[2]);
      const end = Number(match[3]) * 60 + Number(match[4]);
      const isValidTime = (value: number) => value >= 0 && value <= 23 * 60 + 59;
      if (!isValidTime(start) || !isValidTime(end)) {
        errors.push({ field: 'business_hours', message: 'invalid time range' });
      } else if (start >= end) {
        errors.push({ field: 'business_hours', message: 'start must be before end' });
      }
    }
  }

  if (merged.weekly_digest_day) {
    const normalizedDay = WEEK_DAYS.find((day) => day.toLowerCase() === merged.weekly_digest_day.toLowerCase());
    if (!normalizedDay) {
      errors.push({ field: 'weekly_digest_day', message: 'invalid day' });
    } else {
      normalized.weekly_digest_day = normalizedDay;
    }
  }

  for (const key of ['ai_enabled', 'auto_send_enabled']) {
    if (merged[key] !== undefined) {
      const value = merged[key];
      if (value !== 'true' && value !== 'false') {
        errors.push({ field: key, message: 'must be "true" or "false"' });
      } else {
        normalized[key] = value;
      }
    }
  }

  if (merged.auto_send_enabled && merged.auto_send_enabled !== 'false') {
    errors.push({ field: 'auto_send_enabled', message: 'must be false' });
  }

  for (const key of ['default_sla_hours', 'stale_warning_days', 'stale_escalation_days']) {
    if (merged[key] !== undefined) {
      const value = merged[key];
      if (!/^[0-9]+$/.test(value)) {
        errors.push({ field: key, message: 'must be a non-negative integer string' });
      }
    }
  }

  for (const key of ['triage_owner', 'notify_overdue_to']) {
    if (merged[key] !== undefined) {
      const emails = merged[key]
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0);
      const deduped = Array.from(new Set(emails));
      if (deduped.length === 0) {
        errors.push({ field: key, message: 'must include at least one email' });
        continue;
      }
      const invalid = deduped.find((entry) => !EMAIL_REGEX.test(entry));
      if (invalid) {
        errors.push({ field: key, message: `invalid email: ${invalid}` });
        continue;
      }
      normalized[key] = deduped.join(', ');
    }
  }

  for (const [key, value] of Object.entries(OPTIONAL_DEFAULTS)) {
    if (normalized[key] === undefined) {
      normalized[key] = value;
    }
  }

  return { ok: errors.length === 0, errors, normalized };
}
