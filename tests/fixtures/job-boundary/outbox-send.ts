import type { Tx } from '@/platform/db';
import { OutboxJobQueue, singletonKeyFor } from '@/platform/jobs';

// Positive fixture for tests/job-enqueue-boundary.test.ts: the one enqueue path every module uses.
// `jobs.send(` here is OutboxJobQueue.send (one tema.job_outbox row in the caller's transaction),
// not pg-boss, so the boundary test must not report it. Never imported by application code.

const ATTACHMENT = '00000000-0000-7000-8000-0000000000f1';
const SHA256 = 'a'.repeat(64);

export async function enqueueScan(tx: Tx): Promise<string | null> {
  const jobs = new OutboxJobQueue();
  const payload = { attachment_id: ATTACHMENT, sha256: SHA256, trigger: 'upload' as const };
  return jobs.send('intake.scan', payload, {
    db: tx,
    singletonKey: singletonKeyFor('intake.scan', payload),
  });
}
