import { localizedName } from '@/app/_lib/names';
import type { DictionaryEntry, DictionaryKind } from '@/modules/config';
import type { Lookups } from './options';

// One table row per entry, whatever the dictionary: the first column is the code (or, for
// deadlines, the stage), the second the name (or the duration).

export interface EntryRow {
  id: string;
  primary: string;
  secondary: string;
  /** Owning company name; null when the dictionary has no company column; '' for holding-wide. */
  company: string | null;
  /** Rejection reasons only: whether the author sees the reason; null for other dictionaries. */
  visibleToAuthor: boolean | null;
  active: boolean;
  revision: number;
  updatedAt: Date;
  /** Plain name for confirmations. */
  label: string;
}

export const KINDS_WITH_COMPANY: ReadonlySet<DictionaryKind> = new Set([
  'business_line',
  'department',
  'rejection_reason',
  'sla',
]);

/** The permission that writes a dictionary: companies have their own. */
export function writePermission(kind: DictionaryKind): 'company.write' | 'dictionary.write' {
  return kind === 'company' ? 'company.write' : 'dictionary.write';
}

export interface RowText {
  duration(unit: string, count: number): string;
  role(code: string): string;
  /** A deadline with its escalation role, as one catalog message (the arrow follows the language). */
  escalation(duration: string, role: string): string;
  holdingWide: string;
}

export function entryRow(
  kind: DictionaryKind,
  entry: DictionaryEntry,
  lookups: Lookups,
  locale: string,
  text: RowText,
): EntryRow {
  const base = {
    id: entry.id,
    active: entry.active,
    revision: entry.revision,
    updatedAt: entry.updatedAt,
    visibleToAuthor: 'visibleToAuthor' in entry ? entry.visibleToAuthor : null,
  };
  const company = (id: string | null) =>
    KINDS_WITH_COMPANY.has(kind) ? (id ? (lookups.companyName(id) ?? '') : text.holdingWide) : null;
  if ('durationValue' in entry) {
    const stage = lookups.stageName(entry.stageId);
    const duration = text.duration(entry.durationUnit, entry.durationValue);
    return {
      ...base,
      primary: stage,
      secondary: entry.escalateToRole ? text.escalation(duration, text.role(entry.escalateToRole)) : duration,
      company: company(entry.companyId),
      label: `${stage}: ${duration}`,
    };
  }
  const name = localizedName(entry.name, locale);
  const companyId = 'companyId' in entry ? entry.companyId : null;
  return { ...base, primary: entry.code, secondary: name, company: company(companyId), label: name };
}

/** Current values of an entry for the edit form, keyed like the form controls. */
export function formValues(entry: DictionaryEntry): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (key === 'name' && value && typeof value === 'object') {
      for (const [lang, text] of Object.entries(value as Record<string, string>))
        values[`name.${lang}`] = text;
    } else if (typeof value === 'boolean') {
      values[key] = value;
    } else if (typeof value === 'number' || typeof value === 'string') {
      values[key] = String(value);
    }
  }
  return values;
}
