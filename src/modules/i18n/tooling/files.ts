import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// File-system side of the i18n tooling (CLIs and lint). Not imported by the running application.

export const SOURCE_LOCALE = 'en';

export interface LocaleOnDisk {
  tag: string;
  dir: string;
  /** Parsed locale.json, or the parse error message. */
  descriptor: unknown;
  descriptorError?: string;
  /** Namespace name → parsed JSON (or the parse error). */
  namespaces: Map<string, { file: string; data?: unknown; error?: string }>;
}

export interface LocalesOnDisk {
  root: string;
  locales: Map<string, LocaleOnDisk>;
}

function readJson(file: string): { data?: unknown; error?: string } {
  try {
    return { data: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Reads every locales/<tag>/locale.json and locales/<tag>/messages/<namespace>.json. */
export function readLocalesDir(root: string): LocalesOnDisk {
  const locales = new Map<string, LocaleOnDisk>();
  for (const tag of readdirSync(root).sort()) {
    const dir = path.join(root, tag);
    if (!statSync(dir).isDirectory()) continue;
    const descriptorFile = path.join(dir, 'locale.json');
    const descriptor = existsSync(descriptorFile)
      ? readJson(descriptorFile)
      : { error: 'locale.json is missing' };
    const namespaces = new Map<string, { file: string; data?: unknown; error?: string }>();
    const messagesDir = path.join(dir, 'messages');
    if (existsSync(messagesDir)) {
      for (const name of readdirSync(messagesDir).sort()) {
        if (!name.endsWith('.json')) continue;
        const file = path.join(messagesDir, name);
        namespaces.set(name.slice(0, -'.json'.length), { file, ...readJson(file) });
      }
    }
    locales.set(tag, {
      tag,
      dir,
      descriptor: descriptor.data,
      ...(descriptor.error ? { descriptorError: descriptor.error } : {}),
      namespaces,
    });
  }
  return { root, locales };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Flattens nested catalogs to dotted keys. Non-string, non-object leaves are reported separately. */
export function flattenMessages(
  value: unknown,
  prefix = '',
): { messages: Map<string, string>; invalid: Map<string, string> } {
  const messages = new Map<string, string>();
  const invalid = new Map<string, string>();
  const visit = (node: unknown, key: string) => {
    if (typeof node === 'string') {
      messages.set(key, node);
    } else if (isPlainObject(node)) {
      for (const [child, next] of Object.entries(node)) {
        if (child.includes('.')) invalid.set(`${key}${key ? '.' : ''}${child}`, 'key contains a dot');
        visit(next, key ? `${key}.${child}` : child);
      }
    } else {
      invalid.set(key, `value is ${Array.isArray(node) ? 'an array' : typeof node}, expected a string`);
    }
  };
  visit(value, prefix);
  return { messages, invalid };
}

/** Formats content exactly as `biome check --write` would, so generated files stay lint-clean. */
export function formatWithBiome(content: string, virtualPath: string, cwd: string): string {
  const bin = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'biome.cmd' : 'biome');
  if (!existsSync(bin)) return content;
  const result = spawnSync(bin, ['check', '--write', `--stdin-file-path=${virtualPath}`], {
    cwd,
    input: content,
    encoding: 'utf8',
  });
  if (result.status !== 0 || !result.stdout) {
    throw new Error(`biome could not format ${virtualPath}: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}
