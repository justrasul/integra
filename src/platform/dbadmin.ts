import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';

// Database administration used by the CLI and the test harness. Not used by the running application.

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
