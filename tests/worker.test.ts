import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import pino, { type Logger } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { appendAudit, FilesystemWitness, type Witness } from '../src/modules/audit';
import { fixedClock } from '../src/platform/clock';
import { sql } from '../src/platform/db';
import { withDatabase } from '../src/platform/dbadmin';
import { resetEnvForTests, workerEnv } from '../src/platform/env';
import { CheckpointNotWitnessedError, runAuditCheckpoint } from '../src/worker/jobs/audit-checkpoint';
import { runAuditVerify, summarize, VerifierUnavailableError } from '../src/worker/jobs/audit-verify';
import { LockTimeoutError, withAdvisoryLock } from '../src/worker/jobs/lock';
import { resolveSchedules, WORKER_SCHEDULES } from '../src/worker/schedules';
import { PGBOSS_SCHEMA, startWorker, WorkerStartError } from '../src/worker/worker';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';

// The worker's jobs against a real database. Handlers are called directly (no cron timing); one test
// starts pg-boss itself to prove the tema_queue role can run it in the pgboss schema. All data is
// fictional: a holding and one company with a few system entries.

const open: TestDatabase[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((t) => t.close()));
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

interface Fixture {
  t: TestDatabase;
  root: string;
  a: string;
  witnessDir: string;
}

async function fixture(opts: { holding?: boolean } = {}): Promise<Fixture> {
  const t = await createTestDatabase();
  open.push(t);
  const witnessDir = await mkdtemp(path.join(tmpdir(), 'tema-worker-witness-'));
  dirs.push(witnessDir);
  if (opts.holding === false) return { t, root: '', a: '', witnessDir };
  const company = async (code: string, parent: string | null) =>
    (
      await t.owner
        .insertInto('tema.companies')
        .values({ code, name_i18n: { en: `Company ${code}` }, parent_id: parent })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  const root = await company('holding', null);
  const a = await company('co-a', root);
  // Fixture entries on a company's chain, written as the owner (the seed's role): since migration
  // 20261213150000 the application role without an actor appends only its audit jobs' actions (DL-F05).
  for (const revision of [1, 2, 3]) {
    await t.owner.transaction().execute((tx) =>
      appendAudit(tx, {
        companyId: a,
        action: 'dictionary.updated',
        actor: { id: null, role: 'system' },
        subject: { type: 'department', id: a },
        before: { revision: revision - 1 },
        after: { revision },
      }),
    );
  }
  return { t, root, a, witnessDir };
}

type LogLine = Record<string, unknown> & { level: number; msg: string };

function captureLog(): { log: Logger; lines: LogLine[] } {
  const lines: LogLine[] = [];
  const log = pino({ level: 'debug' }, { write: (s: string) => void lines.push(JSON.parse(s) as LogLine) });
  return { log, lines };
}

const alerts = (lines: LogLine[]) => lines.filter((l) => l.level === 50 && l.msg.startsWith('ALERT'));

interface StoredEntry {
  action: string;
  actor_id: string | null;
  actor_role: string | null;
  subject_type: string;
  subject_id: string;
  after: Record<string, unknown>;
  request_id: string | null;
}

async function entries(t: TestDatabase, action: string): Promise<StoredEntry[]> {
  const r = await sql<StoredEntry>`
    select e.action, e.actor_id::text as actor_id, e.actor_role, e.subject_type, e.subject_id, e.after,
           e.request_id
      from audit.entries e where e.action = ${action} order by e.id`.execute(t.auditor);
  return r.rows;
}

/** pg_trigger.tgenabled to the ALTER TABLE clause that restores it. */
const TRIGGER_MODES: Record<string, string> = { O: 'enable', A: 'enable always', R: 'enable replica' };

/**
 * Plays an attacker with superuser rights: switches off the audit table's triggers, runs `statement`,
 * switches them back on exactly as they were, in one transaction.
 */
async function tamper(t: TestDatabase, table: string, statement: string, values: unknown[]): Promise<void> {
  const client = new pg.Client({ connectionString: withDatabase(testUrls().admin, t.name) });
  await client.connect();
  try {
    await client.query('begin');
    const saved = await client.query<{ tgname: string; tgenabled: string }>(
      'select tgname, tgenabled from pg_trigger where not tgisinternal and tgrelid = $1::regclass',
      [table],
    );
    await client.query(`alter table ${table} disable trigger user`);
    await client.query(statement, values);
    for (const r of saved.rows) {
      await client.query(
        `alter table ${table} ${TRIGGER_MODES[r.tgenabled] ?? 'enable'} trigger "${r.tgname}"`,
      );
    }
    await client.query('commit');
  } finally {
    await client.end();
  }
}

describe('audit.checkpoint job', () => {
  it('creates a checkpoint, writes the witness file and logs the short code', async () => {
    const { t, witnessDir } = await fixture();
    const { log, lines } = captureLog();

    const result = await runAuditCheckpoint({
      db: t.app,
      witnesses: [new FilesystemWitness(witnessDir)],
      clock: fixedClock('2026-12-12T21:00:00.000Z'),
      log,
    });

    if ('skipped' in result) throw new Error('checkpoint was skipped');
    expect(result.shortCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(result.chains).toBe(1);
    expect(result.witnesses).toEqual([
      { witness: 'filesystem', ok: true, ref: expect.stringMatching(/\.json$/), error: null },
    ]);

    const files = await readdir(witnessDir);
    expect(files).toEqual([`2026-12-12T210000.000Z-${result.rootHash}.json`]);
    const doc = JSON.parse(await readFile(path.join(witnessDir, files[0] ?? ''), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(doc).toMatchObject({ v: 1, root_hash: result.rootHash, short_code: result.shortCode });

    const info = lines.find((l) => l.level === 30 && l.msg.includes(result.shortCode));
    expect(info).toMatchObject({ shortCode: result.shortCode, anchorId: result.anchorId });
    expect(alerts(lines)).toEqual([]);

    const created = await entries(t, 'audit.checkpoint_created');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ actor_id: null, actor_role: 'system', subject_id: result.anchorId });
  });

  it('is skipped while the holding does not exist', async () => {
    const { t, witnessDir } = await fixture({ holding: false });
    const { log, lines } = captureLog();

    const result = await runAuditCheckpoint({
      db: t.app,
      witnesses: [new FilesystemWitness(witnessDir)],
      clock: fixedClock('2026-12-12T21:00:00.000Z'),
      log,
    });

    expect(result).toEqual({ skipped: 'no_holding' });
    expect(await readdir(witnessDir)).toEqual([]);
    expect(lines.some((l) => l.level === 40 && l.msg.includes('skipped'))).toBe(true);
  });

  it('raises an ALERT and fails, so it is retried, when a witness does not store the checkpoint', async () => {
    const { t } = await fixture();
    const { log, lines } = captureLog();
    const broken: Witness = {
      name: 'broken',
      write: async () => ({ name: 'broken', ok: false, error: 'EIO' }),
    };

    await expect(
      runAuditCheckpoint({ db: t.app, witnesses: [broken], clock: fixedClock('2026-12-12T21:00:00Z'), log }),
    ).rejects.toBeInstanceOf(CheckpointNotWitnessedError);

    const [alert] = alerts(lines);
    expect(alert).toMatchObject({ alert: 'audit_checkpoint_unwitnessed' });
    expect(alert?.witnesses).toEqual([{ witness: 'broken', ok: false, ref: null, error: 'EIO' }]);
    // The anchor is recorded with the failed witness result; only the external copy is missing.
    const anchors = await sql<{ n: string }>`select count(*)::text as n from audit.anchors`.execute(
      t.auditor,
    );
    expect(anchors.rows[0]?.n).toBe('1');
  });
});

describe('audit.verify job', () => {
  async function checkpointed(): Promise<Fixture> {
    const f = await fixture();
    await runAuditCheckpoint({
      db: f.t.app,
      witnesses: [new FilesystemWitness(f.witnessDir)],
      clock: fixedClock('2026-12-12T21:00:00.000Z'),
      log: captureLog().log,
    });
    return f;
  }

  it('verifies an intact log and records audit.chain_verified as the system', async () => {
    const { t, root, witnessDir } = await checkpointed();
    const { log, lines } = captureLog();

    const result = await runAuditVerify({
      db: t.app,
      auditorUrl: t.urls.auditor,
      witnessDir,
      log,
      jobId: '0193b7d2-0000-7000-8000-000000000001',
    });

    expect(result).toMatchObject({
      ok: true,
      problems: 0,
      failures: [],
      chains: 2,
      anchors: 1,
      witnessFiles: 1,
    });
    expect(alerts(lines)).toEqual([]);
    const [entry] = await entries(t, 'audit.chain_verified');
    expect(entry).toMatchObject({
      actor_id: null,
      actor_role: 'system',
      subject_type: 'audit_log',
      subject_id: root,
      request_id: '0193b7d2-0000-7000-8000-000000000001',
    });
    expect(entry?.after).toMatchObject({ ok: true, scope: 'holding', problems: 0, failures: [] });

    // The entry it wrote is itself part of a valid chain.
    const again = await runAuditVerify({ db: t.app, auditorUrl: t.urls.auditor, witnessDir, log });
    expect(again.ok).toBe(true);
  });

  it('reports a tampered chain: ALERT at error level and the failure summary in the log', async () => {
    const { t, a, witnessDir } = await checkpointed();
    await tamper(
      t,
      'audit.entries',
      `update audit.entries set body = replace(body, '"revision":2', '"revision":20')
        where company_id = $1::uuid and seq = 2`,
      [a],
    );
    const { log, lines } = captureLog();

    const result = await runAuditVerify({ db: t.app, auditorUrl: t.urls.auditor, witnessDir, log });

    expect(result.ok).toBe(false);
    expect(result.problems).toBeGreaterThan(0);
    expect(result.failures.map((f) => f.kind)).toContain('chain.hash_mismatch');
    const [alert] = alerts(lines);
    expect(alert).toMatchObject({ alert: 'audit_verify_failed', ok: false, problems: result.problems });
    expect(alert?.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'chain.hash_mismatch', companyId: a })]),
    );

    const [entry] = await entries(t, 'audit.chain_verified');
    expect(entry?.after).toMatchObject({ ok: false, scope: 'holding', problems: result.problems });
    expect(entry?.after.failures).toEqual(result.failures.map((f) => ({ kind: f.kind, count: f.count })));
  });

  it('reports a witness file without an anchor (latest anchor deleted)', async () => {
    const { t, witnessDir } = await checkpointed();
    await tamper(t, 'audit.anchors', 'delete from audit.anchors', []);
    const { log, lines } = captureLog();

    const result = await runAuditVerify({ db: t.app, auditorUrl: t.urls.auditor, witnessDir, log });

    expect(result.ok).toBe(false);
    expect(result.failures.map((f) => f.kind)).toContain('witness.anchor_missing');
    expect(alerts(lines)).toHaveLength(1);
  });

  it('raises an ALERT and fails, so it is retried, when the verifier cannot connect', async () => {
    const { t, witnessDir } = await checkpointed();
    const { log, lines } = captureLog();
    const wrong = new URL(t.urls.auditor);
    wrong.password = 'not-the-password';

    await expect(
      runAuditVerify({ db: t.app, auditorUrl: wrong.toString(), witnessDir, log }),
    ).rejects.toBeInstanceOf(VerifierUnavailableError);
    expect(alerts(lines)[0]).toMatchObject({ alert: 'audit_verify_not_run' });
    expect(await entries(t, 'audit.chain_verified')).toEqual([]);
  });

  it('summarises problems by kind', () => {
    expect(
      summarize([
        { code: 'chain.hash_mismatch', message: 'x' },
        { code: 'anchor.head_mismatch', message: 'x' },
        { code: 'chain.hash_mismatch', message: 'y' },
      ]),
    ).toEqual([
      { kind: 'anchor.head_mismatch', count: 1 },
      { kind: 'chain.hash_mismatch', count: 2 },
    ]);
  });
});

