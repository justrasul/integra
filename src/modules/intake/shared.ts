import {
  type Actor,
  authorize,
  currentPersonalDataConsentId,
  type LiveConsents,
  liveConsentsIn,
  lockConsents,
  needsReacceptance,
} from '@/modules/access';
import type { CardFields } from '@/modules/pipeline';
import { sql, type Tx } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import type {
  CardDraftOrigin,
  ConfidentialityLevel,
  LanguageSource,
  SubmissionState,
} from '@/platform/schema';
import type { DictionaryMatchEntry } from './prefill';

// What the intake steps share: the author's submission locked for the step, its latest card draft, the
// company entries the rule prefill may match, and the translation of the intake triggers' SQLSTATEs into
// catalog codes. Internal to the module (not exported by index.ts).

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A step that does not fit the submission's state: reload and continue from where it is. */
export const WRONG_STATE = 'errors.intake.wrong_state';

export const OPEN_STATES: readonly SubmissionState[] = [
  'draft',
  'processing',
  'awaiting_clarification',
  'awaiting_confirmation',
];

export interface SubmissionRow {
  id: string;
  author_id: string;
  company_id: string;
  proposed_company_id: string | null;
  confidentiality: ConfidentialityLevel;
  manual_only: boolean;
  input_locale: string;
  state: SubmissionState;
}

export interface DraftRow {
  id: string;
  revision: number;
  origin: CardDraftOrigin;
  fields: CardFields;
  field_sources: Record<string, string[]>;
  language: string | null;
  language_source: LanguageSource | null;
}

export function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
}

/** The intake triggers' refusals as catalog codes (20261214160000_intake.sql); anything else is rethrown. */
export function mapIntakeError(error: unknown): never {
  switch (sqlState(error)) {
    case 'TS001':
    case 'TS002':
      throw new DomainError('errors.forbidden');
    case 'TS003':
    case 'TT019':
      throw new DomainError('errors.consent.personal_data_required');
    case 'TS004':
      throw new DomainError('errors.intake.level_not_accepted');
    case 'TS005':
    case 'TS007':
      throw new DomainError(WRONG_STATE);
    case 'TS006':
      throw new DomainError('errors.dictionary.reference_inactive', { field: 'proposed_company_id' });
    case 'TS009':
      throw new ConflictError();
    case 'TS010':
      throw new DomainError('errors.intake.question_limit');
    case 'TS011':
      throw new DomainError('errors.intake.already_answered');
    default:
      throw error;
  }
}

/**
 * The author's consent, checked again in the step's own transaction: a personal-data consent at the
 * current wording, given and not withdrawn, and an AI choice made at that wording. The entry page checked
 * it once; a withdrawal in Cabinet → Privacy or a new wording since then ends the right to go on, also
 * from a tab opened before. Takes the person's consent lock first, so a withdrawal waits for the step to
 * commit or the step sees it. The database checks the same consent on every write of the step (TS003,
 * TT019; migrations 20261214210000 and 20261214220000). Returns the consent's ID and the live state.
 * Errors: errors.consent.reacceptance_incomplete (a new wording, or no AI choice at it),
 * errors.consent.personal_data_required (withdrawn, or never given).
 */
export async function requireLiveConsent(
  tx: Tx,
  userId: string,
): Promise<{ consentId: string; live: LiveConsents }> {
  await lockConsents(tx, userId);
  const live = await liveConsentsIn(tx, userId);
  if (!live.personalData) {
    const newWording = live.acceptedVersion !== null && live.acceptedVersion !== live.textVersion;
    throw new DomainError(
      newWording ? 'errors.consent.reacceptance_incomplete' : 'errors.consent.personal_data_required',
    );
  }
  if (needsReacceptance(live)) throw new DomainError('errors.consent.reacceptance_incomplete');
  const consentId = await currentPersonalDataConsentId(tx, userId);
  if (!consentId) throw new DomainError('errors.consent.personal_data_required');
  return { consentId, live };
}

/**
 * The actor's own submission, authorised for `action` and required to be in one of `states`; locked
 * for the step (FOR UPDATE: two steps on one submission run one after the other) unless `lock` is
 * false (a read). A step (edit or confirm) also needs the author's live consent (requireLiveConsent);
 * a read does not. Another person's submission reads as not found: row-level security hides it and
 * nothing tells it exists.
 */
