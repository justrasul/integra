import { spawnSync } from 'node:child_process';
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { FICTIONAL_DATA_DEPLOYMENTS } from './deployment';

// Database administration used by the CLI and the test harness. Not used by the running application.

/** Deployments where dropping the database is allowed: the shared allow-list (fictional data only). */
const RESETTABLE_DEPLOYMENTS: ReadonlySet<string> = new Set(FICTIONAL_DATA_DEPLOYMENTS);

/**
 * Why `db:bootstrap --reset` must not drop the database here, or null if it may. Fails safe: a
 * production NODE_ENV, a production or staging deployment, and an unset or unknown TEMA_DEPLOYMENT
 * are all refused (the compose tools container runs with NODE_ENV=development whatever it serves).
 */
export function resetRefusal(source: Record<string, string | undefined> = process.env): string | null {
  if (source.NODE_ENV === 'production') return 'NODE_ENV is production';
  const deployment = source.TEMA_DEPLOYMENT;
  if (!deployment) return 'TEMA_DEPLOYMENT is not set: set it to development, test or demo to reset';
  if (!RESETTABLE_DEPLOYMENTS.has(deployment)) return `TEMA_DEPLOYMENT is ${deployment}`;
  return null;
}

/** Witness file names written by FilesystemWitness: `<created_at>-<root hash>.json`. */
const WITNESS_FILE = /^\d{4}-\d{2}-\d{2}T\d{6}\.\d{3}Z-[0-9a-f]{64}\.json$/;

/**
 * Removes the checkpoint files of a dropped database from a development witness directory, so the
 * first verification of the new database does not report them. Only witness file names are touched.
 * Returns how many were removed; a missing directory removes nothing.
 */
export async function clearWitnessFiles(dir: string): Promise<number> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return 0;
    throw error;
  }
  let removed = 0;
  for (const name of names) {
    if (!WITNESS_FILE.test(name)) continue;
    await unlink(path.join(dir, name));
    removed += 1;
  }
  return removed;
}

export interface RoleUrls {
  owner: string;
  app: string;
  auth: string;
  auditor: string;
  /** The pipeline handlers' role (docs/plans/stage-1.md §E.1); never falls back to `app`. */
  worker: string;
  /**
   * The job queue's role (migration 20261213160000): pg-boss and the outbox dispatcher, in the worker
   * process only. Never falls back to `app`: the web application must not be able to write a job.
   */
  queue: string;
}

/** Login roles the application uses, besides the owner (who owns the database). */
export const LOGIN_ROLES = ['tema_app', 'tema_auth', 'tema_auditor', 'tema_worker', 'tema_queue'] as const;

/**
 * Roles that hold exactly what is granted to them by name: NOINHERIT and a member of no other role
 * (a membership would hand them another role's privileges).
 */
const ISOLATED_ROLES = ['tema_worker', 'tema_queue'] as const;

function passwordOf(url: string): string {
  return decodeURIComponent(new URL(url).password);
}

