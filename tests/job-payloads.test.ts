import { describe, expect, it } from 'vitest';
import {
  JOB_PAYLOADS,
  JOB_TRIGGERS,
  JobPayloadError,
  MAX_START_AFTER_HOURS,
  parseJob,
  QUEUE_NAMES,
  type QueueName,
  singletonKeyFor,
  singletonKeyValid,
} from '../src/platform/jobs';
import { INVALID, INVALID_KEYS, VALID } from './fixtures/job-payload-cases';

// Unit test (no database): the Zod payload schemas admit IDs, hashes, integer revisions and trigger
// codes only (docs/plans/stage-1.md §D.2, §E.2), and a job's singleton key is the key derived from its
// payload (review of slice 1.1). tests/job-outbox.test.ts holds the table's CHECKs to the same cases.

describe('job payloads (Zod)', () => {
  it('has one schema per queue of §E.2', () => {
    expect(Object.keys(JOB_PAYLOADS).sort()).toEqual([...QUEUE_NAMES].sort());
    expect(QUEUE_NAMES).toHaveLength(11);
  });

  it.each(VALID.map((c) => [c.queue, c] as const))(
    'accepts a %s payload with its derived key',
    (queue, c) => {
      expect(parseJob(queue, c.payload, c.key)).toEqual(c.payload);
      expect(singletonKeyFor(queue, c.payload as never, c.extra)).toBe(c.key);
      expect(singletonKeyValid(queue, c.payload, c.key)).toBe(true);
    },
  );

  it.each(INVALID.map((c) => [c.why, c.queue, c.payload] as const))('refuses %s', (_why, queue, payload) => {
    expect(() => parseJob(queue as QueueName, payload, 'retention:2026-12-13')).toThrow(JobPayloadError);
  });

  it.each(INVALID_KEYS.map((c) => [c.why, c] as const))('refuses a key that is %s', (_why, c) => {
    expect(singletonKeyValid(c.queue, c.payload, c.key)).toBe(false);
    if (JOB_PAYLOADS[c.queue].safeParse(c.payload).success) {
      expect(() => parseJob(c.queue, c.payload, c.key)).toThrow(/not the key derived/);
    }
  });

  it('derives no key without the version or slot the payload does not hold', () => {
    const scan = VALID[1];
    if (!scan) throw new Error('fixture');
    expect(() => singletonKeyFor('intake.parse', scan.payload as never)).toThrow(JobPayloadError);
    expect(() => singletonKeyFor('intake.parse', scan.payload as never, { version: 'Parser 1' })).toThrow(
      JobPayloadError,
    );
    expect(() => singletonKeyFor('retention.sweep', { trigger: 'schedule' })).toThrow(JobPayloadError);
    expect(() => singletonKeyFor('retention.sweep', { trigger: 'schedule' }, { slot: 'later' })).toThrow(
      JobPayloadError,
    );
  });

  it(`refuses a start more than ${MAX_START_AFTER_HOURS} hours away`, () => {
    const payload = { trigger: 'schedule' };
    const key = 'retention:2026-12-13';
    const hours = (h: number) => new Date(Date.now() + h * 3_600_000);
    expect(parseJob('retention.sweep', payload, key, hours(MAX_START_AFTER_HOURS - 0.01))).toEqual(payload);
    expect(() => parseJob('retention.sweep', payload, key, hours(MAX_START_AFTER_HOURS + 0.01))).toThrow(
      /startAfter/,
    );
    expect(() => parseJob('retention.sweep', payload, key, new Date('9999-12-31T00:00:00Z'))).toThrow(
      /startAfter/,
    );
    expect(() => parseJob('retention.sweep', payload, key, new Date(Number.NaN))).toThrow(/startAfter/);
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
