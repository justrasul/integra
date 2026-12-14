import { z } from 'zod';
import { isUuid } from '@/platform/ids';
import type { I18nName, RoleCode } from '@/platform/schema';

// Field schemas shared by dictionary and settings inputs. Patterns match the CHECK constraints in
// db/migrations/20261212100000_foundation.sql, so the database never sees a value it would refuse.

/** Longest dictionary name per language: a layout limit, not a business rule. */
export const NAME_MAX_LENGTH = 200;

const ROLE: { [K in RoleCode]: K } = {
  author: 'author',
  top_executive: 'top_executive',
  curator: 'curator',
  department_member: 'department_member',
  protocol_office: 'protocol_office',
  auditor: 'auditor',
  finance_confirmer: 'finance_confirmer',
};

export const DURATION_UNITS = ['minutes', 'working_days', 'calendar_days'] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number];

export const roleCode = z.enum(ROLE);
export const durationUnit = z.enum(DURATION_UNITS);

/** A record id: a lower-case UUID (upper case is accepted and folded). */
export const idInput = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => isUuid(v));

/** Codes of companies, business lines and departments: letters, digits and hyphens. */
export const hyphenCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,40}$/);

/** Codes of stages and rejection reasons: letters, digits and underscores. */
export const underscoreCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_]{1,40}$/);

export const sortOrder = z.int32();
export const positiveInt = z.int32().positive();

const optionalNameText = z.string().trim().max(NAME_MAX_LENGTH).optional();

/** A localised name as entered: English is required; Russian and Kazakh are optional (blank = absent). */
export const nameInput = z
  .strictObject({
    en: z.string().trim().min(1).max(NAME_MAX_LENGTH),
    ru: optionalNameText,
    kk: optionalNameText,
  })
  .transform((n): I18nName => {
    const name: I18nName = { en: n.en };
    if (n.ru) name.ru = n.ru;
    if (n.kk) name.kk = n.kk;
    return name;
  });

/** A localised name as stored (the database guarantees a non-empty English entry). */
export const storedName = z
  .object({ en: z.string() })
  .catchall(z.string())
  .transform((n) => n as I18nName);

/**
 * Routing keywords per locale as entered (business lines, slice 1.4): the shape tema.is_i18n_keywords
 * accepts — a locale code to at most 200 one-line keywords of 1 to 100 characters, blanks dropped.
 */
export const keywordsInput = z.record(
  z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/),
  z
    .array(
      z
        .string()
        .trim()
        .max(100)
        .regex(/^[^\r\n]*$/),
    )
    .max(200)
    .transform((list) => list.filter((k) => k.length > 0)),
);

/** Routing keywords per locale as stored. */
export const storedKeywords = z.record(z.string(), z.array(z.string()));
