import { getEffectiveSettings } from '@/modules/config';
import type { Executor } from '@/platform/db';
import type { JobName } from './jobs';

/**
 * When the worker's periodic jobs run. DRAFT — TO BE APPROVED.
 *
 * ADR 0007 §4–5 sets the requirement: a checkpoint at least once a day and a verification every night
 * that alerts on a mismatch. The clock times below are the engineering team's proposal, not decisions:
 * the checkpoint at 02:00, outside working hours, and the verification an hour later so that it
 * checks the fresh checkpoint. The time zone is not set here; it is the holding-wide `timeZone` of the
 * effective settings (config module), read at worker start.
 *
 * `missed: 'once'`: if the worker was down when a run came due, it runs once on the next start
 * instead of waiting a day (a checkpoint must not be skipped silently).
 * Change by editing this file (it is versioned with the code) and restarting the worker.
 */
export const WORKER_SCHEDULES = {
  status: 'draft — to be approved',
  version: 1,
  jobs: {
    'audit.checkpoint': { cron: '0 2 * * *', missed: 'once' },
    'audit.verify': { cron: '0 3 * * *', missed: 'once' },
  },
} as const satisfies WorkerScheduleConfig;

export interface WorkerScheduleConfig {
  status: string;
  version: number;
  jobs: Record<JobName, { cron: string; missed: 'skip' | 'once' }>;
}

export interface ResolvedSchedule {
  name: JobName;
  cron: string;
  timeZone: string;
  missed: 'skip' | 'once';
}

export interface ResolvedSchedules {
  /** 'draft — to be approved' until the owner approves the times. */
  status: string;
  version: number;
  /** Where the time zone came from: the effective settings version (null for the built-in draft). */
  settingsVersionId: string | null;
  settingsStatus: 'approved' | 'draft';
  schedules: ResolvedSchedule[];
}

/** Combines the schedule file with the time zone of the holding-wide effective settings. */
export async function resolveSchedules(
  db: Executor,
  config: WorkerScheduleConfig = WORKER_SCHEDULES,
): Promise<ResolvedSchedules> {
  const settings = await getEffectiveSettings(db);
  const timeZone = settings.content.timeZone;
  const schedules = (Object.entries(config.jobs) as Array<[JobName, WorkerScheduleConfig['jobs'][JobName]]>)
    .map(([name, s]) => ({ name, cron: s.cron, timeZone, missed: s.missed }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    status: config.status,
    version: config.version,
    settingsVersionId: settings.versionId,
    settingsStatus: settings.status,
    schedules,
  };
}
