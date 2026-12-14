import {
  chmod,
  chown,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FsObjectStore, OBJECT_DIR_MODE, OBJECT_FILE_MODE } from '@/platform/object-store/fs';
import {
  ObjectKeyError,
  ObjectNotFoundError,
  ObjectSizeMismatchError,
  ObjectStoreIntegrityError,
  objectKeyProblem,
} from '@/platform/object-store/port';

// FsObjectStore (slice 1.1a): ID-keyed paths only, no links followed, atomic writes, explicit modes.

let base: string;
let root: string;
let store: FsObjectStore;

async function text(s: Readable): Promise<string> {
  const parts: Buffer[] = [];
  for await (const c of s) parts.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(parts).toString('utf8');
}

const body = (s: string) => Readable.from([Buffer.from(s, 'utf8')]);

beforeAll(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'tema-objects-'));
  root = path.join(base, 'store');
  store = await FsObjectStore.open(root);
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('object keys', () => {
  it('accepts ID-keyed paths and refuses anything a person could have typed', () => {
    expect(objectKeyProblem('2026/0b9c6a7e-1d2f-4c3b-9a8e-7f6d5c4b3a21')).toBeNull();
    expect(objectKeyProblem('a/b/c/d')).toBeNull();
    for (const bad of [
      '',
      '../x',
      'a/../b',
      'a//b',
      '/abs',
      'a/',
      '.hidden',
      'UPPER',
      'with space',
      'a/b/c/d/e',
      'a\\b',
      'x..y',
      'имя',
    ]) {
      expect(objectKeyProblem(bad), bad).not.toBeNull();
    }
  });

  it('refuses a traversal before touching the disk', async () => {
    await expect(
      store.put({ bucket: 'originals', key: '../escape', body: body('x'), size: 1 }),
    ).rejects.toThrow(ObjectKeyError);
    await expect(store.get({ bucket: 'originals', key: 'a/../../b' })).rejects.toThrow(ObjectKeyError);
    // biome-ignore lint/suspicious/noExplicitAny: the bucket is checked at run time as well
    await expect(store.head({ bucket: '../etc' as any, key: 'passwd' })).rejects.toThrow(ObjectKeyError);
    expect(await readdir(base)).toEqual(['store']);
  });
});

describe('put, get, head, list, delete', () => {
  it('stores bytes with explicit modes and reads them back', async () => {
    await store.put({ bucket: 'originals', key: '2026/first', body: body('fictional text'), size: 14 });
    expect(await text(await store.get({ bucket: 'originals', key: '2026/first' }))).toBe('fictional text');
    expect(await store.head({ bucket: 'originals', key: '2026/first' })).toEqual({ size: 14 });
    expect((await stat(path.join(root, 'originals', '2026', 'first'))).mode & 0o777).toBe(OBJECT_FILE_MODE);
    expect((await stat(path.join(root, 'originals', '2026'))).mode & 0o777).toBe(OBJECT_DIR_MODE);
    expect((await stat(path.join(root, 'originals'))).mode & 0o777).toBe(OBJECT_DIR_MODE);
  });

  it('replaces an object atomically and leaves no temporary file', async () => {
    await store.put({ bucket: 'derived', key: 'r/one', body: body('old'), size: 3 });
    await store.put({ bucket: 'derived', key: 'r/one', body: body('newer'), size: 5 });
    expect(await text(await store.get({ bucket: 'derived', key: 'r/one' }))).toBe('newer');
    expect(await readdir(path.join(root, 'derived', 'r'))).toEqual(['one']);
  });

  it('refuses a body whose length differs from the declared size and stores nothing', async () => {
    await expect(
      store.put({ bucket: 'audio', key: 'short', body: body('abc'), size: 4 }),
    ).rejects.toBeInstanceOf(ObjectSizeMismatchError);
    await expect(
      store.put({ bucket: 'audio', key: 'long', body: body('abcde'), size: 4 }),
    ).rejects.toBeInstanceOf(ObjectSizeMismatchError);
    expect(await store.head({ bucket: 'audio', key: 'short' })).toBeNull();
    expect(await readdir(path.join(root, 'audio'))).toEqual([]);
  });

  it('lists by prefix in key order, without temporary files', async () => {
    await store.put({ bucket: 'derived', key: 'l/b', body: body('2'), size: 1 });
    await store.put({ bucket: 'derived', key: 'l/a', body: body('1'), size: 1 });
    await writeFile(path.join(root, 'derived', 'l', '.tmp-stray'), 'x');
    const keys: string[] = [];
    for await (const o of store.list({ bucket: 'derived', prefix: 'l/' })) keys.push(o.key);
    expect(keys).toEqual(['l/a', 'l/b']);
  });

  it('deletes, and a missing object is not an error', async () => {
    await store.delete({ bucket: 'derived', key: 'l/a' });
    await store.delete({ bucket: 'derived', key: 'l/a' });
    await expect(store.get({ bucket: 'derived', key: 'l/a' })).rejects.toBeInstanceOf(ObjectNotFoundError);
  });
});

