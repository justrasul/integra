import { detectLanguage } from '@/modules/content';
import type { Tx } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type { LocatorOf } from '@/platform/locator';
import { MAX_SEGMENT_CHARS } from '@/platform/text-segment';
import { mapIntakeError } from './shared';

// The author's typed text as content segments (docs/plans/stage-1.md §B.1 "content_segments", §D.1).
// The text is data, never instructions: it is stored as written, cut into paragraphs, each with its
// locator {kind: typed, paragraph: n}, so a card field can name the paragraph it came from and the
// segment viewer can show it. Characters a reader cannot see (control and format characters, zero-width
// and bidirectional marks, tag characters) are removed before storing and the segment is flagged
// `invisible_chars_removed`, so a hidden instruction never reaches a person or, later, a model task.
// Line breaks and tabs are kept. The text of a segment is never logged and never written to an audit
// body (tests/content-canary.test.ts).
//
// Slice 1.6 adds the one importer of mintSourceSegment here (src/platform/text-segment.ts): until a model
// task exists, nothing turns a segment into model input.

/**
 * Characters removed from typed text: C0 controls but tab and line feed, DEL and C1 controls, the soft
 * hyphen, the Mongolian vowel separator, zero-width and bidirectional marks, invisible operators, the
 * byte-order mark, Hangul fillers, tag characters and the variation-selector supplement.
 */
const INVISIBLE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point of this pattern
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: code-point ranges with the u flag, no combined characters
  /[\u{0}-\u{8}\u{B}-\u{1F}\u{7F}-\u{9F}\u{AD}\u{115F}\u{1160}\u{180E}\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2064}\u{2066}-\u{206F}\u{3164}\u{FEFF}\u{FFA0}\u{FFF9}-\u{FFFB}\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

/**
 * At most this many typed segments per submission: a technical guard, not a business number. Paragraphs
 * past the last one stay in the last segment, which starts at its own paragraph.
 */
export const MAX_TYPED_SEGMENTS = 200;

export interface TypedParagraph {
  /** 1-based paragraph number of the text as typed (blank lines separate paragraphs). */
  paragraph: number;
  text: string;
  invisibleRemoved: boolean;
}

/**
 * Splits typed text into paragraphs and removes invisible characters (see the file comment). Pure.
 * Errors: errors.field.required (nothing visible), errors.field.too_long (over MAX_SEGMENT_CHARS).
 */
export function splitTypedText(raw: unknown): TypedParagraph[] {
  if (typeof raw !== 'string') throw new DomainError('errors.field.required', { field: 'text' });
  if (raw.length > MAX_SEGMENT_CHARS) {
    throw new DomainError('errors.field.too_long', { field: 'text', max: MAX_SEGMENT_CHARS });
  }
  const lines = raw.normalize('NFC').replace(/\r\n?/g, '\n').split('\n');
  const paragraphs: TypedParagraph[] = [];
  let open: { lines: string[]; removed: boolean } | null = null;
  let pendingRemoved = false;
  const close = () => {
    if (open) {
      paragraphs.push({
        paragraph: paragraphs.length + 1,
        text: open.lines.join('\n').trim(),
        invisibleRemoved: open.removed,
      });
    }
    open = null;
  };
  for (const line of lines) {
    const cleaned = line.replace(INVISIBLE, '');
    const removed = cleaned.length !== line.length;
    if (cleaned.trim() === '') {
      close();
      pendingRemoved ||= removed;
      continue;
    }
    if (!open) {
      open = { lines: [], removed: pendingRemoved };
      pendingRemoved = false;
    }
    open.lines.push(cleaned);
    open.removed ||= removed;
  }
  close();
  if (paragraphs.length === 0) throw new DomainError('errors.field.required', { field: 'text' });
  const last = paragraphs.at(-1);
  if (pendingRemoved && last) last.invisibleRemoved = true;
  if (paragraphs.length <= MAX_TYPED_SEGMENTS) return paragraphs;
  const kept = paragraphs.slice(0, MAX_TYPED_SEGMENTS - 1);
  const rest = paragraphs.slice(MAX_TYPED_SEGMENTS - 1);
  kept.push({
    paragraph: rest[0]?.paragraph ?? MAX_TYPED_SEGMENTS,
    text: rest.map((p) => p.text).join('\n\n'),
    invisibleRemoved: rest.some((p) => p.invisibleRemoved),
  });
  return kept;
}

/** A segment as the intake steps use it: its text, never logged. */
export interface SegmentRow {
  id: string;
  sourceKind: 'typed' | 'clarification';
  ordinal: number;
  text: string;
}

/** Inserts the typed paragraphs as segments 1..n, each with the language detected in it. */
export async function insertTypedSegments(
  tx: Tx,
  submissionId: string,
  paragraphs: readonly TypedParagraph[],
  contentLocales: readonly string[],
): Promise<SegmentRow[]> {
  const rows: SegmentRow[] = [];
  for (const [i, p] of paragraphs.entries()) {
    const locator: LocatorOf<'typed'> = { kind: 'typed', paragraph: p.paragraph };
    rows.push(
      await insertSegment(tx, {
        submissionId,
        sourceKind: 'typed',
        sourceId: null,
        ordinal: i + 1,
        locator,
        text: p.text,
        language: detectLanguage(p.text, contentLocales).language,
        invisibleRemoved: p.invisibleRemoved,
      }),
    );
  }
  return rows;
}

/** Inserts an answer to a clarifying question as a clarification segment naming the question. */
export async function insertClarificationSegment(
  tx: Tx,
  submissionId: string,
  questionId: string,
  paragraph: TypedParagraph,
  contentLocales: readonly string[],
): Promise<SegmentRow> {
  return insertSegment(tx, {
    submissionId,
    sourceKind: 'clarification',
    sourceId: questionId,
    ordinal: 1,
    locator: { kind: 'typed', paragraph: 1 },
    text: paragraph.text,
    language: detectLanguage(paragraph.text, contentLocales).language,
    invisibleRemoved: paragraph.invisibleRemoved,
  });
}

async function insertSegment(
  tx: Tx,
  s: {
    submissionId: string;
    sourceKind: 'typed' | 'clarification';
    sourceId: string | null;
    ordinal: number;
    locator: LocatorOf<'typed'>;
    text: string;
    language: string | null;
    invisibleRemoved: boolean;
  },
): Promise<SegmentRow> {
  try {
    const row = await tx
      .insertInto('tema.content_segments')
      .values({
        submission_id: s.submissionId,
        source_kind: s.sourceKind,
        source_id: s.sourceId,
        ordinal: s.ordinal,
        locator: JSON.stringify(s.locator),
        text: s.text,
        language: s.language,
        flags: s.invisibleRemoved ? ['invisible_chars_removed'] : [],
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    return { id: row.id, sourceKind: s.sourceKind, ordinal: s.ordinal, text: s.text };
  } catch (error) {
    mapIntakeError(error);
  }
}

/** The submission's typed segments in order (row-level security: the author's own). */
export async function typedSegments(tx: Tx, submissionId: string): Promise<SegmentRow[]> {
  const rows = await tx
    .selectFrom('tema.content_segments')
    .select(['id', 'ordinal', 'text'])
    .where('submission_id', '=', submissionId)
    .where('source_kind', '=', 'typed')
    .orderBy('ordinal')
    .execute();
  return rows.map((r) => ({ id: r.id, sourceKind: 'typed' as const, ordinal: r.ordinal, text: r.text }));
}
