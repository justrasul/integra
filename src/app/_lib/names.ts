// Dictionary names are stored per language ({ en, ru?, kk? }); English is required. A page shows the
// name in the reader's language and falls back to English.

export interface LocalizedName {
  en: string;
  ru?: string | null;
  kk?: string | null;
  [tag: string]: string | null | undefined;
}

export function localizedName(name: LocalizedName | null | undefined, locale: string): string {
  if (!name) return '';
  const base = locale.split('-')[0] ?? locale;
  const own = name[locale] ?? name[base];
  return typeof own === 'string' && own.trim().length > 0 ? own : name.en;
}

/**
 * A dictionary name as a module returns it (names per locale, not typed as having English): the
 * reader's language, else English, else any name.
 */
export function nameIn(names: Readonly<Record<string, string>> | null | undefined, locale: string): string {
  if (!names) return '';
  const base = locale.split('-')[0] ?? locale;
  for (const tag of [locale, base, 'en']) {
    const own = names[tag];
    if (typeof own === 'string' && own.trim().length > 0) return own;
  }
  return Object.values(names).find((n) => typeof n === 'string' && n.trim().length > 0) ?? '';
}

/**
 * The last characters of an id, for tables (the full value goes in a title). UUIDv7 ids start with a
 * timestamp, so their first characters repeat across records made at the same time.
 */
export function shortId(value: string | null | undefined, length = 8): string {
  if (!value) return '';
  return value.replace(/-/g, '').slice(-length);
}

/** The first characters of a hash. */
export function shortHash(value: string | null | undefined, length = 12): string {
  if (!value) return '';
  return value.slice(0, length);
}
