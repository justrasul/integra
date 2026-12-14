import type { Tx } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { assertStorableText, type ContentText } from './texts';

// The human canonical English text of a card (docs/plans/stage-1.md slice 1.4 "Human canonical summary",
// §B.1 "tema.content_texts"; AC11 while machine translation is off). When the card is in another language
// and languages.requireHumanCanonicalSummary is on, a person writes the English title and summary before
// the topic is routed: engine `human`, `is_canonical`, locale `en`, not an original. The database
// (tema.content_texts_guard, 20261214231100_decisions.sql) accepts it only for the title or summary of a
// card whose original is not English, written by the topic's author or by the protocol office that may
// route the topic, and binds it to the original through the original's hash (source_sha256). One canonical
// text per field and original (content_texts_one_canonical). The text is a person's own words: data,
// never instructions. The pipeline module authorises and audits (content.canonical_written).

/** The card fields a canonical English text is written for. */
export const CANONICAL_FIELDS = ['title', 'summary'] as const;
export type CanonicalField = (typeof CANONICAL_FIELDS)[number];

/** The locale of the canonical text (ADR 0009: English is canonical). */
export const CANONICAL_LOCALE = 'en';

function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
}

/**
 * Stores a person's canonical English title or summary of a card version, in the caller's transaction
 * (bound to the writer). Errors: errors.field.required, errors.field.too_long (field: the card field),
 * errors.content.canonical_not_needed (the original is English, or the card has no such original; TX009),
 * errors.content.canonical_exists (one is already stored for this original), errors.forbidden (neither
 * the author nor the protocol office that may route the topic; TX004).
 */
export async function writeHumanCanonical(
  tx: Tx,
  input: { cardVersionId: string; field: CanonicalField; text: string },
): Promise<ContentText> {
  if (!(CANONICAL_FIELDS as readonly string[]).includes(input.field)) {
    throw new Error(`writeHumanCanonical: ${input.field} has no canonical text`);
  }
  assertStorableText(input.text, input.field);
  try {
    const row = await tx
      .insertInto('tema.content_texts')
      .values({
        owner_type: 'card',
        owner_id: input.cardVersionId,
        field: input.field,
        locale: CANONICAL_LOCALE,
        text: input.text,
        engine: 'human',
        is_original: false,
        is_canonical: true,
      })
      .returning([
        'id',
        'owner_type',
        'owner_id',
        'field',
        'locale',
        'text',
        'source_sha256',
        'engine',
        'is_original',
        'is_canonical',
        'created_by',
        'created_at',
      ])
      .executeTakeFirstOrThrow();
    return {
      id: row.id,
      ownerType: row.owner_type,
      ownerId: row.owner_id,
      field: row.field,
      locale: row.locale,
      text: row.text,
      sourceSha256: row.source_sha256,
      engine: row.engine,
      isOriginal: row.is_original,
      isCanonical: row.is_canonical,
      createdBy: row.created_by,
      createdAt: row.created_at,
    };
  } catch (error) {
    switch (sqlState(error)) {
      case 'TX009':
        throw new DomainError('errors.content.canonical_not_needed', { field: input.field });
      case '23505':
        throw new DomainError('errors.content.canonical_exists', { field: input.field });
      case 'TX004':
        throw new DomainError('errors.forbidden');
      default:
        throw error;
    }
  }
}

/** The human canonical texts of a card version that match its current originals, by field. */
export async function readHumanCanonical(
  tx: Tx,
  cardVersionId: string,
): Promise<Partial<Record<CanonicalField, { id: string; text: string }>>> {
  const rows = await tx
    .selectFrom('tema.content_texts as c')
    .innerJoin('tema.content_texts as o', (j) =>
      j
        .onRef('o.owner_type', '=', 'c.owner_type')
        .onRef('o.owner_id', '=', 'c.owner_id')
        .onRef('o.field', '=', 'c.field')
        .onRef('o.source_sha256', '=', 'c.source_sha256')
        .on('o.is_original', '=', true),
    )
    .select(['c.id', 'c.field', 'c.text'])
    .where('c.owner_type', '=', 'card')
    .where('c.owner_id', '=', cardVersionId)
    .where('c.is_canonical', '=', true)
    .where('c.engine', '=', 'human')
    .execute();
  const out: Partial<Record<CanonicalField, { id: string; text: string }>> = {};
  for (const r of rows) {
    if ((CANONICAL_FIELDS as readonly string[]).includes(r.field)) {
      out[r.field as CanonicalField] = { id: r.id, text: r.text };
    }
  }
  return out;
}
