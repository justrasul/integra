import { randomUUID } from 'node:crypto';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import { assessManual, type RegisteredTopic } from '../src/modules/pipeline';
import { type Db, sql, type Tx, withActor } from '../src/platform/db';
import type { RoleCode } from '../src/platform/schema';
import { addCompany, scopeOf } from './config-fixtures';
import type { TestDatabase } from './helpers/test-db';
import {
  addAuthor,
  addSettingsVersion,
  type Person,
  registeredTopic,
  type SubmissionInput,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// Fixtures for the human funnel of slice 1.4 (docs/plans/stage-1.md slice 1.4, §B.1, §B.4, §C.2;
// migrations 20261214231000_routing.sql, 20261214231100_decisions.sql, 20261214231200_topic_extract.sql).
// A fictional holding with companies A (and its subsidiary A1) and B, business lines and departments,
// staff with lines, departments and levels, authors, rejection reasons, and helpers that move a topic the
// way the domain functions of part A2 will: as tema_app, bound to the actor, through the SQL functions.
// The audit entries of those moves are the domain's (part A2); these helpers write none. All people,
// companies, lines and texts are fictional; settings values are test values.

export interface StaffGrant {
  role: RoleCode;
  companyId: string;
  line?: string | null;
  department?: string | null;
  level?: 1 | 2 | 3;
}

/** A person with memberships that carry a line, a department and a level (the topic predicates need them). */
export async function staff(
  t: TestDatabase,
  label: string,
  grants: StaffGrant[],
  { secondFactor = true }: { secondFactor?: boolean } = {},
): Promise<Person> {
  const user = await t.owner
    .insertInto('tema.users')
    .values({
      display_name: `Person ${label}`,
      email: `${label}@example.test`,
      image: null,
      sso_subject: null,
      sponsor_id: null,
      two_factor_enabled: secondFactor,
      kind: 'employee',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const roles = [];
  for (const g of grants) {
    await t.owner
      .insertInto('tema.memberships')
      .values({
        user_id: user.id,
        role_code: g.role,
        company_id: g.companyId,
        business_line_id: g.line ?? null,
        department_id: g.department ?? null,
        max_confidentiality: g.level ?? 1,
        valid_to: null,
        granted_by: null,
      })
      .execute();
    roles.push({
      role: g.role,
      companyId: g.companyId,
      businessLineId: g.line ?? null,
      departmentId: g.department ?? null,
      maxConfidentiality: g.level ?? 1,
      scopeCompanyIds: await scopeOf(t, g.companyId),
    });
  }
  return {
    id: user.id,
    actor: {
      userId: user.id,
      kind: 'employee',
      locale: 'en',
      twoFactorEnabled: secondFactor,
      roles,
      companyIds: [...new Set(roles.flatMap((r) => r.scopeCompanyIds))],
      requestId: `req-${label}`,
    },
  };
}

export async function addLine(
  t: TestDatabase,
  companyId: string,
  code: string,
  opts: { keywords?: Record<string, string[]>; defaultCuratorId?: string | null } = {},
): Promise<string> {
  const row = await t.owner
    .insertInto('tema.business_lines')
    .values({
      company_id: companyId,
      code,
      name_i18n: { en: `Line ${code}` },
      default_curator_id: opts.defaultCuratorId ?? null,
      keywords_i18n: JSON.stringify(opts.keywords ?? {}),
    } as never)
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function addDepartment(t: TestDatabase, companyId: string, code: string): Promise<string> {
  const row = await t.owner
    .insertInto('tema.departments')
    .values({ company_id: companyId, code, name_i18n: { en: `Department ${code}` } })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function addReason(
  t: TestDatabase,
  code: string,
  {
    companyId = null,
    visible = true,
    active = true,
  }: { companyId?: string | null; visible?: boolean; active?: boolean } = {},
): Promise<string> {
  const row = await t.owner
    .insertInto('tema.rejection_reasons')
    .values({
      company_id: companyId,
      code,
      name_i18n: { en: `Reason ${code}`, ru: `Причина ${code}` },
      visible_to_author: visible,
      active,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface FunnelWorld extends TopicWorld {
  coA1: string;
  lineA: string;
  lineA2: string;
  lineB: string;
  deptA: string;
  deptA2: string;
  /** Protocol office of the holding at level 2 (the base fixture's `office` holds level 1). */
  officeH: Person;
  /** Protocol office of company A, level 2. */
  officeA: Person;
  /** Curator of A on line A, level 2. */
  curatorA: Person;
  /** Curator of A on line A2. */
  curatorA2: Person;
  /** Curator of B on every line, level 2. */
  curatorB: Person;
  /** Top executive of the holding, level 2. */
  topExec: Person;
  /** Auditor of the holding, level 2. */
  auditor: Person;
  /** Department member of A, line A, department A. */
  member: Person;
  /** Finance confirmer of the holding: reads no topic. */
  finance: Person;
  authorA: Person;
  authorB: Person;
  reasons: { holding: string; ofA: string; ofB: string; hidden: string; inactive: string };
}

export async function funnelWorld(t: TestDatabase): Promise<FunnelWorld> {
  const base = await topicWorld(t);
  await addSettingsVersion(base, DRAFT_SETTINGS_V2);
  // Company A takes C2 submissions (manual-only), so level rules can be tested on its topics.
  await addSettingsVersion(
    base,
    { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, acceptHigherLevelsManualOnly: true } },
    base.coA,
  );
  const coA1 = await addCompany(t, 'co-a1', base.coA);
  const lineA = await addLine(t, base.coA, 'line-a', { keywords: { en: ['siding', 'rail'] } });
  const lineA2 = await addLine(t, base.coA, 'line-a2');
  const lineB = await addLine(t, base.coB, 'line-b');
  const deptA = await addDepartment(t, base.coA, 'dept-a');
  const deptA2 = await addDepartment(t, base.coA, 'dept-a2');
  const officeH = await staff(t, 'office-h', [
    { role: 'protocol_office', companyId: base.holding, level: 2 },
  ]);
  const officeA = await staff(t, 'office-a', [{ role: 'protocol_office', companyId: base.coA, level: 2 }]);
  const curatorA = await staff(t, 'curator-a', [
    { role: 'curator', companyId: base.coA, line: lineA, level: 2 },
  ]);
  const curatorA2 = await staff(t, 'curator-a2', [{ role: 'curator', companyId: base.coA, line: lineA2 }]);
  const curatorB = await staff(t, 'curator-b', [{ role: 'curator', companyId: base.coB, level: 2 }]);
  const topExec = await staff(t, 'top-exec', [{ role: 'top_executive', companyId: base.holding, level: 2 }]);
  const auditor = await staff(t, 'auditor', [{ role: 'auditor', companyId: base.holding, level: 2 }]);
  const member = await staff(t, 'member-a', [
    { role: 'department_member', companyId: base.coA, line: lineA, department: deptA },
  ]);
  const finance = await staff(t, 'finance', [
    { role: 'finance_confirmer', companyId: base.holding, level: 3 },
  ]);
  const authorA = await addAuthor(t, 'author-a', base.coA, { maxLevel: 2 });
  const authorB = await addAuthor(t, 'author-b', base.coB);
  const reasons = {
    holding: await addReason(t, 'outside_strategy'),
    ofA: await addReason(t, 'a_only', { companyId: base.coA }),
    ofB: await addReason(t, 'b_only', { companyId: base.coB }),
    hidden: await addReason(t, 'internal_only', { visible: false }),
    inactive: await addReason(t, 'retired_reason', { active: false }),
  };
  return {
    ...base,
    coA1,
    lineA,
    lineA2,
    lineB,
    deptA,
    deptA2,
    officeH,
    officeA,
    curatorA,
    curatorA2,
    curatorB,
    topExec,
    auditor,
    member,
    finance,
    authorA,
    authorB,
    reasons,
  };
}

export interface ScoredTopic extends Omit<RegisteredTopic, 'revision'> {
  revision: number;
}

/** A registered topic marked "Not AI-assessed" by the system (stage scored, revision 2). */
export async function scoredTopic(
  t: TestDatabase,
  author: Person,
  input: SubmissionInput & { fields?: Record<string, unknown>; language?: string },
): Promise<ScoredTopic> {
  const topic = await registeredTopic(t, author, input);
  await t.worker
    .transaction()
    .execute((tx) =>
      assessManual(tx, { topicId: topic.topicId, expectedRevision: 1, reason: 'settings_off' }),
    );
  return { ...topic, revision: 2 };
}

export interface RouteInput {
  revision: number;
  companyId: string;
  lineId?: string | null;
  departmentId?: string | null;
  curatorId?: string | null;
  proposalId?: string | null;
}

export interface RouteResult {
  routing_event_id: string;
  action: string;
  revision: number;
  followed_proposal: boolean;
  from_stage: string;
  to_stage: string;
  before_company_id: string;
  before_business_line_id: string | null;
  before_department_id: string | null;
  before_curator_id: string | null;
}

export async function routeInTx(tx: Tx, topicId: string, input: RouteInput): Promise<RouteResult> {
  const { rows } = await sql<RouteResult>`
    select * from tema.route_topic(${topicId}::uuid, ${input.revision}::int, ${input.companyId}::uuid,
                                   ${input.lineId ?? null}::uuid, ${input.departmentId ?? null}::uuid,
                                   ${input.curatorId ?? null}::uuid, ${input.proposalId ?? null}::uuid)`.execute(
    tx,
  );
  return rows[0] as RouteResult;
}

export function route(db: Db, who: Person, topicId: string, input: RouteInput): Promise<RouteResult> {
  return withActor(db, { userId: who.id }, (tx) => routeInTx(tx, topicId, input));
}

/** An original text of a decision comment or a conflict note, written by the actor of `tx`. */
export async function writeOwnedText(
  tx: Tx,
  ownerType: 'decision' | 'conflict_note',
  ownerId: string,
  text: string,
  field: string = ownerType === 'decision' ? 'comment' : 'body',
): Promise<string> {
  const row = await tx
    .insertInto('tema.content_texts')
    .values({
      owner_type: ownerType,
      owner_id: ownerId,
      field,
      locale: 'en',
      text,
      engine: 'original',
      is_original: true,
    } as never)
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface DeclareInput {
  revision: number;
  hasConflict?: boolean;
  relation?: 'none' | 'financial' | 'family' | 'employment' | 'other';
  note?: string | null;
  userId?: string;
}

/** A conflict declaration for the topic revision, as the actor of `tx`; with an optional note. */
export async function declareInTx(
  tx: Tx,
  actorId: string,
  topicId: string,
  input: DeclareInput,
): Promise<string> {
  const id = randomUUID();
  const noteId = input.note ? await writeOwnedText(tx, 'conflict_note', id, input.note) : null;
  await tx
    .insertInto('tema.conflict_declarations')
    .values({
      id,
      topic_id: topicId,
      topic_revision: input.revision,
      user_id: input.userId ?? actorId,
      has_conflict: input.hasConflict ?? false,
      relation: input.relation ?? (input.hasConflict ? 'other' : 'none'),
      note_text_id: noteId,
    } as never)
    .execute();
  return id;
}

export const NOT_AI_SEEN = { score_id: null, band: null, flags: [], mode: 'not_ai_assessed' } as const;

export interface DecideInput {
  revision: number;
  kind: 'take' | 'rework' | 'reject' | 'escalate';
  role?: 'curator' | 'top_executive';
  reasonId?: string | null;
  comment?: string | null;
  /** Use this declaration instead of writing a "no conflict" one for the revision. */
  declarationId?: string;
  /** Use this comment text instead of writing one. */
  commentTextId?: string | null;
  seen?: Record<string, unknown>;
  dueAt?: string | null;
  decisionId?: string;
}

export interface DecideResult {
  decision_id: string;
  escalation_id: string | null;
  resolved_escalation_id: string | null;
  revision: number;
  from_stage: string;
  from_state: string;
  to_stage: string;
  to_state: string;
}

/** Declaration, comment and decision in the actor's transaction, as the domain will do it. */
export async function decideInTx(
  tx: Tx,
  actorId: string,
  topicId: string,
  input: DecideInput,
): Promise<DecideResult> {
  const decisionId = input.decisionId ?? randomUUID();
  const declarationId =
    input.declarationId ?? (await declareInTx(tx, actorId, topicId, { revision: input.revision }));
  const commentId =
    input.commentTextId !== undefined
      ? input.commentTextId
      : input.comment
        ? await writeOwnedText(tx, 'decision', decisionId, input.comment)
        : null;
  const { rows } = await sql<DecideResult>`
    select * from tema.decide_topic(${topicId}::uuid, ${input.revision}::int, ${decisionId}::uuid,
                                    ${declarationId}::uuid, ${input.kind}, ${input.role ?? 'curator'},
                                    ${input.reasonId ?? null}::uuid, ${commentId}::uuid,
                                    ${JSON.stringify(input.seen ?? NOT_AI_SEEN)}::jsonb,
                                    ${input.dueAt ?? null}::timestamptz)`.execute(tx);
  return rows[0] as DecideResult;
}

export function decide(db: Db, who: Person, topicId: string, input: DecideInput): Promise<DecideResult> {
  return withActor(db, { userId: who.id }, (tx) => decideInTx(tx, who.id, topicId, input));
}

/** The author's new latest draft of a returned topic (origin author, the next revision). */
export async function newAuthorDraft(
  tx: Tx,
  submissionId: string,
  fields: Record<string, unknown>,
  language = 'en',
): Promise<string> {
  const last = await tx
    .selectFrom('tema.card_drafts')
    .select(sql<number>`max(revision)`.as('revision'))
    .where('submission_id', '=', submissionId)
    .executeTakeFirstOrThrow();
  const row = await tx
    .insertInto('tema.card_drafts')
    .values({
      submission_id: submissionId,
      revision: Number(last.revision) + 1,
      origin: 'author',
      fields: JSON.stringify(fields),
      field_sources: JSON.stringify({}),
      language,
      language_source: 'author',
    } as never)
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface ResubmitResult {
  card_version_id: string;
  version: number;
  action: string;
  rerouting_required: boolean;
  revision: number;
  company_id: string;
  from_stage: string;
  from_state: string;
  to_stage: string;
  to_state: string;
}

/**
 * Resubmission as the author: a new latest draft, the next card version through tema.resubmit_topic,
 * then the version's card texts (title and summary originals) in the same transaction.
 */
export async function resubmit(
  db: Db,
  author: Person,
  topic: { topicId: string; submissionId: string },
  revision: number,
  fields: Record<string, unknown> & { title: string; summary: string },
  language = 'en',
): Promise<ResubmitResult> {
  return withActor(db, { userId: author.id }, async (tx) => {
    await newAuthorDraft(tx, topic.submissionId, fields, language);
    const { rows } = await sql<ResubmitResult>`
      select * from tema.resubmit_topic(${topic.topicId}::uuid, ${revision}::int, null)`.execute(tx);
    const result = rows[0] as ResubmitResult;
    for (const field of ['title', 'summary'] as const) {
      await tx
        .insertInto('tema.content_texts')
        .values({
          owner_type: 'card',
          owner_id: result.card_version_id,
          field,
          locale: language,
          text: fields[field],
          engine: 'original',
          is_original: true,
        } as never)
        .execute();
    }
    return result;
  });
}

/** The topic row as the owner sees it. */
export async function topicRow(t: TestDatabase, topicId: string) {
  return t.owner
    .selectFrom('tema.topics as t')
    .innerJoin('tema.stages as s', 's.id', 't.stage_id')
    .select([
      't.id',
      't.company_id',
      't.business_line_id',
      't.department_id',
      't.curator_id',
      't.routed_at',
      't.state',
      't.revision',
      't.card_version_id',
      's.code as stage',
      sql<string | null>`t.open_escalation_id`.as('open_escalation_id'),
    ])
    .where('t.id', '=', topicId)
    .executeTakeFirstOrThrow();
}

/** Topic IDs the person sees through row-level security. */
export async function visibleTopics(db: Db, who: Person): Promise<string[]> {
  return withActor(db, { userId: who.id }, async (tx) =>
    (await tx.selectFrom('tema.topics').select('id').execute()).map((r) => r.id),
  );
}
