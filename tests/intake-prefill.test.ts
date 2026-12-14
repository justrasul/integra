import { describe, expect, it } from 'vitest';
import {
  type DictionaryMatchEntry,
  findDates,
  firstSentence,
  matchDictionary,
  minorDigits,
  prefillAmount,
  prefillCard,
  prefillDate,
  TITLE_MAX_CHARS,
} from '../src/modules/intake/prefill';

// The rule prefill of slice 1.3 (docs/plans/stage-1.md "Rule prefill"): amounts, dates and periods,
// dictionary matches, in Russian, Kazakh and English, with negatives. All texts, companies and lines are
// fictional.

describe('amounts', () => {
  const cases: [string, string, string | null][] = [
    // Russian
    ['Экономия 15 млн тенге в год', '1500000000', 'KZT'],
    ['нужно 2,5 млрд тенге', '250000000000', 'KZT'],
    ['бюджет 500 тыс. тенге', '50000000', 'KZT'],
    ['около 1 500 000 тенге', '150000000', 'KZT'],
    ['стоимость 3 миллиона долларов', '300000000', 'USD'],
    ['₸15 млн на оборудование', '1500000000', 'KZT'],
    ['всего 15 000 000 ₸', '1500000000', 'KZT'],
    ['цена 200 евро за тонну', '20000', 'EUR'],
    ['10 млн рублей', '1000000000', 'RUB'],
    ['1.500 тенге за смену', '150000', 'KZT'],
    // Kazakh
    ['жылына 15 миллион теңге үнемдеуге болады', '1500000000', 'KZT'],
    ['2 млрд теңгеге дейін', '200000000000', 'KZT'],
    ['500 мың теңге', '50000000', 'KZT'],
    ['1 миллион доллар қажет', '100000000', 'USD'],
    ['300 еуро', '30000', 'EUR'],
    // English
    ['saves $2.5 million a year', '250000000', 'USD'],
    ['a budget of USD 40,000', '4000000', 'USD'],
    ['KZT 15 000 000 for the study', '1500000000', 'KZT'],
    ['costs 1.2bn tenge', '120000000000', 'KZT'],
    ['€300k for the pilot', '30000000', 'EUR'],
    ['$2.5m in savings', '250000000', 'USD'],
    ['15 млн теңгелік жоба', '1500000000', 'KZT'],
    ['до 15 млн тенге', '1500000000', 'KZT'],
    ['2 миллиардқа теңге', '200000000000', 'KZT'],
    ['1,500.75 dollars', '150075', 'USD'],
    ['0.555 dollars', '56', 'USD'],
  ];
  it.each(cases)('%s → %s %s', (text, amountMinor, currency) => {
    expect(prefillAmount(text)).toMatchObject({ amountMinor, currency });
  });

  const negatives = [
    'two plants and 15 workers',
    '15 млн',
    'в 2027 году',
    'телефон +7 701 123 45 67',
    'ISO 9001 certificate',
    '10% экономии',
    'доллар вырос',
    '999999999999999999 тенге',
    'Q1 доллар',
    // Review of slice 1.3: adjectives and compounds are not currencies, a lone letter is not a scale,
    // and a range is not one amount.
    'Привлечь 15 млн европейских инвестиций',
    '15 млн еуропалық инвесторлар',
    'Выручка 15 млн долларовых облигаций',
    '15 евровагонов',
    'на 5 m тенге',
    'до 3 k долларов',
    'от 10 до 15 млн тенге',
    '10–15 млн тенге',
    '$10–15 million',
    'between 2 and 3 million dollars',
  ];
  it.each(negatives)('%s → no amount', (text) => {
    expect(prefillAmount(text)).toBeNull();
  });

  it('reads the minor digits of a currency from the runtime and refuses an unknown code', () => {
    // ISO 4217 list one (research 12, slice 1.3 part A2): two minor digits for each currency read here.
    for (const code of ['KZT', 'USD', 'EUR', 'RUB']) expect(minorDigits(code)).toBe(2);
    expect(minorDigits('XX1')).toBeNull();
  });

  it('marks the phrase it read, the currency sign or code before the number included', () => {
    const text = 'Нужно ₸15 млн сразу';
    const m = prefillAmount(text);
    expect(m && text.slice(m.start, m.end)).toBe('₸15 млн');
    const en = 'It saves 2 million dollars.';
    const e = prefillAmount(en);
    expect(e && en.slice(e.start, e.end)).toBe('2 million dollars');
  });
});

