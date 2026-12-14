import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { SpoolFileRef } from './contract';
import { SandboxRequestError } from './errors';
import type { SandboxInputFile } from './port';

// The input files of a sandbox task against the input's file references: one check for every runner
// (review of slice 1.1a), so a handler that passes no files, the wrong name or the wrong (for example
// still encrypted) bytes fails on the fake exactly as it would on the real runner.

/** File names the contract uses itself; an input file may not take one, nor end in `.tmp`. */
export const RESERVED_SPOOL_NAMES: ReadonlySet<string> = new Set([
  'request.json',
  'result.json',
  'result.json.tmp',
  'artifacts',
]);

/** The input's file references (the tasks that take a file). */
export function fileRefsOf(input: unknown): SpoolFileRef[] {
  const file = (input as { file?: SpoolFileRef } | null)?.file;
  return file ? [file] : [];
}

export interface TaskFilePair {
  ref: SpoolFileRef;
  file: SandboxInputFile;
}

/**
 * Pairs each file reference of the input with the one file handed over under its name. Refuses, with
 * SandboxRequestError, a different number of files, a name given twice or not at all, and a name the
 * contract reserves. Sizes and hashes are checked when the bytes are read (assertMatchesRef).
 */
export function pairTaskFiles(input: unknown, files: readonly SandboxInputFile[]): TaskFilePair[] {
  const refs = fileRefsOf(input);
  if (files.length !== refs.length) {
    throw new SandboxRequestError('the files given are not the files the input refers to');
  }
  const seen = new Set<string>();
  return refs.map((ref) => {
    if (RESERVED_SPOOL_NAMES.has(ref.name) || ref.name.endsWith('.tmp')) {
      throw new SandboxRequestError('an input file may not take a name the sandbox contract uses');
    }
    if (seen.has(ref.name)) throw new SandboxRequestError('two input files have the same name');
    seen.add(ref.name);
    const matching = files.filter((f) => f.name === ref.name);
    const file = matching[0];
    if (matching.length !== 1 || !file) {
      throw new SandboxRequestError('a file the input refers to was not given exactly once');
    }
    return { ref, file };
  });
}

/** Refuses bytes whose size or SHA-256 is not the reference's. */
export function assertMatchesRef(ref: SpoolFileRef, actual: { sizeBytes: number; sha256: string }): void {
  if (actual.sizeBytes !== ref.sizeBytes || actual.sha256 !== ref.sha256) {
    throw new SandboxRequestError('an input file differs from its reference (size or SHA-256)');
  }
}

/** Size and SHA-256 of a body. A stream is read to its end (the fake runner needs nothing else). */
export async function digestOf(
  body: Readable | Uint8Array | string,
): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let sizeBytes = 0;
  const chunks: AsyncIterable<unknown> | Iterable<unknown> =
    typeof body === 'string' || body instanceof Uint8Array ? [body] : body;
  for await (const chunk of chunks) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk as Uint8Array);
    hash.update(buf);
    sizeBytes += buf.length;
  }
  return { sizeBytes, sha256: hash.digest('hex') };
}
