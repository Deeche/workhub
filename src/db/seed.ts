import { upsertConfig } from '../services/config.js';
import { pool } from './pool.js';

const defaults = {
  timezone: 'Asia/Tokyo',
  business_hours: '09:00-18:00',
  default_sla_hours: '24',
  triage_owner: 'ops@example.com',
  notify_overdue_to: 'ops@example.com',
  weekly_digest_day: 'Mon',
  ai_enabled: 'false',
  auto_send_enabled: 'false',
  stale_warning_days: '0',
  stale_escalation_days: '0',
};

try {
  await upsertConfig(defaults);
  console.log('Seeded config keys.');
} catch (error) {
  console.error('Failed to seed config', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
