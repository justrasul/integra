import { LOCALE_FILES, NAMESPACES, SOURCE_MESSAGES } from './catalogs.generated';
import { DEFAULT_LOCALE, isSupportedLocale } from './locales';

// Catalog loading. Why a generated import map instead of reading locales/ at run time:
// the Next.js standalone build ships only the files its bundler traced, and a path computed at run
// time (fs.readFile(`locales/${tag}/…`)) is invisible to the tracer, so it breaks in the container
// unless the directory is copied by hand. Static JSON imports are bundled into the server output,
// are type-checked against the English catalog, and need no file-system access in production. The
// cost is one regeneration step (`pnpm i18n:pseudo`) when a locale or namespace is added; the lint
// fails until it has been run, so a new directory cannot be forgotten.

/** The shape of every catalog, taken from English, the source locale. */
export type Messages = typeof SOURCE_MESSAGES;
export type Namespace = keyof Messages;
export { NAMESPACES };

type Tree = { [key: string]: Tree | string };

function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Source tree with the locale's non-empty strings laid over it, so a missing key shows English. */
function overlay(source: Tree, target: unknown): Tree {
  const out: Tree = {};
  for (const [key, value] of Object.entries(source)) {
    const candidate = isTree(target) ? target[key] : undefined;
    if (typeof value === 'string') {
      out[key] = typeof candidate === 'string' && candidate.trim() !== '' ? candidate : value;
    } else {
      out[key] = overlay(value, candidate);
    }
  }
  return Object.freeze(out);
}

const cache = new Map<string, Messages>();

function mergedCatalog(locale: string): Messages {
  let merged = cache.get(locale);
  if (!merged) {
    const files: Record<string, unknown> = LOCALE_FILES[locale as keyof typeof LOCALE_FILES]?.messages ?? {};
    const tree: Tree = {};
    for (const ns of NAMESPACES) {
      const source = SOURCE_MESSAGES[ns] as Tree;
      tree[ns] = locale === DEFAULT_LOCALE ? overlay(source, source) : overlay(source, files[ns]);
    }
    merged = Object.freeze(tree) as unknown as Messages;
    cache.set(locale, merged);
  }
  return merged;
}

/**
 * Messages of a supported locale, every namespace or only the ones asked for (for example the few a
 * Client Component needs). Keys missing in the locale fall back to English. Results are cached and
 * frozen: catalogs are static for the life of the process.
 */
export function loadMessages(locale: string): Messages;
export function loadMessages<N extends Namespace>(
  locale: string,
  namespaces: readonly N[],
): Pick<Messages, N>;
export function loadMessages(locale: string, namespaces?: readonly Namespace[]): Partial<Messages> {
  if (!isSupportedLocale(locale)) {
    throw new RangeError(`loadMessages: unsupported locale "${locale}"; resolve it with resolveLocale first`);
  }
  const all = mergedCatalog(locale);
  if (!namespaces) return all;
  const picked: Partial<Record<Namespace, unknown>> = {};
  for (const ns of namespaces) {
    if (!(NAMESPACES as readonly string[]).includes(ns)) throw new RangeError(`Unknown namespace: ${ns}`);
    picked[ns] = all[ns];
  }
  return picked as Partial<Messages>;
}
