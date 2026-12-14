import {
  type Actor,
  authorize,
  can,
  currentPersonalDataConsentId,
  liveConsentsIn,
  maxLevelFor,
  needsReacceptance,
} from '@/modules/access';
import { appendAudit, submissionCreatedBody, submissionTextAddedBody } from '@/modules/audit';
import { getAiSwitches } from '@/modules/config';
import { AI_TASKS, type AiRoute, consentsFrom, decideAiRoute, switchesFor } from '@/modules/llm';
import { type CardFields, topicOfSubmission } from '@/modules/pipeline';
import { type Db, type Tx, withActor } from '@/platform/db';
import { resolveDeployment } from '@/platform/deployment';
import { DomainError } from '@/platform/errors';
import type { LanguageSource, SubmissionState } from '@/platform/schema';
import { writeRulesDraft } from './card';
import { askQuestions } from './clarify';
import { checkLevel, offeredLevels, readIntakeSettings, type SubmissionLevel } from './levels';
import { insertTypedSegments, splitTypedText } from './segments';
import {
  companyEntries,
  type IntakeCompany,
  latestDraft,
  lockOwnSubmission,
  mapIntakeError,
  OPEN_STATES,
  readIntakeChoices,
  setState,
} from './shared';

// A submission: the author's proposal before it becomes a topic (docs/plans/stage-1.md slice 1.3,
// §B.1 "tema.submissions"). Creating one:
//   1. authorise submission.create for the submission company, as the author (own record);
//   2. the level: C1 by default, C2 only while intake.acceptHigherLevelsManualOnly is on (and then the
//      database makes it manual-only), never C3, never above the author's own level (levels.ts);
//   3. in the author's transaction: the consent again (the entry page checked it, the database checks it
//      a third time), the settings in force, the AI route of every task as evidence, the row, and the
//      audit entry submission.created on the submission company's chain, role author.
// Adding the typed text (submitTypedText), in one transaction: the paragraphs as segments with their
// locators (audit submission.text_added), the rule draft of the card (card.ts, audit card.drafted), the
// rule-chosen questions (clarify.ts, audit clarification.asked), and the next state: awaiting
// clarification, or awaiting confirmation when nothing is asked (audit submission.ready_for_confirmation).
// The AI route is decided by decideAiRoute with the live values; in slice 1.3 no model runs anywhere, so
// every task is off and every topic ends "Not AI-assessed". submissions.ai_route is evidence only:
// nothing reads it to decide a model call.

const LOCALE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

export interface CreateSubmissionInput {
  /** The submission company: one of the author's author companies. */
  companyId: string;
  /** C1 (default) or C2; C3 is refused with errors.intake.level_c3. */
  confidentiality?: unknown;
  /** The interface locale the author writes in (a BCP 47 tag). */
  inputLocale: string;
}

export interface CreatedSubmission {
  submissionId: string;
  companyId: string;
  confidentiality: SubmissionLevel;
  /** Derived by the database: C2, or the author's AI choice is not `granted`. */
  manualOnly: boolean;
  state: 'draft';
}

/** What every AI task would do for this submission, decided at creation (evidence only, ≤ 8 KiB). */
function aiRouteSnapshot(
  settingsVersionId: string | null,
  route: (task: (typeof AI_TASKS)[number]) => AiRoute,
): Record<string, unknown> {
  return {
    settings_version_id: settingsVersionId,
    tasks: Object.fromEntries(AI_TASKS.map((task) => [task, route(task)])),
  };
}

/**
 * Creates the author's submission (see the file comment). Errors (DomainError codes): errors.forbidden
 * (not an author of that company), errors.intake.level_c3, errors.intake.level_not_accepted,
 * errors.intake.level_above_own, errors.field.invalid_format (field confidentiality or input_locale),
 * errors.consent.personal_data_required, errors.consent.reacceptance_incomplete,
 * errors.dictionary.reference_inactive (field company_id: the company was deactivated).
 */
