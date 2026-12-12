import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import pg from 'pg';
import { env } from './env';
import { isUuid } from './ids';
import type { Database } from './schema';

export type Db = Kysely<Database>;
export type Tx = Transaction<Database>;
/** Anything a query can run on: the pool-backed instance or an open transaction. */
export type Executor = Db | Tx;

export function createPool(
  connectionString: string,
  opts: { searchPath?: string; max?: number } = {},
): pg.Pool {
  return new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    ...(opts.searchPath ? { options: `-c search_path=${opts.searchPath}` } : {}),
  });
}

export function createDb(connectionString: string, opts: { max?: number } = {}): Db {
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
