import type { DurationUnit } from '@/modules/config';
import type { I18nName, RoleCode } from '@/platform/schema';
import type { CalendarDocument } from '@/platform/work-calendar';

// The fictional holding the seed creates (ROADMAP Stage 0 "seed script with a fictional holding").
// Every name is a neutral label: no real person or company appears here (CLAUDE.md rule 6). The
// group labels follow the shape of the first wave in docs/OWNER_DECISIONS.md (construction, mining
// and metals, gold mining, plus an energy company) without naming anyone.
//
// Russian and Kazakh names are machine drafts like the rest of the ru/kk catalogs; English is the
// source. Codes are permanent (the database refuses to change them), so choose them with care.

/** Marks every business value below. Nothing here is approved by the owner. */
export const DEMO_DRAFT_LABEL = 'draft — to be approved';

export interface DemoCompany {
  code: string;
  /** Code of the parent company; null only for the holding itself. */
  parentCode: string | null;
  name: I18nName;
  businessLines: readonly DemoUnit[];
  departments: readonly DemoUnit[];
}

export interface DemoUnit {
  code: string;
  name: I18nName;
  /** Business lines only: routing keywords per locale (slice 1.4, whole words with soft endings). */
  keywords?: Readonly<Record<string, readonly string[]>>;
}

/** Root company. Company codes allow letters, digits and hyphens only (tema.companies CHECK). */
export const DEMO_HOLDING_CODE = 'demo-holding';

const unit = (
  code: string,
  en: string,
  ru: string,
  kk: string,
  keywords?: Readonly<Record<string, readonly string[]>>,
): DemoUnit => ({ code, name: { en, ru, kk }, ...(keywords ? { keywords } : {}) });

/** Parents come before their children. The holding has no business lines or departments of its own. */
export const DEMO_COMPANIES: readonly DemoCompany[] = [
  {
    code: DEMO_HOLDING_CODE,
    parentCode: null,
    name: { en: 'Demo Holding', ru: 'Демо-холдинг', kk: 'Демо-холдинг' },
    businessLines: [],
    departments: [],
  },
  {
    code: 'demo-construction',
    parentCode: DEMO_HOLDING_CODE,
    name: {
      en: 'Construction group (demo)',
      ru: 'Строительная группа (демо)',
      kk: 'Құрылыс тобы (демо)',
    },
    businessLines: [
      // Routing keywords (slice 1.4): the routing proposal names this line when the card mentions them.
      unit('residential', 'Residential construction', 'Жилищное строительство', 'Тұрғын үй құрылысы', {
        en: ['residential block', 'flats'],
        ru: ['жилой квартал', 'жилой дом'],
        kk: ['тұрғын үй'],
      }),
      unit('infrastructure', 'Infrastructure', 'Инфраструктура', 'Инфрақұрылым'),
    ],
    departments: [
      unit('investment', 'Investment department', 'Инвестиционный департамент', 'Инвестициялық департамент'),
      unit('legal', 'Legal department', 'Юридический департамент', 'Заң департаменті'),
    ],
  },
  {
    code: 'demo-roads',
    parentCode: 'demo-construction',
    name: {
      en: 'Road construction company (demo)',
      ru: 'Дорожно-строительная компания (демо)',
      kk: 'Жол құрылысы компаниясы (демо)',
    },
    businessLines: [unit('roads', 'Roads and bridges', 'Дороги и мосты', 'Жолдар мен көпірлер')],
    departments: [
      unit('engineering', 'Engineering department', 'Технический департамент', 'Техникалық департамент'),
    ],
  },
  {
    code: 'demo-mining-metals',
    parentCode: DEMO_HOLDING_CODE,
    name: {
      en: 'Mining and metals group (demo)',
      ru: 'Горно-металлургическая группа (демо)',
      kk: 'Тау-кен металлургия тобы (демо)',
    },
    businessLines: [
      unit('copper', 'Copper', 'Медь', 'Мыс', {
        en: ['concentrator', 'copper'],
        ru: ['фабрика', 'медь'],
        kk: ['фабрика', 'мыс'],
      }),
      unit('ferroalloys', 'Ferroalloys', 'Ферросплавы', 'Ферроқорытпалар'),
    ],
    departments: [
      unit('investment', 'Investment department', 'Инвестиционный департамент', 'Инвестициялық департамент'),
      unit('geology', 'Geology department', 'Департамент геологии', 'Геология департаменті'),
    ],
  },
  {
    code: 'demo-gold',
    parentCode: DEMO_HOLDING_CODE,
    name: {
      en: 'Gold mining company (demo)',
      ru: 'Золотодобывающая компания (демо)',
      kk: 'Алтын өндіру компаниясы (демо)',
    },
    businessLines: [
      unit('exploration', 'Exploration', 'Геологоразведка', 'Геологиялық барлау'),
      unit('processing', 'Ore processing', 'Переработка руды', 'Кенді өңдеу'),
    ],
    departments: [
      unit('geology', 'Geology department', 'Департамент геологии', 'Геология департаменті'),
      unit('finance', 'Finance department', 'Финансовый департамент', 'Қаржы департаменті'),
    ],
  },
  {
    code: 'demo-energy',
    parentCode: DEMO_HOLDING_CODE,
    name: {
      en: 'Energy company (demo)',
      ru: 'Энергетическая компания (демо)',
      kk: 'Энергетика компаниясы (демо)',
    },
    businessLines: [
      unit('generation', 'Power generation', 'Генерация', 'Электр энергиясын өндіру'),
      unit('renewables', 'Renewable energy', 'Возобновляемая энергетика', 'Жаңартылатын энергетика'),
    ],
    departments: [
      unit('engineering', 'Engineering department', 'Технический департамент', 'Техникалық департамент'),
      unit('finance', 'Finance department', 'Финансовый департамент', 'Қаржы департаменті'),
    ],
  },
];

