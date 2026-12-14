import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db, sql, withActor } from '../src/platform/db';
import {
  InMemoryJobQueue,
  JOB_PAYLOADS,
  JobPayloadError,
  OutboxJobQueue,
  type QueueName,
} from '../src/platform/jobs';
import { dispatchBatch, type OutboxRow, startDispatcher } from '../src/worker/dispatcher';
import { createPipelineQueues, PGBOSS_SCHEMA } from '../src/worker/worker';
import { IDS, INVALID, INVALID_KEYS, SHA, VALID } from './fixtures/job-payload-cases';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The job outbox and its dispatcher (docs/plans/stage-1.md §B "Job outbox", §E.1; DB, runs here):
// a rolled-back enqueue leaves no row; the CHECK refuses free text exactly where the Zod schemas do;
// the singleton key is the key derived from the payload and a job starts at most 24 hours later (review
// of slice 1.1, migration 20261213140000); two dispatchers hand every row to pg-boss exactly once; a
// crash between pg-boss `send` and the dispatch mark leaves neither. The dispatcher and pg-boss run as
// the queue role (migration 20261213160000). All data is fictional.

const log = pino({ level: 'silent' });
const outbox = new OutboxJobQueue();
const ACTOR = '0193a000-0000-7000-8000-0000000000aa';

let t: TestDatabase;
let boss: PgBoss;

beforeAll(async () => {
  t = await createTestDatabase();
  boss = new PgBoss({
    connectionString: t.urls.queue,
    schema: PGBOSS_SCHEMA,
    createSchema: false,
    migrate: true,
    supervise: false,
    schedule: false,
    max: 4,
  });
  boss.on('error', () => undefined);
  await boss.start();
  await createPipelineQueues(boss);
});

afterAll(async () => {
  await boss?.stop({ graceful: false, timeout: 1000 });
  await t?.close();
});

async function outboxRows(
  key: string,
): Promise<{ queue: string; dispatched: boolean; start_after: Date | null }[]> {
  const { rows } = await sql<{ queue: string; dispatched: boolean; start_after: Date | null }>`
    select queue, dispatched_at is not null as dispatched, start_after
      from tema.job_outbox where singleton_key = ${key} order by id`.execute(t.owner);
  return rows;
}

/** Undispatched rows, all of them handed over before a test starts its own. */
async function drain(): Promise<void> {
  for (;;) {
    const r = await dispatchBatch({ db: t.queue, boss, log });
    if (r.dispatched === 0) return;
  }
}

async function pgbossJobs(queue: QueueName, key: string): Promise<number> {
  return (await boss.findJobs(queue, { key })).length;
}

