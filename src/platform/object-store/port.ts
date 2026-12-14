import type { Readable } from 'node:stream';

// The ObjectStore port (docs/plans/stage-1.md §D.2 "ObjectStore"). A platform port: the upload route,
// the pipeline handlers and the retention sweep all use it, and none of them may import another for it.
//
// Adapters: FsObjectStore (./fs.ts; development, test and demo only, refused elsewhere by
// src/platform/adapters.ts) since slice 1.1a; S3ObjectStore, an S3-compatible service in Kazakhstan, in
// slice 1.8. Stored bytes become ciphertext from EnvelopeCipher in slice 1.8; the port does not care.
//
// Keys are ID-keyed paths such as `2026/<attachment_id>`: lower-case segments of letters, digits, `_`,
// `.` and `-`, separated by `/`. A key never comes from a person (no file name, no title), so it cannot
// carry personal data or a path trick; every adapter refuses any other shape (objectKeyProblem).

export const BUCKETS = ['originals', 'audio', 'derived'] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface ObjectInfo {
  key: string;
  size: number;
  modifiedAt: Date;
}

export interface ObjectStore {
  /** Where the bytes live: `attested` (in Kazakhstan, attested by the operator) or `local-dev`. */
  readonly residency: 'attested' | 'local-dev';
  /**
   * Stores the body under the key, replacing an object already there (S3 semantics). `size` is the
   * number of bytes the caller expects; a body of another length is refused and nothing is stored.
   */
  put(i: { bucket: Bucket; key: string; body: Readable; size: number }): Promise<void>;
  /** The object's bytes; ObjectNotFoundError when there is none. */
  get(i: { bucket: Bucket; key: string }): Promise<Readable>;
  head(i: { bucket: Bucket; key: string }): Promise<{ size: number } | null>;
  /** Removes the object; a missing object is not an error. */
  delete(i: { bucket: Bucket; key: string }): Promise<void>;
  list(i: { bucket: Bucket; prefix: string }): AsyncIterable<ObjectInfo>;
}

/** One segment of a key: no empty segment, no `.` or `..`, nothing outside the safe characters. */
const SEGMENT_RE = /^[a-z0-9][a-z0-9_.-]{0,127}$/;
/** Most segments a key may have (`<yyyy>/<id>` needs two; the store's own layout leaves room). */
export const MAX_KEY_SEGMENTS = 4;

export function isBucket(value: unknown): value is Bucket {
  return typeof value === 'string' && (BUCKETS as readonly string[]).includes(value);
}

/** Why `key` is not a valid object key, or null. Never echoes the key itself. */
export function objectKeyProblem(key: unknown): string | null {
  if (typeof key !== 'string') return 'the key is not a string';
  const segments = key.split('/');
  if (segments.length > MAX_KEY_SEGMENTS) return `the key has more than ${MAX_KEY_SEGMENTS} segments`;
  for (const s of segments) {
    if (!SEGMENT_RE.test(s) || s.includes('..')) {
      return 'every key segment is [a-z0-9][a-z0-9_.-]{0,127}, without ".."';
    }
  }
  return null;
}

/**
 * Why `prefix` is not a valid list prefix, or null: empty, or whole key segments followed by `/`, or
 * whole segments followed by the start of one.
 */
export function objectPrefixProblem(prefix: unknown): string | null {
  if (typeof prefix !== 'string') return 'the prefix is not a string';
  if (prefix === '') return null;
  const trimmed = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  return objectKeyProblem(trimmed) === null ? null : 'the prefix is not made of key segments';
}

export class ObjectKeyError extends Error {
  constructor(problem: string) {
    super(`object key refused: ${problem}`);
    this.name = 'ObjectKeyError';
  }
}

export class ObjectNotFoundError extends Error {
  constructor(bucket: Bucket) {
    super(`no such object in bucket ${bucket}`);
    this.name = 'ObjectNotFoundError';
  }
}

/** The store found something it did not write (a symbolic link, a directory where a file belongs). */
export class ObjectStoreIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ObjectStoreIntegrityError';
  }
}

/** The body's length differed from the size the caller declared; nothing was stored. */
export class ObjectSizeMismatchError extends Error {
  constructor(
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`object body was ${actual} bytes, ${expected} declared; nothing stored`);
    this.name = 'ObjectSizeMismatchError';
  }
}
