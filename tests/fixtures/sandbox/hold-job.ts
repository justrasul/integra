// Test fixture (tests/sandbox-spool-permissions.test.ts): a stand-in for a worker that dies while a
// sandbox job runs. It creates a ProcessSandboxRunner for the sandbox user given on the command line,
// starts the probe's `sleep` job, prints "running" once the sandbox process exists, and waits. The test
// then SIGKILLs this process and checks that nothing of the sandbox user outlives it.
//
//   node --import tsx tests/fixtures/sandbox/hold-job.ts <baseDir> <uid> <probe.py>

import { randomUUID } from 'node:crypto';
import { ProcessSandboxRunner, sandboxProcesses } from '../../../src/platform/sandbox/process';
import { createJobDir, writeSpoolFile } from '../../../src/platform/sandbox/spool';

const [baseDir, uidText, entryPoint] = process.argv.slice(2);
if (!baseDir || !uidText || !entryPoint) throw new Error('usage: hold-job.ts <baseDir> <uid> <probe.py>');
const uid = Number(uidText);

const runner = await ProcessSandboxRunner.create({ baseDir, uid, gid: uid, entryPoint });
const dir = await createJobDir(runner.spoolRoot, randomUUID(), runner.gid);
await writeSpoolFile(dir, 'probe.txt', 'sleep', runner.gid);
void runner.spawnEntry(
  dir,
  {
    wallClockMs: 600_000,
    cpuSeconds: 60,
    memoryBytes: 256 * 1024 * 1024,
    maxFileBytes: 1024 * 1024,
    maxOpenFiles: 32,
    maxOutputBytes: 1024 * 1024,
    maxSegments: 10,
    maxSegmentChars: 1000,
  },
  new AbortController().signal,
);
for (;;) {
  if ((await sandboxProcesses(uid)).length > 0) break;
  await new Promise((r) => setTimeout(r, 20));
}
process.stdout.write('running\n');
setInterval(() => undefined, 60_000);
