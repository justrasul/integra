import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyAll } from '../src/cli/audit-verifier';
import { type AppendAuditInput, AUDIT_ACTIONS, appendAudit, FilesystemWitness } from '../src/modules/audit';
import { canonicalize, type JsonValue } from '../src/modules/audit/canonical';
import { systemClock } from '../src/platform/clock';
import { createDb, type Db, type Executor, sql, withActor } from '../src/platform/db';
import { createDatabase, dropDatabase, withDatabase } from '../src/platform/dbadmin';
import { runAuditCheckpoint } from '../src/worker/jobs/audit-checkpoint';
import { runAuditVerify } from '../src/worker/jobs/audit-verify';
import { testUrls } from './helpers/test-db';

// The writer rules of audit.append (migration 20261213150000; review of slice 1.1; security check
// findings DL-F05 and DL-F06; ADR 0007 amendment of 2026-12-14). DB, runs here.
//
// Follows the audit-log skill for a migration touching the log: a database is migrated up to the
// migration before, entries are written by the old function and a checkpoint is taken and witnessed;
// then the rest is applied and the independent verifier must stay green against that checkpoint.
// Then each refusal of the new rules is shown, and each writer the application needs still works.
// All data is fictional.

const RULE_MIGRATION = '20261213150000';
const log = pino({ level: 'silent' });
const OTHER = '0193a000-0000-7000-8000-0000000000c9';

const urls = testUrls();
const name = `tema_test_awrules_${randomBytes(5).toString('hex')}`;
const scratch = mkdtempSync(path.join(tmpdir(), 'tema-awrules-'));
const witnessDir = path.join(scratch, 'witness');
let owner: Db;
let app: Db;
let auth: Db;
let worker: Db;
let holding = '';
let company = '';
let person = '';
let session = '';

function dbmateUp(migrationsDir: string): void {
  const r = spawnSync(
    path.resolve('node_modules/.bin/dbmate'),
    ['--migrations-dir', migrationsDir, '--no-dump-schema', 'up'],
    { encoding: 'utf8', env: { ...process.env, DATABASE_URL: withDatabase(urls.roles.owner, name) } },
  );
  if (r.status !== 0) throw new Error(`dbmate failed (${r.status}):\n${r.stdout}\n${r.stderr}`);
}

async function verify(): Promise<Awaited<ReturnType<typeof verifyAll>>> {
  const client = new pg.Client({ connectionString: withDatabase(urls.roles.auditor, name) });
  client.on('error', () => undefined);
  await client.connect();
  try {
    return await verifyAll(client, { witnessDir });
  } finally {
    await client.end();
  }
}

/** A raw body, as a session could send it to audit.append without the TypeScript guard. */
interface RawBody {
  v?: number;
  company_id: string;
  action: string;
  actor_id?: string | null;
  actor_role?: string | null;
  subject_type?: string | null;
  subject_id?: string | null;
  before?: JsonValue;
  after?: JsonValue;
  request_id?: string | null;
}

function body(raw: RawBody): string {
  const spec = (AUDIT_ACTIONS as Record<string, { version: number } | undefined>)[raw.action];
  return canonicalize({
    v: raw.v ?? spec?.version ?? 1,
    company_id: raw.company_id,
    action: raw.action,
    actor_id: raw.actor_id ?? null,
    actor_role: raw.actor_role === undefined ? 'system' : raw.actor_role,
    subject_type: raw.subject_type ?? null,
    subject_id: raw.subject_id ?? null,
    before: raw.before ?? null,
    after: raw.after ?? null,
    request_id: raw.request_id ?? null,
  });
}

async function append(db: Executor, text: string): Promise<void> {
  await sql`select * from audit.append(${text})`.execute(db);
}

/** Runs `fn` in a transaction of `db` and expects the database to refuse it with `code`. */
async function refused(db: Db, text: string, code = '42501', label = text): Promise<void> {
  await expect(
    db.transaction().execute((tx) => append(tx, text)),
    label,
  ).rejects.toMatchObject({ code });
}