describe('dates and periods', () => {
  const cases: [string, string, string, string][] = [
    // Russian
    ['запуск до марта 2027', '2027-03-31', 'month', 'до марта 2027'],
    ['к 2027 году', '2027-12-31', 'year', 'к 2027 году'],
    ['в I квартале 2027 года', '2027-03-31', 'quarter', 'I квартале 2027'],
    ['старт 15 марта 2027', '2027-03-15', 'day', '15 марта 2027'],
    ['срок 15.03.2027', '2027-03-15', 'day', '15.03.2027'],
    ['во втором полугодии 2027', '2027-12-31', 'half', 'втором полугодии 2027'],
    ['1-й квартал 2028 года', '2028-03-31', 'quarter', '1-й квартал 2028'],
    // Kazakh
    ['2027 жылдың наурызына дейін', '2027-03-31', 'month', '2027 жылдың наурызына дейін'],
    ['2027 жылғы 15 наурыз', '2027-03-15', 'day', '2027 жылғы 15 наурыз'],
    ['2027 жылдың 1-тоқсаны', '2027-03-31', 'quarter', '2027 жылдың 1-тоқсаны'],
    ['2028 жылға дейін', '2028-12-31', 'year', '2028 жылға дейін'],
    ['мамыр 2027', '2027-05-31', 'month', 'мамыр 2027'],
    // English
    ['by Q1 2027', '2027-03-31', 'quarter', 'by Q1 2027'],
    ['ready by March 2027', '2027-03-31', 'month', 'by March 2027'],
    ['on March 15, 2027', '2027-03-15', 'day', 'March 15, 2027'],
    ['in the second half of 2027', '2027-12-31', 'half', 'second half of 2027'],
    ['deadline 2027-06-30', '2027-06-30', 'day', '2027-06-30'],
    ['done by 2029', '2029-12-31', 'year', 'by 2029'],
    ['the 1st quarter of 2027', '2027-03-31', 'quarter', '1st quarter of 2027'],
    ['February 2028', '2028-02-29', 'month', 'February 2028'],
  ];
  it.each(cases)('%s → %s (%s)', (text, date, kind, phrase) => {
    const m = prefillDate(text);
    expect(m).toMatchObject({ date, kind });
    expect(m && text.slice(m.start, m.end)).toBe(phrase);
  });

  const negatives = [
    'в марте',
    'May I suggest a change',
    '31.02.2027',
    'two plants',
    'ISO 9001',
    '15 млн тенге',
    'Q5 2027',
    '2027-13-01',
    // Review of slice 1.3: a bare year needs a deadline word, and a number before a unit is a quantity.
    'Компания основана в 2010 году',
    'founded in 2010',
    '15 млн тенге в 2027 году',
    'с 2026 по 2028 год',
    'в 2026–2027 годах',
    'на 2050 тонн',
    'in 2030 units',
    'до 2050 тонн угля',
    'by 2030 units',
    'до 2040 тенге',
  ];
  it.each(negatives)('%s → no date', (text) => {
    expect(prefillDate(text)).toBeNull();
  });

  it('drops a date or period that ended before today, when today is given', () => {
    const today = '2026-12-14';
    for (const past of ['к 2020 году', 'до марта 2025', '15.03.2026', 'by Q1 2026', '2025 жылға дейін'])
      expect(prefillDate(past, { today }), past).toBeNull();
    expect(prefillDate('к 2026 году', { today })).toMatchObject({ date: '2026-12-31' });
    expect(prefillDate('до 31.12.2026', { today })).toMatchObject({ date: '2026-12-31' });
    expect(prefillDate('до марта 2020, запуск до марта 2027', { today })).toMatchObject({
      date: '2027-03-31',
    });
    // Without today nothing is dropped: the functions stay pure.
    expect(prefillDate('к 2020 году')).toMatchObject({ date: '2020-12-31' });
  });

  it('keeps a bare year with a deadline word, and "the end of" a year', () => {
    const cases: [string, string][] = [
      ['2028 жылға қарай', '2028 жылға қарай'],
      ['до конца 2028 года', 'до конца 2028 года'],
      ['ready by the end of 2028.', 'by the end of 2028'],
      ['2028 жылдың соңына дейін', '2028 жылдың соңына дейін'],
    ];
    for (const [text, phrase] of cases) {
      const m = prefillDate(text);
      expect(m, text).toMatchObject({ date: '2028-12-31', kind: 'year' });
      expect(m && text.slice(m.start, m.end)).toBe(phrase);
    }
  });

  it('lists every date in order and keeps the first of overlapping ones', () => {
    const found = findDates('с 15.03.2027 до конца 2028 года, by Q2 2029');
    expect(found.map((f) => f.date)).toEqual(['2027-03-15', '2028-12-31', '2029-06-30']);
  });
});

