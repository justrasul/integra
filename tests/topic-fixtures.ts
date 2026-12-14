import { grantConsent } from '../src/modules/access';
import type { Actor } from '../src/modules/access/types';
import { type RegisteredTopic, registerTopic, SYSTEM_STAGE_CODES } from '../src/modules/pipeline';
import { type Db, sql, type Tx, withActor } from '../src/platform/db';
import { InMemoryJobQueue, type JobQueue } from '../src/platform/jobs';
import type { ConfidentialityLevel } from '../src/platform/schema';
import { actorFor, addCompany, addPerson, type Grant } from './config-fixtures';
import type { TestDatabase } from './helpers/test-db';

// Fixtures for the topic tests of slice 1.3 (docs/plans/stage-1.md §B.1-§B.4). A fictional holding with
// two companies, the nine system stages plus one stage of the holding's own, an approved settings
// version, and authors with their consents. A submission is created, filled and confirmed the way the
// intake module will do it (slice 1.3 part A2): as tema_app, bound to the author. All people, companies
// and texts are fictional; settings values are test values.

export interface Person {
  id: string;
  actor: Actor;
}

export interface TopicWorld {
  t: TestDatabase;
  holding: string;
  coA: string;
  coB: string;
  /** Stage code -> id: the nine system stages and `expert_review`, a stage of the holding's own. */
  stages: Record<string, string>;
  /** Writes settings versions (protocol office of the holding). */
  office: Person;
  /** Approves settings versions (a second person). */
  approverId: string;
}

/** A stage that is not one of the state machine's: deactivating it is allowed. */
export const OWN_STAGE_CODE = 'expert_review';

