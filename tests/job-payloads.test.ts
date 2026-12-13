import { describe, expect, it } from 'vitest';
import {
  JOB_PAYLOADS,
  JOB_TRIGGERS,
  JobPayloadError,
  parseJob,
  QUEUE_NAMES,
  type QueueName,
} from '../src/platform/jobs';
import { INVALID, VALID } from './fixtures/job-payload-cases';

// Unit test (no database): the Zod payload schemas admit IDs, hashes, integer revisions and trigger
// codes only (docs/plans/stage-1.md §D.2, §E.2). tests/job-outbox.test.ts holds the table's CHECK to the
// same cases.

describe('job payloads (Zod)', () => {
  it('has one schema per queue of §E.2', () => {
    expect(Object.keys(JOB_PAYLOADS).sort()).toEqual([...QUEUE_NAMES].sort());
    expect(QUEUE_NAMES).toHaveLength(11);
  });

  it.each(VALID.map((c) => [c.queue, c.payload] as const))('accepts a %s payload', (queue, payload) => {
    expect(parseJob(queue, payload, 'k:1')).toEqual(payload);
  });

  it.each(INVALID.map((c) => [c.why, c.queue, c.payload] as const))('refuses %s', (_why, queue, payload) => {
    expect(() => parseJob(queue as QueueName, payload, 'k:1')).toThrow(JobPayloadError);
  });

  it('refuses a singleton key that is not a technical key', () => {
    const payload = { trigger: 'schedule' };
    for (const key of ['', 'Upper', 'has space', 'semi;colon', 'x'.repeat(201)]) {
      expect(() => parseJob('retention.sweep', payload, key), key).toThrow(JobPayloadError);
    }
    expect(parseJob('retention.sweep', payload, `retention:2026-12-13`)).toEqual(payload);
  });

  it('names the refused keys, never their values', () => {
    const secret = 'call the supplier tomorrow';
    try {
      parseJob('intake.scan', { attachment_id: secret, sha256: 'x', trigger: 'upload', note: secret }, 'k');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(JobPayloadError);
      const message = (err as Error).message;
      expect(message).toContain('attachment_id');
      expect(message).toContain('note');
      expect(message).not.toContain(secret);
    }
  });

  it('keeps trigger codes technical', () => {
    for (const t of JOB_TRIGGERS) expect(t).toMatch(/^[a-z][a-z_]*$/);
  });
});