export async function createSubmission(
  db: Db,
  actor: Actor,
  input: CreateSubmissionInput,
): Promise<CreatedSubmission> {
  authorize(actor, 'submission.create', { companyId: input.companyId, ownerId: actor.userId });
  if (typeof input.inputLocale !== 'string' || !LOCALE_RE.test(input.inputLocale)) {
    throw new DomainError('errors.field.invalid_format', { field: 'input_locale' });
  }
  const ownMaxLevel = maxLevelFor(actor, 'submission.create', input.companyId);
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const settings = await readIntakeSettings(tx, input.companyId);
    const level = checkLevel(input.confidentiality ?? 1, {
      acceptHigherLevelsManualOnly: settings.acceptHigherLevelsManualOnly,
      ownMaxLevel,
    });

    const live = await liveConsentsIn(tx, actor.userId);
    if (!live.personalData) throw new DomainError('errors.consent.personal_data_required');
    if (needsReacceptance(live)) throw new DomainError('errors.consent.reacceptance_incomplete');
    const consentId = await currentPersonalDataConsentId(tx, actor.userId);
    if (!consentId) throw new DomainError('errors.consent.personal_data_required');

    const switches = await getAiSwitches(tx);
    const consents = consentsFrom({
      ai_processing: live.aiProcessing,
      cross_border_transfer: live.crossBorderTransfer,
    });
    const deployment = resolveDeployment(process.env).deployment ?? 'production';
    const route = aiRouteSnapshot(switches.versionId, (task) =>
      decideAiRoute({
        task,
        level,
        // The same rule as tema.submissions_insert: C2, or no granted AI choice, is manual-only.
        manualOnly: level === 2 || consents.aiProcessing !== 'granted',
        consents,
        switches: switchesFor(task, {
          ai_enabled: switches.aiEnabled,
          foreign_enabled: switches.foreignPathEnabled,
          machine_translation_enabled: switches.machineTranslationEnabled,
          tasks: switches.tasks,
        }),
        deployment,
        // Slice 1.3 has no model of any kind: no cassette store, no engine, no provider, no eval report.
        available: { replay: false, selfHosted: false, foreign: false, evalGate: false },
      }),
    );

    let row: { id: string; manual_only: boolean; confidentiality: number };
    try {
      row = await tx
        .insertInto('tema.submissions')
        .values({
          author_id: actor.userId,
          company_id: input.companyId,
          confidentiality: level,
          input_locale: input.inputLocale,
          ai_route: JSON.stringify(route),
          consent_personal_data_id: consentId,
        })
        .returning(['id', 'manual_only', 'confidentiality'])
        .executeTakeFirstOrThrow();
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'TS006') {
        throw new DomainError('errors.dictionary.reference_inactive', { field: 'company_id' });
      }
      mapIntakeError(error);
    }

    await appendAudit(tx, {
      companyId: input.companyId,
      ...submissionCreatedBody({
        submissionId: row.id,
        confidentiality: level,
        manualOnly: row.manual_only,
        inputLocale: input.inputLocale,
        settingsVersionId: settings.versionId,
      }),
      actor: { id: actor.userId, role: 'author' },
      requestId: actor.requestId ?? null,
    });
    return {
      submissionId: row.id,
      companyId: input.companyId,
      confidentiality: level,
      manualOnly: row.manual_only,
      state: 'draft',
    };
  });
}

export interface SubmitTextInput {
  submissionId: string;
  /** The author's typed proposal: data, never instructions. */
  text: string;
}

export interface SubmittedText {
  segmentCount: number;
  cardDraftId: string;
  revision: number;
  /** The proposed language of the original, or null when no offered content locale fits. */
  language: string | null;
  questionCount: number;
  state: 'awaiting_clarification' | 'awaiting_confirmation';
}

/**
 * Adds the typed text to a draft submission and drafts the card (see the file comment). Errors
 * (DomainError codes): errors.not_found, errors.forbidden, errors.intake.wrong_state (text already
 * added), errors.field.required, errors.field.too_long (field text).
 */
export async function submitTypedText(db: Db, actor: Actor, input: SubmitTextInput): Promise<SubmittedText> {
  const paragraphs = splitTypedText(input.text);
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(tx, actor, input.submissionId, 'submission.edit', ['draft']);
    const settings = await readIntakeSettings(tx, s.company_id);
    const segments = await insertTypedSegments(tx, s.id, paragraphs, settings.contentLocales);
    await setState(tx, s.id, 'processing');
    s.state = 'processing';
    await appendAudit(tx, {
      companyId: s.company_id,
      ...submissionTextAddedBody({ submissionId: s.id, segmentCount: segments.length }),
      actor: { id: actor.userId, role: 'author' },
      requestId: actor.requestId ?? null,
    });
    const companies = companyEntries(await readIntakeChoices(tx));
    const draft = await writeRulesDraft(tx, actor, s, segments, companies, settings.contentLocales);
    const asked = await askQuestions(tx, actor, s, draft);
    return {
      segmentCount: segments.length,
      cardDraftId: draft.id,
      revision: draft.revision,
      language: draft.language,
      questionCount: asked.count,
      state: asked.state,
    };
  });
}

/** What the form needs before a submission exists. Dictionary names are data, not interface text. */
export interface IntakeOptions {
  /** Active companies the author may propose, with their names per locale. */
  companies: IntakeCompany[];
  /** Per author company: the levels offered (C1, and C2 while the switch is on and the level allows). */
  levels: { companyId: string; offered: SubmissionLevel[] }[];
  /** The content locales a card's language may be (languages.contentLocales), per author company. */
  contentLocales: { companyId: string; locales: string[] }[];
}