export async function addStages(t: TestDatabase): Promise<Record<string, string>> {
  const stages: Record<string, string> = {};
  const codes = [...SYSTEM_STAGE_CODES, OWN_STAGE_CODE];
  for (const [i, code] of codes.entries()) {
    const row = await t.owner
      .insertInto('tema.stages')
      .values({
        code,
        name_i18n: { en: `Stage ${code}` },
        sort_order: (i + 1) * 10,
        is_terminal: code === 'closed',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    stages[code] = row.id;
  }
  return stages;
}

export async function person(t: TestDatabase, label: string, grants: Grant[]): Promise<Person> {
  const id = await addPerson(t, label, grants, { secondFactor: true });
  return { id, actor: await actorFor(t, id, grants, `req-${label}`) };
}

/** An approved holding-wide (or company) settings version, made by `world.office`, approved by another. */
export async function addSettingsVersion(
  world: Pick<TopicWorld, 't' | 'office' | 'approverId'>,
  content: Record<string, unknown>,
  companyId: string | null = null,
): Promise<string> {
  const { t } = world;
  const { rows } = await sql<{ id: string }>`
    insert into tema.config_versions (kind, company_id, version, content, created_by)
    values ('settings', ${companyId}::uuid,
            (select coalesce(max(version), 0) + 1 from tema.config_versions
              where kind = 'settings' and company_id is not distinct from ${companyId}::uuid),
            ${JSON.stringify(content)}::jsonb, ${world.office.id}::uuid)
    returning id`.execute(t.owner);
  const id = rows[0]?.id as string;
  await sql`insert into tema.config_approvals (config_version_id, approved_by)
            values (${id}::uuid, ${world.approverId}::uuid)`.execute(t.owner);
  return id;
}

/** The holding, companies A and B, the stages, a protocol office and an approver. No settings yet. */
export async function topicWorld(t: TestDatabase): Promise<TopicWorld> {
  const holding = await addCompany(t, 'holding', null);
  const coA = await addCompany(t, 'co-a', holding);
  const coB = await addCompany(t, 'co-b', holding);
  const stages = await addStages(t);
  const office = await person(t, 'office', [{ role: 'protocol_office', companyId: holding }]);
  const approverId = await addPerson(t, 'approver', [{ role: 'top_executive', companyId: holding }]);
  return { t, holding, coA, coB, stages, office, approverId };
}

/** An author of `companyId` with a personal-data consent at the current wording. */
export async function addAuthor(
  t: TestDatabase,
  label: string,
  companyId: string,
  { aiProcessing = true, maxLevel = 1 }: { aiProcessing?: boolean; maxLevel?: 1 | 2 | 3 } = {},
): Promise<Person> {
  // A membership only ends (tema.memberships_only_end): the level is set when it is granted.
  const id = await addPerson(t, label, [], { secondFactor: true });
  await t.owner
    .insertInto('tema.memberships')
    .values({
      user_id: id,
      role_code: 'author',
      company_id: companyId,
      business_line_id: null,
      department_id: null,
      max_confidentiality: maxLevel,
      valid_to: null,
      granted_by: null,
    })
    .execute();
  const p = { id, actor: await actorFor(t, id, [{ role: 'author', companyId }], `req-${label}`) };
  await grantConsent(t.app, p.actor, { personalData: true, aiProcessing, locale: 'en' });
  return p;
}

/** The author's latest personal-data consent, as the intake form names it. */
export async function latestPersonalDataConsent(t: TestDatabase, userId: string): Promise<string> {
  const row = await t.owner
    .selectFrom('tema.consents')
    .select('id')
    .where('user_id', '=', userId)
    .where('purpose', '=', 'personal_data')
    .orderBy('given_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface SubmissionInput {
  companyId: string;
  proposedCompanyId?: string | null;
  confidentiality?: ConfidentialityLevel;
  consentId?: string;
  locale?: string;
}

/** Inserts a submission as tema_app, bound to the author (the database checks author, company, level, consent). */
export async function insertSubmission(t: TestDatabase, author: Person, input: SubmissionInput) {
  const consentId = input.consentId ?? (await latestPersonalDataConsent(t, author.id));
  return withActor(t.app, { userId: author.id }, (tx) =>
    tx
      .insertInto('tema.submissions')
      .values({
        author_id: author.id,
        company_id: input.companyId,
        proposed_company_id: input.proposedCompanyId ?? null,
        confidentiality: input.confidentiality ?? 1,
        input_locale: input.locale ?? 'en',
        ai_route: {},
        consent_personal_data_id: consentId,
      })
      .returning(['id', 'state', 'manual_only', 'company_id', 'confidentiality'])
      .executeTakeFirstOrThrow(),
  );
}

export const SAMPLE_CARD = {
  title: 'Shared rail siding for two plants',
  summary: 'Two plants of the holding could load ore at one rail siding instead of two.',
  ask: 'A feasibility study by the logistics department.',
  amount_minor: '1500000000',
  currency: 'KZT',
} as const;

export interface OpenSubmission {
  submissionId: string;
  segmentId: string;
  draftId: string;
}

/**
 * An open submission with one typed paragraph and a rules draft (revision 1) in `language`, as the
 * intake module would leave it before confirmation.
 */
export async function openSubmission(
  t: TestDatabase,
  author: Person,
  input: SubmissionInput & { fields?: Record<string, unknown>; language?: string },
): Promise<OpenSubmission> {
  const submission = await insertSubmission(t, author, input);
  return withActor(t.app, { userId: author.id }, async (tx) => {
    const segment = await tx
      .insertInto('tema.content_segments')
      .values({
        submission_id: submission.id,
        source_kind: 'typed',
        source_id: null,
        ordinal: 1,
        locator: { kind: 'typed', paragraph: 1 },
        text: 'We could share one rail siding between two plants and save a loading crew.',
        language: input.language ?? 'en',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const draft = await tx
      .insertInto('tema.card_drafts')
      .values({
        submission_id: submission.id,
        revision: 1,
        origin: 'rules',
        fields: JSON.stringify(input.fields ?? SAMPLE_CARD),
        field_sources: JSON.stringify({ title: [segment.id] }),
        language: input.language ?? 'en',
        language_source: 'detected',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { submissionId: submission.id, segmentId: segment.id, draftId: draft.id };
  });
}

/** The states an open fixture submission passes on its way to confirmed (the intake steps' path). */
const TO_CONFIRMED = ['processing', 'awaiting_confirmation', 'confirmed'] as const;

/**
 * The confirmation step inside the author's transaction: move the submission on to awaiting_confirmation
 * the way the intake steps do (the database confirms only from there), mark it confirmed, register the
 * topic.
 */
export async function confirmInTx(
  tx: Tx,
  author: Person,
  open: OpenSubmission,
  jobs: JobQueue,
): Promise<RegisteredTopic> {
  const current = await tx
    .selectFrom('tema.submissions')
    .select('state')
    .where('id', '=', open.submissionId)
    .executeTakeFirstOrThrow();
  const from = TO_CONFIRMED.indexOf(current.state as (typeof TO_CONFIRMED)[number]);
  for (const state of TO_CONFIRMED.slice(from + 1)) {
    await tx.updateTable('tema.submissions').set({ state }).where('id', '=', open.submissionId).execute();
  }
  return registerTopic(tx, {
    submissionId: open.submissionId,
    cardDraftId: open.draftId,
    actor: { userId: author.id, requestId: author.actor.requestId },
    jobs,
  });
}

/** Confirms and registers in one transaction of tema_app, bound to the author. */
export async function confirm(
  db: Db,
  author: Person,
  open: OpenSubmission,
  jobs: JobQueue = new InMemoryJobQueue(),
): Promise<RegisteredTopic> {
  return withActor(db, { userId: author.id, requestId: author.actor.requestId }, (tx) =>
    confirmInTx(tx, author, open, jobs),
  );
}

/** A registered topic from scratch: open, fill and confirm. */
export async function registeredTopic(
  t: TestDatabase,
  author: Person,
  input: SubmissionInput & { fields?: Record<string, unknown>; language?: string },
  jobs: JobQueue = new InMemoryJobQueue(),
): Promise<RegisteredTopic> {
  const open = await openSubmission(t, author, input);
  return confirm(t.app, author, open, jobs);
}
