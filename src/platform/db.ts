import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';
import { env } from './env';
import { isUuid } from './ids';
import { logger } from './logger';
import type { Database } from './schema';

export type Db = Kysely<Database>;
export type Tx = Transaction<Database>;
/** Anything a query can run on: the pool-backed instance or an open transaction. */
export type Executor = Db | Tx;

export interface PoolOptions {
  searchPath?: string;
  max?: number;
  /** Server-side statement_timeout of every connection, in milliseconds: the server cancels a longer statement. */
  statementTimeoutMs?: number;
  /** Longest wait for a new connection, in milliseconds; unset waits as long as the driver does. */
  connectionTimeoutMs?: number;
}

export function createPool(connectionString: string, opts: PoolOptions = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    ...(opts.searchPath ? { options: `-c search_path=${opts.searchPath}` } : {}),
    ...(opts.statementTimeoutMs !== undefined ? { statement_timeout: opts.statementTimeoutMs } : {}),
    ...(opts.connectionTimeoutMs !== undefined ? { connectionTimeoutMillis: opts.connectionTimeoutMs } : {}),
  });
  // An idle client whose connection ends (server restart, failover, idle kill) emits 'error' on the
  // pool; without a listener Node treats it as an uncaught exception and the process dies. The pool
  // drops that client and connects a new one on the next query (review finding security-06).
  pool.on('error', (err) => {
    logger.warn({ err: dbErrorSummary(err), component: 'db' }, 'idle database client error');
  });
  return pool;
}

/** Logs an 'error' event of a standalone pg.Client instead of letting it crash the process. */
export function logClientErrors(client: pg.Client, component: string): pg.Client {
  client.on('error', (err) => {
    logger.warn({ err: dbErrorSummary(err), component }, 'database client error');
  });
  return client;
}

function dbErrorSummary(err: unknown): { name: string; message: string; code?: string } {
  if (!(err instanceof Error)) return { name: 'unknown', message: String(err) };
  const code = (err as { code?: unknown }).code;
  return { name: err.name, message: err.message, ...(typeof code === 'string' ? { code } : {}) };
}

export function createDb(connectionString: string, opts: Omit<PoolOptions, 'searchPath'> = {}): Db {
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool: createPool(connectionString, opts) }) });
}

// One pool per role and process. The application role is the default for all business code.
let appDb: Db | undefined;

export function db(): Db {
  if (!appDb) appDb = createDb(env().DATABASE_APP_URL);
  return appDb;
}

/** Replaces the application database (tests). Returns the previous instance. */
export function setDbForTests(next: Db | undefined): Db | undefined {
  const prev = appDb;
  appDb = next;
  return prev;
}

export interface ActorContext {
  /** The signed-in user on whose behalf the transaction runs. */
  userId: string;
  /** Correlates log entries of one request. */
  requestId?: string;
}

/**
 * Runs `fn` in a transaction bound to an actor. Only the actor's id is set; the database derives
 * companies, roles and confidentiality ceilings from memberships (row-level security backstop).
 */
export async function withActor<T>(
  database: Db,
  actor: ActorContext,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!isUuid(actor.userId)) throw new Error('withActor: actor.userId must be a UUID');
  return database.transaction().execute(async (tx) => {
    await sql`select set_config('tema.actor_id', ${actor.userId}, true)`.execute(tx);
    return fn(tx);
  });
}

export { sql };
