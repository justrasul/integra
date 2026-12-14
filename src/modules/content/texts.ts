import type { Actor } from '@/modules/access/types';
import { type Db, type Executor, sql, type Tx, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import type { ContentEngine, ContentOwnerType } from '@/platform/schema';
import { MAX_SEGMENT_CHARS, mintContentText, type TextSegment } from '@/platform/text-segment';
import { isStorableLocale } from './locale';

// Free text of the system's own records (docs/plans/stage-1.md §B.1 "tema.content_texts", ADR 0009):
// one original per owner and field, later translations keyed by the hash of the original. The table is
// insert-only; tema.content_texts_guard (migration 20261214180000_content_texts.sql) decides who may
// write which owner's text, sets the hash and the writer, and refuses machine and sample rows until
// slice 1.6. Slice 1.3 writes originals of two owners:
//   card          the confirmed card's free-text fields, by the topic's author, in the topic's original
//                 language (owner_id: a tema.topic_card_versions row);
//   dsr_response  the reply to a rights request, by the protocol office while the request is open
//                 (owner_id: a tema.data_subject_requests row; field body).
// The text is the person's own words: data, never instructions. Functions take the caller's
// transaction, bound to the actor (withActor), so a text commits with the change it belongs to.
//
// The second mint (§D.2): only this file may call mintContentText (tests/text-segment-mint.test.ts,
// slice 1.6). toTextSegment turns an original of a card, a decision or a segment into the only text a
// model task may receive.

/** content_texts fields of a card (CARD_TEXT_FIELD_TO_CONTENT of src/modules/pipeline/card-fields.ts). */
export const CARD_CONTENT_FIELDS = [
  'title',
  'summary',
  'ask',
  'counterparty',
  'author_brings',
  'timeline',
] as const;
export type CardContentFieldCode = (typeof CARD_CONTENT_FIELDS)[number];

/**
 * The owner types originals are written for: slice 1.3 the card and the reply to a rights request,
 * slice 1.4 a decision's comment (field comment) and a conflict declaration's note (field body), each
 * written before the decision or declaration that names it, in the same transaction (TX010, TX011).
 */
export type OriginalOwnerType = Extract<
  ContentOwnerType,
  'card' | 'dsr_response' | 'decision' | 'conflict_note'
>;

export interface ContentText {
  id: string;
  ownerType: ContentOwnerType;
  ownerId: string;
  field: string;
  locale: string;
  text: string;
  /** SHA-256 of the original (for an original: of its own text). */
  sourceSha256: string;
  engine: ContentEngine;
  isOriginal: boolean;
  isCanonical: boolean;
  /**
   * The writer of an original or a human translation; null for machine and sample rows, and null when the
   * reader is not the writer (except an office reply read by its requester; see READ_COLUMNS).
   */
  createdBy: string | null;
  createdAt: Date;
}

const COLUMNS = [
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
] as const;

// The writer of a card text is the topic's author (or the person who wrote its canonical English text),
// and the writer of a comment or note is a decider: a reader gets created_by only for a text they wrote
// themself, as the system (no actor), or for an office reply to their own request (slice 1.4 review fix;
// §B.4: staff see the author as a role and a company, the author never sees the decider). The column is
// still readable through row-level security until the security fix round (DL-F05).
const READ_COLUMNS = [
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
  sql<string | null>`case when owner_type = 'dsr_response' or tema.actor_id() is null
                          or created_by = tema.actor_id() then created_by end`.as('created_by'),
  'created_at',
] as const;

type Row = {
  id: string;
  owner_type: ContentOwnerType;
  owner_id: string;
  field: string;
  locale: string;
  text: string;
  source_sha256: string;
  engine: ContentEngine;
  is_original: boolean;
  is_canonical: boolean;
  created_by: string | null;
  created_at: Date;
};

function toContentText(r: Row): ContentText {
  return {
    id: r.id,
    ownerType: r.owner_type,
    ownerId: r.owner_id,
    field: r.field,
    locale: r.locale,
    text: r.text,
    sourceSha256: r.source_sha256,
    engine: r.engine,
    isOriginal: r.is_original,
    isCanonical: r.is_canonical,
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

/**
 * Checks a person's text before it is stored. Errors: errors.field.required (blank),
 * errors.field.too_long (more than MAX_SEGMENT_CHARS characters). `field` names the form field.
 */
export function assertStorableText(text: unknown, field: string): asserts text is string {
  if (typeof text !== 'string' || text.trim() === '')
    throw new DomainError('errors.field.required', { field });
  if (text.length > MAX_SEGMENT_CHARS) {
    throw new DomainError('errors.field.too_long', { field, max: MAX_SEGMENT_CHARS });
  }
}

/**
 * Stores one original. The database checks the writer, the owner, the field and (for a card) the
 * language, and sets the hash, the writer and the time; a refusal surfaces as the driver's error
 * (SQLSTATE TX001-TX006). Errors before the database: errors.field.required, errors.field.too_long,
 * errors.field.invalid_format (field locale).
 */
export async function writeOriginal(
  tx: Tx,
  input: { ownerType: OriginalOwnerType; ownerId: string; field: string; locale: string; text: string },
): Promise<ContentText> {
  assertStorableText(input.text, input.field);
  if (!isStorableLocale(input.locale))
    throw new DomainError('errors.field.invalid_format', { field: 'locale' });
  const row = (await tx
    .insertInto('tema.content_texts')
    .values({
      owner_type: input.ownerType,
      owner_id: input.ownerId,
      field: input.field,
      locale: input.locale,
      text: input.text,
      engine: 'original',
      is_original: true,
    })
    .returning(COLUMNS)
    .executeTakeFirstOrThrow()) as Row;
  return toContentText(row);
}

/**
 * The free text of a confirmed card version, one original per field, in the topic's original language.
 * Called by registerTopic (src/modules/pipeline/topics.ts) in the registering transaction.
 */
export async function writeCardOriginals(
  tx: Tx,
  input: {
    cardVersionId: string;
    locale: string;
    texts: readonly { field: CardContentFieldCode; text: string }[];
  },
): Promise<ContentText[]> {
  const written: ContentText[] = [];
  for (const t of input.texts) {
    if (!(CARD_CONTENT_FIELDS as readonly string[]).includes(t.field)) {
      throw new Error(`writeCardOriginals: ${t.field} is not a card field`);
    }
    written.push(
      await writeOriginal(tx, {
        ownerType: 'card',
        ownerId: input.cardVersionId,
        field: t.field,
        locale: input.locale,
        text: t.text,
      }),
    );
  }
  return written;
}

/**
 * The reply to a rights request, written by the protocol office in the closing transaction; returns
 * its ID for tema.data_subject_requests.response_text_id. The signature of DsrResponseWriter
 * (src/modules/access/dsr.ts): the server action passes this function to closeDsr, so the access module
 * does not depend on this one.
 */
export async function writeDsrResponse(
  tx: Tx,
  input: { requestId: string; text: string; locale: string },
): Promise<string> {
  const row = await writeOriginal(tx, {
    ownerType: 'dsr_response',
    ownerId: input.requestId,
    field: 'body',
    locale: input.locale,
    text: input.text,
  });
  return row.id;
}

/** The originals of one owner the caller may read (row-level security: the owner's visibility). */
export async function readOriginals(
  db: Executor,
  owner: { ownerType: ContentOwnerType; ownerId: string },
): Promise<ContentText[]> {
  const rows = (await db
    .selectFrom('tema.content_texts')
    .select(READ_COLUMNS)
    .where('owner_type', '=', owner.ownerType)
    .where('owner_id', '=', owner.ownerId)
    .where('is_original', '=', true)
    .orderBy('field')
    .execute()) as Row[];
  return rows.map(toContentText);
}

/**
 * The originals of several owners of one type, optionally of some fields only (a list screen: the titles
 * of the topics it shows), in owner and field order. Row-level security as readOriginals.
 */
export async function readOriginalsOf(
  db: Executor,
  owners: { ownerType: ContentOwnerType; ownerIds: readonly string[]; fields?: readonly string[] },
): Promise<ContentText[]> {
  if (owners.ownerIds.length === 0) return [];
  let query = db
    .selectFrom('tema.content_texts')
    .select(READ_COLUMNS)
    .where('owner_type', '=', owners.ownerType)
    .where('owner_id', 'in', [...owners.ownerIds])
    .where('is_original', '=', true);
  if (owners.fields) query = query.where('field', 'in', [...owners.fields]);
  const rows = (await query.orderBy('owner_id').orderBy('field').execute()) as Row[];
  return rows.map(toContentText);
}

/** One text by ID, or null when it does not exist or the caller may not read it. */
export async function readContentText(db: Executor, id: string): Promise<ContentText | null> {
  const row = (await db
    .selectFrom('tema.content_texts')
    .select(READ_COLUMNS)
    .where('id', '=', id)
    .executeTakeFirst()) as Row | undefined;
  return row ? toContentText(row) : null;
}

/**
 * The second mint (§D.2): an original of a card, a decision or a segment as a TextSegment, the only
 * text a model task may receive. A reply to a rights request is never given to a model task.
 */
export function toTextSegment(text: ContentText): TextSegment {
  if (!text.isOriginal) throw new Error('toTextSegment: only an original is minted');
  const ownerType = text.ownerType;
  if (ownerType !== 'card' && ownerType !== 'decision' && ownerType !== 'segment') {
    throw new Error(`toTextSegment: owner type ${ownerType} is never given to a model task`);
  }
  return mintContentText({
    id: text.id,
    label: `${ownerType}.${text.field}`,
    text: text.text,
    locator: { kind: 'content_text', ownerType, field: text.field },
  });
}

/**
 * The replies to rights requests, for a screen that shows them (slice 1.3): the requester in Cabinet →
 * Privacy, the protocol office on the request page. Runs in the reader's own transaction; row-level
 * security (content_texts_app_read) returns a reply only while its request is visible to the reader, so
 * a request the reader may not see has no entry. Request ID → the reply text.
 */
export async function readDsrResponses(
  db: Db,
  actor: Pick<Actor, 'userId' | 'requestId'>,
  requestIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(requestIds.filter(isUuid))];
  if (ids.length === 0) return new Map();
  const texts = await withActor(db, { userId: actor.userId, requestId: actor.requestId }, (tx) =>
    readOriginalsOf(tx, { ownerType: 'dsr_response', ownerIds: ids, fields: ['body'] }),
  );
  return new Map(texts.map((t) => [t.ownerId, t.text]));
}
