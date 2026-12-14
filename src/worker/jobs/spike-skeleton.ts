import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { assertNoPersonalData, canonicalize } from '@/modules/audit';
import type { SttEngine } from '@/modules/stt';
import { type Db, type Executor, sql } from '@/platform/db';
import { type JobPayload, OutboxJobQueue, singletonKeyFor } from '@/platform/jobs';
import type { ObjectStore } from '@/platform/object-store/port';
import type { SandboxLimits, SandboxRunner } from '@/platform/sandbox/port';
import type { PipelineJobContext, PipelineJobDefinition } from './pipeline-jobs';

// THROWAWAY: the walking skeleton of slice 1.1a (docs/plans/stage-1.md, slice 1.1a). Deleted when slice
// 1.9 lands, together with its schema `spike`, tests/spike-walking-skeleton.test.ts and
// src/worker/spike-skeleton.ts. Nothing in the product imports this file; PIPELINE_JOBS does not list these
// handlers, and only the spike's own worker passes them to startWorker (WorkerOptions.pipelineJobs).
//
// The path it proves: the app stores a fictional text file and a tone clip through the object store,
// then inserts a placeholder record, its audit entry and an `intake.parse` outbox row in one
// transaction; the dispatcher hands the row to pg-boss; step 1 runs on the pipeline handle as
// tema_worker, echoes the text through the process sandbox, takes FixedSttEngine's transcript, and in
// one transaction writes the segments, the record's state, an audit entry as the system and the
// `scoring.score` outbox row of step 2; step 2 marks the record "unscored" with its own audit entry.
// Both steps are idempotent: a redelivered job finds the record past its state and does nothing.
//
// The audit entries (deliberate deviation, recorded in docs/research/12-stage-1-spikes.md): the spike's
// actions exist only in the throwaway fixture's audit.writer_actions rows, so they are not in the
// audit module's registry (actions.ts would need catalog keys, which a spike may not add). The body is
// built with the module's canonicalize and its personal-data guard (both from the module's index), and
// sent to audit.append, whose writer rules apply unchanged. tests/spike-walking-skeleton.test.ts runs
// the same-transaction harness (tests/support/audit-same-tx.ts) over the three steps. Real pipeline
// actions go through appendAudit (slices 1.8, 1.9).

/** The spike's actions, registered by SPIKE_FIXTURE_SQL in a throwaway database only. */
export const SPIKE_ACTIONS = {
  created: { action: 'spike.created', writer: 'tema_app' },
  extracted: { action: 'spike.extracted', writer: 'tema_worker' },
  unscored: { action: 'spike.unscored', writer: 'tema_worker' },
} as const;
const SUBJECT_TYPE = 'spike_record';
const ENTRY_VERSION = 1;
/** The outbox key version of the spike's `intake.parse` rows. */
export const SPIKE_KEY_VERSION = 'spike-1';
export const SPIKE_TEXT_FILE = 'input.txt';
export const SPIKE_CLIP_FILE = 'clip.wav';
/** Objects larger than this are refused (the spike's files are a few kilobytes). */
const MAX_OBJECT_BYTES = 8 * 1024 * 1024;

/** Limits of the echo task: a technical default for a spike, not a tuned value. */
export const SPIKE_SANDBOX_LIMITS: SandboxLimits = {
  wallClockMs: 20_000,
  cpuSeconds: 10,
  memoryBytes: 512 * 1024 * 1024,
  maxFileBytes: 8 * 1024 * 1024,
  maxOpenFiles: 64,
  maxOutputBytes: 1024 * 1024,
  maxSegments: 100,
  maxSegmentChars: 100_000,
};

/**
 * The throwaway schema, run as the owner in a test or scratch database only (never a migration). Row
 * security is on and forced; the app inserts and reads records, the worker reads them, updates their
 * state columns and inserts segments. The three audit actions are registered for their writers.
 */
