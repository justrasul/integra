import { z } from 'zod';

// Where a piece of text came from (docs/plans/stage-1.md §D.1, §D.2 "Locator"). A platform type because
// segments, extractions, quotes, the sandbox contract and the interface all use it, and no module may
// import another for it. Ordinals are 1-based, as a person counts pages and paragraphs.
//
// Two kinds are never stored in content_segments: `content_text` points at a confirmed card field or a
// decision comment (minted by the content module), and `eval_case` exists only in eval runs.

const ordinal = z.number().int().min(1).max(1_000_000);
const millis = z
  .number()
  .int()
  .min(0)
  .max(24 * 60 * 60 * 1000);
const shortText = z.string().min(1).max(200);

export const LOCATOR_KINDS = [
  'typed',
  'audio',
  'pdf_page',
  'slide',
  'docx_page_rendered',
  'sheet_range',
  'image',
  'content_text',
  'eval_case',
] as const;
export type LocatorKind = (typeof LOCATOR_KINDS)[number];

/** Kinds a source segment (content_segments) may carry. */
export const SOURCE_LOCATOR_KINDS = [
  'typed',
  'audio',
  'pdf_page',
  'slide',
  'docx_page_rendered',
  'sheet_range',
  'image',
] as const satisfies readonly LocatorKind[];

export const locatorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('typed'), paragraph: ordinal }),
  z
    .strictObject({ kind: z.literal('audio'), startMs: millis, endMs: millis })
    .refine((l) => l.endMs >= l.startMs, { message: 'endMs must not be before startMs', path: ['endMs'] }),
  z.strictObject({ kind: z.literal('pdf_page'), page: ordinal, ocr: z.literal(true).optional() }),
  z.strictObject({ kind: z.literal('slide'), slide: ordinal }),
  z.strictObject({
    kind: z.literal('docx_page_rendered'),
    page: ordinal,
    headingPath: z.array(shortText).max(20),
  }),
  z.strictObject({
    kind: z.literal('sheet_range'),
    sheet: shortText,
    range: z.string().regex(/^[A-Z]{1,3}\d{1,7}(:[A-Z]{1,3}\d{1,7})?$/),
  }),
  z.strictObject({ kind: z.literal('image'), page: ordinal.optional() }),
  z.strictObject({
    kind: z.literal('content_text'),
    ownerType: z.enum(['card', 'decision', 'segment']),
    field: z.string().regex(/^[a-z][a-zA-Z0-9_.]{0,63}$/),
  }),
  z.strictObject({ kind: z.literal('eval_case'), caseId: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,99}$/) }),
]);

export type Locator = z.infer<typeof locatorSchema>;

/** Narrows a locator to one kind. */
export type LocatorOf<K extends LocatorKind> = Extract<Locator, { kind: K }>;

export function isSourceLocator(l: Locator): l is LocatorOf<(typeof SOURCE_LOCATOR_KINDS)[number]> {
  return (SOURCE_LOCATOR_KINDS as readonly string[]).includes(l.kind);
}
