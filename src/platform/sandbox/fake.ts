import {
  enforceOutputCaps,
  SANDBOX_CONTRACT_VERSION,
  SANDBOX_OUTPUTS,
  type SandboxOutput,
  type SandboxResult,
  type SandboxTaskKind,
  sandboxRequestSchema,
} from './contract';
import { assertMatchesRef, digestOf, pairTaskFiles } from './files';
import type { SandboxRunner, SandboxTask } from './port';

// FakeSandboxRunner (docs/plans/stage-1.md §D.2 "SandboxRunner"): returns fixtures keyed by the SHA-256
// of the task's input file, for unit tests where the bytes are fixed. No process, no spool. It checks
// the request, the files handed over (./files.ts, the same check as the real runners: count, names,
// size and SHA-256 of the bytes) and each fixture against the same contract, and applies the same
// output caps, so a test cannot pass on a task or a result the real runner would refuse. A stream body
// is read to its end. Production start-up refuses it (src/platform/adapters.ts). First version (slice
// 1.1a).

export type SandboxFixture = {
  [K in SandboxTaskKind]: { kind: K; output: SandboxOutput<K> };
}[SandboxTaskKind];

export class FakeSandboxRunner implements SandboxRunner {
  readonly #fixtures: ReadonlyMap<string, SandboxFixture>;
  /** Tasks the fake was asked to run, in order (kind and the input file's SHA-256). */
  readonly calls: { kind: SandboxTaskKind; sha256: string | null }[] = [];

  /** `fixtures`: input-file SHA-256 → the output to return for that file. */
  constructor(fixtures: Readonly<Record<string, SandboxFixture>> = {}) {
    for (const [sha, f] of Object.entries(fixtures)) {
      if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error('a fixture key is a lower-case hex SHA-256');
      if (!SANDBOX_OUTPUTS[f.kind].safeParse(f.output).success) {
        throw new Error(`the fixture for ${f.kind} does not match the contract`);
      }
    }
    this.#fixtures = new Map(Object.entries(fixtures));
  }

  async run<K extends SandboxTaskKind>(task: SandboxTask<K>): Promise<SandboxResult<K>> {
    const request = sandboxRequestSchema(task.kind).safeParse({
      v: SANDBOX_CONTRACT_VERSION,
      jobId: task.jobId,
      kind: task.kind,
      input: task.input,
      limits: task.limits,
    });
    if (!request.success) throw new Error('FakeSandboxRunner: the request does not match the contract');
    for (const { ref, file } of pairTaskFiles(task.input, task.files)) {
      assertMatchesRef(ref, await digestOf(file.body));
    }
    task.signal.throwIfAborted();
    const sha256 = (task.input as { file?: { sha256: string } }).file?.sha256 ?? null;
    this.calls.push({ kind: task.kind, sha256 });
    const fixture = sha256 === null ? undefined : this.#fixtures.get(sha256);
    if (!fixture || fixture.kind !== task.kind) {
      return { status: 'failed', kind: task.kind, reason: 'unsupported_type' };
    }
    return enforceOutputCaps(
      { status: 'ok', kind: task.kind, output: fixture.output as SandboxOutput<K> },
      task.limits,
    );
  }
}