export const SPIKE_FIXTURE_SQL = `
create schema spike;
grant usage on schema spike to tema_app, tema_worker;

create table spike.records (
  id uuid primary key,
  company_id uuid not null references tema.companies (id),
  text_key text not null,
  text_sha256 text not null check (text_sha256 ~ '^[0-9a-f]{64}$'),
  text_size integer not null check (text_size >= 0),
  clip_key text not null,
  clip_sha256 text not null check (clip_sha256 ~ '^[0-9a-f]{64}$'),
  clip_size integer not null check (clip_size >= 0),
  state text not null default 'new' check (state in ('new', 'extracted', 'unscored')),
  extract_started_at timestamptz,
  unscore_started_at timestamptz,
  created_at timestamptz not null default now()
);
create table spike.segments (
  record_id uuid not null references spike.records (id),
  company_id uuid not null references tema.companies (id),
  source text not null check (source in ('text', 'audio')),
  ordinal integer not null check (ordinal >= 1),
  engine text not null,
  provisional boolean not null,
  text text not null,
  primary key (record_id, source, ordinal)
);
alter table spike.records enable row level security;
alter table spike.records force row level security;
alter table spike.segments enable row level security;
alter table spike.segments force row level security;

-- The owner arranges and inspects the fixture (row security is forced, so it needs a policy too).
create policy records_owner_read on spike.records for select to tema_owner using (true);
create policy segments_owner_read on spike.segments for select to tema_owner using (true);

grant select, insert on spike.records to tema_app;
create policy records_app_insert on spike.records for insert to tema_app with check (state = 'new');
create policy records_app_read on spike.records for select to tema_app using (true);
grant select on spike.segments to tema_app;
create policy segments_app_read on spike.segments for select to tema_app using (true);

grant select, update (state, extract_started_at, unscore_started_at) on spike.records to tema_worker;
create policy records_worker_read on spike.records for select to tema_worker using (true);
create policy records_worker_update on spike.records for update to tema_worker using (true) with check (true);
grant select, insert on spike.segments to tema_worker;
create policy segments_worker_read on spike.segments for select to tema_worker using (true);
create policy segments_worker_insert on spike.segments for insert to tema_worker with check (true);

insert into audit.writer_actions (writer, action, entry_version, subject_type) values
  ('${SPIKE_ACTIONS.created.writer}', '${SPIKE_ACTIONS.created.action}', ${ENTRY_VERSION}, '${SUBJECT_TYPE}'),
  ('${SPIKE_ACTIONS.extracted.writer}', '${SPIKE_ACTIONS.extracted.action}', ${ENTRY_VERSION}, '${SUBJECT_TYPE}'),
  ('${SPIKE_ACTIONS.unscored.writer}', '${SPIKE_ACTIONS.unscored.action}', ${ENTRY_VERSION}, '${SUBJECT_TYPE}');
`;

/** Installs the throwaway schema; `owner` is the owner handle of a test or scratch database. */
export async function installSpikeFixture(owner: Db): Promise<void> {
  await sql.raw(SPIKE_FIXTURE_SQL).execute(owner);
}

export interface SpikeRecordRow {
  id: string;
  company_id: string;
  text_key: string;
  text_sha256: string;
  text_size: number;
  clip_key: string;
  clip_sha256: string;
  clip_size: number;
  state: 'new' | 'extracted' | 'unscored';
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Appends one system entry about a spike record through audit.append, in the caller's transaction. */
async function appendSpikeEntry(
  tx: Executor,
  e: {
    companyId: string;
    action: string;
    recordId: string;
    before: Json;
    after: Json;
    requestId: string | null;
  },
): Promise<void> {
  assertNoPersonalData(e.before, 'before');
  assertNoPersonalData(e.after, 'after');
  const body = canonicalize({
    v: ENTRY_VERSION,
    company_id: e.companyId,
    action: e.action,
    actor_id: null,
    actor_role: 'system',
    subject_type: SUBJECT_TYPE,
    subject_id: e.recordId,
    before: e.before,
    after: e.after,
    request_id: e.requestId,
  });
  await sql`select entry_id from audit.append(${body})`.execute(tx);
}

function sha256(b: Buffer): string {
  return createHash('sha256').update(b).digest('hex');
}

async function readAll(stream: Readable, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const b = Buffer.from(chunk as Uint8Array);
    size += b.length;
    if (size > max) {
      stream.destroy();
      throw new Error('spike: an object is larger than the spike allows');
    }
    parts.push(b);
  }
  return Buffer.concat(parts);
}

