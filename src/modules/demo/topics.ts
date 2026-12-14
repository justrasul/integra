// Fictional proposals for the demo seed (docs/plans/stage-1.md §J.1, slice 1.3: "topics in three languages
// at stages new and scored"). Every text, company reference, amount and date here is invented for the demo;
// none describes a real person, company or plan. The texts are written so that the slice's rule prefill
// reads an amount, a date and a company from them (checked by tests/seed.test.ts), and the answers fill
// the fields the clarifying rules ask about.

import type { CardFieldKey } from '@/modules/pipeline';

export interface DemoTopicSpec {
  /** Stable key for the seed log and the tests. */
  key: string;
  /** The interface locale the author writes in. */
  inputLocale: 'kk' | 'ru' | 'en';
  /** The language the detector is expected to propose (the seed fails if it does not). */
  language: 'kk' | 'ru' | 'en';
  /** The typed proposal, paragraphs separated by a blank line. */
  text: string;
  /** Answers to the rule-chosen questions, by card field; a question without an answer is skipped. */
  answers: Partial<Record<CardFieldKey, string>>;
  /**
   * `scored`: the seed runs the slice's scoring step (Not AI-assessed) as the worker does. `new`: the seed
   * holds the scoring job back, so the screens have a topic at stage New (see seed.ts).
   */
  stage: 'new' | 'scored';
}

export const DEMO_TOPICS: readonly DemoTopicSpec[] = [
  {
    key: 'recycled-asphalt',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Дорожно-строительной компании (демо) уложить пробный участок дороги из переработанного асфальта. Это снизит расход нового битума.\n\n' +
      'Экономия 40 млн тенге в год, пробный участок до 30 июня 2027.',
    answers: { ask: 'Просим согласовать пробный участок длиной два километра.' },
    stage: 'scored',
  },
  {
    key: 'solar-panels',
    inputLocale: 'kk',
    language: 'kk',
    text:
      'Жол құрылысы компаниясы (демо) үшін күн панельдерін орнатуды ұсынамыз. Бұл электр шығынын азайтады.\n\n' +
      'Жылына 25 млн теңге үнем, іске қосу 2027 жылғы 1 қыркүйекке дейін.',
    answers: { ask: 'Пилоттық жобаға келісім беруді сұраймыз.' },
    stage: 'scored',
  },
  {
    key: 'shared-warehouse',
    inputLocale: 'en',
    language: 'en',
    text:
      'We propose a shared spare-parts warehouse for the Energy company (demo) and the Gold mining company (demo). Two sites would keep one stock instead of two.\n\n' +
      'Savings of USD 120,000 a year, warehouse open by 31 March 2027.',
    answers: {
      ask: 'Please approve a joint study of the warehouse by both companies.',
      proposed_company_id: 'Energy company (demo)',
    },
    stage: 'scored',
  },
  {
    key: 'line-drones',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Энергетической компании (демо) перевести обходы линий электропередачи на дроны. Обходы станут чаще и безопаснее.\n\n' +
      'Просим выделить пилотную бригаду.',
    answers: { ask: 'Просим выделить пилотную бригаду на три месяца.' },
    stage: 'new',
  },
];
