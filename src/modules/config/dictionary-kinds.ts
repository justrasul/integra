import { z } from 'zod';
import type { Action } from '@/modules/access/policy';
import type { DictionaryKind, I18nName, RoleCode } from '@/platform/schema';
import {
  type DurationUnit,
  durationUnit,
  hyphenCode,
  idInput,
  keywordsInput,
  nameInput,
  positiveInt,
  roleCode,
  sortOrder,
  storedKeywords,
  storedName,
  underscoreCode,
} from './fields';

// The six dictionaries as data: table, input schemas, how a row maps to an entry, who owns it and what
// it references. dictionaries.ts runs the same write path for all of them.

export const DICTIONARY_KINDS = [
  'company',
  'business_line',
  'department',
  'rejection_reason',
  'stage',
  'sla',
] as const satisfies readonly DictionaryKind[];

export type { DictionaryKind };

interface EntryBase {
  id: string;
  active: boolean;
  /** Starts at 1 and rises by one with every change; pass it back as `expectedRevision`. */
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

/** A company of the holding. Exactly one company, the holding itself, has no parent. */
export interface CompanyEntry extends EntryBase {
  code: string;
  name: I18nName;
  parentId: string | null;
}

export interface BusinessLineEntry extends EntryBase {
  companyId: string;
  code: string;
  name: I18nName;
  defaultCuratorId: string | null;
  /** Routing keywords per locale (slice 1.4): dictionary data the routing proposal matches. */
  keywords: Record<string, string[]>;
}

export interface DepartmentEntry extends EntryBase {
  companyId: string;
  code: string;
  name: I18nName;
  headUserId: string | null;
}

/** `companyId` null: holding-wide, offered in every company. */
export interface RejectionReasonEntry extends EntryBase {
  companyId: string | null;
  code: string;
  name: I18nName;
  visibleToAuthor: boolean;
  sortOrder: number;
}

/** Stages are holding-wide. */
export interface StageEntry extends EntryBase {
  code: string;
  name: I18nName;
  sortOrder: number;
  isTerminal: boolean;
}

/** A stage deadline; `companyId` null is the holding-wide default, a company row overrides it. */
export interface SlaEntry extends EntryBase {
  stageId: string;
  companyId: string | null;
  durationValue: number;
  durationUnit: DurationUnit;
  escalateToRole: RoleCode | null;
}

export interface DictionaryEntries {
  company: CompanyEntry;
  business_line: BusinessLineEntry;
  department: DepartmentEntry;
  rejection_reason: RejectionReasonEntry;
  stage: StageEntry;
  sla: SlaEntry;
}
export type DictionaryEntry<K extends DictionaryKind = DictionaryKind> = DictionaryEntries[K];

const nullableId = idInput.nullable();

const create = {
  company: z.strictObject({ parentId: idInput, code: hyphenCode, name: nameInput }),
  business_line: z.strictObject({
    companyId: idInput,
    code: hyphenCode,
    name: nameInput,
    defaultCuratorId: nullableId.default(null),
    keywords: keywordsInput.default({}),
  }),
  department: z.strictObject({
    companyId: idInput,
    code: hyphenCode,
    name: nameInput,
    headUserId: nullableId.default(null),
  }),
  rejection_reason: z.strictObject({
    companyId: nullableId.default(null),
    code: underscoreCode,
    name: nameInput,
    visibleToAuthor: z.boolean().default(true),
    sortOrder: sortOrder.default(0),
  }),
  stage: z.strictObject({
    code: underscoreCode,
    name: nameInput,
    sortOrder,
    isTerminal: z.boolean().default(false),
  }),
  sla: z.strictObject({
    stageId: idInput,
    companyId: nullableId.default(null),
    durationValue: positiveInt,
    durationUnit,
    escalateToRole: roleCode.nullable().default(null),
  }),
};

// Codes, owning company, parent company and stage are permanent (also enforced by column grants).
const update = {
  company: z.strictObject({ name: nameInput }).partial(),
  business_line: z
    .strictObject({ name: nameInput, defaultCuratorId: nullableId, keywords: keywordsInput })
    .partial(),
  department: z.strictObject({ name: nameInput, headUserId: nullableId }).partial(),
  rejection_reason: z.strictObject({ name: nameInput, visibleToAuthor: z.boolean(), sortOrder }).partial(),
  stage: z.strictObject({ name: nameInput, sortOrder, isTerminal: z.boolean() }).partial(),
  sla: z
    .strictObject({ durationValue: positiveInt, durationUnit, escalateToRole: roleCode.nullable() })
    .partial(),
};

export type DictionaryCreateInput<K extends DictionaryKind> = z.input<(typeof create)[K]>;
export type DictionaryUpdateInput<K extends DictionaryKind> = z.input<(typeof update)[K]>;

const id = z.string();
const base = {
  id,
  active: z.boolean(),
  revision: z.number().int(),
  // Live rows carry Date objects; revision snapshots carry the same instants as JSON strings.
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
};

/**
 * Who owns a row, which decides the permission scope and the audit chain:
 * - `self`: a company owns itself; it is created under its parent;
 * - `company`: the row's company_id;
 * - `optional_company`: the row's company_id, or the holding when it is null (holding-wide);
 * - `holding`: always the holding.
 */
export type Ownership = 'self' | 'company' | 'optional_company' | 'holding';

/** What a reference field points at; checked to exist, be visible and (companies, stages) be active. */
export type ReferenceKind = 'company' | 'stage' | 'user';

export interface KindSpec {
  kind: DictionaryKind;
  table: `tema.${string}`;
  permission: Extract<Action, 'company.write' | 'dictionary.write'>;
  ownership: Ownership;
  /** Entry field -> column, besides id, active, revision and the timestamps. */
  columns: Readonly<Record<string, string>>;
  /** Validates a stored row (snake_case) before it is mapped to an entry. */
  row: z.ZodType<Record<string, unknown>>;
  create: z.ZodType<Record<string, unknown>>;
  update: z.ZodType<Record<string, unknown>>;
  references: Readonly<Record<string, ReferenceKind>>;
  /** Constant ORDER BY of list(); never built from input. */
  orderBy: string;
  /** Message key when a unique constraint refuses the row. */
  uniqueError: 'errors.dictionary.code_taken' | 'errors.dictionary.sla_exists';
}

export const KINDS: { readonly [K in DictionaryKind]: KindSpec } = {
  company: {
    kind: 'company',
    table: 'tema.companies',
    permission: 'company.write',
    ownership: 'self',
    columns: { code: 'code', name: 'name_i18n', parentId: 'parent_id' },
    row: z.object({ ...base, code: z.string(), name_i18n: storedName, parent_id: id.nullable() }),
    create: create.company,
    update: update.company,
    references: { parentId: 'company' },
    orderBy: 'code',
    uniqueError: 'errors.dictionary.code_taken',
  },
  business_line: {
    kind: 'business_line',
    table: 'tema.business_lines',
    permission: 'dictionary.write',
    ownership: 'company',
    columns: {
      companyId: 'company_id',
      code: 'code',
      name: 'name_i18n',
      defaultCuratorId: 'default_curator_id',
      keywords: 'keywords_i18n',
    },
    row: z.object({
      ...base,
      company_id: id,
      code: z.string(),
      name_i18n: storedName,
      default_curator_id: id.nullable(),
      keywords_i18n: storedKeywords,
    }),
    create: create.business_line,
    update: update.business_line,
    references: { companyId: 'company', defaultCuratorId: 'user' },
    orderBy: 'company_id, code',
    uniqueError: 'errors.dictionary.code_taken',
  },
  department: {
    kind: 'department',
    table: 'tema.departments',
    permission: 'dictionary.write',
    ownership: 'company',
    columns: { companyId: 'company_id', code: 'code', name: 'name_i18n', headUserId: 'head_user_id' },
    row: z.object({
      ...base,
      company_id: id,
      code: z.string(),
      name_i18n: storedName,
      head_user_id: id.nullable(),
    }),
    create: create.department,
    update: update.department,
    references: { companyId: 'company', headUserId: 'user' },
    orderBy: 'company_id, code',
    uniqueError: 'errors.dictionary.code_taken',
  },
  rejection_reason: {
    kind: 'rejection_reason',
    table: 'tema.rejection_reasons',
    permission: 'dictionary.write',
    ownership: 'optional_company',
    columns: {
      companyId: 'company_id',
      code: 'code',
      name: 'name_i18n',
      visibleToAuthor: 'visible_to_author',
      sortOrder: 'sort_order',
    },
    row: z.object({
      ...base,
      company_id: id.nullable(),
      code: z.string(),
      name_i18n: storedName,
      visible_to_author: z.boolean(),
      sort_order: z.number().int(),
    }),
    create: create.rejection_reason,
    update: update.rejection_reason,
    references: { companyId: 'company' },
    orderBy: 'sort_order, code, company_id nulls first',
    uniqueError: 'errors.dictionary.code_taken',
  },
  stage: {
    kind: 'stage',
    table: 'tema.stages',
    permission: 'dictionary.write',
    ownership: 'holding',
    columns: { code: 'code', name: 'name_i18n', sortOrder: 'sort_order', isTerminal: 'is_terminal' },
    row: z.object({
      ...base,
      code: z.string(),
      name_i18n: storedName,
      sort_order: z.number().int(),
      is_terminal: z.boolean(),
    }),
    create: create.stage,
    update: update.stage,
    references: {},
    orderBy: 'sort_order, code',
    uniqueError: 'errors.dictionary.code_taken',
  },
  sla: {
    kind: 'sla',
    table: 'tema.slas',
    permission: 'dictionary.write',
    ownership: 'optional_company',
    columns: {
      stageId: 'stage_id',
      companyId: 'company_id',
      durationValue: 'duration_value',
      durationUnit: 'duration_unit',
      escalateToRole: 'escalate_to_role',
    },
    row: z.object({
      ...base,
      stage_id: id,
      company_id: id.nullable(),
      duration_value: z.number().int(),
      duration_unit: durationUnit,
      escalate_to_role: roleCode.nullable(),
    }),
    create: create.sla,
    update: update.sla,
    references: { stageId: 'stage', companyId: 'company' },
    orderBy: 'stage_id, company_id nulls first',
    uniqueError: 'errors.dictionary.sla_exists',
  },
};

export function isDictionaryKind(kind: unknown): kind is DictionaryKind {
  return typeof kind === 'string' && (DICTIONARY_KINDS as readonly string[]).includes(kind);
}

/** An entry as a plain record, for code that handles every kind alike. */
export type EntryValues = Record<string, unknown> & { id: string; active: boolean; revision: number };

/** Maps a stored row (live or a revision snapshot) to entry fields; throws if the row has the wrong shape. */
export function entryValues(spec: KindSpec, row: unknown): EntryValues {
  const r = spec.row.parse(row);
  const entry: EntryValues = {
    id: String(r.id),
    active: r.active === true,
    revision: Number(r.revision),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  for (const [field, column] of Object.entries(spec.columns)) entry[field] = r[column];
  return entry;
}

export function toEntry<K extends DictionaryKind>(kind: K, row: unknown): DictionaryEntry<K> {
  return entryValues(KINDS[kind], row) as unknown as DictionaryEntry<K>;
}