describe('links are never followed', () => {
  it('refuses a link in place of an object, for reading and for writing', async () => {
    const outside = path.join(base, 'outside.txt');
    await writeFile(outside, 'not the store');
    await mkdir(path.join(root, 'originals', 'trap'), { recursive: true, mode: 0o700 });
    await symlink(outside, path.join(root, 'originals', 'trap', 'file'));
    await expect(store.get({ bucket: 'originals', key: 'trap/file' })).rejects.toBeInstanceOf(
      ObjectStoreIntegrityError,
    );
    await expect(
      store.put({ bucket: 'originals', key: 'trap/file', body: body('x'), size: 1 }),
    ).rejects.toBeInstanceOf(ObjectStoreIntegrityError);
    expect(await readFile(outside, 'utf8')).toBe('not the store');
  });

  it('refuses a link in place of a directory', async () => {
    const elsewhere = path.join(base, 'elsewhere');
    await mkdir(elsewhere);
    await symlink(elsewhere, path.join(root, 'originals', 'linked'));
    await expect(
      store.put({ bucket: 'originals', key: 'linked/x', body: body('x'), size: 1 }),
    ).rejects.toBeInstanceOf(ObjectStoreIntegrityError);
    expect(await readdir(elsewhere)).toEqual([]);
    const listing = async () => {
      for await (const _ of store.list({ bucket: 'originals', prefix: '' })) {
        // drain
      }
    };
    await expect(listing()).rejects.toBeInstanceOf(ObjectStoreIntegrityError);
  });
});

describe('only this user, and nobody else, may use the store (review of slice 1.1a)', () => {
  it('sets an existing root of ours to 0700', async () => {
    const open = path.join(base, 'was-open');
    await mkdir(open);
    await chmod(open, 0o777);
    await FsObjectStore.open(open);
    expect((await stat(open)).mode & 0o777).toBe(OBJECT_DIR_MODE);
  });

  it('refuses a root that another user owns', async () => {
    // As root, a directory handed to another user; otherwise the file-system root, which root owns.
    // (Never `/` as root: open() would set it to 0700.)
    let foreign = '/';
    if (process.geteuid?.() === 0) {
      foreign = path.join(base, 'foreign');
      await mkdir(foreign, { mode: 0o777 });
      await chown(foreign, 10031, 10031);
    }
    await expect(FsObjectStore.open(foreign)).rejects.toThrow(/belongs to another user/);
  });

  it('refuses an object or a directory that group or others may use', async () => {
    await store.put({ bucket: 'derived', key: 'm/a', body: body('mine'), size: 4 });
    const file = path.join(root, 'derived', 'm', 'a');
    await chmod(file, 0o644);
    await expect(store.get({ bucket: 'derived', key: 'm/a' })).rejects.toThrow(/open to group or others/);
    await expect(store.head({ bucket: 'derived', key: 'm/a' })).rejects.toBeInstanceOf(
      ObjectStoreIntegrityError,
    );
    await chmod(file, OBJECT_FILE_MODE);
    expect(await text(await store.get({ bucket: 'derived', key: 'm/a' }))).toBe('mine');

    await chmod(path.join(root, 'derived', 'm'), 0o777);
    await expect(
      store.put({ bucket: 'derived', key: 'm/b', body: body('x'), size: 1 }),
    ).rejects.toBeInstanceOf(ObjectStoreIntegrityError);
    await chmod(path.join(root, 'derived', 'm'), OBJECT_DIR_MODE);
  });
});
