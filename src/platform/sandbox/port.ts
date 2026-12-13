import type { SandboxInput, SandboxLimits, SandboxResult, SandboxTaskKind } from './contract';

// The SandboxRunner port (docs/plans/stage-1.md §D.2, §E.3). A platform port because documents, stt and
// scoring (embeddings) all use it and none of them may import another for it (§D.1).
//
// Runners (later slices): SpoolSandboxRunner (compose: the shared tmpfs spool and the sandbox container
// without network), ProcessSandboxRunner (local, `unshare -n` with rlimits, generated fictional fixtures
// only) and FakeSandboxRunner (unit tests). Production start-up refuses the fake (src/platform/adapters.ts).

export type { SandboxInput, SandboxLimits, SandboxResult, SandboxTaskKind } from './contract';

export interface SandboxTask<K extends SandboxTaskKind> {
  kind: K;
  /** The job's id; also the name of its spool directory. */
  jobId: string;
  input: SandboxInput<K>;
  limits: SandboxLimits;
  signal: AbortSignal;
}

export interface SandboxRunner {
  run<K extends SandboxTaskKind>(t: SandboxTask<K>): Promise<SandboxResult<K>>;
}
