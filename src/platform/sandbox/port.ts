import type { Readable } from 'node:stream';
import type { SandboxInput, SandboxLimits, SandboxResult, SandboxTaskKind } from './contract';

// The SandboxRunner port (docs/plans/stage-1.md §D.2, §E.3). A platform port because documents, stt and
// scoring (embeddings) all use it and none of them may import another for it (§D.1).
//
// Runners: ProcessSandboxRunner (./process.ts; local: its own root, network, IPC and mount namespaces,
// rlimits and an unprivileged user; generated fictional fixtures only, development and test) and
// FakeSandboxRunner (./fake.ts; unit tests) since slice 1.1a; SpoolSandboxRunner (compose: the shared
// tmpfs spool and the sandbox container without network) in slice 1.9. Every runner throws only
// SandboxRequestError and SandboxUnavailableError (./errors.ts) and checks the files against the input
// (./files.ts). Production start-up refuses the fake and the process runner (src/platform/adapters.ts).

export type { SandboxInput, SandboxLimits, SandboxResult, SandboxTaskKind } from './contract';

/** A file the runner places in the job's spool directory before the sandbox starts. */
export interface SandboxInputFile {
  /** The worker's name for it, the same as in the input's file reference ([a-z0-9_.-]{1,64}). */
  name: string;
  /** The (decrypted) bytes. The runner checks their size and SHA-256 against the input's reference. */
  body: Readable | Uint8Array;
}

export interface SandboxTask<K extends SandboxTaskKind> {
  kind: K;
  /** The job's id; also the name of its spool directory. */
  jobId: string;
  input: SandboxInput<K>;
  /** Every file the input refers to (added in slice 1.1a: the port had no way to hand the bytes over). */
  files: readonly SandboxInputFile[];
  limits: SandboxLimits;
  signal: AbortSignal;
}

export interface SandboxRunner {
  run<K extends SandboxTaskKind>(t: SandboxTask<K>): Promise<SandboxResult<K>>;
}