describe('tema.job_outbox: what may be enqueued', () => {
  it('holds the payload CHECK to the same cases as the Zod schemas', async () => {
    for (const c of VALID) {
      const { rows } = await sql<{ ok: boolean }>`
        select tema.job_payload_valid(${c.queue}, ${JSON.stringify(c.payload)}::jsonb) as ok`.execute(t.app);
      expect(rows[0]?.ok, `${c.queue} ${JSON.stringify(c.payload)}`).toBe(true);
      expect(JOB_PAYLOADS[c.queue].safeParse(c.payload).success).toBe(true);
    }
    for (const c of INVALID) {
      const payload = c.payload === null ? null : JSON.stringify(c.payload);
      const { rows } = await sql<{ ok: boolean }>`
        select tema.job_payload_valid(${c.queue}, ${payload}::jsonb) as ok`.execute(t.app);
      expect(rows[0]?.ok, c.why).toBe(false);
    }
  });

  it('holds the singleton key CHECK to the same cases as singletonKeyValid', async () => {
    for (const c of VALID) {
      const { rows } = await sql<{ ok: boolean }>`
        select tema.job_singleton_key_valid(${c.queue}, ${JSON.stringify(c.payload)}::jsonb, ${c.key}) as ok`.execute(
        t.worker,
      );
      expect(rows[0]?.ok, c.key).toBe(true);
    }
    for (const c of INVALID_KEYS) {
      const { rows } = await sql<{ ok: boolean }>`
        select tema.job_singleton_key_valid(${c.queue}, ${JSON.stringify(c.payload)}::jsonb, ${c.key}) as ok`.execute(
        t.worker,
      );
      expect(rows[0]?.ok, c.why).toBe(false);
    }
    const nulls = await sql<{ a: boolean; b: boolean; c: boolean }>`
      select tema.job_singleton_key_valid('intake.scan', null, 'scan:x') as a,
             tema.job_singleton_key_valid('intake.scan', '{"trigger":"upload"}', 'scan:') as b,
             tema.job_singleton_key_valid('retention.sweep', '{"trigger":"schedule"}', null) as c`.execute(
      t.worker,
    );
    expect(nulls.rows).toEqual([{ a: false, b: false, c: false }]);
  });

  it('refuses a key not derived from the payload, and a start more than 24 hours away, when the code is bypassed', async () => {
    const insert = (key: string, startAfter: string | null = null) =>
      sql`insert into tema.job_outbox (queue, singleton_key, payload, start_after)
          values ('retention.sweep', ${key}, '{"trigger":"schedule"}', now() + ${startAfter}::interval)`.execute(
        t.worker,
      );
    for (const key of ['retention:later', 'retention:the-author-asked', `scan:${IDS.attachment}`]) {
      await expect(insert(key), key).rejects.toMatchObject({
        code: '23514',
        constraint: 'job_outbox_singleton_key_derived',
      });
    }
    await expect(insert('retention:2026-12-20', '25 hours')).rejects.toMatchObject({
      code: '23514',
      constraint: 'job_outbox_start_after_bound',
    });
    await expect(insert('retention:2026-12-20', '9000 years')).rejects.toMatchObject({ code: '23514' });
    await insert('retention:2026-12-20', '23 hours');
    expect(await outboxRows('retention:2026-12-20')).toHaveLength(1);
    expect(await outboxRows('retention:later')).toEqual([]);
    await drain();
  });

  it('refuses free text in the database even when the code is bypassed', async () => {
    const insert = (payload: unknown) =>
      sql`insert into tema.job_outbox (queue, singleton_key, payload)
          values ('intake.scan', ${`scan:${IDS.attachment}`}, ${JSON.stringify(payload)}::jsonb)`.execute(
        t.worker,
      );
    await expect(
      insert({
        attachment_id: VALID[0]?.payload.attachment_id,
        sha256: SHA,
        trigger: 'upload',
        note: 'please call me',
      }),
    ).rejects.toMatchObject({ code: '23514', constraint: 'job_outbox_payload_check' });
    await expect(
      insert({ attachment_id: 'quarterly plan.pdf', sha256: SHA, trigger: 'upload' }),
    ).rejects.toMatchObject({
      code: '23514',
    });
    await expect(
      sql`insert into tema.job_outbox (queue, singleton_key, payload)
          values ('retention.sweep', 'Free Text Key', '{"trigger":"schedule"}')`.execute(t.app),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      sql`insert into tema.job_outbox (queue, singleton_key, payload)
          values ('audit.checkpoint', 'x', '{"trigger":"schedule"}')`.execute(t.app),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await outboxRows(`scan:${IDS.attachment}`)).toEqual([]);
  });

  it('refuses a free-text payload in code before it reaches the database', async () => {
    await expect(
      t.worker.transaction().execute((tx) =>
        outbox.send('retention.sweep', { trigger: 'the author asked' } as never, {
          db: tx,
          singletonKey: 'retention:2026-12-01',
        }),
      ),
    ).rejects.toThrow(JobPayloadError);
    await expect(
      t.worker
        .transaction()
        .execute((tx) =>
          outbox.send(
            'retention.sweep',
            { trigger: 'schedule' },
            { db: tx, singletonKey: 'retention:later' },
          ),
        ),
    ).rejects.toThrow(/not the key derived/);
    await expect(
      t.worker
        .transaction()
        .execute((tx) =>
          outbox.send(
            'retention.sweep',
            { trigger: 'schedule' },
            { db: tx, singletonKey: 'retention:2026-12-01', startAfter: new Date('9999-12-31T00:00:00Z') },
          ),
        ),
    ).rejects.toThrow(/startAfter/);
    expect(await outboxRows('retention:2026-12-01')).toEqual([]);
  });

  it('is insert-only except for the one-time dispatch mark', async () => {
    await t.app
      .transaction()
      .execute((tx) =>
        outbox.send(
          'llm.ledger_reconcile',
          { trigger: 'schedule' },
          { db: tx, singletonKey: 'ledger:20261213t0000' },
        ),
      );
    await expect(sql`delete from tema.job_outbox`.execute(t.owner)).rejects.toThrow();
    await expect(sql`truncate tema.job_outbox`.execute(t.owner)).rejects.toThrow();
    await expect(
      sql`update tema.job_outbox set payload = '{"trigger":"manual"}' where singleton_key = 'ledger:20261213t0000'`.execute(
        t.owner,
      ),
    ).rejects.toThrow(/only change/);
    await expect(
      sql`update tema.job_outbox set singleton_key = 'ledger:20261213t0015' where singleton_key = 'ledger:20261213t0000'`.execute(
        t.queue,
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await drain();
    await expect(
      sql`update tema.job_outbox set dispatched_at = now() where singleton_key = 'ledger:20261213t0000'`.execute(
        t.owner,
      ),
    ).rejects.toThrow(/already dispatched/);
    expect(await outboxRows('ledger:20261213t0000')).toMatchObject([{ dispatched: true }]);
  });
});

describe('OutboxJobQueue.send', () => {
  it('enqueues in the caller transaction: a rollback leaves no row (worker and actor-bound app)', async () => {
    const boom = new Error('state change failed');
    await expect(
      t.worker.transaction().execute(async (tx) => {
        await outbox.send(
          'scoring.score',
          { topic_id: IDS.topic, revision: 7, trigger: 'registration' },
          {
            db: tx,
            singletonKey: `score:${IDS.topic}:7:registration`,
          },
        );
        throw boom;
      }),
    ).rejects.toBe(boom);
    await expect(
      withActor(t.app, { userId: ACTOR }, async (tx) => {
        await outbox.send(
          'retention.sweep',
          { trigger: 'manual' },
          { db: tx, singletonKey: 'retention:2026-12-02' },
        );
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(await outboxRows(`score:${IDS.topic}:7:registration`)).toEqual([]);
    expect(await outboxRows('retention:2026-12-02')).toEqual([]);
  });

  it('returns null for a second enqueue of a job that is still waiting, and enqueues it again once dispatched', async () => {
    await drain();
    const send = () =>
      t.worker
        .transaction()
        .execute((tx) =>
          outbox.send(
            'retention.sweep',
            { trigger: 'schedule' },
            { db: tx, singletonKey: 'retention:2026-12-13' },
          ),
        );
    expect(await send()).toBe('retention.sweep/retention:2026-12-13');
    expect(await send()).toBeNull();
    await drain();
    expect(await send()).toBe('retention.sweep/retention:2026-12-13');
    expect((await outboxRows('retention:2026-12-13')).map((r) => r.dispatched)).toEqual([true, false]);
    await drain();
  });

  it('lets the application and worker roles enqueue but not read or mark the outbox; the queue role does both', async () => {
    await withActor(t.app, { userId: ACTOR }, (tx) =>
      outbox.send(
        'storage.orphan_sweep',
        { trigger: 'manual' },
        { db: tx, singletonKey: 'orphans:2026-w49' },
      ),
    );
    expect(await outboxRows('orphans:2026-w49')).toHaveLength(1);
    // Since 20261213160000 the application role has no read or dispatch power over the outbox, with or
    // without an actor (DL-F05 follow-up): only the queue role reads and marks it.
    for (const db of [t.app, t.worker]) {
      await expect(sql`select 1 from tema.job_outbox`.execute(db)).rejects.toMatchObject({ code: '42501' });
      await expect(
        sql`update tema.job_outbox set dispatched_at = now() where dispatched_at is null`.execute(db),
      ).rejects.toMatchObject({ code: '42501' });
    }
    await expect(
      withActor(t.app, { userId: ACTOR }, (tx) => sql`select 1 from tema.job_outbox`.execute(tx)),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      sql`insert into tema.job_outbox (queue, singleton_key, payload) values ('retention.sweep', 'retention:2026-12-03', '{"trigger":"manual"}')
          returning id`.execute(t.worker),
    ).rejects.toMatchObject({ code: '42501' });
    // The queue role enqueues nothing: it only hands rows over.
    await expect(
      sql`insert into tema.job_outbox (queue, singleton_key, payload) values ('retention.sweep', 'retention:2026-12-03', '{"trigger":"manual"}')`.execute(
        t.queue,
      ),
    ).rejects.toMatchObject({ code: '42501' });
    const { rows } = await sql<{ n: number }>`
      select count(*)::int as n from tema.job_outbox where dispatched_at is null`.execute(t.queue);
    expect(rows[0]?.n).toBeGreaterThan(0);
    await drain();
  });
});

describe('dispatcher', () => {
  it('hands a row to pg-boss with its singleton key and start time, and marks it', async () => {
    await drain();
    const startAfter = new Date(Date.now() + 3_600_000);
    await t.worker
      .transaction()
      .execute((tx) =>
        outbox.send(
          'retention.sweep',
          { trigger: 'schedule' },
          { db: tx, singletonKey: 'retention:2026-12-04', startAfter },
        ),
      );
    const r = await dispatchBatch({ db: t.queue, boss, log });
    expect(r).toMatchObject({ dispatched: 1, more: false });
    const [job] = await boss.findJobs('retention.sweep', { key: 'retention:2026-12-04' });
    expect(job?.data).toEqual({ trigger: 'schedule' });
    expect(job?.startAfter.getTime()).toBe(startAfter.getTime());
    expect(await outboxRows('retention:2026-12-04')).toMatchObject([{ dispatched: true }]);
  });

  it('dispatches each row exactly once under two concurrent dispatchers', async () => {
    await drain();
    // Forty 15-minute slots: 00:00 to 09:45.
    const keys = Array.from(
      { length: 40 },
      (_, i) =>
        `ledger:20261210t${String(Math.floor(i / 4)).padStart(2, '0')}${String((i % 4) * 15).padStart(2, '0')}`,
    );
    await t.app.transaction().execute(async (tx) => {
      for (const key of keys)
        await outbox.send('llm.ledger_reconcile', { trigger: 'schedule' }, { db: tx, singletonKey: key });
    });
    const sent = new Map<string, number>();
    const spy: Pick<PgBoss, 'send'> = {
      send: (async (name: string, data: object, options: { singletonKey: string }) => {
        sent.set(options.singletonKey, (sent.get(options.singletonKey) ?? 0) + 1);
        await sleep(2);
        return boss.send(name, data, options);
      }) as PgBoss['send'],
    };
    const second: Db = createDb(t.urls.queue, { max: 2 });
    try {
      const run = async (db: Db) => {
        let total = 0;
        for (;;) {
          const r = await dispatchBatch({ db, boss: spy, log, batchSize: 3 });
          total += r.dispatched;
          if (r.dispatched === 0) return total;
        }
      };
      const [a, b] = await Promise.all([run(t.queue), run(second)]);
      expect(a + b).toBe(keys.length);
      expect(a).toBeGreaterThan(0);
      expect(b).toBeGreaterThan(0);
    } finally {
      await second.destroy();
    }
    expect([...sent.keys()].sort()).toEqual([...keys].sort());
    expect([...sent.values()].every((n) => n === 1)).toBe(true);
    for (const key of keys) expect(await pgbossJobs('llm.ledger_reconcile', key), key).toBe(1);
    const { rows } = await sql<{ n: number }>`
      select count(*)::int as n from tema.job_outbox
       where singleton_key = any(${keys}) and dispatched_at is null`.execute(t.owner);
    expect(rows[0]?.n).toBe(0);
  });

  it('dispatches a row whose enqueuing transaction began after the dispatch transaction and committed before its scan', async () => {
    // Review of slice 1.1: created_at is the enqueuer's transaction start and dispatched_at was the
    // dispatcher's (now()), so this interleaving broke the CHECK dispatched_at >= created_at (23514)
    // and rolled back the whole batch.
    await drain();
    const dispatcherConn = new pg.Client({ connectionString: t.urls.queue });
    const enqueuerConn = new pg.Client({ connectionString: t.urls.worker });
    dispatcherConn.on('error', () => undefined);
    enqueuerConn.on('error', () => undefined);
    await dispatcherConn.connect();
    await enqueuerConn.connect();
    const key = 'retention:2026-11-30';
    try {
      await dispatcherConn.query('begin');
      // Fix the dispatcher transaction's start time before the enqueuer starts.
      await dispatcherConn.query('select now()');
      await sleep(20);
      await enqueuerConn.query('begin');
      await enqueuerConn.query(
        `insert into tema.job_outbox (queue, singleton_key, payload) values ('retention.sweep', $1, '{"trigger":"schedule"}')`,
        [key],
      );
      await enqueuerConn.query('commit');
      const locked = await dispatcherConn.query<{ id: string }>(
        `select id::text as id from tema.job_outbox where dispatched_at is null order by id for update skip locked`,
      );
      expect(locked.rows).toHaveLength(1);
      const marked = await dispatcherConn.query(
        `update tema.job_outbox set dispatched_at = clock_timestamp() where id = any($1::bigint[]) and dispatched_at is null`,
        [locked.rows.map((r) => r.id)],
      );
      expect(marked.rowCount).toBe(1);
      await dispatcherConn.query('commit');
    } finally {
      await dispatcherConn.query('rollback').catch(() => undefined);
      await dispatcherConn.end();
      await enqueuerConn.end();
    }
    const { rows } = await sql<{ ok: boolean }>`
      select dispatched_at >= created_at as ok from tema.job_outbox where singleton_key = ${key}`.execute(
      t.owner,
    );
    expect(rows).toEqual([{ ok: true }]);
  });

  it('leaves neither the pg-boss job nor the mark when it crashes between send and update', async () => {
    await drain();
    await t.worker
      .transaction()
      .execute((tx) =>
        outbox.send(
          'storage.orphan_sweep',
          { trigger: 'schedule' },
          { db: tx, singletonKey: 'orphans:2026-w48' },
        ),
      );
    const crash = new Error('crash after send');
    let accepted: string | null = null;
    await expect(
      dispatchBatch({
        db: t.queue,
        boss,
        log,
        afterSend: (row: OutboxRow, jobId) => {
          expect(row.singleton_key).toBe('orphans:2026-w48');
          accepted = jobId;
          throw crash;
        },
      }),
    ).rejects.toBe(crash);
    expect(accepted).toMatch(/^[0-9a-f-]{36}$/);
    expect(await pgbossJobs('storage.orphan_sweep', 'orphans:2026-w48')).toBe(0);
    expect(await outboxRows('orphans:2026-w48')).toMatchObject([{ dispatched: false }]);

    expect(await dispatchBatch({ db: t.queue, boss, log })).toMatchObject({ dispatched: 1 });
    expect(await pgbossJobs('storage.orphan_sweep', 'orphans:2026-w48')).toBe(1);
    expect(await outboxRows('orphans:2026-w48')).toMatchObject([{ dispatched: true }]);
  });

  it('wakes on the outbox notification, well before its poll interval', async () => {
    await drain();
    const dispatcher = startDispatcher({ db: t.queue, boss, log, listenUrl: t.urls.queue, pollMs: 60_000 });
    try {
      await dispatcher.drained();
      await t.worker.transaction().execute((tx) =>
        outbox.send(
          'content.translate',
          { content_text_id: IDS.contentText, trigger: 'translate_ru' },
          {
            db: tx,
            singletonKey: `tr:${IDS.contentText}:ru`,
          },
        ),
      );
      const deadline = Date.now() + 10_000;
      while ((await outboxRows(`tr:${IDS.contentText}:ru`))[0]?.dispatched !== true && Date.now() < deadline)
        await sleep(50);
      expect(await outboxRows(`tr:${IDS.contentText}:ru`)).toMatchObject([{ dispatched: true }]);
      expect(await pgbossJobs('content.translate', `tr:${IDS.contentText}:ru`)).toBe(1);
    } finally {
      await dispatcher.stop();
    }
  });
});

describe('InMemoryJobQueue', () => {
  it('records committed sends and drops rolled-back ones, with the same duplicate rule', async () => {
    const q = new InMemoryJobQueue();
    await t.worker.transaction().execute(async (tx) => {
      expect(
        await q.send(
          'retention.sweep',
          { trigger: 'schedule' },
          { db: tx, singletonKey: 'retention:2026-12-05' },
        ),
      ).toBe('retention.sweep/retention:2026-12-05');
      expect(
        await q.send(
          'retention.sweep',
          { trigger: 'schedule' },
          { db: tx, singletonKey: 'retention:2026-12-05' },
        ),
      ).toBeNull();
    });
    await expect(
      t.worker.transaction().execute(async (tx) => {
        await q.send(
          'storage.orphan_sweep',
          { trigger: 'manual' },
          { db: tx, singletonKey: 'orphans:2026-w47' },
        );
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    expect((await q.committed(t.worker)).map((j) => `${j.queue}/${j.singletonKey}`)).toEqual([
      'retention.sweep/retention:2026-12-05',
    ]);
    expect(await q.dispatchAll(t.worker)).toHaveLength(1);
    await t.worker.transaction().execute(async (tx) => {
      expect(
        await q.send(
          'retention.sweep',
          { trigger: 'schedule' },
          { db: tx, singletonKey: 'retention:2026-12-05' },
        ),
      ).not.toBeNull();
    });
    expect(await q.committed(t.worker)).toHaveLength(2);
    await expect(
      t.worker
        .transaction()
        .execute((tx) =>
          q.send('retention.sweep', { note: 'x' } as never, { db: tx, singletonKey: 'retention:2026-12-06' }),
        ),
    ).rejects.toThrow(JobPayloadError);
    expect(await outboxRows('retention:2026-12-05')).toEqual([]);
  });
});
