import { sql } from 'kysely';
import { createDb, type Db } from './db';
import { env } from './env';
import { logger } from './logger';

// Readiness of the web process (GET /api/health): the database answers and the newest migration of
// this build is applied. Used by the container run and, later, by an orchestrator's health check. The
// answer carries no data and no version; why the check failed goes to the log only.
//
// The route is public, so it must not be a lever on the application (review of slice 1.1):
//   - it has its own pool of one connection, whose statements the server cancels after 2 s, so slow
//     or blocked probes never hold connections of the application's pool;
//   - at most one health query runs per database at a time; a probe that finds the last one still
//     running answers "timeout" at once instead of queueing another;
//   - HealthMonitor shares one result among the probes of the same second (HEALTH_CACHE_MS);
//   - the log gets one line when the state changes (not ready with a new problem, or ready again),
//     not one per probe.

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
/** statement_timeout of the health pool: the server cancels a health query after this long. */
export const HEALTH_STATEMENT_TIMEOUT_MS = 2000;
/** How long HealthMonitor reuses one result: probes within this window share one database query. */
export const HEALTH_CACHE_MS = 1000;

/** The health check's own pool: one connection as tema_app, statements cancelled after 2 s. */
export function createHealthDb(connectionString: string): Db {
  return createDb(connectionString, {
    max: 1,
    statementTimeoutMs: HEALTH_STATEMENT_TIMEOUT_MS,
    connectionTimeoutMs: HEALTH_STATEMENT_TIMEOUT_MS,
  });
}

let healthDatabase: Db | undefined;

/** The process's health pool (DATABASE_APP_URL). Throws when the environment does not validate. */
export function healthDb(): Db {
  if (!healthDatabase) healthDatabase = createHealthDb(env().DATABASE_APP_URL);
  return healthDatabase;
}

/** Replaces the health pool (tests). Returns the previous instance. */
export function setHealthDbForTests(next: Db | undefined): Db | undefined {
  const prev = healthDatabase;
  healthDatabase = next;
  return prev;
}

/** The health query still running on each database: settles when the server answers or cancels it. */
const running = new WeakMap<Db, Promise<void>>();

/** The newest migration version among dbmate file names (`<14 digits>_<name>.sql`), or undefined. */
export function newestMigrationVersion(fileNames: readonly string[]): string | undefined {
  return fileNames
    .filter((f) => /^\d{14}_[a-z0-9_]+\.sql$/.test(f))
    .map((f) => f.slice(0, 14))
    .sort()
    .at(-1);
}

/**
 * One evaluation, uncached and not logged (HealthMonitor does both). Runs no second query on a database
 * whose last health query has not finished: that probe is "timeout" at once.
 */
export async function checkHealth(opts: HealthCheckOptions): Promise<HealthResult> {
  const version = opts.expectedVersion;
  if (!version || !MIGRATION_VERSION.test(version)) return { ok: false, problem: 'build_version_missing' };

  let database: Db;
  try {
    database = opts.database();
  } catch {
    // The environment did not validate (src/platform/env.ts); its message stays out of this path.
    return { ok: false, problem: 'configuration_invalid' };
  }

  if (running.has(database)) return { ok: false, problem: 'timeout' };
  const pending = sql<{ applied: boolean }>`
    select exists (select 1 from public.schema_migrations where version = ${version}) as applied`.execute(
    database,
  );
  const settled = pending.then(
    () => undefined,
    () => undefined,
  );
  running.set(database, settled);
  void settled.then(() => {
    if (running.get(database) === settled) running.delete(database);
  });
  const query = pending.then(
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

type HealthState = HealthProblem | 'ok';

/**
 * The route's view of readiness: one evaluation shared by the probes of the same HEALTH_CACHE_MS (and by
 * concurrent ones), and one log line per change of state.
 */
export class HealthMonitor {
  readonly #cacheMs: number;
  readonly #now: () => number;
  #cached: {
    database: Db | null;
    version: string | undefined;
    at: number;
    result: Promise<HealthResult>;
  } | null = null;
  #last: HealthState | null = null;

  constructor(opts: { cacheMs?: number; now?: () => number } = {}) {
    this.#cacheMs = opts.cacheMs ?? HEALTH_CACHE_MS;
    this.#now = opts.now ?? Date.now;
  }

  check(opts: HealthCheckOptions): Promise<HealthResult> {
    let database: Db | null;
    try {
      database = opts.database();
    } catch {
      database = null;
    }
    const now = this.#now();
    const c = this.#cached;
    if (c && c.database === database && c.version === opts.expectedVersion && now - c.at < this.#cacheMs) {
      return c.result;
    }
    const evaluation: Promise<HealthResult> =
      database === null
        ? // The environment did not validate (src/platform/env.ts); its message stays out of this path.
          Promise.resolve({ ok: false, problem: 'configuration_invalid' })
        : checkHealth({ ...opts, database: () => database });
    const result = evaluation.then((r) => {
      this.#report(r);
      return r;
    });
    this.#cached = { database, version: opts.expectedVersion, at: now, result };
    return result;
  }

  #report(r: HealthResult): void {
    const state: HealthState = r.ok ? 'ok' : r.problem;
    if (state === this.#last) return;
    if (!r.ok) logger.warn({ component: 'health', problem: r.problem, previous: this.#last }, 'not ready');
    else if (this.#last !== null) logger.info({ component: 'health', previous: this.#last }, 'ready again');
    this.#last = state;
  }
}