describe('dictionary matches', () => {
  const ALPHA = '01890000-0000-7000-8000-00000000000a';
  const BETA = '01890000-0000-7000-8000-00000000000b';
  const GAMMA = '01890000-0000-7000-8000-00000000000c';
  const LOGISTICS = '01890000-0000-7000-8000-0000000000d1';
  const YELTAU = '01890000-0000-7000-8000-00000000000e';
  const entries: DictionaryMatchEntry[] = [
    { kind: 'company', id: ALPHA, names: { en: 'Alpha Ore', ru: 'Альфа-Руда', kk: 'Альфа-Кен' } },
    { kind: 'company', id: BETA, names: { en: 'Beta Rail', ru: 'Бета Рельс' } },
    { kind: 'company', id: GAMMA, names: { en: 'Gamma', ru: 'Гамма' } },
    { kind: 'company', id: YELTAU, names: { ru: 'Ёлтау' } },
    {
      kind: 'business_line',
      id: LOGISTICS,
      names: { en: 'Logistics', ru: 'Логистика' },
      keywords: { ru: ['вагон', 'погрузка'], en: ['rail siding'] },
    },
  ];

  const cases: [string, string | undefined, string | undefined][] = [
    ['Предлагаю для Альфа-Руды общий тупик', ALPHA, undefined],
    ['Alpha Ore could share one siding', ALPHA, undefined],
    ['Альфа-Кенге ұсыныс', ALPHA, undefined],
    ['совместно с компанией Гамма', GAMMA, undefined],
    ['филиал Елтау', YELTAU, undefined],
    ['Бета Рельс and Alpha Ore together', undefined, undefined],
    ['погрузка вагонов на станции', undefined, LOGISTICS],
    ['a shared rail siding for Beta Rail', BETA, LOGISTICS],
    ['Gamut of options', undefined, undefined],
    ['нет совпадений', undefined, undefined],
  ];
  it.each(cases)('%s → company %s, line %s', (text, company, line) => {
    const m = matchDictionary(text, entries);
    expect(m.company?.id).toBe(company);
    expect(m.business_line?.id).toBe(line);
  });

  it('prefers a name to a keyword and says which matched', () => {
    const m = matchDictionary('Логистика: вагон и погрузка', entries);
    expect(m.business_line).toMatchObject({ id: LOGISTICS, via: 'name', locale: 'ru' });
  });
});

describe('the rule draft of a card', () => {
  const ALPHA = '01890000-0000-7000-8000-00000000000a';
  const SEGMENT_1 = '01890000-0000-7000-8000-000000000101';
  const SEGMENT_2 = '01890000-0000-7000-8000-000000000102';
  const dictionary: DictionaryMatchEntry[] = [{ kind: 'company', id: ALPHA, names: { ru: 'Альфа-Руда' } }];

  it('prefills title, summary, amount, currency, timeline and company with their sources', () => {
    const draft = prefillCard(
      [
        { id: SEGMENT_1, text: 'Предлагаем Альфа-Руде построить общий тупик. Это сократит простой.' },
        { id: SEGMENT_2, text: 'Экономия 15 млн тенге в год, запуск до марта 2027.' },
      ],
      dictionary,
    );
    expect(draft.fields).toEqual({
      title: 'Предлагаем Альфа-Руде построить общий тупик.',
      summary:
        'Предлагаем Альфа-Руде построить общий тупик. Это сократит простой.\n\nЭкономия 15 млн тенге в год, запуск до марта 2027.',
      amount_minor: '1500000000',
      currency: 'KZT',
      timeline_date: '2027-03-31',
      timeline_text: 'до марта 2027',
      proposed_company_id: ALPHA,
    });
    expect(draft.fieldSources).toEqual({
      title: [SEGMENT_1],
      summary: [SEGMENT_1, SEGMENT_2],
      amount_minor: [SEGMENT_2],
      currency: [SEGMENT_2],
      timeline_date: [SEGMENT_2],
      timeline_text: [SEGMENT_2],
      proposed_company_id: [SEGMENT_1],
    });
  });

  it('leaves the ask, the counterparty and the author’s part to the author', () => {
    const draft = prefillCard([{ id: SEGMENT_1, text: 'Share one rail siding between two plants.' }]);
    expect(draft.fields.ask).toBeUndefined();
    expect(draft.fields.counterparty).toBeUndefined();
    expect(draft.fields.author_brings).toBeUndefined();
    expect(draft.fields.amount_minor).toBeUndefined();
  });

  it('cuts a long first sentence at a word boundary', () => {
    const long = `${'word '.repeat(60)}end.`;
    const title = firstSentence(long) as string;
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX_CHARS);
    expect(title.endsWith('word')).toBe(true);
    expect(firstSentence('   ')).toBeNull();
  });
});
