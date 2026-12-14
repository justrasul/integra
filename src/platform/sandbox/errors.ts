// Errors every SandboxRunner throws (src/platform/sandbox/port.ts). A runner returns a result for what
// the sandbox did, and throws only these for what went wrong around it, so a handler can tell a bug in
// its own call from a machine that cannot run the sandbox now.

/** The runner cannot run sandbox jobs on this machine now (set-up, spool I/O, isolation self-check). */
export class SandboxUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SandboxUnavailableError';
  }
}

/** The caller's task does not match the contract (a bug in the worker, not in the sandbox). */
export class SandboxRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxRequestError';
  }
}