function systemEntry(over: Partial<AppendAuditInput> = {}): AppendAuditInput {
  return {
    companyId: holding,
    action: 'system.seeded',
    actor: { id: null, role: 'system' },
    subject: { type: 'system', id: null },
    after: { step: 'writer-rules' },
    ...over,
  };
}

beforeAll(async () => {
  await createDatabase(urls.admin, name);
  // 1. The schema as it was before the rules.
  const before = path.join(scratch, 'migrations-before');
  mkdirSync(before);
  for (const file of readdirSync('db/migrations')) {
    if (file < RULE_MIGRATION) copyFileSync(path.join('db/migrations', file), path.join(before, file));
  }
  dbmateUp(before);
  owner = createDb(withDatabase(urls.roles.owner, name), { max: 2 });
  app = createDb(withDatabase(urls.roles.app, name), { max: 3 });
  auth = createDb(withDatabase(urls.roles.auth, name), { max: 2 });
  worker = createDb(withDatabase(urls.roles.worker, name), { max: 2 });

  // 2. Fixtures, entries written by the old function, and a witnessed checkpoint.
  const insertCompany = async (code: string, parent: string | null) =>
    (
      await owner
        .insertInto('tema.companies')
        .values({ code, name_i18n: { en: `Fictional ${code}` }, parent_id: parent })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  holding = await insertCompany('holding', null);
  company = await insertCompany('co-a', holding);
  const { rows } = await sql<{ id: string }>`
    insert into tema.users (display_name, email, kind)
    values ('Fictional employee', 'employee.awrules@example.test', 'employee') returning id`.execute(owner);
  person = rows[0]?.id ?? '';
  const s = await sql<{ id: string }>`
    insert into tema.auth_sessions (user_id, token, expires_at)
    values (${person}, ${`token-${randomBytes(8).toString('hex')}`}, now() + interval '1 hour')
    returning id`.execute(owner);
  session = s.rows[0]?.id ?? '';
  // What an actorless application session could write before (DL-F05): a person, on any chain.
  await app.transaction().execute((tx) =>
    append(
      tx,
      body({
        company_id: company,
        action: 'dictionary.updated',
        actor_role: 'system',
        subject_type: 'department',
        subject_id: company,
        before: { revision: 0 },
        after: { revision: 1 },
      }),
    ),
  );
  await auth.transaction().execute((tx) =>
    appendAudit(tx, {
      companyId: holding,
      action: 'auth.sign_in_failed',
      actor: { id: null, role: null },
      subject: { type: 'user', id: null },
      after: { method: 'password', reason: 'INVALID_EMAIL_OR_PASSWORD' },
    }),
  );
  const checkpoint = await runAuditCheckpoint({
    db: app,
    witnesses: [new FilesystemWitness(witnessDir)],
    clock: systemClock,
    log,
  });
  if ('skipped' in checkpoint) throw new Error('checkpoint skipped');

  // 3. The rules and everything after them.
  dbmateUp('db/migrations');
});

afterAll(async () => {
  await Promise.all([owner, app, auth, worker].map((d) => d?.destroy()));
  await dropDatabase(urls.admin, name);
  rmSync(scratch, { recursive: true, force: true });
});

describe('audit.append writer rules (migration 20261213150000)', () => {
  it('keeps the log verifiable against the checkpoint taken before the migration', async () => {
    const report = await verify();
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.chains.entries).toBe(3); // one update, one failed sign-in, the checkpoint entry
    expect(report.anchors.anchors).toBe(1);
    expect(report.witness?.files).toBe(1);
  });

  it('registers for each writer only actions of the registry, at their current version', async () => {
    const { rows } = await sql<{
      writer: string;
      action: string;
      entry_version: number;
      subject_type: string;
    }>`
      -- Byte order, so the result does not depend on the cluster's collation (CI sorts with en_US).
      select writer, action, entry_version, subject_type from audit.writer_actions
      order by writer collate "C", action collate "C"`.execute(owner);
    expect(rows).toEqual([
      { writer: 'tema_app', action: 'audit.chain_verified', entry_version: 1, subject_type: 'audit_log' },
      {
        writer: 'tema_app',
        action: 'audit.checkpoint_created',
        entry_version: 1,
        subject_type: 'audit_anchor',
      },
      { writer: 'tema_auth', action: 'auth.sign_in_failed', entry_version: 1, subject_type: 'user' },
      { writer: 'tema_auth', action: 'auth.signed_in', entry_version: 1, subject_type: 'user' },
      { writer: 'tema_auth', action: 'auth.signed_out', entry_version: 1, subject_type: 'user' },
      // Slice 1.4 (migration 20261214231000): the routing rules' proposal for a scored topic.
      { writer: 'tema_worker', action: 'routing.proposed', entry_version: 1, subject_type: 'topic' },
      // Slice 1.3 (migration 20261214190000): the worker's first action, the manual-only assessment.
      { writer: 'tema_worker', action: 'topic.assessed', entry_version: 1, subject_type: 'topic' },
    ]);
    for (const row of rows) {
      const spec = (AUDIT_ACTIONS as Record<string, { version: number; lane: string } | undefined>)[
        row.action
      ];
      expect(spec, row.action).toBeDefined();
      expect(spec?.version, row.action).toBe(row.entry_version);
      expect(spec?.lane, row.action).toBe('decision');
    }
    // Insert-only, and no login role reads it but the auditor.
    await expect(sql`delete from audit.writer_actions`.execute(owner)).rejects.toThrow();
    await expect(sql`select 1 from audit.writer_actions`.execute(app)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('refuses what an application session without an actor could forge before (DL-F05)', async () => {
    // A top executive's decision, on a company's chain.
    await refused(
      app,
      body({
        company_id: company,
        action: 'config.approved',
        actor_id: person,
        actor_role: 'top_executive',
        subject_type: 'config_version',
        subject_id: company,
      }),
    );
    // A system entry of an action the application role has not registered.
    await refused(
      app,
      body({
        company_id: holding,
        action: 'config.approved',
        subject_type: 'config_version',
        subject_id: holding,
      }),
    );
    await refused(
      app,
      body({
        company_id: company,
        action: 'dictionary.updated',
        subject_type: 'department',
        subject_id: company,
      }),
    );
    // A registered action on a company's chain, at another version, or about another subject type.
    await refused(
      app,
      body({ company_id: company, action: 'audit.chain_verified', subject_type: 'audit_log' }),
    );
    await refused(
      app,
      body({ v: 2, company_id: holding, action: 'audit.chain_verified', subject_type: 'audit_log' }),
    );
    await refused(app, body({ company_id: holding, action: 'audit.chain_verified', subject_type: 'user' }));
    // A registered action naming a person, or a staff role.
    await refused(
      app,
      body({
        company_id: holding,
        action: 'audit.chain_verified',
        actor_id: person,
        subject_type: 'audit_log',
      }),
    );
    await refused(
      app,
      body({
        company_id: holding,
        action: 'audit.chain_verified',
        actor_role: 'auditor',
        subject_type: 'audit_log',
      }),
    );
  });

  it('refuses an authentication session outside its sign-in actions', async () => {
    const signedIn = (over: Partial<RawBody> = {}) =>
      body({
        company_id: holding,
        action: 'auth.signed_in',
        actor_id: person,
        actor_role: null,
        subject_type: 'user',
        subject_id: person,
        after: { method: 'password', session_id: session },
        ...over,
      });
    // Not a sign-in action at all (DL-F05: a config approval written by the authentication role).
    await refused(
      auth,
      body({
        company_id: holding,
        action: 'config.approved',
        subject_type: 'config_version',
        subject_id: holding,
      }),
    );
    // A sign-in of someone else, of a session that does not exist, on a company's chain, with a role.
    await refused(auth, signedIn({ subject_id: OTHER }));
    await refused(auth, signedIn({ actor_id: OTHER, subject_id: OTHER }));
    await refused(auth, signedIn({ after: { method: 'password', session_id: OTHER } }));
    await refused(auth, signedIn({ company_id: company }));
    await refused(auth, signedIn({ actor_role: 'system' }));
    await refused(auth, signedIn({ actor_role: 'curator' }));
    // A sign-out by nobody; a failed sign-in that names an actor.
    await refused(
      auth,
      body({
        company_id: holding,
        action: 'auth.signed_out',
        actor_id: null,
        actor_role: null,
        subject_type: 'user',
        subject_id: person,
      }),
    );
    await refused(
      auth,
      body({
        company_id: holding,
        action: 'auth.sign_in_failed',
        actor_id: person,
        actor_role: null,
        subject_type: 'user',
        subject_id: person,
      }),
    );
    // The authentication role binds no actor; in a transaction with one it writes nothing.
    await expect(withActor(auth, { userId: person }, (tx) => append(tx, signedIn()))).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('refuses a worker entry of an action it has not registered', async () => {
    await expect(worker.transaction().execute((tx) => appendAudit(tx, systemEntry()))).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('refuses each worker entry outside its rules, and accepts one inside them', async () => {
    // As a later slice's migration registers the actions of its handlers (here: in a throwaway database).
    await sql`insert into audit.writer_actions values ('tema_worker', 'system.seeded', 1, 'system')`.execute(
      owner,
    );
    const worked = (over: Partial<RawBody> = {}) =>
      body({ company_id: company, action: 'system.seeded', subject_type: 'system', ...over });
    const cases: Array<[string, string]> = [
      ['another entry version', worked({ v: 2 })],
      ['another subject type', worked({ subject_type: 'user' })],
      ['a subject that is not a UUID', worked({ subject_id: 'topic-17' })],
      ['a request id that is not a UUID', worked({ request_id: 'req-17' })],
      ['a person as actor', worked({ actor_id: person })],
      ['a role other than system', worked({ actor_role: 'author' })],
      ['no role', worked({ actor_role: null })],
      ['free text', worked({ after: { note: 'the author called on tuesday' } })],
      ['upper case', worked({ after: { code: 'Topic' } })],
      ['a phone number as text', worked({ after: { ref: '77011234567' } })],
      ['a ten-digit integer', worked({ after: { n: 1234567890 } })],
      ['a string over 64 characters', worked({ after: { code: 'a'.repeat(65) } })],
      ['four levels deep', worked({ after: { a: { b: { c: { d: 1 } } } } })],
      [
        'more than 4096 bytes',
        worked({ after: { codes: Array.from({ length: 80 }, (_, i) => `code-${i}-${'x'.repeat(50)}`) } }),
      ],
    ];
    for (const [label, text] of cases) await refused(worker, text, '42501', label);
    // Inside the rules: codes, IDs, small integers and booleans, three levels deep, under 4 KB.
    await worker.transaction().execute((tx) =>
      append(
        tx,
        worked({
          subject_id: company,
          request_id: OTHER,
          before: { state: 'queued' },
          after: { state: 'done', attempts: 2, ok: true, ids: [company, OTHER], step: { name: 'scan.v1' } },
        }),
      ),
    );
    const report = await verify();
    expect(report.problems).toEqual([]);
  });

  it('refuses a body that is not in canonical form, from every login role (DL-F06)', async () => {
    const reorder = (text: string): string => {
      const o = JSON.parse(text) as Record<string, unknown>;
      return JSON.stringify(Object.fromEntries(Object.entries(o).reverse()));
    };
    const spaced = (text: string): string => text.replace('"action":', '"action": ');
    const byRole: Array<[string, Db, string]> = [
      [
        'tema_app',
        app,
        body({ company_id: holding, action: 'audit.chain_verified', subject_type: 'audit_log' }),
      ],
      [
        'tema_auth',
        auth,
        body({ company_id: holding, action: 'auth.sign_in_failed', actor_role: null, subject_type: 'user' }),
      ],
      ['tema_worker', worker, body({ company_id: company, action: 'system.seeded', subject_type: 'system' })],
    ];
    for (const [role, db, text] of byRole) {
      await refused(db, reorder(text), '22023', `${role} reordered`);
      await refused(db, spaced(text), '22023', `${role} spaced`);
      await refused(db, text.replace('"v":', '"\\u0076":'), '22023', `${role} escaped`);
    }
    // Outside the canonical domain: text that is not printable ASCII, a fraction.
    await refused(
      worker,
      body({ company_id: company, action: 'system.seeded', subject_type: 'system', after: { code: 'тема' } }),
      '22023',
    );
    await refused(
      worker,
      body({ company_id: company, action: 'system.seeded', subject_type: 'system' }).replace(
        '"after":null',
        '"after":1.5',
      ),
      '22023',
    );
    // The canonical text of each is accepted, and the log still verifies.
    for (const [, db, text] of byRole) await db.transaction().execute((tx) => append(tx, text));
    const report = await verify();
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('keeps every writer the application needs', async () => {
    // The two audit jobs, as the worker process runs them (application role, no actor).
    const checkpoint = await runAuditCheckpoint({
      db: app,
      witnesses: [new FilesystemWitness(witnessDir)],
      clock: systemClock,
      log,
    });
    expect('skipped' in checkpoint).toBe(false);
    const verified = await runAuditVerify({
      db: app,
      auditorUrl: withDatabase(urls.roles.auditor, name),
      witnessDir,
      log,
    });
    expect(verified.ok).toBe(true);
    expect(verified.entry).not.toBeNull();

    // Sign-in, failed sign-in and sign-out, as src/modules/access/auth-audit.ts writes them.
    await auth.transaction().execute(async (tx) => {
      await appendAudit(tx, {
        companyId: holding,
        action: 'auth.signed_in',
        actor: { id: person, role: null },
        subject: { type: 'user', id: person },
        after: { method: 'password', session_id: session },
      });
      await appendAudit(tx, {
        companyId: holding,
        action: 'auth.sign_in_failed',
        actor: { id: null, role: null },
        subject: { type: 'user', id: person },
        after: { method: 'password', reason: 'INVALID_EMAIL_OR_PASSWORD' },
      });
    });
    // The database's own writer: deleting the session writes auth.session_ended through
    // tema.access_audit, an entry naming the person in a transaction without an actor.
    await sql`delete from tema.auth_sessions where id = ${session}`.execute(auth);
    await auth.transaction().execute((tx) =>
      appendAudit(tx, {
        companyId: holding,
        action: 'auth.signed_out',
        actor: { id: person, role: null },
        subject: { type: 'user', id: person },
        after: { reason: 'signed_out', session_id: session },
      }),
    );
    const ended = await sql<{ n: number }>`
      select count(*)::int as n from audit.entries
      where action = 'auth.session_ended' and actor_id = ${person}`.execute(owner);
    expect(ended.rows[0]?.n).toBe(1);

    // With an actor bound, the application role writes under the rules of 20261212150000: an entry
    // naming that actor, or a system entry, on the holding's chain or one of the actor's companies.
    await withActor(app, { userId: person }, (tx) =>
      appendAudit(
        tx,
        systemEntry({ action: 'dictionary.updated', subject: { type: 'department', id: null } }),
      ),
    );
    await expect(
      withActor(app, { userId: person }, (tx) =>
        appendAudit(tx, systemEntry({ actor: { id: OTHER, role: null } })),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      withActor(app, { userId: person }, (tx) => appendAudit(tx, systemEntry({ companyId: company }))),
    ).rejects.toMatchObject({ code: '42501' });

    // The owner (the seed and migrations) is not bound by the writer rules.
    await owner.transaction().execute((tx) => appendAudit(tx, systemEntry({ companyId: company })));

    const report = await verify();
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.anchors.anchors).toBe(2);
    expect(report.witness?.files).toBe(2);
  });
});
