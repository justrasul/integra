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
