import type { QueueName, SingletonKeyExtra } from '../../src/platform/jobs';

// Job payloads the outbox must accept or refuse. Used by the unit test of the Zod schemas
// (tests/job-payloads.test.ts) and by the database test of the table's CHECK (tests/job-outbox.test.ts),
// so the two encodings are held to the same cases; likewise for the singleton keys (§E.2, migration
// 20261213140000). All values are fictional.

export const IDS = {
  attachment: '0193a000-0000-7000-8000-000000000001',
  submission: '0193a000-0000-7000-8000-000000000002',
  topic: '0193a000-0000-7000-8000-000000000003',
  contentText: '0193a000-0000-7000-8000-000000000004',
} as const;
export const SHA = 'a'.repeat(64);

/**
 * Accepted payloads, each with the singleton key §E.2 derives from it and, where the payload does not
 * hold all of the key, the version or slot singletonKeyFor needs.
 */
export const VALID: readonly {
  queue: QueueName;
  payload: Record<string, unknown>;
  key: string;
  extra?: SingletonKeyExtra;
}[] = [
  {
    queue: 'intake.scan',
    payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'upload' },
    key: `scan:${IDS.attachment}`,
  },
  {
    queue: 'intake.parse',
    payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'scan_clean' },
    key: `parse:${IDS.attachment}:parser-1.2.0`,
    extra: { version: 'parser-1.2.0' },
  },
  {
    queue: 'intake.transcribe',
    payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'scan_clean' },
    key: `stt:${IDS.attachment}:engine-3`,
    extra: { version: 'engine-3' },
  },
  {
    queue: 'intake.draft_card',
    payload: { submission_id: IDS.submission, sha256: SHA, trigger: 'segments_changed' },
    key: `card:${IDS.submission}:${SHA}`,
  },
  {
    queue: 'scoring.score',
    payload: { topic_id: IDS.topic, revision: 1, trigger: 'registration' },
    key: `score:${IDS.topic}:1:registration`,
  },
  {
    queue: 'scoring.score',
    payload: { topic_id: IDS.topic, revision: 999_999_999, trigger: 'manual' },
    key: `score:${IDS.topic}:999999999:manual`,
  },
  {
    queue: 'duplicates.search',
    payload: { topic_id: IDS.topic, revision: 2, trigger: 'resubmission' },
    key: `dup:${IDS.topic}:2`,
  },
  {
    queue: 'content.translate',
    payload: { content_text_id: IDS.contentText, trigger: 'translate_kk' },
    key: `tr:${IDS.contentText}:kk`,
  },
  {
    queue: 'attachments.rescan',
    payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'signature_update' },
    key: `rescan:${IDS.attachment}:27064.1`,
    extra: { version: '27064.1' },
  },
  {
    queue: 'retention.sweep',
    payload: { trigger: 'schedule' },
    key: 'retention:2026-12-13',
    extra: { slot: '2026-12-13' },
  },
  {
    queue: 'storage.orphan_sweep',
    payload: { trigger: 'run_now' },
    key: 'orphans:2026-w50',
    extra: { slot: '2026-w50' },
  },
  {
    queue: 'llm.ledger_reconcile',
    payload: { trigger: 'schedule' },
    key: 'ledger:20261213t1015',
    extra: { slot: '20261213t1015' },
  },
];

const scan = { attachment_id: IDS.attachment, sha256: SHA, trigger: 'upload' };
const score = { topic_id: IDS.topic, revision: 1, trigger: 'registration' };