/**
 * The app's side: stores the two files, then inserts the record, its audit entry and the
 * `intake.parse` outbox row in one tema_app transaction. Returns the record's ID.
 */
export async function enqueueSpikeRecord(
  app: Db,
  store: ObjectStore,
  input: { text: Buffer; clip: Buffer },
): Promise<string> {
  const id = randomUUID();
  const textKey = `spike/${id}/text`;
  const clipKey = `spike/${id}/clip`;
  await store.put({
    bucket: 'originals',
    key: textKey,
    body: Readable.from([input.text]),
    size: input.text.length,
  });
  await store.put({
    bucket: 'audio',
    key: clipKey,
    body: Readable.from([input.clip]),
    size: input.clip.length,
  });
  const textSha = sha256(input.text);
  const jobs = new OutboxJobQueue();
  await app.transaction().execute(async (tx) => {
    const holding = await sql<{ id: string }>`select tema.holding_id()::text as id`.execute(tx);
    const companyId = holding.rows[0]?.id;
    if (!companyId) throw new Error('spike: the database has no holding company');
    await sql`
      insert into spike.records (id, company_id, text_key, text_sha256, text_size, clip_key, clip_sha256, clip_size)
      values (${id}, ${companyId}, ${textKey}, ${textSha}, ${input.text.length}, ${clipKey},
              ${sha256(input.clip)}, ${input.clip.length})`.execute(tx);
    await appendSpikeEntry(tx, {
      companyId,
      action: SPIKE_ACTIONS.created.action,
      recordId: id,
      before: null,
      after: { state: 'new' },
      requestId: null,
    });
    const payload: JobPayload<'intake.parse'> = { attachment_id: id, sha256: textSha, trigger: 'upload' };
    await jobs.send('intake.parse', payload, {
      db: tx,
      singletonKey: singletonKeyFor('intake.parse', payload, { version: SPIKE_KEY_VERSION }),
    });
  });
  return id;
}

export interface SpikeDeps {
  store: ObjectStore;
  sandbox: SandboxRunner;
  stt: SttEngine;
}

async function dbNow(db: Executor): Promise<Date> {
  const r = await sql<{ at: Date }>`select clock_timestamp() as at`.execute(db);
  const at = r.rows[0]?.at;
  if (!at) throw new Error('spike: no database clock');
  return at;
}

async function recordOf(db: Executor, id: string, lock: boolean): Promise<SpikeRecordRow> {
  const r = lock
    ? await sql<SpikeRecordRow>`select * from spike.records where id = ${id} for update`.execute(db)
    : await sql<SpikeRecordRow>`select * from spike.records where id = ${id}`.execute(db);
  const row = r.rows[0];
  if (!row) throw new Error('spike: no such record');
  return row;
}

