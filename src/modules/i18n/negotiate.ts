import { I18N_DEFAULTS } from './defaults';
import { DEFAULT_LOCALE, getLocaleInfo, isSupportedLocale, listLocales } from './locales';

// Locale negotiation without locale prefixes in URLs (ADR 0009 §1): the signed-in user's stored
// preference, then the pre-sign-in cookie, then the browser's Accept-Language, then English.

export const LOCALE_COOKIE = 'tema_locale';

/**
 * Attributes for writing the cookie from a Server Action or Route Handler:
 * `(await cookies()).set(LOCALE_COOKIE, locale, localeCookieOptions())`. Only the server reads it,
 * so it is HttpOnly. It holds a language tag and nothing else.
 */
export function localeCookieOptions() {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: I18N_DEFAULTS.localeCookieMaxAgeSeconds,
  } as const;
}

export interface LocaleSources {
  /** users.locale of the signed-in user, when there is one. */
  userLocale?: string | null;
  /** Value of the tema_locale cookie. */
  cookie?: string | null;
  /** Raw Accept-Language request header. */
  acceptLanguage?: string | null;
}

// Headers are attacker-controlled; bound the work done on them.
const MAX_HEADER_LENGTH = 1024;
const MAX_LANGUAGE_RANGES = 32;

function canonical(tag: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(tag.trim())[0];
  } catch {
    return undefined;
  }
}

/**
 * Maps a requested tag to a registry locale: exact match first, then the language alone
 * (ru-RU → ru, kk-KZ → kk). Pseudo-locales match only exactly and only where they are enabled.
 */
export function matchLocale(requested: string | null | undefined): string | undefined {
  if (!requested) return undefined;
  const tag = canonical(requested);
  if (!tag) return undefined;
  const language = tag.split('-')[0];
  if (isSupportedLocale(tag)) return tag;
  const match = listLocales().find((l) => l.status !== 'pseudo' && l.tag === language);
  return match?.tag;
}

interface LanguageRange {
  tag: string;
  q: number;
  order: number;
}

/** Parses Accept-Language into ranges ordered by quality (RFC 9110 §12.5.4); q=0 means "not this". */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  const ranges: LanguageRange[] = [];
  const parts = header.slice(0, MAX_HEADER_LENGTH).split(',').slice(0, MAX_LANGUAGE_RANGES);
  for (const [order, part] of parts.entries()) {
    const [rawTag, ...params] = part.trim().split(';');
    const tag = rawTag?.trim();
    if (!tag || tag === '*') continue;
    let q = 1;
    for (const param of params) {
      const [name, value] = param.trim().split('=');
      if (name?.trim().toLowerCase() === 'q') q = Number(value);
    }
    if (!Number.isFinite(q) || q <= 0 || q > 1) continue;
    ranges.push({ tag, q, order });
  }
  return ranges.sort((a, b) => b.q - a.q || a.order - b.order).map((r) => r.tag);
}

function fromAcceptLanguage(header: string | null | undefined): string | undefined {
  for (const tag of parseAcceptLanguage(header)) {
    const match = matchLocale(tag);
    // A browser setting must never switch a user into a pseudo-locale.
    if (match && getLocaleInfo(match).status !== 'pseudo') return match;
  }
  return undefined;
}

/** The person's own choice or their browser's; undefined when none of them matches a locale. */
export function chosenLocale(sources: LocaleSources): string | undefined {
  return (
    matchLocale(sources.userLocale) ??
    matchLocale(sources.cookie) ??
    fromAcceptLanguage(sources.acceptLanguage)
  );
}

/** A configured default (settings.defaultLocale): only an offered, non-pseudo locale counts. */
export function fallbackLocale(tag: string | null | undefined): string | undefined {
  const match = matchLocale(tag);
  return match && getLocaleInfo(match).status !== 'pseudo' ? match : undefined;
}

export function resolveLocale(sources: LocaleSources, configuredDefault?: string | null): string {
  return chosenLocale(sources) ?? fallbackLocale(configuredDefault) ?? DEFAULT_LOCALE;
}
