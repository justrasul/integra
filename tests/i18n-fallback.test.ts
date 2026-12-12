import { describe, expect, it, vi } from 'vitest';
import { listLocales, loadMessages, t } from '../src/modules/i18n';

// Fallback to English, tested with small synthetic catalogs in place of the generated import map
// (the real catalogs are complete, so they cannot show a gap).

vi.mock('../src/modules/i18n/catalogs.generated', () => {
  const descriptor = (tag: string, status: string, cardinal: string[]) => ({
    tag,
    englishName: tag,
    nativeName: tag,
    dir: 'ltr',
    script: tag === 'en' ? 'Latn' : 'Cyrl',
    formatLocale: tag,
    currencyDisplay: 'symbol',
    status,
    messengerTemplateLanguage: tag,
    pluralCategories: { cardinal, ordinal: ['other'] },
  });
  const en = {
    common: {
      title: 'Title',
      greeting: 'Hello, {name}',
      nested: { deep: 'Deep' },
      onlyEnglish: 'Only English',
    },
    nav: { home: 'Home' },
  };
  return {
    NAMESPACES: ['common', 'nav'],
    SOURCE_MESSAGES: en,
    LOCALE_FILES: {
      en: { descriptor: descriptor('en', 'source', ['one', 'other']), messages: en },
      ru: {
        descriptor: descriptor('ru', 'machine-draft', ['one', 'few', 'many', 'other']),
        // greeting is empty, nested.deep and onlyEnglish are missing, nav is missing entirely
        messages: { common: { title: 'Заголовок', greeting: '  ', nested: {} } },
      },
    },
  };
});

interface Synthetic {
  common: { title: string; greeting: string; nested: { deep: string }; onlyEnglish: string };
  nav: { home: string };
}

describe('fallback to English', () => {
  it('uses the synthetic registry', () => {
    expect(listLocales().map((l) => l.tag)).toEqual(['en', 'ru']);
  });

  it('fills missing keys, empty strings and missing namespaces from English', () => {
    const ru = loadMessages('ru') as unknown as Synthetic;
    expect(ru.common.title).toBe('Заголовок');
    expect(ru.common.greeting).toBe('Hello, {name}');
    expect(ru.common.nested.deep).toBe('Deep');
    expect(ru.common.onlyEnglish).toBe('Only English');
    expect(ru.nav.home).toBe('Home');
  });

  it('translates fallback messages with their values', () => {
    expect(t('ru', 'common.title' as never)).toBe('Заголовок');
    expect(t('ru', 'common.greeting' as never, { name: 'Author' }, { isolateValues: false })).toBe(
      'Hello, Author',
    );
  });
});
