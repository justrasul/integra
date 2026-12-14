import { describe, expect, it } from 'vitest';
import { chooseLanguage, detectableLanguages, detectLanguage } from '../src/modules/content';

// Language of the original (docs/plans/stage-1.md slice 1.3): a proposal over the offered content
// locales, the largest part of a mixed text, and the author's choice over the proposal. Fictional texts.

const OFFERED = ['kk', 'ru', 'en'];

const RU = 'Мы предлагаем объединить два склада и сократить расходы на логистику.';
const KK = 'Біз екі қойманы біріктіріп, логистика шығындарын азайтуды ұсынамыз.';
const EN = 'We propose to merge two warehouses and cut the logistics costs.';

describe('detectLanguage', () => {
  it.each([
    ['Russian', RU, 'ru'],
    ['Kazakh', KK, 'kk'],
    ['English', EN, 'en'],
    ['Russian with a Kazakh name', 'Предложение от Қасыма: перенести склад ближе к станции.', 'ru'],
    ['Kazakh without function words', 'Қазақстандағы өңірлік қоймалар.', 'kk'],
    ['Russian without function words', 'Перенос склада.', 'ru'],
  ])('%s → %s', (_label, text, language) => {
    expect(detectLanguage(text, OFFERED).language).toBe(language);
  });

  it('gives a mixed text the language of its largest part', () => {
    const mostlyRussian = `${RU} Склад работает в две смены, и погрузка занимает много времени. Short note.`;
    expect(detectLanguage(mostlyRussian, OFFERED).language).toBe('ru');
    const mostlyEnglish = `${EN} The second warehouse is half empty most of the year. ${KK}`;
    expect(detectLanguage(mostlyEnglish, OFFERED).language).toBe('en');
    const letters = detectLanguage(mostlyEnglish, OFFERED).letters;
    expect(Object.keys(letters).sort()).toEqual(['en', 'kk']);
  });

  it('proposes only an offered language, and nothing without letters or an offered script', () => {
    expect(detectLanguage(KK, ['ru', 'en']).language).toBe('ru');
    expect(detectLanguage(RU, ['en']).language).toBeNull();
    expect(detectLanguage('15 000 000 — 2027', OFFERED).language).toBeNull();
    expect(detectLanguage(EN, ['en-GB']).language).toBe('en-GB');
    expect(detectLanguage(EN, ['de']).language).toBeNull();
  });

  it('knows the three content languages of the draft settings', () => {
    expect(detectableLanguages().sort()).toEqual(['en', 'kk', 'ru']);
  });
});

describe('chooseLanguage', () => {
  it('keeps an untouched proposal as detected and an author’s change as author', () => {
    expect(chooseLanguage('ru')).toEqual({ language: 'ru', languageSource: 'detected' });
    expect(chooseLanguage('ru', 'ru')).toEqual({ language: 'ru', languageSource: 'detected' });
    expect(chooseLanguage('ru', 'kk')).toEqual({ language: 'kk', languageSource: 'author' });
    expect(chooseLanguage(null, 'en')).toEqual({ language: 'en', languageSource: 'author' });
    expect(chooseLanguage(null)).toBeNull();
  });
});
