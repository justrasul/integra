import { LOCALE_FILES } from './catalogs.generated';
import { type LocaleDescriptor, localeDescriptorSchema } from './descriptor';

export {
  LOCALE_STATUSES,
  type LocaleDescriptor,
  type LocaleStatus,
  localeDescriptorSchema,
} from './descriptor';

// The locale registry (ADR 0009 §2): one directory per locale under locales/, described by its
// locale.json. The files reach the app through the generated static import map (see messages.ts for
// why), so adding a locale is adding a directory and running `pnpm i18n:pseudo`, never editing code.

export const DEFAULT_LOCALE = 'en';

function buildRegistry(): ReadonlyMap<string, LocaleDescriptor> {
  const registry = new Map<string, LocaleDescriptor>();
  for (const [tag, files] of Object.entries(LOCALE_FILES)) {
    const parsed = localeDescriptorSchema.safeParse(files.descriptor);
    if (!parsed.success) {
      throw new Error(`locales/${tag}/locale.json is invalid: ${parsed.error.message}`);
    }
    if (parsed.data.tag !== tag) {
      throw new Error(`locales/${tag}/locale.json declares tag "${parsed.data.tag}"`);
    }
    registry.set(tag, Object.freeze(parsed.data));
  }
  if (registry.get(DEFAULT_LOCALE)?.status !== 'source') {
    throw new Error(`The default locale "${DEFAULT_LOCALE}" must exist and have status "source"`);
  }
  return registry;
}

const REGISTRY = buildRegistry();

/** Pseudo-locales exist for layout testing only and are never offered in production. */
export function pseudoLocalesEnabled(): boolean {
  return process.env.NODE_ENV !== 'production';
}

function isOffered(descriptor: LocaleDescriptor): boolean {
  return descriptor.status !== 'pseudo' || pseudoLocalesEnabled();
}

/** Locales users may choose, source first, then the others by tag. */
export function listLocales(): LocaleDescriptor[] {
  return [...REGISTRY.values()]
    .filter(isOffered)
    .sort(
      (a, b) => Number(b.status === 'source') - Number(a.status === 'source') || a.tag.localeCompare(b.tag),
    );
}

export function isSupportedLocale(tag: unknown): tag is string {
  if (typeof tag !== 'string') return false;
  const descriptor = REGISTRY.get(tag);
  return descriptor !== undefined && isOffered(descriptor);
}

/** The registry entry of a supported locale; throws for anything else (resolve the locale first). */
export function getLocaleInfo(tag: string): LocaleDescriptor {
  const descriptor = REGISTRY.get(tag);
  if (!descriptor || !isOffered(descriptor)) throw new RangeError(`Unsupported locale: ${tag}`);
  return descriptor;
}

/** Text direction for the html `dir` attribute. Unknown tags get the default locale's direction. */
export function dir(tag: string): 'ltr' | 'rtl' {
  return (isSupportedLocale(tag) ? getLocaleInfo(tag) : getLocaleInfo(DEFAULT_LOCALE)).dir;
}

/** True when the interface must show the "not yet reviewed" notice for this locale. */
export function needsReviewNotice(tag: string): boolean {
  const status = isSupportedLocale(tag) ? getLocaleInfo(tag).status : 'source';
  return status === 'machine-draft' || status === 'pseudo';
}