export function databaseNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${encodeURIComponent(database)}`;
  return u.toString();
}

/**
 * Creates the six roles if missing (db/bootstrap.sql semantics) without changing their passwords.
 * Their attributes are set on every run. tema_worker (the pipeline role) and tema_queue (the job
 * queue's role) are also NOINHERIT and must be members of no other role: a membership would hand them
 * another role's privileges, so finding one is an error to resolve by hand, not something this tool
 * undoes silently.
 */
export async function ensureRoles(adminUrl: string, roles: RoleUrls): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const wanted: Array<[string, string]> = [
      ['tema_owner', passwordOf(roles.owner)],
      ['tema_app', passwordOf(roles.app)],
      ['tema_auth', passwordOf(roles.auth)],
      ['tema_auditor', passwordOf(roles.auditor)],
      ['tema_worker', passwordOf(roles.worker)],
      ['tema_queue', passwordOf(roles.queue)],
    ];
    for (const [name, password] of wanted) {
      const exists = await client.query('select 1 from pg_roles where rolname = $1', [name]);
      if (exists.rowCount === 0) {
        await client.query(
          `create role ${client.escapeIdentifier(name)} login password ${client.escapeLiteral(password)}`,
        );
      }
    }
    await client.query('alter role tema_app nosuperuser nocreatedb nocreaterole nobypassrls');
    await client.query('alter role tema_auth nosuperuser nocreatedb nocreaterole nobypassrls');
    await client.query('alter role tema_auditor nosuperuser nocreatedb nocreaterole nobypassrls');
    await client.query('alter role tema_owner nosuperuser nocreaterole nobypassrls');
    for (const isolated of ISOLATED_ROLES) {
      await client.query(
        `alter role ${isolated} nosuperuser nocreatedb nocreaterole nobypassrls noinherit noreplication`,
      );
      const memberOf = await client.query<{ role: string }>(
        `select r.rolname as role
           from pg_auth_members m join pg_roles r on r.oid = m.roleid
          where m.member = (select oid from pg_roles where rolname = $1)
          order by 1`,
        [isolated],
      );
      if (memberOf.rows.length > 0) {
        throw new Error(
          `role ${isolated} is a member of ${memberOf.rows.map((r) => r.role).join(', ')}: it must be a member of no role (REVOKE the membership as the administrator)`,
        );
      }
    }
  } finally {
    await client.end();
  }
  // Existing roles keep their passwords. If the configured URLs no longer match them (for example a
  // regenerated .env file against an old volume), say so now instead of failing later in migrate.
  for (const [name, url] of Object.entries(roles)) {
    await checkRoleLogin(`tema_${name}`, url);
  }
}

/**
 * Lets every login role connect to an existing database. A database created before a role existed
 * (a machine that ran Stage 0 has no tema_worker) gets the grant here, so bootstrap is enough.
 */
export async function grantConnect(adminUrl: string, name: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(
      `grant connect on database ${client.escapeIdentifier(name)} to ${LOGIN_ROLES.join(', ')}`,
    );
  } finally {
    await client.end();
  }
}

async function checkRoleLogin(role: string, url: string): Promise<void> {
  const client = new pg.Client({ connectionString: withDatabase(url, 'postgres') });
  client.on('error', () => undefined);
  try {
    await client.connect();
  } catch (error) {
    if ((error as { code?: string }).code === '28P01') {
      throw new Error(
        `role ${role} exists with a different password than its configured URL: run ALTER ROLE ${role} PASSWORD ... as the administrator, or reset the database volume`,
      );
    }
    // Anything else (no access to the postgres database, for example) is not a password problem.
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Creates a database owned by tema_owner, always in UTF-8. Without a template it starts from template0 with
 * encoding UTF8 (template1 carries the cluster's default, which may be SQL_ASCII, where length() counts
 * bytes and a Cyrillic text holds half the characters its CHECK promises). A template must be UTF-8 itself,
 * since a copy keeps its encoding. The locale stays the cluster's; one that cannot hold UTF-8 is refused by
 * the server. Migration 20261214200000 refuses any other encoding as well.
 */
export async function createDatabase(
  adminUrl: string,
  name: string,
  opts: { template?: string } = {},
): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const id = client.escapeIdentifier(name);
    let template = ` encoding 'UTF8' template template0`;
    if (opts.template) {
      const r = await client.query<{ enc: string }>(
        'select pg_encoding_to_char(encoding) as enc from pg_database where datname = $1',
        [opts.template],
      );
      const enc = r.rows[0]?.enc;
      if (enc !== 'UTF8') {
        throw new Error(`template database ${opts.template} is ${enc ?? 'missing'}, not UTF8`);
      }
      template = ` template ${client.escapeIdentifier(opts.template)}`;
    }
    await client.query(`create database ${id} owner tema_owner${template}`);
    await client.query(`revoke all on database ${id} from public`);
    await client.query(`grant connect on database ${id} to ${LOGIN_ROLES.join(', ')}`);
  } finally {
    await client.end();
  }
}

export async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`drop database if exists ${client.escapeIdentifier(name)} with (force)`);
  } finally {
    await client.end();
  }
}

export async function databaseExists(adminUrl: string, name: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const r = await client.query('select 1 from pg_database where datname = $1', [name]);
    return (r.rowCount ?? 0) > 0;
  } finally {
    await client.end();
  }
}

/**
 * The argument list and environment of a dbmate run. The owner URL carries the owner's password, so it
 * travels in the child's environment (DATABASE_URL, which dbmate reads by default) and never on the
 * command line, where every local user could read it in the process list (security check SEC-F09).
 */
export function dbmateInvocation(
  ownerUrl: string,
  command: string[],
  source: NodeJS.ProcessEnv = process.env,
): { args: string[]; env: NodeJS.ProcessEnv } {
  return {
    args: ['--migrations-dir', 'db/migrations', '--no-dump-schema', '--wait', ...command],
    env: { ...source, DATABASE_URL: ownerUrl },
  };
}

/** Applies pending migrations with dbmate as the owner role. */
export function migrate(ownerUrl: string): void {
  const bin = path.resolve('node_modules/.bin/dbmate');
  const { args, env } = dbmateInvocation(ownerUrl, ['up']);
  const r = spawnSync(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env });
  if (r.status !== 0) {
    throw new Error(`dbmate failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
  }
}
