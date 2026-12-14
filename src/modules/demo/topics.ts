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

/** Where the seed takes a funnel topic (slice 1.4), after scoring and routing to curator A. */
export type DemoFunnelOutcome =
  /** Routed to curator A, waiting for a decision. */
  | 'routed'
  /** Curator A declared no conflict and took it for review. */
  | 'taken'
  /** Curator A returned it to the author for rework, with a comment. */
  | 'returned'
  /** Curator A rejected it with a dictionary reason and a comment. */
  | 'rejected'
  /** Curator A escalated it to the top executive, with a comment. */
  | 'escalated'
  /** Curator A declared a conflict of interest: the decision is blocked until it is rerouted. */
  | 'conflict';

export interface DemoFunnelTopicSpec extends DemoTopicSpec {
  stage: 'scored';
  outcome: DemoFunnelOutcome;
  /**
   * The English title and summary the protocol office writes when it routes a card in another language
   * (machine translation is off). Null for an English card.
   */
  canonical: { title: string; summary: string } | null;
  /** The decider's words: to the author (rework, reject) or to the top executive (escalate). */
  comment?: string;
  /** Rejection only: the code of a rejection reason of DEMO_REJECTION_REASONS. */
  reasonCode?: string;
}

/**
 * Slice 1.4 (docs/plans/stage-1.md §J.1: "topics routed, taken, returned, rejected, escalated, one with a
 * declared conflict"): fictional proposals for the construction group's residential line. The seed
 * submits them after DEMO_TOPICS, so their numbers follow T-…-000004; it scores each as the worker does,
 * the protocol office routes each to curator A, and curator A acts on it as `outcome` says. Two topics of
 * each of `routed` and `returned` exist so the end-to-end specs never share one.
 */
export const DEMO_FUNNEL_TOPICS: readonly DemoFunnelTopicSpec[] = [
  {
    key: 'courtyard-lighting',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) поставить во дворах жилого квартала светильники на солнечных панелях. Это снизит расходы на освещение.\n\n' +
      'Экономия 6 млн тенге в год, монтаж до 31 мая 2027.',
    answers: { ask: 'Просим согласовать пилот в одном квартале.' },
    stage: 'scored',
    outcome: 'routed',
    canonical: {
      title: 'Solar courtyard lights for a residential block',
      summary:
        'Solar-powered lights in the courtyards of one residential block, to cut lighting costs by KZT 6 million a year.',
    },
  },
  {
    key: 'smart-water-meters',
    inputLocale: 'en',
    language: 'en',
    text:
      'We propose that the Construction group (demo) installs smart water meters in the flats of one residential block. Leaks would be found within a day.\n\n' +
      'Savings of KZT 5,000,000 a year, meters in place by 30 June 2027.',
    answers: { ask: 'Please approve smart meters for one residential block.' },
    stage: 'scored',
    outcome: 'routed',
    canonical: null,
  },
  {
    key: 'heat-pumps',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) ставить тепловые насосы в новых домах жилого квартала. Это снизит счета жильцов за отопление.\n\n' +
      'Экономия 18 млн тенге в год, первый дом до 1 октября 2027.',
    answers: { ask: 'Просим взять проект в работу и выделить инженера.' },
    stage: 'scored',
    outcome: 'taken',
    canonical: {
      title: 'Heat pumps in new residential buildings',
      summary:
        'Heat pumps in the new buildings of a residential block, to cut heating bills by KZT 18 million a year.',
    },
  },
  {
    key: 'rainwater-reuse',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) собирать дождевую воду с крыш домов жилого квартала для полива дворов.\n\n' +
      'Экономия 3 млн тенге в год, запуск до 30 апреля 2027.',
    answers: { ask: 'Просим согласовать проект для одного дома.' },
    stage: 'scored',
    outcome: 'returned',
    canonical: {
      title: 'Rainwater from roofs for courtyard watering',
      summary:
        'Collect rainwater from the roofs of a residential block to water its courtyards; KZT 3 million a year saved.',
    },
    comment: 'Добавьте расчёт окупаемости и смету на один дом.',
  },
  {
    key: 'snow-melting',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) подогревать пешеходные дорожки жилого квартала, чтобы не убирать снег вручную.\n\n' +
      'Экономия 7 млн тенге в год, запуск до 1 ноября 2027.',
    answers: { ask: 'Просим согласовать подогрев дорожек в одном квартале.' },
    stage: 'scored',
    outcome: 'returned',
    canonical: {
      title: 'Heated footpaths in a residential block',
      summary:
        'Heat the footpaths of a residential block instead of clearing snow by hand; KZT 7 million a year saved.',
    },
    comment: 'Уточните расход электроэнергии за одну зиму.',
  },
  {
    key: 'rooftop-gardens',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) озеленить крыши домов жилого квартала.\n\n' +
      'Экономия 2 млн тенге в год, первые крыши до 1 августа 2027.',
    answers: { ask: 'Просим одобрить озеленение трёх крыш.' },
    stage: 'scored',
    outcome: 'rejected',
    canonical: {
      title: 'Green roofs in a residential block',
      summary: 'Plant greenery on the roofs of a residential block; KZT 2 million a year saved.',
    },
    comment: 'Озеленение крыш не окупается при нынешних тарифах. Вернитесь к теме, если появится субсидия.',
    reasonCode: 'economics_not_proven',
  },
  {
    key: 'modular-homes',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) построить жилой квартал из модульных домов собственного производства.\n\n' +
      'Экономия 900 млн тенге за проект, первая очередь до 31 декабря 2027.',
    answers: { ask: 'Просим одобрить пилотную очередь на 40 квартир.' },
    stage: 'scored',
    outcome: 'escalated',
    canonical: {
      title: 'A residential block of modular homes',
      summary:
        'Build a residential block from modular homes made in-house; KZT 900 million saved on the project.',
    },
    comment: 'Сумма выше моего уровня, прошу решения первого руководителя.',
  },
  {
    key: 'parking-sensors',
    inputLocale: 'ru',
    language: 'ru',
    text:
      'Предлагаем Строительной группе (демо) поставить датчики свободных мест на парковках жилого квартала.\n\n' +
      'Экономия 4 млн тенге в год, запуск до 1 июля 2027.',
    answers: { ask: 'Просим согласовать датчики на одной парковке.' },
    stage: 'scored',
    outcome: 'conflict',
    canonical: {
      title: 'Free-space sensors in residential car parks',
      summary:
        'Sensors that show free spaces in the car parks of a residential block; KZT 4 million a year saved.',
    },
  },
];
