import type { Actor } from '@/modules/access';
import { appendAudit, cardDraftedBody, cardEditedBody } from '@/modules/audit';
import { detectLanguage } from '@/modules/content';
import { CARD_FIELD_KEYS, type CardFieldKey, type CardFields, cardFieldsSchema } from '@/modules/pipeline';
import { type Db, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import type { LanguageSource } from '@/platform/schema';
import { readIntakeSettings } from './levels';
import { type DictionaryMatchEntry, prefillCard } from './prefill';
import type { SegmentRow } from './segments';
import {
  type DraftRow,
  insertDraft,
  latestDraft,
  lockOwnSubmission,
  type SubmissionRow,
  setProposedCompany,
  transactionDate,
} from './shared';

// The card before confirmation (docs/plans/stage-1.md §B.1 "card_drafts", slice 1.3 "Rule prefill",
// "Language of the original"). Every change is the next revision; the database checks the fields
// (tema.is_card_fields), the field sources (segments of the same submission) and the revision.
// - The rule draft: prefillCard over the typed segments, the company matched against the active
//   companies' names, the level of the submission, and the language detected over the whole text among
//   the offered content locales (`detected`). Audit card.drafted, origin rules, fallback true: no model
//   drafted it (slice 1.6 adds the AI draft; until then every draft is a rule draft).
// - The author's edit: the whole card as the author wants it. Unchanged fields keep their sources; a
//   changed field has none (the author typed it). A language the author picks that differs from the
//   proposal is stored as `author`. Audit card.edited.
// The submission's proposed company follows the card, so the topic is registered for it.

/** A field patch and where its values came from. */
export interface CardPatch {
  fields: CardFields;
  fieldSources: Partial<Record<CardFieldKey, string[]>>;
}

/** Writes the rule draft from the typed segments (revision 1), in the author's transaction. */
export async function writeRulesDraft(
  tx: Tx,
  actor: Actor,
  s: SubmissionRow,
  segments: readonly SegmentRow[],
  companies: readonly DictionaryMatchEntry[],
  contentLocales: readonly string[],
): Promise<DraftRow> {
  const prefill = prefillCard(
    segments.map((g) => ({ id: g.id, text: g.text })),
    companies,
    { today: await transactionDate(tx) },
  );
  const fields: CardFields = { ...prefill.fields, confidentiality: s.confidentiality };
  if (s.proposed_company_id) {
    fields.proposed_company_id = s.proposed_company_id;
    delete prefill.fieldSources.proposed_company_id;
  }
  const language = detectLanguage(segments.map((g) => g.text).join('\n\n'), contentLocales).language;
  const previous = await latestDraft(tx, s.id);
  return writeDraft(tx, actor, s, {
    origin: 'rules',
    revision: (previous?.revision ?? 0) + 1,
    fields,
    fieldSources: prefill.fieldSources as Record<string, string[]>,
    language,
    languageSource: language ? 'detected' : null,
  });
}

/** Applies a patch from an answer as the next rule draft; returns null when nothing changes. */
export async function applyRulesPatch(
  tx: Tx,
  actor: Actor,
  s: SubmissionRow,
  previous: DraftRow,
  patch: CardPatch,
): Promise<DraftRow | null> {
  const fields: CardFields = { ...previous.fields };
  const fieldSources: Record<string, string[]> = { ...previous.field_sources };
  let changed = false;
  for (const key of CARD_FIELD_KEYS) {
    if (!Object.hasOwn(patch.fields, key)) continue;
    const value = patch.fields[key];
    if (value === undefined || value === null || value === fields[key]) continue;
    Object.assign(fields, { [key]: value });
    const sources = patch.fieldSources[key];
    if (sources) fieldSources[key] = sources;
    else delete fieldSources[key];
    changed = true;
  }
  if (!changed) return null;
  return writeDraft(tx, actor, s, {
    origin: 'rules',
    revision: previous.revision + 1,
    fields,
    fieldSources,
    language: previous.language,
    languageSource: previous.language_source,
  });
}

export async function writeDraft(
  tx: Tx,
  actor: Actor,
  s: SubmissionRow,
  d: {
    origin: 'rules' | 'author';
    revision: number;
    fields: CardFields;
    fieldSources: Record<string, string[]>;
    language: string | null;
    languageSource: LanguageSource | null;
    /** The revision an author's edit replaces (card.edited records it before and after). */
    previous?: DraftRow;
    /**
     * False for a resubmission (slice 1.4): the submission is confirmed and immutable, and the topic's
     * company follows the card version (tema.resubmit_topic), not the submission.
     */
    syncProposedCompany?: boolean;
  },
): Promise<DraftRow> {
  const id = await insertDraft(tx, {
    submissionId: s.id,
    revision: d.revision,
    origin: d.origin,
    fields: d.fields,
    fieldSources: d.fieldSources,
    language: d.language,
    languageSource: d.languageSource,
  });
  const proposed = d.fields.proposed_company_id ?? null;
  if (d.syncProposedCompany !== false && proposed !== s.proposed_company_id) {
    await setProposedCompany(tx, s.id, proposed);
    s.proposed_company_id = proposed;
  }
  const body = {
    submissionId: s.id,
    cardDraftId: id,
    revision: d.revision,
    fallback: d.origin === 'rules',
    callId: null,
    language: d.language,
    languageSource: d.languageSource,
  };
  let entry: ReturnType<typeof cardDraftedBody> | ReturnType<typeof cardEditedBody>;
  if (d.origin === 'rules') {
    entry = cardDraftedBody({ ...body, origin: 'rules' });
  } else {
    if (!d.previous) throw new Error('writeDraft: an author edit needs the revision it replaces');
    entry = cardEditedBody({
      ...body,
      fields: d.fields,
      previous: {
        cardDraftId: d.previous.id,
        revision: d.previous.revision,
        language: d.previous.language,
        languageSource: d.previous.language_source,
        fields: d.previous.fields,
      },
    });
  }
  await appendAudit(tx, {
    companyId: s.company_id,
    ...entry,
    actor: { id: actor.userId, role: 'author' },
    requestId: actor.requestId ?? null,
  });
  return {
    id,
    revision: d.revision,
    origin: d.origin,
    fields: d.fields,
    field_sources: d.fieldSources,
    language: d.language,
    language_source: d.languageSource,
  };
}

export interface EditCardInput {
  submissionId: string;
  /** The revision the author edited: a newer one in between is a conflict. */
  expectedRevision: number;
  /** The whole card as the author wants it (cardFieldsSchema). The level cannot change. */
  fields: unknown;
  /** The language of the original, one of the offered content locales. */
  language?: string | null;
}

export interface EditedCard {
  cardDraftId: string;
  revision: number;
  language: string | null;
  languageSource: LanguageSource | null;
}

/**
 * The author's edit of the card (see the file comment), while the submission awaits clarification or
 * confirmation. Errors (DomainError codes): errors.not_found, errors.forbidden, errors.intake.wrong_state,
 * errors.conflict.stale_revision, errors.validation (fields that do not fit the card),
 * errors.intake.level_fixed, errors.intake.language_not_offered,
 * errors.dictionary.reference_inactive (field proposed_company_id).
 */
export async function editCard(db: Db, actor: Actor, input: EditCardInput): Promise<EditedCard> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(tx, actor, input.submissionId, 'submission.edit', [
      'awaiting_clarification',
      'awaiting_confirmation',
    ]);
    const previous = await latestDraft(tx, s.id);
    if (!previous || previous.revision !== input.expectedRevision) throw new ConflictError();
    const parsed = cardFieldsSchema.safeParse(input.fields);
    if (!parsed.success) throw new DomainError('errors.validation');
    const fields: CardFields = { ...parsed.data };
    if (fields.confidentiality !== undefined && fields.confidentiality !== null) {
      if (fields.confidentiality !== s.confidentiality) throw new DomainError('errors.intake.level_fixed');
    }
    fields.confidentiality = s.confidentiality;

    let language = previous.language;
    let languageSource = previous.language_source;
    if (input.language !== undefined && input.language !== previous.language) {
      const { contentLocales } = await readIntakeSettings(tx, s.company_id);
      if (input.language === null || !contentLocales.includes(input.language)) {
        throw new DomainError('errors.intake.language_not_offered');
      }
      language = input.language;
      languageSource = 'author';
    }

    const fieldSources: Record<string, string[]> = {};
    for (const key of CARD_FIELD_KEYS) {
      const sources = previous.field_sources[key];
      if (sources && (fields[key] ?? null) === (previous.fields[key] ?? null)) fieldSources[key] = sources;
    }
    const draft = await writeDraft(tx, actor, s, {
      origin: 'author',
      revision: previous.revision + 1,
      fields,
      fieldSources,
      language,
      languageSource,
      previous,
    });
    return {
      cardDraftId: draft.id,
      revision: draft.revision,
      language: draft.language,
      languageSource: draft.language_source,
    };
  });
}