export interface DemoStage {
  code: string;
  sortOrder: number;
  isTerminal: boolean;
  name: I18nName;
}

/**
 * The main line of the pipeline, docs/PRODUCT.md PL-1: New → Scored → With curator → Department
 * review → Decision → In progress → Deal / contract → Money received → Closed. Returned, rejected,
 * frozen and escalated are overlays on a topic, not stages (PRODUCT §8 item 2, DATA_MODEL §4).
 */
export const DEMO_STAGES: readonly DemoStage[] = [
  { code: 'new', sortOrder: 10, isTerminal: false, name: { en: 'New', ru: 'Новая', kk: 'Жаңа' } },
  {
    code: 'scored',
    sortOrder: 20,
    isTerminal: false,
    name: { en: 'Scored', ru: 'Оценена', kk: 'Бағаланды' },
  },
  {
    code: 'with_curator',
    sortOrder: 30,
    isTerminal: false,
    name: { en: 'With curator', ru: 'У куратора', kk: 'Куратор қарауында' },
  },
  {
    code: 'department_review',
    sortOrder: 40,
    isTerminal: false,
    name: { en: 'Department review', ru: 'Экспертиза департамента', kk: 'Департамент сараптамасы' },
  },
  {
    code: 'decision',
    sortOrder: 50,
    isTerminal: false,
    name: { en: 'Decision', ru: 'Решение', kk: 'Шешім' },
  },
  {
    code: 'in_progress',
    sortOrder: 60,
    isTerminal: false,
    name: { en: 'In progress', ru: 'В работе', kk: 'Жұмыста' },
  },
  {
    code: 'deal',
    sortOrder: 70,
    isTerminal: false,
    name: { en: 'Deal / contract', ru: 'Сделка / договор', kk: 'Мәміле / шарт' },
  },
  {
    code: 'money_received',
    sortOrder: 80,
    isTerminal: false,
    name: { en: 'Money received', ru: 'Деньги получены', kk: 'Ақша түсті' },
  },
  { code: 'closed', sortOrder: 90, isTerminal: true, name: { en: 'Closed', ru: 'Закрыта', kk: 'Жабылды' } },
];

export interface DemoSla {
  stageCode: string;
  durationValue: number;
  durationUnit: DurationUnit;
  escalateToRole: RoleCode | null;
}

/**
 * draft — to be approved. Holding-wide stage deadlines from docs/PRODUCT.md §9 "Stage SLAs (working
 * days, Asia/Almaty calendar)"; the row of a stage is the longest time a topic may stay in it.
 * - New → Scored: 15 minutes, alert to the protocol office.
 * - Scored → With curator: 1 day, then the top executive's queue.
 * - With curator, first decision: 3 days, escalation (top executive's queue).
 * - Department review: 10 days, escalation to the curator.
 * - Decision: 5 days, escalation to the top executive.
 * - Money received → Closed: 5 days, reminder to finance (no escalation).
 * Rows of §9 that are not stages live in the settings document (deadlines.*): rework by the author,
 * the top executive's response to an escalation, and "no update for 30 calendar days = stuck". In
 * progress and Deal / contract have deadlines set per topic, so they have no row here.
 */
