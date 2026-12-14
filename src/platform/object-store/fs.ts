import { randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, realpath, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import {
  type Bucket,
  isBucket,
  type ObjectInfo,
  ObjectKeyError,
  ObjectNotFoundError,
  ObjectSizeMismatchError,
  type ObjectStore,
  ObjectStoreIntegrityError,
  objectKeyProblem,
  objectPrefixProblem,
} from './port';

// FsObjectStore (docs/plans/stage-1.md §D.2): the object store on the local file system, for
// development, test and demo only (src/platform/adapters.ts refuses `fs` in staging and production;
// residency `local-dev`). First, minimal version (slice 1.1a); slice 1.8 completes it next to the S3
// adapter.
//
// - Layout: `<root>/<bucket>/<key>`. Keys are ID-keyed (port.ts) and checked before any path is built,
//   and the joined path must stay under the root.
// - No symbolic links: every component under the root is checked with lstat, and files are opened with
//   O_NOFOLLOW. A link or a directory where an object belongs is reported as tampering, never followed.
// - Atomic writes: the body goes to a temporary file in the target directory (O_EXCL, mode 0600), is
//   fsynced, and is renamed over the key; the directory is fsynced after the rename. A crash leaves the
//   old object or the new one, never half of one; a stray temporary file (`.tmp-*`, not a valid key) is
//   invisible to get and list and is removed by the orphan sweep of slice 1.8.
// - Modes are explicit, whatever the process umask: directories 0700, files 0600. Only the process that
//   owns the store reads it. Every directory and object must belong to this process's user and give
//   nothing to group or others; anything else is tampering (review of slice 1.1a: a root another user
//   owned, or one mode 0777, let that user swap objects). An existing root of ours is set to 0700.

export const OBJECT_DIR_MODE = 0o700;
export const OBJECT_FILE_MODE = 0o600;
const TEMP_PREFIX = '.tmp-';

/** Refuses a directory or object that another user owns or that group or others may use. */
function assertOwned(st: Stats, what: string): void {
  const euid = process.geteuid?.();
  if (euid !== undefined && st.uid !== euid) {
    throw new ObjectStoreIntegrityError(`${what} of the object store belongs to another user`);
  }
  if ((st.mode & 0o077) !== 0) {
    throw new ObjectStoreIntegrityError(`${what} of the object store is open to group or others`);
  }
}

function errnoOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

async function lstatOrNull(p: string): Promise<Stats | null> {
  try {
    return await lstat(p);
  } catch (error) {
    if (errnoOf(error) === 'ENOENT') return null;
    throw error;
  }
}

async function fsyncDir(dir: string): Promise<void> {
  const fh = await open(dir, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    await fh.sync();
  } finally {
    await fh.close();
  }
}

export class FsObjectStore implements ObjectStore {
  readonly residency = 'local-dev' as const;
  readonly #root: string;

  private constructor(root: string) {
    this.#root = root;
  }

  /**
   * Opens (and creates, mode 0700) the store at `root`. The root must belong to this process's user;
   * its mode is set to 0700.
   */
  static async open(root: string): Promise<FsObjectStore> {
    await mkdir(root, { recursive: true, mode: OBJECT_DIR_MODE });
    const real = await realpath(root);
    const st = await lstat(real);
    if (!st.isDirectory()) throw new ObjectStoreIntegrityError('the object store root is not a directory');
    const euid = process.geteuid?.();
    if (euid !== undefined && st.uid !== euid) {
      throw new ObjectStoreIntegrityError('the object store root belongs to another user');
    }
    await chmod(real, OBJECT_DIR_MODE);
    return new FsObjectStore(real);
  }

  /** Bucket and key segments, validated; the path components below the root. */
  #segments(bucket: Bucket, key: string): string[] {
    if (!isBucket(bucket)) throw new ObjectKeyError('unknown bucket');
    const problem = objectKeyProblem(key);
    if (problem) throw new ObjectKeyError(problem);
    const segments = [bucket, ...key.split('/')];
    const full = path.resolve(this.#root, ...segments);
    if (!full.startsWith(`${this.#root}${path.sep}`)) throw new ObjectKeyError('the key leaves the store');
    return segments;
  }

  /**
   * Walks the directories of an object from the root, refusing links and non-directories. With `create`
   * a missing directory is made (mode 0700); without it a missing one ends the walk with null.
   */
  async #dirOf(segments: string[], create: boolean): Promise<string | null> {
    let dir = this.#root;
    for (const s of segments.slice(0, -1)) {
      dir = path.join(dir, s);
      let st = await lstatOrNull(dir);
      if (st === null) {
        if (!create) return null;
        try {
          await mkdir(dir, { mode: OBJECT_DIR_MODE });
          await chmod(dir, OBJECT_DIR_MODE);
        } catch (error) {
          if (errnoOf(error) !== 'EEXIST') throw error;
        }
        st = await lstat(dir);
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new ObjectStoreIntegrityError('a directory of the object store is a link or not a directory');
      }
      assertOwned(st, 'a directory');
    }
    return dir;
  }

  async put(i: { bucket: Bucket; key: string; body: Readable; size: number }): Promise<void> {
    if (!Number.isSafeInteger(i.size) || i.size < 0) throw new RangeError('size must be a whole number');
    const segments = this.#segments(i.bucket, i.key);
    const dir = await this.#dirOf(segments, true);
    if (dir === null) throw new Error('unreachable: directories are created');
    const final = path.join(dir, segments[segments.length - 1] as string);
    const temp = path.join(dir, `${TEMP_PREFIX}${randomUUID()}`);
    const fh = await open(
      temp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      OBJECT_FILE_MODE,
    );
    let written = 0;
    try {
      await fh.chmod(OBJECT_FILE_MODE);
      for await (const chunk of i.body) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array);
        written += buf.length;
        if (written > i.size) {
          i.body.destroy();
          throw new ObjectSizeMismatchError(i.size, written);
        }
        let offset = 0;
        while (offset < buf.length) {
          const { bytesWritten } = await fh.write(buf, offset);
          offset += bytesWritten;
        }
      }
      if (written !== i.size) throw new ObjectSizeMismatchError(i.size, written);
      await fh.sync();
      await fh.close();
      const existing = await lstatOrNull(final);
      if (existing && !existing.isFile()) {
        throw new ObjectStoreIntegrityError('the object path holds a link or a directory');
      }
      await rename(temp, final);
    } catch (error) {
      await fh.close().catch(() => undefined);
      await rm(temp, { force: true });
      throw error;
    }
    await fsyncDir(dir);
  }

  /** The object's path when every component is a real directory and the object a regular file. */
  async #existing(bucket: Bucket, key: string): Promise<string | null> {
    const segments = this.#segments(bucket, key);
    const dir = await this.#dirOf(segments, false);
    if (dir === null) return null;
    const file = path.join(dir, segments[segments.length - 1] as string);
    const st = await lstatOrNull(file);
    if (st === null) return null;
    if (!st.isFile()) throw new ObjectStoreIntegrityError('the object path holds a link or a directory');
    assertOwned(st, 'an object');
    return file;
  }

  async get(i: { bucket: Bucket; key: string }): Promise<Readable> {
    const file = await this.#existing(i.bucket, i.key);
    if (file === null) throw new ObjectNotFoundError(i.bucket);
    let fh: Awaited<ReturnType<typeof open>>;
    try {
      fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') throw new ObjectNotFoundError(i.bucket);
      if (errnoOf(error) === 'ELOOP') throw new ObjectStoreIntegrityError('the object path is a link');
      throw error;
    }
    const st = await fh.stat();
    try {
      if (!st.isFile()) throw new ObjectStoreIntegrityError('the object path is not a regular file');
      // The file opened is checked again: it may have been replaced since #existing looked.
      assertOwned(st, 'an object');
    } catch (error) {
      await fh.close();
      throw error;
    }
    return fh.createReadStream();
  }

  async head(i: { bucket: Bucket; key: string }): Promise<{ size: number } | null> {
    const file = await this.#existing(i.bucket, i.key);
    if (file === null) return null;
    return { size: (await lstat(file)).size };
  }

  async delete(i: { bucket: Bucket; key: string }): Promise<void> {
    const file = await this.#existing(i.bucket, i.key);
    if (file === null) return;
    try {
      await unlink(file);
    } catch (error) {
      if (errnoOf(error) === 'ENOENT') return;
      throw error;
    }
    await fsyncDir(path.dirname(file));
  }

  async *list(i: { bucket: Bucket; prefix: string }): AsyncIterable<ObjectInfo> {
    if (!isBucket(i.bucket)) throw new ObjectKeyError('unknown bucket');
    const problem = objectPrefixProblem(i.prefix);
    if (problem) throw new ObjectKeyError(problem);
    const base = path.join(this.#root, i.bucket);
    const st = await lstatOrNull(base);
    if (st === null) return;
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new ObjectStoreIntegrityError('a bucket directory is a link or not a directory');
    }
    assertOwned(st, 'a bucket directory');
    yield* this.#walk(base, [], i.prefix);
  }

  async *#walk(dir: string, trail: string[], prefix: string): AsyncIterable<ObjectInfo> {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const e of entries) {
      if (e.name.startsWith(TEMP_PREFIX)) continue;
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) throw new ObjectStoreIntegrityError('the object store holds a link');
      const segments = [...trail, e.name];
      const key = segments.join('/');
      if (e.isDirectory()) {
        if (!(prefix.startsWith(`${key}/`) || key.startsWith(prefix) || prefix === '')) continue;
        assertOwned(await lstat(full), 'a directory');
        yield* this.#walk(full, segments, prefix);
      } else if (e.isFile()) {
        if (!key.startsWith(prefix) || objectKeyProblem(key) !== null) continue;
        const s = await lstat(full);
        assertOwned(s, 'an object');
        yield { key, size: s.size, modifiedAt: s.mtime };
      }
    }
  }
}
