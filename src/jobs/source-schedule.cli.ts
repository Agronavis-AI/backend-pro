import { logger } from '../config/logger';
import { monitorAdvisorySources } from './advisory-sources.job';
import { syncCalendars } from './calendar.job';
import { runEconomicsSync } from './economics.job';

type SourceJob = { name: string; run: () => Promise<unknown> };

export function sourceJobsForDate(now: Date): SourceJob[] {
  return [
    { name: 'district bulletins', run: () => syncCalendars('bulletin') },
    { name: 'publication checks', run: monitorAdvisorySources },
    { name: 'economics checks', run: runEconomicsSync },
    ...(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(now) === 'Sun'
      ? [{ name: 'historical calendar', run: () => syncCalendars('historical') }]
      : []),
  ];
}

/** One short-lived cron run, independent of whether the API web service sleeps. */
export async function runSourceSchedule(
  now = new Date(),
  jobs: SourceJob[] = sourceJobsForDate(now),
): Promise<void> {
  const failed: string[] = [];
  for (const job of jobs) {
    try {
      await job.run();
      logger.info('Source job completed', { job: job.name });
    } catch (error) {
      failed.push(job.name);
      logger.error('Source job failed', { job: job.name, error: (error as Error).message });
    }
  }
  if (failed.length) throw new Error(`Source jobs failed: ${failed.join(', ')}`);
}

if (require.main === module) {
  runSourceSchedule().catch(error => {
    logger.error(error.message);
    process.exitCode = 1;
  });
}
