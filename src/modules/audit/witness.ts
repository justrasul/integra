import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { canonicalize } from './canonical';

// Witness port (ARCHITECTURE §5, ADR 0007 §4): somewhere outside the database's control that keeps a
// copy of every checkpoint, so that rewriting history after a checkpoint is detectable.

/** A checkpoint as handed to witnesses. `body` is the canonical JSON whose SHA-256 is `rootHash`. */
export interface AnchorRecord {
  createdAt: string;
  rootHash: string;
  shortCode: string;
  body: string;
}

export interface WitnessResult {
  name: string;
  ok: boolean;
  /** Where the witness keeps it: file name, object key, token serial number. */
  ref?: string;
  /** Machine-readable failure code, never free text from users. */
  error?: string;
}

export interface Witness {
  readonly name: string;
  /** Stores the anchor. Must never overwrite an earlier one. Reports failure instead of throwing. */
  write(anchor: AnchorRecord): Promise<WitnessResult>;
}

/** Content of a witness file: what an auditor needs to check one checkpoint without the database. */
export function witnessDocument(anchor: AnchorRecord): string {
  return `${canonicalize({
    v: 1,
    created_at: anchor.createdAt,
    root_hash: anchor.rootHash,
    short_code: anchor.shortCode,
    body: anchor.body,
  })}\n`;
}

/** `<created_at without colons>-<root_hash>.json`, e.g. `2026-12-12T101500.123Z-9f…e1.json`. */
export function witnessFileName(anchor: AnchorRecord): string {
  return `${anchor.createdAt.replaceAll(':', '')}-${anchor.rootHash}.json`;
}

/**
 * Writes each checkpoint to its own read-only file, created exclusively: an existing file is never
 * overwritten. For development and as the auditor's local archive; in production the directory
 * belongs on storage the database administrators cannot change.
 */
export class FilesystemWitness implements Witness {
  constructor(
    private readonly dir: string,
    readonly name = 'filesystem',
  ) {}

  async write(anchor: AnchorRecord): Promise<WitnessResult> {
    const fileName = witnessFileName(anchor);
    try {
      await mkdir(this.dir, { recursive: true });
      const handle = await open(path.join(this.dir, fileName), 'wx', 0o444);
      try {
        await handle.writeFile(witnessDocument(anchor), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      return { name: this.name, ok: true, ref: fileName };
    } catch (error) {
      return { name: this.name, ok: false, ref: fileName, error: errorCode(error) };
    }
  }
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'write_failed';
}

// Ports for the production witnesses. Their adapters wait for the hosting decision (ADR 0008) and
// the choice of time-stamp authority (ADR 0007 "Open"); nothing implements them yet.

/** RFC 3161 time-stamp authority: signs a digest together with the time it saw it. */
export interface TimestampAuthority {
  /** Sends a TimeStampReq with messageImprint = SHA-256 digest; returns the DER-encoded token. */
  timestamp(sha256Hex: string): Promise<{ token: Uint8Array; genTime: Date; serialNumber: string }>;
}

/** Object storage with write-once retention (for example S3 Object Lock in compliance mode). */
export interface WriteOnceObjectStore {
  /** Creates the object if absent and locks it until `retainUntil`; refuses to replace an object. */
  putOnce(key: string, content: Uint8Array, retainUntil: Date): Promise<{ versionId: string | null }>;
}
