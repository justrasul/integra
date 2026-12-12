import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Anchor } from './anchors';
import { sha256Hex, shortCodeOf } from './crypto';
import type { ProblemLog } from './types';

// Witness files are written outside the database. Comparing them with the anchors detects what the
// database alone cannot: a deleted latest anchor, a restore to an earlier state, or a whole history
// rewritten together with its anchors.

interface WitnessFile {
  name: string;
  createdAt: string;
  rootHash: string;
}

export async function verifyWitnessDir(
  dir: string,
  anchors: readonly Anchor[],
  problems: ProblemLog,
): Promise<{ dir: string; files: number }> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  } catch (error) {
    const code = (error as { code?: string }).code ?? 'unknown';
    problems.add({
      code: 'witness.dir_unreadable',
      ref: dir,
      message: `witness directory ${dir}: cannot be read (${code})`,
    });
    return { dir, files: 0 };
  }

  const byRoot = new Map(anchors.map((a) => [a.rootHash, a]));
  const files: WitnessFile[] = [];
  for (const name of names) {
    const file = parseWitnessFile(name, await readFile(path.join(dir, name), 'utf8'));
    if (!file) {
      problems.add({
        code: 'witness.file_invalid',
        ref: name,
        message: `witness file ${name}: not a valid checkpoint`,
      });
      continue;
    }
    files.push(file);
    const anchor = byRoot.get(file.rootHash);
    if (!anchor) {
      problems.add({
        code: 'witness.anchor_missing',
        ref: name,
        message: `witness file ${name}: no anchor with root ${file.rootHash} in the database (anchor deleted, database restored, or checkpoint interrupted)`,
      });
    } else if (anchor.createdAt !== file.createdAt) {
      problems.add({
        code: 'witness.anchor_mismatch',
        ref: name,
        message: `witness file ${name}: differs from anchor ${anchor.id}`,
      });
    }
  }

  if (files.length === 0) {
    if (anchors.length > 0) {
      problems.add({
        code: 'witness.no_files',
        ref: dir,
        message: `witness directory ${dir}: no checkpoint files, but anchors exist`,
      });
    }
    return { dir, files: 0 };
  }
  // ISO 8601 UTC timestamps of one fixed width sort chronologically as text.
  const oldest = files.map((f) => f.createdAt).sort()[0] ?? '';
  const witnessed = new Set(files.map((f) => f.rootHash));
  for (const a of anchors) {
    if (a.createdAt !== null && a.createdAt >= oldest && !witnessed.has(a.rootHash)) {
      problems.add({
        code: 'witness.file_missing',
        ref: a.id,
        message: `anchor ${a.id} (${a.createdAt}): no witness file, although the directory holds older checkpoints`,
      });
    }
  }
  return { dir, files: files.length };
}

function parseWitnessFile(name: string, text: string): WitnessFile | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  const d = doc as Record<string, unknown> | null;
  if (d?.v !== 1) return null;
  const { created_at: createdAt, root_hash: rootHash, short_code: code, body } = d;
  if (typeof createdAt !== 'string' || typeof rootHash !== 'string' || typeof code !== 'string') return null;
  if (typeof body !== 'string' || sha256Hex(body) !== rootHash || shortCodeOf(rootHash) !== code) return null;
  let bodyCreatedAt: unknown;
  try {
    bodyCreatedAt = (JSON.parse(body) as Record<string, unknown>).created_at;
  } catch {
    return null;
  }
  if (bodyCreatedAt !== createdAt) return null;
  return { name, createdAt, rootHash };
}
