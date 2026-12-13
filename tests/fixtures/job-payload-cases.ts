import type { QueueName } from '../../src/platform/jobs';

// Job payloads the outbox must accept or refuse. Used by the unit test of the Zod schemas
// (tests/job-payloads.test.ts) and by the database test of the table's CHECK (tests/job-outbox.test.ts),
// so the two encodings are held to the same cases. All values are fictional.

export const IDS = {
  attachment: '0193a000-0000-7000-8000-000000000001',
  submission: '0193a000-0000-7000-8000-000000000002',
  topic: '0193a000-0000-7000-8000-000000000003',
  contentText: '0193a000-0000-7000-8000-000000000004',
} as const;
export const SHA = 'a'.repeat(64);

export const VALID: readonly { queue: QueueName; payload: Record<string, unknown> }[] = [
  { queue: 'intake.scan', payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'upload' } },
  { queue: 'intake.parse', payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'scan_clean' } },
  {
    queue: 'intake.transcribe',
    payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'scan_clean' },
  },
  {
    queue: 'intake.draft_card',
    payload: { submission_id: IDS.submission, sha256: SHA, trigger: 'segments_changed' },
  },
  { queue: 'scoring.score', payload: { topic_id: IDS.topic, revision: 1, trigger: 'registration' } },
  { queue: 'scoring.score', payload: { topic_id: IDS.topic, revision: 999_999_999, trigger: 'manual' } },
  { queue: 'duplicates.search', payload: { topic_id: IDS.topic, revision: 2, trigger: 'resubmission' } },
  { queue: 'content.translate', payload: { content_text_id: IDS.contentText, trigger: 'translate_kk' } },
  {
    queue: 'attachments.rescan',
    payload: { attachment_id: IDS.attachment, sha256: SHA, trigger: 'signature_update' },
  },
  { queue: 'retention.sweep', payload: { trigger: 'schedule' } },
  { queue: 'storage.orphan_sweep', payload: { trigger: 'run_now' } },
  { queue: 'llm.ledger_reconcile', payload: { trigger: 'schedule' } },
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
