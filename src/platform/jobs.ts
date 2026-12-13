import { z } from 'zod';
import { type Executor, sql, type Tx } from './db';

// Pipeline job enqueueing (docs/plans/stage-1.md §D.2 "JobQueue", §E.1, §E.2).
//
// Every pipeline job is a row of tema.job_outbox, inserted in the transaction of the state change that
// causes it: a rollback removes the job together with the change. The worker's dispatcher
// (src/worker/dispatcher.ts) hands each row to pg-boss exactly once. Nothing else calls pg-boss `send`
// for a pipeline job (tests/job-enqueue-boundary.test.ts).
//
// A payload carries IDs, hashes, integer revisions and a trigger code, never a person's words. The
// Zod schemas below and the table's CHECK (tema.job_payload_valid, migration 20261213110000) state the
// same rule; tests/job-payloads.test.ts checks that they agree.

export const QUEUE_NAMES = [
  'intake.scan',
  'intake.parse',
  'intake.transcribe',
  'intake.draft_card',
  'scoring.score',
  'duplicates.search',
  'content.translate',
  'attachments.rescan',
  'retention.sweep',
  'storage.orphan_sweep',
  'llm.ledger_reconcile',
] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/** Why a job was enqueued. Technical codes; `translate_<locale>` names the target content locale. */
export const JOB_TRIGGERS = [
  'upload',
  'scan_clean',
  'segments_changed',
  'registration',
  'resubmission',
  'manual',
  'signature_update',
  'schedule',
  'run_now',
  'translate_kk',
  'translate_ru',
  'translate_en',
] as const;
export type JobTrigger = (typeof JOB_TRIGGERS)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
/** Same pattern as the table's CHECK on singleton_key. */
export const SINGLETON_KEY_RE = /^[a-z0-9_:.-]{1,200}$/;
/** Largest revision the CHECK admits (at most nine digits). */
export const MAX_JOB_REVISION = 999_999_999;

const id = z.string().regex(UUID_RE, 'a lower-case UUID');
const sha256 = z.string().regex(SHA256_RE, 'a lower-case hex SHA-256');
const revision = z.number().int().min(1).max(MAX_JOB_REVISION);
const trigger = z.enum(JOB_TRIGGERS);

const attachmentJob = z.strictObject({ attachment_id: id, sha256, trigger });
const topicJob = z.strictObject({ topic_id: id, revision, trigger });
const sweepJob = z.strictObject({ trigger });

/** The payload schema of each queue (§E.2). Strict: an unknown key is refused. */
export const JOB_PAYLOADS = {
  'intake.scan': attachmentJob,
  'intake.parse': attachmentJob,
  'intake.transcribe': attachmentJob,
  'intake.draft_card': z.strictObject({ submission_id: id, sha256, trigger }),
  'scoring.score': topicJob,
  'duplicates.search': topicJob,
  'content.translate': z.strictObject({ content_text_id: id, trigger }),
  'attachments.rescan': attachmentJob,
  'retention.sweep': sweepJob,
  'storage.orphan_sweep': sweepJob,
  'llm.ledger_reconcile': sweepJob,
} as const satisfies Record<QueueName, z.ZodType>;

export type JobPayload<Q extends QueueName> = z.infer<(typeof JOB_PAYLOADS)[Q]>;

/** The transaction of the state change that causes the job. */
export type TxHandle = Tx;

export interface SendOptions {
  db: TxHandle;
  /** Idempotency key (§E.2), e.g. `scan:<attachment_id>`. */
  singletonKey: string;
  startAfter?: Date;
}

export interface JobQueue {
  /**
   * Enqueues a job in the caller's transaction. Returns the job's key (`<queue>/<singletonKey>`), or
   * null when a job with the same queue and singleton key is still waiting to be dispatched.
   */
  send<Q extends QueueName>(queue: Q, payload: JobPayload<Q>, opts: SendOptions): Promise<string | null>;
}

export class JobPayloadError extends Error {
  constructor(
    readonly queue: string,
    readonly issues: readonly string[],
  ) {
    super(`job payload for ${queue} refused: ${issues.join('; ')}`);
    this.name = 'JobPayloadError';
  }
}

export function isQueueName(value: unknown): value is QueueName {
  return typeof value === 'string' && (QUEUE_NAMES as readonly string[]).includes(value);
}

/**
 * Validates a queue name, payload and singleton key; returns the parsed payload. Error messages name
 * the offending keys, never their values (a refused value may be free text).
 */
