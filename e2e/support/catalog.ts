import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './env';

// Expected interface text comes from the message catalogs, never from strings typed into the specs,
// so a reworded message does not break a test and a missing translation does.

type Tree = { [key: string]: string | Tree };

const cache = new Map<string, Tree>();

/** The plain text of a catalog message without placeholders, e.g. message('ru', 'audit', 'chain.intact'). */
export function message(locale: string, namespace: string, key: string): string {
  const file = path.join(ROOT, 'locales', locale, 'messages', `${namespace}.json`);
  let tree = cache.get(file);
  if (!tree) {
    tree = JSON.parse(readFileSync(file, 'utf8')) as Tree;
    cache.set(file, tree);
  }
  let node: string | Tree | undefined = tree;
  for (const part of key.split('.')) {
    node = typeof node === 'object' ? node[part] : undefined;
  }
  if (typeof node !== 'string') throw new Error(`no message ${locale}/${namespace}/${key}`);
  if (/[{}]/.test(node)) throw new Error(`message ${locale}/${namespace}/${key} has placeholders`);
  return node;
}