/** Step 1 (`intake.parse`): echo the text in the sandbox, transcribe the clip, write the result. */
export async function runSpikeExtract(
  payload: JobPayload<'intake.parse'>,
  ctx: PipelineJobContext,
  deps: SpikeDeps,
): Promise<object> {
  const startedAt = await dbNow(ctx.db);
  const record = await recordOf(ctx.db, payload.attachment_id, false);
  if (record.state !== 'new') return { recordId: record.id, skipped: record.state };
  if (payload.sha256 !== record.text_sha256) throw new Error('spike: the job names another text');

  const text = await readAll(
    await deps.store.get({ bucket: 'originals', key: record.text_key }),
    MAX_OBJECT_BYTES,
  );
  const clip = await readAll(
    await deps.store.get({ bucket: 'audio', key: record.clip_key }),
    MAX_OBJECT_BYTES,
  );
  if (sha256(text) !== record.text_sha256 || sha256(clip) !== record.clip_sha256) {
    throw new Error('spike: a stored object differs from its recorded hash');
  }
  const echoed = await deps.sandbox.run({
    kind: 'echo',
    jobId: randomUUID(),
    input: { file: { name: SPIKE_TEXT_FILE, sizeBytes: text.length, sha256: record.text_sha256 } },
    files: [{ name: SPIKE_TEXT_FILE, body: text }],
    limits: SPIKE_SANDBOX_LIMITS,
    signal: ctx.signal,
  });
  if (echoed.status !== 'ok') throw new Error(`spike: the sandbox failed (${echoed.reason})`);
  const transcript = await deps.stt.transcribe(
    { name: SPIKE_CLIP_FILE, sizeBytes: clip.length, sha256: record.clip_sha256 },
    { languageHints: ['en'], signal: ctx.signal },
  );

  const segments = [
    ...echoed.output.chunks.map((c) => ({
      source: 'text',
      ordinal: c.ordinal,
      engine: `${echoed.output.parser}/${echoed.output.parserVersion}`,
      provisional: false,
      text: c.text,
    })),
    ...transcript.segments.map((s, i) => ({
      source: 'audio',
      ordinal: i + 1,
      engine: `${transcript.engine}/${transcript.engineVersion}`,
      provisional: deps.stt.provisional,
      text: s.text,
    })),
  ];

  return ctx.db.transaction().execute(async (tx) => {
    const locked = await recordOf(tx, record.id, true);
    // A redelivery that ran at the same time committed first: nothing more to do.
    if (locked.state !== 'new') return { recordId: record.id, skipped: locked.state };
    for (const s of segments) {
      await sql`
        insert into spike.segments (record_id, company_id, source, ordinal, engine, provisional, text)
        values (${record.id}, ${record.company_id}, ${s.source}, ${s.ordinal}, ${s.engine}, ${s.provisional}, ${s.text})
        on conflict do nothing`.execute(tx);
    }
    await sql`
      update spike.records set state = 'extracted', extract_started_at = ${startedAt}
       where id = ${record.id}`.execute(tx);
    await appendSpikeEntry(tx, {
      companyId: record.company_id,
      action: SPIKE_ACTIONS.extracted.action,
      recordId: record.id,
      before: { state: 'new' },
      after: { state: 'extracted', segments: segments.length, provisional: deps.stt.provisional },
      requestId: ctx.jobId,
    });
    const next: JobPayload<'scoring.score'> = {
      topic_id: record.id,
      revision: 1,
      trigger: 'segments_changed',
    };
    await ctx.jobs.send('scoring.score', next, {
      db: tx,
      singletonKey: singletonKeyFor('scoring.score', next),
    });
    ctx.log.info({ recordId: record.id, segments: segments.length }, 'spike record extracted');
    return { recordId: record.id, segments: segments.length };
  });
}

/** Step 2 (`scoring.score`): mark the record "unscored", once. */
export async function runSpikeUnscore(
  payload: JobPayload<'scoring.score'>,
  ctx: PipelineJobContext,
): Promise<object> {
  const startedAt = await dbNow(ctx.db);
  return ctx.db.transaction().execute(async (tx) => {
    const record = await recordOf(tx, payload.topic_id, true);
    if (record.state === 'unscored') return { recordId: record.id, skipped: record.state };
    if (record.state !== 'extracted') throw new Error('spike: step 2 ran before step 1');
    await sql`
      update spike.records set state = 'unscored', unscore_started_at = ${startedAt}
       where id = ${record.id}`.execute(tx);
    await appendSpikeEntry(tx, {
      companyId: record.company_id,
      action: SPIKE_ACTIONS.unscored.action,
      recordId: record.id,
      before: { state: 'extracted' },
      after: { state: 'unscored' },
      requestId: ctx.jobId,
    });
    ctx.log.info({ recordId: record.id }, 'spike record unscored');
    return { recordId: record.id };
  });
}

export type SpikeStep = 'extract' | 'unscore';

/** The handlers for startWorker's `pipelineJobs`; `steps` chooses which are registered. */
export function spikeSkeletonJobs(deps: SpikeDeps, steps: readonly SpikeStep[]): PipelineJobDefinition[] {
  const jobs: PipelineJobDefinition[] = [];
  if (steps.includes('extract')) {
    const extract: PipelineJobDefinition<'intake.parse'> = {
      name: 'intake.parse',
      run: (p, ctx) => runSpikeExtract(p, ctx, deps),
    };
    jobs.push(extract as PipelineJobDefinition);
  }
  if (steps.includes('unscore')) {
    const unscore: PipelineJobDefinition<'scoring.score'> = { name: 'scoring.score', run: runSpikeUnscore };
    jobs.push(unscore as PipelineJobDefinition);
  }
  return jobs;
}