export function parseJob<Q extends QueueName>(
  queue: Q,
  payload: unknown,
  singletonKey: string,
): JobPayload<Q> {
  if (!isQueueName(queue)) throw new JobPayloadError(String(queue), ['unknown queue']);
  const issues: string[] = [];
  if (!SINGLETON_KEY_RE.test(singletonKey)) issues.push('singletonKey: must match [a-z0-9_:.-]{1,200}');
  const parsed = JOB_PAYLOADS[queue].safeParse(payload);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const where = issue.path.length > 0 ? issue.path.join('.') : 'payload';
      const keys = 'keys' in issue && Array.isArray(issue.keys) ? ` (${issue.keys.join(', ')})` : '';
      issues.push(`${where}: ${issue.code}${keys}`);
    }
  }
  if (issues.length > 0) throw new JobPayloadError(queue, issues);
  return parsed.data as JobPayload<Q>;
}

export function jobKey(queue: QueueName, singletonKey: string): string {
  return `${queue}/${singletonKey}`;
}

/**
 * Production queue: one tema.job_outbox row in the caller's transaction, whichever role the caller is
 * (tema_app or tema_worker). The worker role may insert but not read the outbox, so the statement has
 * neither a conflict target nor RETURNING (both need SELECT; checked on PostgreSQL 18.7, research 12):
 * a waiting duplicate is detected by the row count of `ON CONFLICT DO NOTHING`.
 */
export class OutboxJobQueue implements JobQueue {
  async send<Q extends QueueName>(
    queue: Q,
    payload: JobPayload<Q>,
    opts: SendOptions,
  ): Promise<string | null> {
    const data = parseJob(queue, payload, opts.singletonKey);
    const result = await sql`
      insert into tema.job_outbox (queue, singleton_key, payload, start_after)
      values (${queue}, ${opts.singletonKey}, ${JSON.stringify(data)}::jsonb, ${opts.startAfter ?? null})
      on conflict do nothing`.execute(opts.db);
    return Number(result.numAffectedRows ?? 0n) === 1 ? jobKey(queue, opts.singletonKey) : null;
  }
}

export interface RecordedJob {
  queue: QueueName;
  payload: unknown;
  singletonKey: string;
  startAfter: Date | null;
  /** The sending transaction's ID (pg_current_xact_id), to tell committed from rolled-back sends. */
  xid: string;
}

/**
 * Test queue: records sends instead of writing the outbox, with the same validation and the same
 * duplicate rule. A send made in a transaction that rolled back is dropped: `committed()` asks the
 * database for the status of each sending transaction (pg_xact_status).
 */
export class InMemoryJobQueue implements JobQueue {
  #recorded: RecordedJob[] = [];
  #dispatched = new Set<RecordedJob>();

  async send<Q extends QueueName>(
    queue: Q,
    payload: JobPayload<Q>,
    opts: SendOptions,
  ): Promise<string | null> {
    const data = parseJob(queue, payload, opts.singletonKey);
    const { rows } = await sql<{ xid: string }>`select pg_current_xact_id()::text as xid`.execute(opts.db);
    const xid = rows[0]?.xid;
    if (!xid) throw new Error('InMemoryJobQueue: no transaction ID');
    const live = await this.#live(opts.db, xid);
    if (
      live.some((j) => j.queue === queue && j.singletonKey === opts.singletonKey && !this.#dispatched.has(j))
    ) {
      return null;
    }
    this.#recorded.push({
      queue,
      payload: data,
      singletonKey: opts.singletonKey,
      startAfter: opts.startAfter ?? null,
      xid,
    });
    return jobKey(queue, opts.singletonKey);
  }

  /** Jobs whose sending transaction committed, in send order. Rolled-back sends are forgotten. */
  async committed(db: Executor): Promise<RecordedJob[]> {
    const statuses = await this.#statuses(db);
    this.#recorded = this.#recorded.filter((j) => statuses.get(j.xid) !== 'aborted');
    return this.#recorded.filter((j) => statuses.get(j.xid) === 'committed');
  }

  /** Marks the committed jobs as handed over, as the dispatcher would; a later send may repeat them. */
  async dispatchAll(db: Executor): Promise<RecordedJob[]> {
    const jobs = (await this.committed(db)).filter((j) => !this.#dispatched.has(j));
    for (const j of jobs) this.#dispatched.add(j);
    return jobs;
  }

  clear(): void {
    this.#recorded = [];
    this.#dispatched.clear();
  }

  /** Sends that are committed or still in progress (the current transaction's included). */
  async #live(db: Executor, currentXid: string): Promise<RecordedJob[]> {
    const statuses = await this.#statuses(db);
    return this.#recorded.filter((j) => j.xid === currentXid || statuses.get(j.xid) !== 'aborted');
  }

  async #statuses(db: Executor): Promise<Map<string, string>> {
    const xids = [...new Set(this.#recorded.map((j) => j.xid))];
    if (xids.length === 0) return new Map();
    const { rows } = await sql<{ xid: string; status: string | null }>`
      select x as xid, pg_xact_status(x::xid8) as status from unnest(${xids}::text[]) as x`.execute(db);
    return new Map(rows.map((r) => [r.xid, r.status ?? 'aborted']));
  }
}
