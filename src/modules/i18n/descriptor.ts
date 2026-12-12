import { z } from 'zod';

// Schema of locales/<tag>/locale.json. Kept free of side effects so the i18n tooling can validate
// files on disk without loading the registry (which is built from the generated import map).

export const LOCALE_STATUSES = ['source', 'machine-draft', 'reviewed', 'pseudo'] as const;
export type LocaleStatus = (typeof LOCALE_STATUSES)[number];

const PLURAL_CATEGORY = z.enum(['zero', 'one', 'two', 'few', 'many', 'other']);

export const localeDescriptorSchema = z
  .object({
    tag: z.string().min(2),
    englishName: z.string().min(1),
    nativeName: z.string().min(1),
    dir: z.enum(['ltr', 'rtl']),
    script: z.string().regex(/^[A-Z][a-z]{3}$/, 'ISO 15924 script code, e.g. Cyrl'),
    /** BCP 47 tag used for Intl number, date and currency formatting. */
    formatLocale: z.string().min(2),
    currencyDisplay: z.enum(['symbol', 'narrowSymbol', 'code', 'name']),
    status: z.enum(LOCALE_STATUSES),
    /** WhatsApp template language code; null when Meta has none (pseudo-locales). */
    messengerTemplateLanguage: z.string().nullable(),
    pluralCategories: z.object({
      cardinal: z.array(PLURAL_CATEGORY).min(1),
      ordinal: z.array(PLURAL_CATEGORY).min(1),
    }),
    notes: z.array(z.string()).default([]),
    /** Present only on generated pseudo-locales. */
    generated: z.string().optional(),
    sourceLocale: z.string().optional(),
  })
  .strict();

export type LocaleDescriptor = z.infer<typeof localeDescriptorSchema>;