export const INVALID: readonly { why: string; queue: string; payload: unknown }[] = [
  {
    why: 'free text in an extra key',
    queue: 'intake.scan',
    payload: { ...scan, note: 'call the supplier tomorrow' },
  },
  {
    why: 'free text as the trigger',
    queue: 'intake.scan',
    payload: { ...scan, trigger: 'the author asked again' },
  },
  {
    why: 'free text as an ID',
    queue: 'intake.scan',
    payload: { ...scan, attachment_id: 'quarterly plan.pdf' },
  },
  {
    why: 'upper-case UUID',
    queue: 'intake.scan',
    payload: { ...scan, attachment_id: IDS.attachment.toUpperCase() },
  },
  { why: 'short hash', queue: 'intake.scan', payload: { ...scan, sha256: 'abc' } },
  { why: 'upper-case hash', queue: 'intake.scan', payload: { ...scan, sha256: 'A'.repeat(64) } },
  { why: 'a key of another queue', queue: 'intake.scan', payload: { ...scan, topic_id: IDS.topic } },
  {
    why: 'a missing key',
    queue: 'intake.scan',
    payload: { attachment_id: IDS.attachment, trigger: 'upload' },
  },
  { why: 'revision as a string', queue: 'scoring.score', payload: { ...score, revision: '1' } },
  { why: 'revision zero', queue: 'scoring.score', payload: { ...score, revision: 0 } },
  { why: 'fractional revision', queue: 'scoring.score', payload: { ...score, revision: 1.5 } },
  {
    why: 'revision above nine digits',
    queue: 'scoring.score',
    payload: { ...score, revision: 1_000_000_000 },
  },
  { why: 'nested object', queue: 'retention.sweep', payload: { trigger: { text: 'schedule' } } },
  { why: 'array payload', queue: 'retention.sweep', payload: ['schedule'] },
  { why: 'null payload', queue: 'retention.sweep', payload: null },
  { why: 'unknown queue', queue: 'audit.checkpoint', payload: { trigger: 'schedule' } },
];

const OTHER_ID = '0193a000-0000-7000-8000-000000000009';
const translate = { content_text_id: IDS.contentText, trigger: 'translate_kk' };
const sweep = { trigger: 'schedule' };

/** Keys that are not the key derived from the payload: free text, another subject's key, a bad slot. */
export const INVALID_KEYS: readonly {
  why: string;
  queue: QueueName;
  payload: Record<string, unknown>;
  key: string;
}[] = [
  { why: 'another attachment', queue: 'intake.scan', payload: scan, key: `scan:${OTHER_ID}` },
  { why: 'text after the scan key', queue: 'intake.scan', payload: scan, key: `scan:${IDS.attachment}:note` },
  {
    why: 'a parse key without a version',
    queue: 'intake.parse',
    payload: scan,
    key: `parse:${IDS.attachment}:`,
  },
  {
    why: 'a version of 33 characters',
    queue: 'intake.parse',
    payload: scan,
    key: `parse:${IDS.attachment}:${'v'.repeat(33)}`,
  },
  {
    why: 'a version starting with a dot',
    queue: 'intake.transcribe',
    payload: scan,
    key: `stt:${IDS.attachment}:.1`,
  },
  {
    why: 'the parse key on the scan queue',
    queue: 'intake.scan',
    payload: scan,
    key: `parse:${IDS.attachment}:1`,
  },
  {
    why: 'another hash',
    queue: 'intake.draft_card',
    payload: { submission_id: IDS.submission, sha256: SHA, trigger: 'segments_changed' },
    key: `card:${IDS.submission}:${'b'.repeat(64)}`,
  },
  {
    why: 'another revision',
    queue: 'scoring.score',
    payload: score,
    key: `score:${IDS.topic}:2:registration`,
  },
  { why: 'another trigger', queue: 'scoring.score', payload: score, key: `score:${IDS.topic}:1:manual` },
  {
    why: 'a score key without its trigger',
    queue: 'scoring.score',
    payload: score,
    key: `score:${IDS.topic}:1`,
  },
  {
    why: 'a trigger in a duplicates key',
    queue: 'duplicates.search',
    payload: score,
    key: `dup:${IDS.topic}:1:registration`,
  },
  {
    why: 'a locale the trigger does not name',
    queue: 'content.translate',
    payload: translate,
    key: `tr:${IDS.contentText}:ru`,
  },
  { why: 'a sweep key in words', queue: 'retention.sweep', payload: sweep, key: 'retention:later' },
  { why: 'month 13', queue: 'retention.sweep', payload: sweep, key: 'retention:2026-13-01' },
  { why: 'text after the date', queue: 'retention.sweep', payload: sweep, key: 'retention:2026-12-13:x' },
  { why: 'the key of another sweep', queue: 'retention.sweep', payload: sweep, key: 'orphans:2026-w50' },
  { why: 'week 54', queue: 'storage.orphan_sweep', payload: sweep, key: 'orphans:2026-w54' },
  { why: 'a date as the week', queue: 'storage.orphan_sweep', payload: sweep, key: 'orphans:2026-12-13' },
  { why: 'a counter as the slot', queue: 'llm.ledger_reconcile', payload: sweep, key: 'ledger:concurrent:1' },
  { why: 'minute 60', queue: 'llm.ledger_reconcile', payload: sweep, key: 'ledger:20261213t1060' },
];
