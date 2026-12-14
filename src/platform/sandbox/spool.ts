import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, existsSync, type Stats } from 'node:fs';
import { chmod, chown, lstat, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { SpoolFileRef } from './contract';

// The spool rules (docs/plans/stage-1.md §E.3, "Spool ownership"): the worker and the sandbox are two
// different users who share one group, the spool group.
//
//   <root>/                 the spool root: mode 2750, owned by the worker, group = the spool group; the
//                           spool group may look in but not create, rename or remove anything there
//                           (review of slice 1.1a: with 2770 the sandbox could swap its job directory)
//   <root>/<jobId>/         one directory per job: mode 2770; the setgid bit keeps the group on
//                           everything created inside
//   <root>/<jobId>/request.json, the input files   written by the worker, mode 0660
//   <root>/<jobId>/result.json, artifacts/          written by the sandbox (umask 007 in its entry point)
//
// The worker creates the job directory and writes the request and the input; the sandbox writes the
// result; the worker reads it and deletes the directory, also when anything failed. Every mode here is
// set explicitly with chmod or fchmod after the file or directory exists, so the process umask does not
// matter and is not changed (it is process-wide). When the worker runs as root (the local process
// runner), it also sets the owner and group explicitly; otherwise the setgid bit of the parent gives it.
//
// Names in the spool are the worker's, never a person's: a job ID (a UUID) and file names of the
// contract's form. Files are opened with O_NOFOLLOW and checked to be regular files, so a link the
// sandbox plants is never followed by the worker. Trees are removed with `rm -rf --one-file-system`,
// which does not follow links, stays on the spool's file system and, unlike fs.rm, removes a tree deeper
// than PATH_MAX (review of slice 1.1a: such a tree blocked the job's clean-up and the next start-up).

/** The spool root: the worker writes, the spool group only looks in. */
export const SPOOL_ROOT_MODE = 0o2750;
/** A job directory: the worker and the sandbox both write. */
export const SPOOL_DIR_MODE = 0o2770;
export const SPOOL_FILE_MODE = 0o660;
/** The umask the sandbox entry point sets for what it creates (sandbox/tema_sandbox/main.py). */
export const SPOOL_UMASK = 0o007;
export const REQUEST_FILE = 'request.json';
export const RESULT_FILE = 'result.json';

const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The contract's file-name form (spoolFileRefSchema), plus the two fixed names. */
const FILE_NAME_RE = /^[a-z0-9_.-]{1,64}$/;

export class SpoolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpoolError';
  }
}

function isRoot(): boolean {
  return process.getuid?.() === 0;
}

function checkName(name: string): void {
  if (!FILE_NAME_RE.test(name) || name === '.' || name === '..') {
    throw new SpoolError('a spool file name must match [a-z0-9_.-]{1,64}');
  }
}

