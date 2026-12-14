import type { PgBoss } from 'pg-boss';

// Negative fixture for tests/job-enqueue-boundary.test.ts: direct pg-boss enqueues the boundary test
// must report even when the receiver is not called "boss" (an alias, a parameter, a destructured
// method). Never imported by application code.

export async function sneakIn(queue: PgBoss): Promise<void> {
  const q = queue;
  await q.send('intake.scan', { attachment_id: 'x' });
  await queue.insert('intake.scan', []);
  const { sendAfter } = queue;
  await sendAfter.call(queue, 'intake.scan', {}, null, 5);
  await queue.publish('event', {});
}
