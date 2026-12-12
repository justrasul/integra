import { spawnSync } from 'node:child_process';
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

// Database administration used by the CLI and the test harness. Not used by the running application.

/** Deployments where dropping the database is allowed: development, CI and the fictional demo. */
const RESETTABLE_DEPLOYMENTS = new Set(['development', 'test', 'demo']);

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
}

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

/** Creates the four roles if missing (db/bootstrap.sql semantics) without changing existing ones. */
export async function ensureRoles(adminUrl: string, roles: RoleUrls): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const wanted: Array<[string, string]> = [
      ['tema_owner', passwordOf(roles.owner)],
      ['tema_app', passwordOf(roles.app)],
      ['tema_auth', passwordOf(roles.auth)],
      ['tema_auditor', passwordOf(roles.auditor)],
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
  } finally {
    await client.end();
  }
  // Existing roles keep their passwords. If the configured URLs no longer match them (for example a
  // regenerated .env file against an old volume), say so now instead of failing later in migrate.
  for (const [name, url] of Object.entries(roles)) {
    await checkRoleLogin(`tema_${name}`, url);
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

export async function createDatabase(
  adminUrl: string,
  name: string,
  opts: { template?: string } = {},
): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const id = client.escapeIdentifier(name);
    const template = opts.template ? ` template ${client.escapeIdentifier(opts.template)}` : '';
    await client.query(`create database ${id} owner tema_owner${template}`);
    await client.query(`revoke all on database ${id} from public`);
    await client.query(`grant connect on database ${id} to tema_app, tema_auth, tema_auditor`);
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

/** Applies pending migrations with dbmate as the owner role. */
export function migrate(ownerUrl: string): void {
  const bin = path.resolve('node_modules/.bin/dbmate');
  const r = spawnSync(
    bin,
    ['--url', ownerUrl, '--migrations-dir', 'db/migrations', '--no-dump-schema', '--wait', 'up'],
    { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' },
  );
  if (r.status !== 0) {
    throw new Error(`dbmate failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
  }
}