async function lstatOrNull(p: string): Promise<Stats | null> {
  try {
    return await lstat(p);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** mkdir, then the explicit mode and (as root) owner and group. Refuses a link or a file in its place. */
async function makeSpoolDir(dir: string, gid: number, mode: number): Promise<void> {
  try {
    await mkdir(dir, { mode });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const st = await lstat(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new SpoolError('a spool directory is a link or a file');
  if (isRoot()) await chown(dir, 0, gid);
  await chmod(dir, mode);
}

const RM = ['/usr/bin/rm', '/bin/rm'].find((p) => existsSync(p)) ?? 'rm';

/**
 * Removes a tree with `rm -rf --one-file-system`: links are removed, not followed; a mount below is not
 * entered; depth is no limit. A missing path is not an error. What rm printed is not kept: it may name
 * entries the sandbox chose.
 */
export function removeTree(target: string): Promise<void> {
  if (!path.isAbsolute(target)) return Promise.reject(new SpoolError('removeTree takes an absolute path'));
  return new Promise((resolve, reject) => {
    const child = spawn(RM, ['-rf', '--one-file-system', '--', target], {
      stdio: 'ignore',
      env: { PATH: '/usr/bin:/bin' } as unknown as NodeJS.ProcessEnv,
    });
    child.on('error', (error) => reject(new SpoolError(`rm could not start: ${error.message}`)));
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new SpoolError(`a spool tree could not be removed (rm: ${signal ?? `exit ${code}`})`));
    });
  });
}

/**
 * Creates the spool root (mode 2750, the spool group) and removes whatever an earlier run left in it:
 * at start-up no job of this runner is in flight (§E.3, "a sweep removes stale spool directories at
 * start-up").
 */
export async function prepareSpoolRoot(root: string, gid: number): Promise<void> {
  await mkdir(path.dirname(root), { recursive: true });
  await makeSpoolDir(root, gid, SPOOL_ROOT_MODE);
  await clearSpoolRoot(root);
}

/** Removes every entry of the spool root; the names removed (tests and the log count them). */
export async function clearSpoolRoot(root: string): Promise<string[]> {
  const names = await readdir(root);
  for (const name of names) await removeTree(path.join(root, name));
  return names;
}

/** The job's directory, created fresh (a stale one from a crashed run of the same job is removed). */
export async function createJobDir(root: string, jobId: string, gid: number): Promise<string> {
  if (!JOB_ID_RE.test(jobId)) throw new SpoolError('a spool job ID is a lower-case UUID');
  const dir = path.join(root, jobId);
  if ((await lstatOrNull(dir)) !== null) await removeTree(dir);
  await mkdir(dir, { mode: SPOOL_DIR_MODE });
  if (isRoot()) await chown(dir, 0, gid);
  await chmod(dir, SPOOL_DIR_MODE);
  return dir;
}

/** Device and inode of a job directory, taken when the worker created it. */
export interface JobDirIdentity {
  dev: bigint;
  ino: bigint;
}

export async function jobDirIdentity(dir: string): Promise<JobDirIdentity> {
  const st = await lstat(dir, { bigint: true });
  if (st.isSymbolicLink() || !st.isDirectory()) throw new SpoolError('a spool directory is a link or a file');
  return { dev: st.dev, ino: st.ino };
}

/** True if `dir` is still the directory the worker created: not a link, same device and inode. */
export async function sameJobDir(dir: string, id: JobDirIdentity): Promise<boolean> {
  try {
    const st = await lstat(dir, { bigint: true });
    return !st.isSymbolicLink() && st.isDirectory() && st.dev === id.dev && st.ino === id.ino;
  } catch {
    return false;
  }
}

/**
 * Writes a file into a job directory (new file only, mode 0660, the spool group) and returns its
 * contract reference: name, size and SHA-256 of what was written.
 */
export async function writeSpoolFile(
  dir: string,
  name: string,
  body: Readable | Uint8Array | string,
  gid: number,
): Promise<SpoolFileRef> {
  checkName(name);
  const file = path.join(dir, name);
  const fh = await open(
    file,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    SPOOL_FILE_MODE,
  );
  const hash = createHash('sha256');
  let size = 0;
  try {
    await fh.chmod(SPOOL_FILE_MODE);
    if (isRoot()) await fh.chown(0, gid);
    const chunks: AsyncIterable<unknown> | Iterable<unknown> =
      typeof body === 'string' || body instanceof Uint8Array ? [body] : body;
    for await (const chunk of chunks) {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk as Uint8Array);
      hash.update(buf);
      size += buf.length;
      let offset = 0;
      while (offset < buf.length) offset += (await fh.write(buf, offset)).bytesWritten;
    }
  } finally {
    await fh.close();
  }
  return { name, sizeBytes: size, sha256: hash.digest('hex') };
}

export type SpoolRead = { kind: 'missing' } | { kind: 'too_large' } | { kind: 'ok'; bytes: Buffer };

/**
 * Reads a file the sandbox wrote, at most `maxBytes`. Never follows a link and reads only a regular
 * file; anything else is a SpoolError (the sandbox broke the contract).
 */
export async function readSpoolFile(dir: string, name: string, maxBytes: number): Promise<SpoolRead> {
  checkName(name);
  let fh: Awaited<ReturnType<typeof open>>;
  try {
    fh = await open(path.join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { kind: 'missing' };
    if (code === 'ELOOP') throw new SpoolError(`${name} in the spool is a link`);
    throw error;
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new SpoolError(`${name} in the spool is not a regular file`);
    if (st.size > maxBytes) return { kind: 'too_large' };
    const buf = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < st.size) {
      const { bytesRead } = await fh.read(buf, offset, st.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return { kind: 'ok', bytes: buf.subarray(0, offset) };
  } finally {
    await fh.close();
  }
}

/** Deletes a job directory and everything in it (links are removed, not followed; any depth). */
export async function removeJobDir(dir: string): Promise<void> {
  await removeTree(dir);
}

/** Entries left in the spool root (tests and the start-up log). */
export async function spoolEntries(root: string): Promise<string[]> {
  try {
    return (await readdir(root)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
