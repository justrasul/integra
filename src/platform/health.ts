import { sql } from 'kysely';
import type { Db } from './db';
import { logger } from './logger';

// Readiness of the web process (GET /api/health): the database answers and the newest migration of
// this build is applied. Used by the container run and, later, by an orchestrator's health check. The
// answer carries no data and no version; why the check failed goes to the log only.

/** dbmate's version format: the 14-digit timestamp that starts every file name in db/migrations. */
const MIGRATION_VERSION = /^\d{14}$/;

/** Why the process is not ready. Logged; never sent to the caller. */
export type HealthProblem =
  | 'build_version_missing'
  | 'configuration_invalid'
  | 'database_unreachable'
  | 'migration_not_applied'
  | 'timeout';

export type HealthResult = { ok: true } | { ok: false; problem: HealthProblem };

export interface HealthCheckOptions {
  /** Returns the application database; may throw when the environment is invalid. */
  database: () => Db;
  /** The newest migration version this build expects (fixed at build time from db/migrations). */
  expectedVersion: string | undefined;
  /** Upper bound for the whole check; a database that does not answer in time is not ready. */
  timeoutMs?: number;
}

export const HEALTH_TIMEOUT_MS = 3000;

/** The newest migration version among dbmate file names (`<14 digits>_<name>.sql`), or undefined. */
export function newestMigrationVersion(fileNames: readonly string[]): string | undefined {
  return fileNames
    .filter((f) => /^\d{14}_[a-z0-9_]+\.sql$/.test(f))
    .map((f) => f.slice(0, 14))
    .sort()
    .at(-1);
}

export async function checkHealth(opts: HealthCheckOptions): Promise<HealthResult> {
  const result = await evaluate(opts);
  if (!result.ok) logger.warn({ component: 'health', problem: result.problem }, 'not ready');
  return result;
}

async function evaluate(opts: HealthCheckOptions): Promise<HealthResult> {
  const version = opts.expectedVersion;
  if (!version || !MIGRATION_VERSION.test(version)) return { ok: false, problem: 'build_version_missing' };

  let database: Db;
  try {
    database = opts.database();
  } catch {
    // The environment did not validate (src/platform/env.ts); its message stays out of this path.
    return { ok: false, problem: 'configuration_invalid' };
  }

  const query = sql<{ applied: boolean }>`
    select exists (select 1 from public.schema_migrations where version = ${version}) as applied`
    .execute(database)
    .then(
      (r): HealthResult =>
        r.rows[0]?.applied === true ? { ok: true } : { ok: false, problem: 'migration_not_applied' },
      (err: unknown): HealthResult => {
        const kind = errorKind(err);
        // A database older than the migration that lets tema_app read the version table refuses the
        // read (42501), and one that was never migrated has no such table (42P01): both are behind.
        if (kind === '42501' || kind === '42P01') return { ok: false, problem: 'migration_not_applied' };
        logger.debug({ component: 'health', errorKind: kind }, 'database check failed');
        return { ok: false, problem: 'database_unreachable' };
      },
    );

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<HealthResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, problem: 'timeout' }), opts.timeoutMs ?? HEALTH_TIMEOUT_MS);
    timer.unref();
  });
  try {
    return await Promise.race([query, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** A short, data-free label for a database error: the SQLSTATE or system error name only. */
function errorKind(err: unknown): string {
  const kind = (err as { code?: unknown } | null)?.code;
  return typeof kind === 'string' && /^[A-Z0-9_]{1,40}$/.test(kind) ? kind : 'unknown';
}