describe('audit job lock', () => {
  it('makes a second job wait until the first one finishes, and gives up after its wait', async () => {
    const { t } = await fixture({ holding: false });
    const order: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = withAdvisoryLock(
      t.app,
      'tema.test.lock',
      async () => {
        order.push('first started');
        await held;
        order.push('first done');
      },
      { waitMs: 5000 },
    );
    await expect.poll(() => order).toEqual(['first started']);

    await expect(
      withAdvisoryLock(t.app, 'tema.test.lock', async () => undefined, { waitMs: 150, pollMs: 50 }),
    ).rejects.toBeInstanceOf(LockTimeoutError);

    const aborted = new AbortController();
    const abortedWait = withAdvisoryLock(t.app, 'tema.test.lock', async () => undefined, {
      waitMs: 5000,
      pollMs: 50,
      signal: aborted.signal,
    });
    aborted.abort();
    await expect(abortedWait).rejects.toThrow(/abort/i);

    const second = withAdvisoryLock(
      t.app,
      'tema.test.lock',
      async () => {
        order.push('second ran');
      },
      { waitMs: 5000, pollMs: 50 },
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(order).toEqual(['first started']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first started', 'first done', 'second ran']);
  });
});

describe('worker', () => {
  it('reads the schedules from the draft file and the time zone from the effective settings', async () => {
    const { t } = await fixture({ holding: false });
    const resolved = await resolveSchedules(t.app);
    expect(resolved.status).toBe('draft — to be approved');
    expect(resolved.settingsStatus).toBe('draft');
    expect(resolved.schedules).toEqual([
      {
        name: 'audit.checkpoint',
        cron: WORKER_SCHEDULES.jobs['audit.checkpoint'].cron,
        timeZone: 'Asia/Almaty',
        missed: 'once',
      },
      {
        name: 'audit.verify',
        cron: WORKER_SCHEDULES.jobs['audit.verify'].cron,
        timeZone: 'Asia/Almaty',
        missed: 'once',
      },
    ]);
  });

  it('runs pg-boss as tema_queue in the pgboss schema and runs both jobs on demand', async () => {
    const { t, witnessDir } = await fixture();
    const { log, lines } = captureLog();
    const worker = await startWorker({
      appUrl: t.urls.app,
      queueUrl: t.urls.queue,
      workerUrl: t.urls.worker,
      auditorUrl: t.urls.auditor,
      witnessDir,
      log,
      pollingIntervalSeconds: 0.5,
    });
    try {
      const schedules = await worker.boss.getSchedules();
      expect(schedules.map((s) => [s.name, s.cron, s.timezone])).toEqual([
        ['audit.checkpoint', '0 2 * * *', 'Asia/Almaty'],
        ['audit.verify', '0 3 * * *', 'Asia/Almaty'],
      ]);

      const results = await worker.runNow({ timeoutMs: 20_000 });
      expect(results.map((r) => [r.name, r.state])).toEqual([
        ['audit.checkpoint', 'completed'],
        ['audit.verify', 'completed'],
      ]);
      expect(results[1]?.output).toMatchObject({ ok: true, anchors: 1, witnessFiles: 1 });
      expect(await readdir(witnessDir)).toHaveLength(1);
      const [verified] = await entries(t, 'audit.chain_verified');
      expect(verified?.request_id).toBe(results[1]?.jobId);
      expect(lines.some((l) => l.msg.startsWith('audit checkpoint created, short code'))).toBe(true);
      expect(alerts(lines)).toEqual([]);

      // Three handles (docs/plans/stage-1.md §E.1; migration 20261213160000): the audit jobs as
      // tema_app, pg-boss and the dispatcher as tema_queue, the pipeline handlers as tema_worker.
      const roles = await Promise.all(
        [worker.db, worker.queueDb, worker.pipelineDb].map(
          async (db) => (await sql<{ r: string }>`select session_user::text as r`.execute(db)).rows[0]?.r,
        ),
      );
      expect(roles).toEqual(['tema_app', 'tema_queue', 'tema_worker']);
      // Every pipeline queue exists with its dead-letter queue, and the dispatcher hands outbox rows over.
      expect((await worker.boss.getQueue('scoring.score'))?.deadLetter).toBe('scoring.score.dead');
      expect(await worker.boss.getQueue('llm.ledger_reconcile.dead')).not.toBeNull();
      await sql`insert into tema.job_outbox (queue, singleton_key, payload)
                values ('retention.sweep', 'retention:2026-12-13', '{"trigger":"manual"}')`.execute(t.worker);
      await worker.dispatcher.drained();
      expect(await worker.boss.findJobs('retention.sweep', { key: 'retention:2026-12-13' })).toHaveLength(1);
    } finally {
      await worker.stop();
    }

    // Everything pg-boss created belongs to tema_queue; the schema itself stays with the owner, and no
    // other login role can use it.
    const owners = await sql<{ owner: string }>`
      select distinct pg_get_userbyid(c.relowner) as owner from pg_class c
        join pg_namespace n on n.oid = c.relnamespace where n.nspname = ${PGBOSS_SCHEMA}`.execute(t.owner);
    expect(owners.rows.map((r) => r.owner)).toEqual(['tema_queue']);
    const schema = await sql<{
      owner: string;
      app_db_create: boolean;
      queue_db_create: boolean;
      app_usage: boolean;
    }>`
      select pg_get_userbyid(nspowner) as owner,
             has_database_privilege('tema_app', current_database(), 'CREATE') as app_db_create,
             has_database_privilege('tema_queue', current_database(), 'CREATE') as queue_db_create,
             has_schema_privilege('tema_app', oid, 'USAGE') as app_usage
        from pg_namespace where nspname = ${PGBOSS_SCHEMA}`.execute(t.owner);
    expect(schema.rows[0]).toEqual({
      owner: 'tema_owner',
      app_db_create: false,
      queue_db_create: false,
      app_usage: false,
    });
    await expect(sql`select 1 from pgboss.job limit 1`.execute(t.app)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('refuses to start without the pgboss schema or with an unusable witness directory', async () => {
    const { t, witnessDir } = await fixture({ holding: false });
    const { log } = captureLog();
    const notADir = path.join(witnessDir, 'file');
    await writeFile(notADir, 'x');
    await expect(
      startWorker({
        appUrl: t.urls.app,
        queueUrl: t.urls.queue,
        workerUrl: t.urls.worker,
        auditorUrl: t.urls.auditor,
        witnessDir: path.join(notADir, 'w'),
        log,
      }),
    ).rejects.toThrow(WorkerStartError);

    await sql`drop schema pgboss`.execute(t.owner);
    await expect(
      startWorker({
        appUrl: t.urls.app,
        queueUrl: t.urls.queue,
        workerUrl: t.urls.worker,
        auditorUrl: t.urls.auditor,
        witnessDir,
        log,
      }),
    ).rejects.toThrow(/schema pgboss does not exist/);
  });

  it('refuses to run the pipeline handlers as any role but tema_worker', async () => {
    const { t, witnessDir } = await fixture({ holding: false });
    const { log } = captureLog();
    for (const workerUrl of [t.urls.app, t.urls.auth, t.urls.queue]) {
      await expect(
        startWorker({
          appUrl: t.urls.app,
          queueUrl: t.urls.queue,
          workerUrl,
          auditorUrl: t.urls.auditor,
          witnessDir,
          log,
        }),
      ).rejects.toThrow(/not tema_worker/);
    }
  });

  it('refuses to run pg-boss and the dispatcher as any role but tema_queue', async () => {
    const { t, witnessDir } = await fixture({ holding: false });
    const { log } = captureLog();
    // The application and worker roles cannot even reach schema pgboss; the authentication role is not
    // the queue role either.
    for (const queueUrl of [t.urls.app, t.urls.worker]) {
      await expect(
        startWorker({
          appUrl: t.urls.app,
          queueUrl,
          workerUrl: t.urls.worker,
          auditorUrl: t.urls.auditor,
          witnessDir,
          log,
        }),
      ).rejects.toThrow(/queue role lacks USAGE and CREATE/);
    }
    await expect(
      startWorker({
        appUrl: t.urls.app,
        queueUrl: t.urls.auth,
        workerUrl: t.urls.worker,
        auditorUrl: t.urls.auditor,
        witnessDir,
        log,
      }),
    ).rejects.toThrow(WorkerStartError);
  });
});

describe('workerEnv', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetEnvForTests();
  });
  const set = (vars: Record<string, string | undefined>) => {
    process.env = { NODE_ENV: 'test', PATH: saved.PATH } as NodeJS.ProcessEnv;
    for (const [k, v] of Object.entries(vars)) if (v !== undefined) process.env[k] = v;
    resetEnvForTests();
  };
  const app = 'postgres://tema_app:a@localhost:5433/tema';
  const auditor = 'postgres://tema_auditor:b@localhost:5433/tema';
  const workerUrl = 'postgres://tema_worker:c@localhost:5433/tema';
  const queueUrl = 'postgres://tema_queue:d@localhost:5433/tema';

  it('needs the worker role URL and never falls back to the application role', () => {
    set({ DATABASE_APP_URL: app, DATABASE_AUDITOR_URL: auditor, DATABASE_QUEUE_URL: queueUrl });
    expect(() => workerEnv()).toThrow(/DATABASE_WORKER_URL/);
    set({
      DATABASE_APP_URL: app,
      DATABASE_AUDITOR_URL: auditor,
      DATABASE_WORKER_URL: app,
      DATABASE_QUEUE_URL: queueUrl,
    });
    expect(() => workerEnv()).toThrow(/worker role/);
  });

  it('needs the queue role URL, distinct from the application and worker roles', () => {
    set({ DATABASE_APP_URL: app, DATABASE_AUDITOR_URL: auditor, DATABASE_WORKER_URL: workerUrl });
    expect(() => workerEnv()).toThrow(/DATABASE_QUEUE_URL/);
    for (const same of [app, workerUrl]) {
      set({
        DATABASE_APP_URL: app,
        DATABASE_AUDITOR_URL: auditor,
        DATABASE_WORKER_URL: workerUrl,
        DATABASE_QUEUE_URL: same,
      });
      expect(() => workerEnv()).toThrow(/queue role/);
    }
  });

  it('starts without the session secret or the authentication role (SEC-F12)', () => {
    set({
      DATABASE_APP_URL: app,
      DATABASE_AUDITOR_URL: auditor,
      DATABASE_WORKER_URL: workerUrl,
      DATABASE_QUEUE_URL: queueUrl,
    });
    const e = workerEnv();
    expect(e.DATABASE_WORKER_URL).toBe(workerUrl);
    expect(e.DATABASE_QUEUE_URL).toBe(queueUrl);
    expect(Object.keys(e)).not.toContain('AUTH_SECRET');
    expect(Object.keys(e)).not.toContain('DATABASE_AUTH_URL');
  });
});
