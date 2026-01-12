import cron from 'node-cron';
import { getConfigMap } from '../services/config.js';
import { runDailyOverdueJob, runWeeklyDigestJob } from '../services/jobs.js';
import { runArtifactGc } from '../services/artifactGc.js';
import { parseBusinessHours } from '../utils/time.js';

const DAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function isCronEnabled(): boolean {
  const value = (process.env.CRON_ENABLED ?? 'true').toLowerCase();
  return value !== 'false';
}

async function scheduleJobs(): Promise<void> {
  const config = await getConfigMap();
  const businessHours = config.business_hours ?? '09:00-18:00';
  const digestDay = config.weekly_digest_day ?? 'Mon';

  const parsed = parseBusinessHours(businessHours);
  const hour = parsed ? Math.floor(parsed.startMinutes / 60) : 9;
  const minute = parsed ? parsed.startMinutes % 60 : 0;
  const cronTime = `${minute} ${hour} * * *`;
  const weeklyDay = DAY_MAP[digestDay] ?? 1;
  const weeklyCron = `${minute} ${hour} * * ${weeklyDay}`;
  const gcCron = '30 3 * * *';

  cron.schedule(
    cronTime,
    () => {
      runDailyOverdueJob({ force: false }).catch((error) => {
        console.error('daily overdue job failed', error);
      });
    },
    { timezone: 'Asia/Tokyo' },
  );

  cron.schedule(
    weeklyCron,
    () => {
      runWeeklyDigestJob({ force: false }).catch((error) => {
        console.error('weekly digest job failed', error);
      });
    },
    { timezone: 'Asia/Tokyo' },
  );

  cron.schedule(
    gcCron,
    () => {
      runArtifactGc().catch((error) => {
        console.error('artifact gc failed', error);
      });
    },
    { timezone: 'Asia/Tokyo' },
  );

  console.log(`Scheduled daily overdue job at ${cronTime} JST`);
  console.log(`Scheduled weekly digest job at ${weeklyCron} JST`);
  console.log(`Scheduled artifact GC at ${gcCron} JST`);
}

if (isCronEnabled()) {
  scheduleJobs().catch((error) => {
    console.error('failed to schedule jobs', error);
    process.exit(1);
  });
} else {
  console.log('CRON_ENABLED=false, scheduler disabled');
}