/** The options of the submission form for the actor's author companies. Errors: errors.forbidden. */
export async function getIntakeOptions(db: Db, actor: Actor): Promise<IntakeOptions> {
  const authorCompanies = [
    ...new Set(actor.roles.filter((r) => r.role === 'author').map((r) => r.companyId)),
  ].filter((companyId) => can(actor, 'submission.create', { companyId, ownerId: actor.userId }));
  if (authorCompanies.length === 0) throw new DomainError('errors.forbidden');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const companies = await readIntakeChoices(tx);
    const levels: IntakeOptions['levels'] = [];
    const contentLocales: IntakeOptions['contentLocales'] = [];
    for (const companyId of authorCompanies) {
      const settings = await readIntakeSettings(tx, companyId);
      levels.push({
        companyId,
        offered: offeredLevels({
          acceptHigherLevelsManualOnly: settings.acceptHigherLevelsManualOnly,
          ownMaxLevel: maxLevelFor(actor, 'submission.create', companyId),
        }),
      });
      contentLocales.push({ companyId, locales: settings.contentLocales });
    }
    return { companies, levels, contentLocales };
  });
}

/** The author's own submission with its latest card and questions (no read event: the author's draft). */
export interface OwnSubmission {
  submissionId: string;
  companyId: string;
  proposedCompanyId: string | null;
  confidentiality: SubmissionLevel;
  manualOnly: boolean;
  inputLocale: string;
  state: SubmissionState;
  /** The latest card draft, or null before the text is added. */
  card: {
    cardDraftId: string;
    revision: number;
    origin: 'rules' | 'ai' | 'author';
    fields: CardFields;
    fieldSources: Record<string, string[]>;
    language: string | null;
    languageSource: LanguageSource | null;
  } | null;
  /** Clarifying questions in order: the catalog key, never text. */
  questions: { questionId: string; ordinal: number; field: string; questionKey: string; answered: boolean }[];
  /** The content locales the card's language may be. */
  contentLocales: string[];
  /** The topic, once confirmed. */
  topicId: string | null;
}

/** The author's own submission (see OwnSubmission). Errors: errors.not_found. */
export async function getOwnSubmission(db: Db, actor: Actor, submissionId: string): Promise<OwnSubmission> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(
      tx,
      actor,
      submissionId,
      'submission.read',
      [...OPEN_STATES, 'confirmed', 'abandoned', 'failed'],
      false,
    );
    return describeSubmission(tx, s);
  });
}

async function describeSubmission(
  tx: Tx,
  s: Awaited<ReturnType<typeof lockOwnSubmission>>,
): Promise<OwnSubmission> {
  const draft = await latestDraft(tx, s.id);
  const questions = await tx
    .selectFrom('tema.clarifying_questions')
    .select(['id', 'ordinal', 'field', 'question_key', 'answer_segment_id'])
    .where('submission_id', '=', s.id)
    .orderBy('ordinal')
    .execute();
  const topicId = s.state === 'confirmed' ? await topicOfSubmission(tx, s.id) : null;
  const settings = await readIntakeSettings(tx, s.company_id);
  return {
    submissionId: s.id,
    companyId: s.company_id,
    proposedCompanyId: s.proposed_company_id,
    confidentiality: s.confidentiality === 2 ? 2 : 1,
    manualOnly: s.manual_only,
    inputLocale: s.input_locale,
    state: s.state,
    card: draft
      ? {
          cardDraftId: draft.id,
          revision: draft.revision,
          origin: draft.origin,
          fields: draft.fields,
          fieldSources: draft.field_sources,
          language: draft.language,
          languageSource: draft.language_source,
        }
      : null,
    questions: questions.map((q) => ({
      questionId: q.id,
      ordinal: q.ordinal,
      field: q.field,
      questionKey: q.question_key,
      answered: q.answer_segment_id !== null,
    })),
    contentLocales: settings.contentLocales,
    topicId,
  };
}

/** The author's open submissions, newest first: IDs, states and levels only. */
export async function listOwnOpenSubmissions(
  db: Db,
  actor: Actor,
): Promise<{ submissionId: string; companyId: string; state: SubmissionState; createdAt: Date }[]> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const rows = await tx
      .selectFrom('tema.submissions')
      .select(['id', 'company_id', 'state', 'created_at'])
      .where('author_id', '=', actor.userId)
      .where('state', 'in', [...OPEN_STATES])
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((r) => ({
      submissionId: r.id,
      companyId: r.company_id,
      state: r.state,
      createdAt: r.created_at,
    }));
  });
}