export const DEMO_SLAS: readonly DemoSla[] = [
  { stageCode: 'new', durationValue: 15, durationUnit: 'minutes', escalateToRole: 'protocol_office' },
  { stageCode: 'scored', durationValue: 1, durationUnit: 'working_days', escalateToRole: 'top_executive' },
  {
    stageCode: 'with_curator',
    durationValue: 3,
    durationUnit: 'working_days',
    escalateToRole: 'top_executive',
  },
  {
    stageCode: 'department_review',
    durationValue: 10,
    durationUnit: 'working_days',
    escalateToRole: 'curator',
  },
  { stageCode: 'decision', durationValue: 5, durationUnit: 'working_days', escalateToRole: 'top_executive' },
  { stageCode: 'money_received', durationValue: 5, durationUnit: 'working_days', escalateToRole: null },
];

export interface DemoRejectionReason {
  code: string;
  sortOrder: number;
  name: I18nName;
  /** Default true. A reason hidden from authors is never offered on the decision form (slice 1.4). */
  visibleToAuthor?: boolean;
  /** Default true. The seed retires an inactive reason after creating it (dictionary.deactivated). */
  active?: boolean;
}

/**
 * draft — to be approved. Holding-wide rejection reasons as drafted on the decision screen of the UX
 * concept (docs/UX.md screen 3, design/prototype), all visible to the author (SEC-2). Slice 1.4 adds two
 * that the decision form must not offer, so the demo and the end-to-end tests can show the filter: one
 * hidden from authors and one retired.
 */
export const DEMO_REJECTION_REASONS: readonly DemoRejectionReason[] = [
  {
    code: 'outside_strategy',
    sortOrder: 10,
    name: {
      en: "Outside the holding's strategy",
      ru: 'Вне стратегии холдинга',
      kk: 'Холдинг стратегиясынан тыс',
    },
  },
  {
    code: 'economics_not_proven',
    sortOrder: 20,
    name: { en: 'Economics not proven', ru: 'Экономика не подтверждена', kk: 'Экономикасы расталмаған' },
  },
  {
    code: 'missing_documents',
    sortOrder: 30,
    name: { en: 'Not enough documents', ru: 'Не хватает документов', kk: 'Құжаттар жеткіліксіз' },
  },
  {
    code: 'legal_or_sanctions_risk',
    sortOrder: 40,
    name: {
      en: 'Legal or sanctions risk',
      ru: 'Юридический или санкционный риск',
      kk: 'Заңдық немесе санкциялық тәуекел',
    },
  },
  {
    code: 'duplicate_topic',
    sortOrder: 50,
    name: {
      en: 'Duplicate of an existing topic',
      ru: 'Дубль существующей темы',
      kk: 'Бар тақырыптың қайталануы',
    },
  },
  {
    code: 'conflict_of_interest',
    sortOrder: 60,
    name: {
      en: 'Conflict of interest not resolved',
      ru: 'Конфликт интересов не снят',
      kk: 'Мүдделер қақтығысы шешілмеген',
    },
  },
  {
    code: 'internal_security_review',
    sortOrder: 70,
    name: {
      en: 'Internal security review (hidden from authors)',
      ru: 'Внутренняя проверка безопасности (не видна автору)',
      kk: 'Ішкі қауіпсіздік тексеруі (авторға көрінбейді)',
    },
    visibleToAuthor: false,
  },
  {
    code: 'budget_year_closed',
    sortOrder: 80,
    name: {
      en: 'Budget year closed (retired)',
      ru: 'Бюджетный год закрыт (выведена из списка)',
      kk: 'Бюджет жылы жабылды (тізімнен шығарылған)',
    },
    active: false,
  },
];

/**
 * Fictional work calendar (config_versions kind 'calendar'), draft — to be approved. The dates are made
 * up for the demo and are not Kazakhstan's public holidays: the official source is still to verify
 * (docs/plans/stage-1.md §M). A Saturday-and-Sunday weekend, one day off on a Monday, the Tuesday after
 * it moved to a day off, and the Saturday that week made a working day in exchange.
 */
export const DEMO_CALENDAR: CalendarDocument = {
  schemaVersion: 1,
  weekendDays: [6, 7],
  daysOff: [
    { date: '2027-02-15', kind: 'public_holiday' },
    { date: '2027-02-16', kind: 'transferred_day_off' },
  ],
  workingDays: [{ date: '2027-02-20' }],
  source: { kind: 'fictional' },
};
