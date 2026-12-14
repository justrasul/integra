import { z } from 'zod';
import { MAX_SEGMENT_CHARS } from '@/platform/text-segment';

// The fields of a proposal card (docs/plans/stage-1.md §B.1 "card_drafts", "topic_card_versions"). The
// same rules as tema.is_card_fields (migration 20261214160000_intake.sql), which checks every draft and
// card version: tests/card-fields.test.ts runs both on the same cases. Every field is optional and may be
// null (not known yet). Free-text fields are the author's own words; they are data, never instructions.
//
// A confirmed card keeps its structured fields in tema.topic_card_versions and its free text in
// tema.content_texts (owner_type card), one original per field: CARD_TEXT_FIELD_TO_CONTENT names the
// content field of each text field.

/** Free-text fields: non-blank strings of at most MAX_SEGMENT_CHARS characters. */
export const CARD_TEXT_FIELDS = [
  'title',
  'summary',
  'counterparty',
  'ask',
  'timeline_text',
  'author_brings',
] as const;
export type CardTextField = (typeof CARD_TEXT_FIELDS)[number];

/** Structured fields: an ID, digits, a code, a date or a level. */
export const CARD_STRUCTURED_FIELDS = [
  'proposed_company_id',
  'amount_minor',
  'currency',
  'timeline_date',
  'confidentiality',
] as const;
export type CardStructuredField = (typeof CARD_STRUCTURED_FIELDS)[number];

export const CARD_FIELD_KEYS = [...CARD_TEXT_FIELDS, ...CARD_STRUCTURED_FIELDS] as const;
export type CardFieldKey = (typeof CARD_FIELD_KEYS)[number];

/** The content_texts field of each free-text card field (tema.content_texts_guard). */
export const CARD_TEXT_FIELD_TO_CONTENT = {
  title: 'title',
  summary: 'summary',
  counterparty: 'counterparty',
  ask: 'ask',
  timeline_text: 'timeline',
  author_brings: 'author_brings',
} as const satisfies Record<CardTextField, string>;
export type CardContentField = (typeof CARD_TEXT_FIELD_TO_CONTENT)[CardTextField];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A calendar date YYYY-MM-DD that exists (the SQL check casts it to date and back). */
function isCalendarDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1) return false;
  const d = new Date(Date.UTC(2000, month - 1, day));
  d.setUTCFullYear(year);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

const text = z
  .string()
  .max(MAX_SEGMENT_CHARS)
  .refine((s) => s.trim() !== '', { message: 'blank' });

export const cardFieldsSchema = z.strictObject({
  title: text.nullable().optional(),
  summary: text.nullable().optional(),
  counterparty: text.nullable().optional(),
  ask: text.nullable().optional(),
  timeline_text: text.nullable().optional(),
  author_brings: text.nullable().optional(),
  proposed_company_id: z.string().regex(UUID_RE).nullable().optional(),
  /** Minor units as a decimal string (no float): at most 18 digits, no leading zero. */
  amount_minor: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,17})$/)
    .nullable()
    .optional(),
  /** ISO 4217 code. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .optional(),
  timeline_date: z.string().refine(isCalendarDate, { message: 'not a date' }).nullable().optional(),
  /** C1 or C2; C3 is never accepted (§B.1). */
  confidentiality: z
    .union([z.literal(1), z.literal(2)])
    .nullable()
    .optional(),
});

export type CardFields = z.infer<typeof cardFieldsSchema>;

/** True when `value` is a valid card-fields object (the TypeScript side of tema.is_card_fields). */
export function isCardFields(value: unknown): value is CardFields {
  return cardFieldsSchema.safeParse(value).success;
}

/** Splits card fields into the structured part (a card version) and the non-null free-text fields. */
export function splitCardFields(fields: CardFields): {
  structured: Partial<Pick<CardFields, CardStructuredField>>;
  texts: { field: CardContentField; text: string }[];
} {
  const structured: Partial<Pick<CardFields, CardStructuredField>> = {};
  for (const key of CARD_STRUCTURED_FIELDS) {
    if (Object.hasOwn(fields, key)) Object.assign(structured, { [key]: fields[key] ?? null });
  }
  const texts: { field: CardContentField; text: string }[] = [];
  for (const key of CARD_TEXT_FIELDS) {
    const value = fields[key];
    if (typeof value === 'string') texts.push({ field: CARD_TEXT_FIELD_TO_CONTENT[key], text: value });
  }
  return { structured, texts };
}
