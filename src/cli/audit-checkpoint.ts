// Makes one audit checkpoint: seals pending read events, anchors every chain head and new read batch,
// and writes the checkpoint to the configured witnesses. Used by the worker's daily job and by hand.
//   pnpm audit:checkpoint
// Exit code 0 when every witness stored the checkpoint, 1 when a witness failed, 2 on error.

import { createCheckpoint, FilesystemWitness } from '../modules/audit';
import { systemClock } from '../platform/clock';
import { createDb } from '../platform/db';
import { env, loadDotEnv } from '../platform/env';

loadDotEnv();
const config = env();
const db = createDb(config.DATABASE_APP_URL, { max: 2 });
// Only the file-system witness exists today; the time-stamp authority and write-once storage
// adapters wait for the hosting decision (ADR 0008).
const witnesses = [new FilesystemWitness(config.AUDIT_WITNESS_DIR)];

try {
  const checkpoint = await createCheckpoint(db, witnesses, systemClock);
  console.log(`checkpoint ${checkpoint.anchorId} at ${checkpoint.createdAt}`);
  console.log(`  short code  ${checkpoint.shortCode}`);
  console.log(`  root hash   ${checkpoint.rootHash}`);
  console.log(
    `  covers      ${checkpoint.heads.length} chains, ${checkpoint.readBatches.length} new read batches (${checkpoint.sealed.length} sealed now)`,
  );
  for (const r of checkpoint.witnessResults) {
    console.log(
      `  witness     ${r.name}: ${r.ok ? 'stored' : `FAILED (${r.error ?? 'unknown'})`} ${r.ref ?? ''}`,
    );
  }
  process.exitCode = checkpoint.witnessed ? 0 : 1;
} catch (error) {
  console.error(`checkpoint failed: ${(error as Error).message}`);
  process.exitCode = 2;
} finally {
  await db.destroy();
}
