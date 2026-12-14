import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyAll } from '../src/cli/audit-verifier';
import { type AppendAuditInput, appendAudit, FilesystemWitness } from '../src/modules/audit';
import { systemClock } from '../src/platform/clock';
import { createDb, type Db, sql, withActor } from '../src/platform/db';
import { createDatabase, dropDatabase, withDatabase } from '../src/platform/dbadmin';
import { OutboxJobQueue, singletonKeyFor } from '../src/platform/jobs';
import { runAuditCheckpoint } from '../src/worker/jobs/audit-checkpoint';
import { testUrls } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';

// The worker rule of audit.append (docs/plans/stage-1.md §E.1; migration 20261213110000; ADR 0007 note
// of 2026-12-13; DB, runs here). Follows the audit-log skill for a migration touching the log: a
// database is migrated up to the migration before, entries are written and a checkpoint is taken and
// witnessed; then the rest is applied and the independent verifier must stay green against that
// checkpoint. Then: a worker entry naming a person, or with a role other than system, is refused; a
// system entry of an action registered for the worker is accepted and verifies. What the later writer
// rules (20261213150000) add for every login role is tested in tests/audit-writer-rules.test.ts.
// All data is fictional.

const RULE_MIGRATION = '20261213110000';
const log = pino({ level: 'silent' });
const PERSON = '0193a000-0000-7000-8000-0000000000b1';

const urls = testUrls();
const name = `tema_test_awr_${randomBytes(5).toString('hex')}`;
const scratch = mkdtempSync(path.join(tmpdir(), 'tema-awr-'));
const witnessDir = path.join(scratch, 'witness');
let owner: Db;
let app: Db;
let worker: Db;
let holding = '';
let company = '';

function dbmateUp(migrationsDir: string): void {
  // The URL goes in the environment, not on the command line (SEC-F09).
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

function systemEntry(over: Partial<AppendAuditInput> = {}): AppendAuditInput {
  return {
    companyId: holding,
    action: 'system.seeded',
    actor: { id: null, role: 'system' },
    subject: { type: 'system', id: null },
    after: { step: 'worker-rule' },
    ...over,
  };
}

beforeAll(async () => {
  await createDatabase(urls.admin, name);
  // 1. The schema as it was before the rule.
  const before = path.join(scratch, 'migrations-before');
  mkdirSync(before);
  for (const file of readdirSync('db/migrations')) {
    if (file < RULE_MIGRATION) copyFileSync(path.join('db/migrations', file), path.join(before, file));
  }
  dbmateUp(before);
  owner = createDb(withDatabase(urls.roles.owner, name), { max: 2 });
  app = createDb(withDatabase(urls.roles.app, name), { max: 2 });
  worker = createDb(withDatabase(urls.roles.worker, name), { max: 2 });

  // 2. Entries and a witnessed checkpoint on the old function.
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
  for (const revision of [1, 2, 3]) {
    await app.transaction().execute((tx) =>
      appendAudit(tx, {
        companyId: company,
        action: 'dictionary.updated',
        actor: { id: null, role: 'system' },
        subject: { type: 'department', id: company },
        before: { revision: revision - 1 },
        after: { revision },
      }),
    );
  }
  const checkpoint = await runAuditCheckpoint({
    db: app,
    witnesses: [new FilesystemWitness(witnessDir)],
    clock: systemClock,
    log,
  });
  if ('skipped' in checkpoint) throw new Error('checkpoint skipped');

  // 3. The rule and everything after it.
  dbmateUp('db/migrations');
});

afterAll(async () => {
  await Promise.all([owner, app, worker].map((d) => d?.destroy()));
  await dropDatabase(urls.admin, name);
  rmSync(scratch, { recursive: true, force: true });
});

describe('audit.append worker rule (migration 20261213110000)', () => {
  it('keeps the log verifiable against the checkpoint taken before the migration', async () => {
    const report = await verify();
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.chains.entries).toBe(4); // three updates and the checkpoint entry
    expect(report.anchors.anchors).toBe(1);
    expect(report.witness?.files).toBe(1);
  });

  it('refuses a worker entry that names a person, even with the actor set in the transaction', async () => {
    await expect(
      worker
        .transaction()
        .execute((tx) => appendAudit(tx, systemEntry({ actor: { id: PERSON, role: 'system' } }))),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      withActor(worker, { userId: PERSON }, (tx) =>
        appendAudit(tx, systemEntry({ actor: { id: PERSON, role: 'author' } })),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('refuses a worker entry with a role other than system', async () => {
    for (const role of ['author', 'protocol_office', null] as const) {
      await expect(
        worker.transaction().execute((tx) => appendAudit(tx, systemEntry({ actor: { id: null, role } }))),
        String(role),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('accepts a registered system entry in the same transaction as the worker change, and it verifies', async () => {
    // Since 20261213150000 the worker appends only actions registered for it; a later slice's migration
    // registers its handlers' actions. Here a throwaway database registers one as that migration would.
    await sql`insert into audit.writer_actions values ('tema_worker', 'system.seeded', 1, 'system')`.execute(
      owner,
    );
    const jobs = new OutboxJobQueue();
    const payload = { trigger: 'manual' } as const;
    const singletonKey = singletonKeyFor('retention.sweep', payload, { slot: '2026-12-13' });
    await expectAuditSameTx({
      owner,
      action: 'system.seeded',
      rows: async (o) =>
        (await sql<{ n: number }>`select count(*)::int as n from tema.job_outbox`.execute(o)).rows[0]?.n ??
        -1,
      act: () =>
        worker.transaction().execute(async (tx) => {
          await jobs.send('retention.sweep', payload, { db: tx, singletonKey });
          return appendAudit(tx, systemEntry());
        }),
    });
    const { rows } = await sql<{ actor_id: string | null; actor_role: string }>`
      select actor_id, actor_role from audit.entries where action = 'system.seeded'`.execute(owner);
    expect(rows).toEqual([{ actor_id: null, actor_role: 'system' }]);
    const report = await verify();
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('keeps the application role bound to the actor of its transaction', async () => {
    // With an actor: the entry must name that actor (20261212110000_audit_lanes.sql); without one, the
    // application and authentication roles follow the writer rules of 20261213150000.
    await expect(
      withActor(app, { userId: PERSON }, (tx) =>
        appendAudit(tx, systemEntry({ actor: { id: '0193a000-0000-7000-8000-0000000000b2', role: null } })),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      withActor(app, { userId: PERSON }, (tx) => appendAudit(tx, systemEntry())),
    ).resolves.toBeDefined();
    const report = await verify();
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
