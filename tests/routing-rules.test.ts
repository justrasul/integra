import { describe, expect, it } from 'vitest';
import { prefill } from '../src/modules/intake';
import {
  chooseCompany,
  chooseCurator,
  chooseLine,
  explain,
  type RoutingCandidate,
  type RoutingLine,
} from '../src/modules/routing';

// The routing rules (docs/plans/stage-1.md slice 1.4 "Tests", unit; src/modules/routing/rules.ts): the
// company from the card, the line by name or keyword through the intake module's dictionary match, the
// curator when exactly one is in scope (or the line's default among several), and an explanation made
// of codes with no user text. Fictional companies, lines and people.

const CO_A = '01938a6e-7a1b-7c2d-8e3f-000000000a01';
const CO_B = '01938a6e-7a1b-7c2d-8e3f-000000000b01';
const RAIL = '01938a6e-7a1b-7c2d-8e3f-00000000a101';
const ORE = '01938a6e-7a1b-7c2d-8e3f-00000000a102';
const AUTHOR = '01938a6e-7a1b-7c2d-8e3f-0000000000a0';
const CUR_1 = '01938a6e-7a1b-7c2d-8e3f-0000000000c1';
const CUR_2 = '01938a6e-7a1b-7c2d-8e3f-0000000000c2';

const LINES: RoutingLine[] = [
  {
    id: RAIL,
    names: { en: 'Rail logistics', ru: 'Железнодорожная логистика' },
    keywords: { en: ['siding', 'wagon'], ru: ['тупик', 'вагон'] },
  },
  {
    id: ORE,
    names: { en: 'Ore processing', ru: 'Переработка руды' },
    keywords: { en: ['flotation', 'tailings'], ru: ['флотация', 'хвосты'] },
  },
];

const candidate = (userId: string, level: number, defaultCurator = false): RoutingCandidate => ({
  userId,
  maxConfidentiality: level,
  defaultCurator,
});

describe('routing rules: company from the card', () => {
  it('proposes the card company while it is active', () => {
    expect(chooseCompany(CO_A, new Set([CO_A, CO_B]))).toBe(CO_A);
  });
  it('proposes nothing without a card company or with an inactive one', () => {
    expect(chooseCompany(null, new Set([CO_A]))).toBeNull();
    expect(chooseCompany(undefined, new Set([CO_A]))).toBeNull();
    expect(chooseCompany(CO_B, new Set([CO_A]))).toBeNull();
  });
});

describe('routing rules: line by name or keyword', () => {
  const match = prefill.matchDictionary;

  it('finds the line by a keyword in any locale of the line', () => {
    expect(chooseLine(['A new siding near the plant', null, undefined, ''], LINES, match)).toEqual({
      lineId: RAIL,
      via: 'keyword',
      locale: 'en',
    });
    expect(chooseLine(['Построить тупик у фабрики'], LINES, match)).toEqual({
      lineId: RAIL,
      via: 'keyword',
      locale: 'ru',
    });
  });

  it('prefers a name over a keyword of another line', () => {
    expect(chooseLine(['Ore processing upgrade', 'More wagons for the siding'], LINES, match)?.lineId).toBe(
      ORE,
    );
  });

  it('proposes no line on a tie, without a match, or without lines', () => {
    expect(chooseLine(['Wagons and flotation cells'], LINES, match)).toBeNull();
    expect(chooseLine(['Solar panels on the office roof'], LINES, match)).toBeNull();
    expect(chooseLine(['A new siding'], [], match)).toBeNull();
    expect(chooseLine(['', '  '], LINES, match)).toBeNull();
  });

  it('ignores a matcher answer that names a line outside the list', () => {
    const rogue = () => ({ business_line: { id: CO_B, via: 'name' as const, locale: 'en' } });
    expect(chooseLine(['anything'], LINES, rogue)).toBeNull();
  });
});

describe('routing rules: curator', () => {
  const topic = { level: 2, authorId: AUTHOR };

  it('proposes the only candidate in scope', () => {
    expect(chooseCurator([candidate(CUR_1, 2)], topic)).toEqual({
      curatorId: CUR_1,
      ruleId: 'curator.single_candidate',
      eligible: 1,
    });
  });

  it('counts a person with two memberships once', () => {
    expect(chooseCurator([candidate(CUR_1, 2), candidate(CUR_1, 3)], topic).curatorId).toBe(CUR_1);
  });

  it('leaves out candidates below the level and the topic author', () => {
    expect(chooseCurator([candidate(CUR_1, 1), candidate(AUTHOR, 3), candidate(CUR_2, 2)], topic)).toEqual({
      curatorId: CUR_2,
      ruleId: 'curator.single_candidate',
      eligible: 1,
    });
  });

  it('proposes the line default among several, else nobody', () => {
    expect(chooseCurator([candidate(CUR_1, 2), candidate(CUR_2, 3, true)], topic)).toEqual({
      curatorId: CUR_2,
      ruleId: 'curator.line_default',
      eligible: 2,
    });
    expect(chooseCurator([candidate(CUR_1, 2), candidate(CUR_2, 3)], topic)).toEqual({
      curatorId: null,
      ruleId: null,
      eligible: 2,
    });
    expect(chooseCurator([], topic)).toEqual({ curatorId: null, ruleId: null, eligible: 0 });
  });
});

describe('routing rules: explanation', () => {
  const CODE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

  it('is codes, a locale code and a count, never the matched words', () => {
    const text = 'Построить тупик у фабрики';
    const line = chooseLine([text], LINES, prefill.matchDictionary);
    const curator = chooseCurator([candidate(CUR_1, 2)], { level: 1, authorId: AUTHOR });
    const explanation = explain({ line, curator });
    expect(explanation).toEqual({
      rule_ids: ['company.from_card', 'line.keyword', 'curator.single_candidate'],
      line_via: 'keyword',
      line_locale: 'ru',
      candidates: 1,
    });
    // The same rules as tema.is_routing_explanation: keys and string values are codes.
    for (const [key, value] of Object.entries(explanation)) {
      expect(key).toMatch(/^[a-z][a-z0-9_]{0,40}$/);
      for (const v of [value].flat()) {
        if (typeof v === 'string') expect(v).toMatch(CODE);
      }
    }
    const serialised = JSON.stringify(explanation);
    for (const word of ['тупик', 'фабрик', 'Построить', 'siding']) expect(serialised).not.toContain(word);
  });

  it('names only the company rule when no line or curator matched', () => {
    expect(explain({ line: null, curator: { ruleId: null, eligible: 3 } })).toEqual({
      rule_ids: ['company.from_card'],
      line_via: null,
      line_locale: null,
      candidates: 3,
    });
  });
});