export async function lockOwnSubmission(
  tx: Tx,
  actor: Actor,
  submissionId: string,
  action: 'submission.edit' | 'submission.confirm' | 'submission.read',
  states: readonly SubmissionState[],
  lock = true,
): Promise<SubmissionRow> {
  if (typeof submissionId !== 'string' || !UUID_RE.test(submissionId))
    throw new DomainError('errors.not_found');
  const query = tx
    .selectFrom('tema.submissions')
    .select([
      'id',
      'author_id',
      'company_id',
      'proposed_company_id',
      'confidentiality',
      'manual_only',
      'input_locale',
      'state',
    ])
    .where('id', '=', submissionId)
    .where('author_id', '=', actor.userId);
  const row = (await (lock ? query.forUpdate() : query).executeTakeFirst()) as SubmissionRow | undefined;
  if (!row) throw new DomainError('errors.not_found');
  authorize(actor, action, { companyId: row.company_id, ownerId: row.author_id });
  if (!states.includes(row.state)) throw new DomainError(WRONG_STATE);
  if (action !== 'submission.read') await requireLiveConsent(tx, actor.userId);
  return row;
}

/** The submission's latest card draft, or null before the first. */
export async function latestDraft(tx: Tx, submissionId: string): Promise<DraftRow | null> {
  const row = await tx
    .selectFrom('tema.card_drafts')
    .select(['id', 'revision', 'origin', 'fields', 'field_sources', 'language', 'language_source'])
    .where('submission_id', '=', submissionId)
    .orderBy('revision', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row ? (row as unknown as DraftRow) : null;
}

/** Writes the next card draft; the database checks the revision, the sources and the origin. */
export async function insertDraft(
  tx: Tx,
  input: {
    submissionId: string;
    revision: number;
    origin: 'rules' | 'author';
    fields: CardFields;
    fieldSources: Record<string, string[]>;
    language: string | null;
    languageSource: LanguageSource | null;
  },
): Promise<string> {
  try {
    const row = await tx
      .insertInto('tema.card_drafts')
      .values({
        submission_id: input.submissionId,
        revision: input.revision,
        origin: input.origin,
        fields: JSON.stringify(input.fields),
        field_sources: JSON.stringify(input.fieldSources),
        language: input.language,
        language_source: input.languageSource,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  } catch (error) {
    mapIntakeError(error);
  }
}

/**
 * The transaction's date in UTC as YYYY-MM-DD: the rule prefill drops a date or period that ended before
 * it (slice 1.3 review). The database's clock, so every step of one transaction reads the same day.
 */
export async function transactionDate(tx: Tx): Promise<string> {
  const { rows } = await sql<{ today: string }>`
    select to_char(now() at time zone 'UTC', 'YYYY-MM-DD') as today`.execute(tx);
  return rows[0]?.today as string;
}

/** Moves the submission to the next state; the database refuses a step back (TS005). */
export async function setState(tx: Tx, submissionId: string, state: SubmissionState): Promise<void> {
  try {
    await tx.updateTable('tema.submissions').set({ state }).where('id', '=', submissionId).execute();
  } catch (error) {
    mapIntakeError(error);
  }
}

/** Keeps the submission's proposed company in step with the card (the topic's company comes from it). */
export async function setProposedCompany(
  tx: Tx,
  submissionId: string,
  companyId: string | null,
): Promise<void> {
  try {
    await tx
      .updateTable('tema.submissions')
      .set({ proposed_company_id: companyId })
      .where('id', '=', submissionId)
      .execute();
  } catch (error) {
    mapIntakeError(error);
  }
}

/** One active company the author may propose, as tema.intake_choices() returns it. */
export interface IntakeCompany {
  companyId: string;
  parentId: string | null;
  /** Names per locale: dictionary data the protocol office keeps, not interface text. */
  nameI18n: Record<string, string>;
  /** The levels the author may submit at from this company; empty when it is not one of theirs. */
  submissionLevels: number[];
}

/** tema.intake_choices() in the actor's transaction. */
export async function readIntakeChoices(tx: Tx): Promise<IntakeCompany[]> {
  const r = await sql<{
    company_id: string;
    parent_id: string | null;
    name_i18n: Record<string, string>;
    submission_levels: number[];
  }>`select company_id, parent_id, name_i18n, submission_levels from tema.intake_choices()`.execute(tx);
  return r.rows.map((row) => ({
    companyId: row.company_id,
    parentId: row.parent_id,
    nameI18n: row.name_i18n,
    submissionLevels: row.submission_levels.map(Number),
  }));
}

/** The companies the rule prefill may match: every active company but the holding itself. */
export function companyEntries(choices: readonly IntakeCompany[]): DictionaryMatchEntry[] {
  return choices
    .filter((c) => c.parentId !== null)
    .map((c) => ({ kind: 'company' as const, id: c.companyId, names: c.nameI18n }));
}
