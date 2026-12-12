import type { DictionaryKind } from '@/modules/config';

// The add and edit forms of the six dictionaries as data: which controls each form has, and how the
// submitted form becomes the input of the config module's service. The service parses that input
// with its own schema; this only turns form strings into the shapes the schema expects (numbers,
// booleans, null for "none"), so validation messages come from one place.

export type FieldType =
  | 'code'
  | 'name'
  | 'company'
  | 'optionalCompany'
  | 'stage'
  | 'int'
  | 'optionalInt'
  | 'bool'
  | 'unit'
  | 'role';

/** Label keys in the `office.fields` namespace. */
export type FieldLabel =
  | 'code'
  | 'name'
  | 'parent'
  | 'company'
  | 'sortOrder'
  | 'terminal'
  | 'visibleToAuthor'
  | 'stage'
  | 'duration'
  | 'durationUnit'
  | 'escalateTo';

export interface FormField {
  /** Control name; also the key of the service input (and of its validation issues). */
  name: string;
  type: FieldType;
  label: FieldLabel;
  /**
   * Check boxes only: whether the add form starts ticked. An unticked box sends nothing, so the
   * service schema's default never applies to a submitted form; this must equal that default
   * (tests/web-helpers.test.ts compares them).
   */
  initial?: boolean;
}

const code: FormField = { name: 'code', type: 'code', label: 'code' };
const name: FormField = { name: 'name', type: 'name', label: 'name' };

export const CREATE_FIELDS: { readonly [K in DictionaryKind]: readonly FormField[] } = {
  company: [{ name: 'parentId', type: 'company', label: 'parent' }, code, name],
  business_line: [{ name: 'companyId', type: 'company', label: 'company' }, code, name],
  department: [{ name: 'companyId', type: 'company', label: 'company' }, code, name],
  rejection_reason: [
    { name: 'companyId', type: 'optionalCompany', label: 'company' },
    code,
    name,
    // A rejection's reason is shown to the author (CLAUDE.md invariant, PRODUCT SEC-2).
    { name: 'visibleToAuthor', type: 'bool', label: 'visibleToAuthor', initial: true },
    { name: 'sortOrder', type: 'optionalInt', label: 'sortOrder' },
  ],
  stage: [
    code,
    name,
    { name: 'sortOrder', type: 'int', label: 'sortOrder' },
    { name: 'isTerminal', type: 'bool', label: 'terminal', initial: false },
  ],
  sla: [
    { name: 'stageId', type: 'stage', label: 'stage' },
    { name: 'companyId', type: 'optionalCompany', label: 'company' },
    { name: 'durationValue', type: 'int', label: 'duration' },
    { name: 'durationUnit', type: 'unit', label: 'durationUnit' },
    { name: 'escalateToRole', type: 'role', label: 'escalateTo' },
  ],
};

// Codes, owning company, parent and stage are permanent. Curator and head of department need a
// people picker, which arrives with the people directory (Stage 1).
export const UPDATE_FIELDS: { readonly [K in DictionaryKind]: readonly FormField[] } = {
  company: [name],
  business_line: [name],
  department: [name],
  rejection_reason: [
    name,
    { name: 'visibleToAuthor', type: 'bool', label: 'visibleToAuthor' },
    { name: 'sortOrder', type: 'int', label: 'sortOrder' },
  ],
  stage: [
    name,
    { name: 'sortOrder', type: 'int', label: 'sortOrder' },
    { name: 'isTerminal', type: 'bool', label: 'terminal' },
  ],
  sla: [
    { name: 'durationValue', type: 'int', label: 'duration' },
    { name: 'durationUnit', type: 'unit', label: 'durationUnit' },
    { name: 'escalateToRole', type: 'role', label: 'escalateTo' },
  ],
};

export const NAME_LANGUAGES = ['en', 'ru', 'kk'] as const;

/** Starting values of the add form: the check boxes that start ticked or unticked on purpose. */
export function createDefaults(kind: DictionaryKind): Record<string, boolean> {
  const values: Record<string, boolean> = {};
  for (const field of CREATE_FIELDS[kind]) {
    if (field.type === 'bool') values[field.name] = field.initial === true;
  }
  return values;
}

export interface FormValues {
  get(name: string): unknown;
}

function text(form: FormValues, key: string): string | undefined {
  const value = form.get(key);
  return typeof value === 'string' ? value : undefined;
}

/** '' → undefined (the schema reports "required"); a non-number stays a string ("invalid format"). */
function int(raw: string | undefined): number | string | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : raw;
}

function fieldValue(field: FormField, form: FormValues): unknown {
  const raw = text(form, field.name);
  switch (field.type) {
    case 'name': {
      const result: Record<string, string> = {};
      for (const lang of NAME_LANGUAGES) {
        const v = text(form, `name.${lang}`);
        if (v !== undefined) result[lang] = v;
      }
      return result;
    }
    case 'bool':
      return raw === 'on' || raw === 'true';
    case 'int':
    case 'optionalInt':
      return int(raw);
    case 'optionalCompany':
    case 'role':
      return raw === undefined || raw === '' ? null : raw;
    default:
      return raw === undefined || raw === '' ? undefined : raw;
  }
}

function inputFrom(fields: readonly FormField[], form: FormValues): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const field of fields) {
    const value = fieldValue(field, form);
    if (value === undefined && field.type === 'optionalInt') continue;
    input[field.name] = value;
  }
  return input;
}

export function createInputFromForm(kind: DictionaryKind, form: FormValues): Record<string, unknown> {
  return inputFrom(CREATE_FIELDS[kind], form);
}

export function updateInputFromForm(kind: DictionaryKind, form: FormValues): Record<string, unknown> {
  return inputFrom(UPDATE_FIELDS[kind], form);
}

/** The expected revision sent with an edit; null when missing or not a whole number. */
export function revisionFromForm(form: FormValues): number | null {
  const raw = text(form, 'revision');
  if (raw === undefined || !/^\d{1,9}$/.test(raw)) return null;
  return Number(raw);
}
