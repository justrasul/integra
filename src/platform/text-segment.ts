import { isSourceLocator, type Locator, type LocatorOf, locatorSchema } from './locator';

// The only text a model task may receive (docs/plans/stage-1.md §D.1, §D.2 "LlmGateway"). A TextSegment
// cannot be built from a plain string: it carries a brand that only the three mint functions below add,
// so the gateway's types refuse a raw string, a Buffer or an audio reference.
//
// One mint function per kind, and each has exactly one importer (tests/text-segment-mint.test.ts, slice
// 1.6):
// - mintSourceSegment:   src/modules/intake/segments.ts, from content_segments rows that are not hidden;
// - mintContentText:     src/modules/content/texts.ts, from content_texts originals;
// - mintEvalCaseSegment: src/modules/llm/evals/case-loader.ts, from the committed files under evals/cases/.
// This file imports no module (tests/module-deps.test.ts).

declare const textSegmentBrand: unique symbol;

export type TextSegmentKind = 'source' | 'content_text' | 'eval_case';

export type TextSegment = {
  readonly id: string;
  readonly kind: TextSegmentKind;
  readonly label: string;
  readonly text: string;
  readonly locator: Locator;
  readonly [textSegmentBrand]: true;
};

/** Upper bound on one segment's text, in UTF-16 code units: a guard against a runaway extraction. */
export const MAX_SEGMENT_CHARS = 100_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LABEL_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

interface MintInput {
  id: string;
  label: string;
  text: string;
  locator: Locator;
}

function mint(kind: TextSegmentKind, i: MintInput, idPattern: RegExp): TextSegment {
  if (!idPattern.test(i.id)) throw new Error(`TextSegment (${kind}): invalid id`);
  if (!LABEL_RE.test(i.label)) throw new Error(`TextSegment (${kind}): invalid label`);
  if (typeof i.text !== 'string' || i.text.length === 0) throw new Error(`TextSegment (${kind}): empty text`);
  if (i.text.length > MAX_SEGMENT_CHARS)
    throw new Error(`TextSegment (${kind}): text longer than ${MAX_SEGMENT_CHARS}`);
  const parsed = locatorSchema.safeParse(i.locator);
  if (!parsed.success) throw new Error(`TextSegment (${kind}): invalid locator`);
  return Object.freeze({ id: i.id, kind, label: i.label, text: i.text, locator: parsed.data }) as TextSegment;
}

/** A segment of the person's own material: typed text, a transcript or a file. Hidden text is refused. */
export function mintSourceSegment(i: MintInput & { hidden: boolean }): TextSegment {
  if (i.hidden !== false) throw new Error('TextSegment (source): hidden text is never given to a model task');
  if (!isSourceLocator(i.locator))
    throw new Error(`TextSegment (source): locator kind ${i.locator.kind} is not a source`);
  return mint('source', i, UUID_RE);
}

/** An original content text (a confirmed card field, a decision comment). */
export function mintContentText(
  i: Omit<MintInput, 'locator'> & { locator: LocatorOf<'content_text'> },
): TextSegment {
  if (i.locator.kind !== 'content_text')
    throw new Error('TextSegment (content_text): locator must be content_text');
  return mint('content_text', i, UUID_RE);
}

/** A segment of a committed, fictional eval case. Its id is the case's own id, not a UUID. */
export function mintEvalCaseSegment(
  i: Omit<MintInput, 'locator'> & { locator: LocatorOf<'eval_case'> },
): TextSegment {
  if (i.locator.kind !== 'eval_case') throw new Error('TextSegment (eval_case): locator must be eval_case');
  return mint('eval_case', i, /^[a-z0-9][a-z0-9_.:-]{0,127}$/);
}
