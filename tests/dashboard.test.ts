import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/modules/access/policy';
import { listRegistry, loadToday, type Today } from '../src/modules/analytics';
import { getStaffTopic, markMeeting } from '../src/modules/pipeline';
import { type Db, sql, withActor } from '../src/platform/db';
import { localDateIn } from '../src/platform/work-calendar';
import {
  decide,
  type FunnelWorld,
  funnelWorld,
  route,
  type ScoredTopic,
  scoredTopic,
  staff,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import { type Person, registeredTopic, SAMPLE_CARD } from './topic-fixtures';

// The executive "Today" screen, the registry and the meeting marks of slice 1.5 against a real database
// (docs/plans/stage-1.md slice 1.5; migrations 20261214232000_meeting_marks.sql and
// 20261214232100_dashboard_functions.sql; src/modules/analytics, src/modules/pipeline/meetings.ts). DB;
// runs here:
//   - a top executive of company A sees only A's counts, and topics above the actor's level are left out;
//   - the funnel's numbers equal the fixture's expected counts;
//   - "Waiting for you" is the actor's escalations; the overdue list applies the SLA rows, the deadlines
//     and the work calendar;
//   - one read event per load of Today and of the registry, none per row; no content when the event
//     cannot be written;
//   - the registry's filters, paging and its stated maximum;
//   - the meeting mark: its audit entry in the same transaction, the database guards (TM001-TM004, TJ001),
//     insert-only, who reads it;
//   - the definer functions refuse without an actor or out of scope (TL004);
//   - EXPLAIN: the funnel's scan of tema.topics can use topics_company_idx (company_id, stage_id, state).
// All people, companies, texts, SLA values and calendars are fictional test values.

let t: TestDatabase;
let w: FunnelWorld;
/** Top executive of company A at level 1: sees A and its subsidiary, not level 2. */
let topExecA: Person;
/** Protocol office of A without a second factor. */
let officeNo2fa: Person;

/** The fixture's topics; see beforeAll for each one's position. */
const T: Record<string, ScoredTopic> = {};

const DAY = 24 * 60 * 60 * 1000;
const later = (ms: number) => ({ now: () => new Date(Date.now() + ms) });

const ofA = (confidentiality: 1 | 2 = 1) =>
  scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    confidentiality,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
  });

async function routedA(): Promise<ScoredTopic> {
  const topic = await ofA();
  await route(t.app, w.officeA, topic.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  return { ...topic, revision: 3 };
}

async function insertSla(stage: string, companyId: string | null, value: number, unit: string) {
  await t.owner
    .insertInto('tema.slas')
    .values({
      stage_id: w.stages[stage] as string,
      company_id: companyId,
      duration_value: value,
      duration_unit: unit,
    } as never)
    .execute();
}

async function readEventsOf(actorId: string) {
  return t.owner
    .selectFrom('audit.read_events')
    .select(['subject_type', 'subject_id', 'scope', 'company_id', 'actor_role'])
    .where('actor_id', '=', actorId)
    .orderBy('id')
    .execute();
}

async function failReadEvents(): Promise<void> {
  await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
    begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
  await sql`create trigger zz_tests_fail_read before insert on audit.read_events
    for each row execute function audit.tests_fail_read()`.execute(t.owner);
}

function sqlState(error: unknown): string | undefined {
  return (error as { code?: string }).code;
}

async function refusal(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (error) {
    return sqlState(error);
  }
  throw new Error('expected the statement to be refused');
}

/** stage code -> [active, escalated, returned, rejected, reached, left] */
function countsOf(today: Today): Record<string, number[]> {
  return Object.fromEntries(
    today.funnel.stages.map((s) => [
      s.stageCode,
      [s.active, s.escalated, s.returned, s.rejected, s.reached, s.left],
    ]),
  );
}

const ZERO = [0, 0, 0, 0, 0, 0];

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
  topExecA = await staff(t, 'top-exec-a', [{ role: 'top_executive', companyId: w.coA, level: 1 }]);
  officeNo2fa = await staff(t, 'office-no-2fa', [{ role: 'protocol_office', companyId: w.coA }], {
    secondFactor: false,
  });
  // Stage SLA rows (test values): holding-wide, and a longer one of company A for with_curator.
  await insertSla('new', null, 15, 'minutes');
  await insertSla('scored', null, 1, 'working_days');
  await insertSla('with_curator', null, 3, 'working_days');
  await insertSla('department_review', null, 10, 'working_days');
  await insertSla('with_curator', w.coA, 40, 'calendar_days');

  // Company A, level 1 unless said otherwise:
  T.scored = await ofA(); //                                 scored, active
  T.withCurator = await routedA(); //                        with_curator, active
  T.returned = await routedA(); //                           with_curator, returned
  await decide(t.app, w.curatorA, T.returned.topicId, {
    revision: 3,
    kind: 'rework',
    comment: 'Add the volumes.',
  });
  T.rejected = await routedA(); //                           with_curator, rejected
  await decide(t.app, w.curatorA, T.rejected.topicId, {
    revision: 3,
    kind: 'reject',
    reasonId: w.reasons.holding,
    comment: 'Outside the strategy.',
  });
  T.escalated = await routedA(); //                          with_curator, active, escalated (due tomorrow)
  await decide(t.app, w.curatorA, T.escalated.topicId, {
    revision: 3,
    kind: 'escalate',
    dueAt: new Date(Date.now() + DAY).toISOString(),
  });
  T.taken = await routedA(); //                              department_review, active
  await decide(t.app, w.curatorA, T.taken.topicId, { revision: 3, kind: 'take' });
  T.levelTwo = await ofA(2); //                              scored, active, level 2
  // Company B:
  const fresh = await registeredTopic(t, w.authorB, {
    companyId: w.coB,
    proposedCompanyId: w.coB,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
  });
  T.fresh = { ...fresh, revision: 1 }; //                    new, active (not assessed yet)
  T.escalatedB = await scoredTopic(t, w.authorB, {
    companyId: w.coB,
    proposedCompanyId: w.coB,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
  });
  await route(t.app, w.officeH, T.escalatedB.topicId, {
    revision: 2,
    companyId: w.coB,
    lineId: w.lineB,
    curatorId: w.curatorB.id,
  });
  await decide(t.app, w.curatorB, T.escalatedB.topicId, { revision: 3, kind: 'escalate' }); // no due time
});
afterEach(async () => {
  await sql`drop trigger if exists zz_tests_fail_read on audit.read_events`.execute(t.owner);
  await sql`drop function if exists audit.tests_fail_read()`.execute(t.owner);
});
afterAll(async () => {
  await t?.close();
});

describe('the funnel: scope, level and the fixture counts', () => {
  it('gives the holding top executive every company up to level 2', async () => {
    const today = await loadToday(t.app, w.topExec.actor, { companyId: w.holding });
    const c = countsOf(today);
    expect(c.new).toEqual([1, 0, 0, 0, 9, 8]);
    expect(c.scored).toEqual([2, 0, 0, 0, 8, 6]);
    expect(c.with_curator).toEqual([3, 2, 1, 1, 6, 1]);
    expect(c.department_review).toEqual([1, 0, 0, 0, 1, 0]);
    for (const code of ['decision', 'in_progress', 'deal', 'money_received', 'closed', 'expert_review'])
      expect(c[code], code).toEqual(ZERO);
    expect(today.funnel.totals).toEqual({ topics: 9, active: 7, escalated: 2, returned: 1, rejected: 1 });
    const byCode = Object.fromEntries(today.funnel.stages.map((s) => [s.stageCode, s]));
    expect(byCode.new).toMatchObject({ inRelease: true, nextStageCode: 'scored', conversionToNext: 8 / 9 });
    expect(byCode.expert_review?.inRelease).toBe(false);
    expect(byCode.decision?.inRelease).toBe(false);
    expect(byCode.new?.medianSecondsInStage).not.toBeNull();
    expect(byCode.department_review?.medianSecondsInStage).toBeNull();
  });

  it('gives the top executive of company A only A, and leaves out the topic above level 1', async () => {
    const today = await loadToday(t.app, topExecA.actor, { companyId: w.coA });
    const c = countsOf(today);
    expect(c.new).toEqual([0, 0, 0, 0, 6, 6]);
    expect(c.scored).toEqual([1, 0, 0, 0, 6, 5]);
    expect(c.with_curator).toEqual([2, 1, 1, 1, 5, 1]);
    expect(c.department_review).toEqual([1, 0, 0, 0, 1, 0]);
    expect(today.funnel.totals.topics).toBe(6);
    // The protocol office of A at level 2 sees the level-2 topic too.
    const office = await loadToday(t.app, w.officeA.actor, { companyId: w.coA });
    expect(countsOf(office).scored).toEqual([2, 0, 0, 0, 7, 5]);
    expect(office.funnel.totals.topics).toBe(7);
  });

  it('refuses a company outside the actor’s dashboard memberships, and roles without dashboard.read', async () => {
    await expect(loadToday(t.app, topExecA.actor, { companyId: w.holding })).rejects.toMatchObject({
      code: 'errors.forbidden',
      action: 'dashboard.read',
    });
    await expect(loadToday(t.app, w.curatorA.actor, { companyId: w.coA })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(loadToday(t.app, w.auditor.actor, { companyId: w.holding })).rejects.toMatchObject({
      code: 'errors.forbidden',
    });
    await expect(loadToday(t.app, officeNo2fa.actor, { companyId: w.coA })).rejects.toMatchObject({
      code: 'errors.auth.two_factor_required',
    });
  });
});

describe('waiting for you: the actor’s escalations', () => {
  it('lists the escalations the top executive may decide now, the one due first on top', async () => {
    const today = await loadToday(t.app, w.topExec.actor, { companyId: w.holding });
    expect(today.waiting?.map((r) => r.topicId)).toEqual([T.escalated?.topicId, T.escalatedB?.topicId]);
    expect(today.waiting?.[0]).toMatchObject({
      roles: ['top_executive'],
      stage: 'with_curator',
      title: SAMPLE_CARD.title,
      escalation: { dueAt: expect.any(Date) },
    });
    expect(today.waiting?.[1]?.escalation).toMatchObject({ dueAt: null });
    // Company A's top executive: only A's escalation.
    const a = await loadToday(t.app, topExecA.actor, { companyId: w.coA });
    expect(a.waiting?.map((r) => r.topicId)).toEqual([T.escalated?.topicId]);
    // The protocol office has no "Waiting for you".
    expect((await loadToday(t.app, w.officeA.actor, { companyId: w.coA })).waiting).toBeNull();
  });

  it('builds no row with the author’s identity', async () => {
    const today = await loadToday(t.app, w.topExec.actor, { companyId: w.holding });
    for (const row of today.waiting ?? []) expect(Object.keys(row)).not.toContain('authorId');
  });
});

describe('overdue: SLA rows, deadlines and the work calendar', () => {
  const reasonsOf = (today: Today) =>
    Object.fromEntries(today.overdue.topics.map((x) => [x.topicId, x.breaches.map((b) => b.reason)]));

  it('lists nothing right after the moves, apart from the 15-minute stage of a new topic later on', async () => {
    const now = await loadToday(t.app, w.topExec.actor, { companyId: w.holding });
    expect(now.overdue.topics).toEqual([]);
    const soon = await loadToday(t.app, w.topExec.actor, { companyId: w.holding }, later(20 * 60 * 1000));
    expect(reasonsOf(soon)).toEqual({ [T.fresh?.topicId as string]: ['stage_sla'] });
    expect(soon.overdue.topics[0]?.breaches[0]?.rule).toMatchObject({
      source: 'sla',
      value: 15,
      unit: 'minutes',
      status: 'draft',
    });
  });

  it('without a work calendar: skips the working-day rules and says so', async () => {
    const today = await loadToday(t.app, w.topExec.actor, { companyId: w.holding }, later(31 * DAY));
    expect(today.overdue).toMatchObject({ calendarMissing: true, calendarStatus: null });
    const reasons = reasonsOf(today);
    // Every open topic (not the rejected one) has had no update for 30 calendar days.
    expect(Object.keys(reasons).sort()).toEqual(
      [T.scored, T.withCurator, T.returned, T.escalated, T.taken, T.levelTwo, T.fresh, T.escalatedB]
        .map((x) => x?.topicId as string)
        .sort(),
    );
    expect(reasons[T.fresh?.topicId as string]).toEqual(['stage_sla', 'no_update']);
    // The stored due time of an escalation needs no calendar.
    expect(reasons[T.escalated?.topicId as string]).toEqual(['escalation_response', 'no_update']);
    // Working days cannot be counted: rework, the computed escalation due time and working-day SLAs wait.
    expect(reasons[T.returned?.topicId as string]).toEqual(['no_update']);
    expect(reasons[T.escalatedB?.topicId as string]).toEqual(['no_update']);
    expect(reasons[T.scored?.topicId as string]).toEqual(['no_update']);
    // Oldest due time first.
    const firsts = today.overdue.topics.map((x) => x.breaches[0]?.dueAt.getTime() ?? 0);
    expect(firsts).toEqual([...firsts].sort((a, b) => a - b));
    // A's top executive: A's topics only, not the level-2 one.
    const a = await loadToday(t.app, topExecA.actor, { companyId: w.coA }, later(31 * DAY));
    expect(a.overdue.topics.map((x) => x.companyId)).toEqual(a.overdue.topics.map(() => w.coA));
    expect(a.overdue.topics.map((x) => x.topicId)).not.toContain(T.levelTwo?.topicId);
    expect(a.overdue.topics).toHaveLength(5);
  });

  it('with a work calendar: applies the working-day SLA, rework and escalation deadlines; the nearest SLA row wins', async () => {
    const { rows } = await sql<{ id: string }>`
      insert into tema.config_versions (kind, company_id, version, content, created_by)
      values ('calendar', null, 1, ${JSON.stringify({
        schemaVersion: 1,
        weekendDays: [6, 7],
        daysOff: [],
        workingDays: [],
        source: { kind: 'fictional' },
      })}::jsonb, ${w.office.id}::uuid)
      returning id`.execute(t.owner);
    await sql`insert into tema.config_approvals (config_version_id, approved_by)
              values (${rows[0]?.id}::uuid, ${w.approverId}::uuid)`.execute(t.owner);
    const today = await loadToday(t.app, w.topExec.actor, { companyId: w.holding }, later(31 * DAY));
    expect(today.overdue).toMatchObject({ calendarMissing: false, calendarStatus: 'approved' });
    const reasons = reasonsOf(today);
    expect(reasons[T.scored?.topicId as string]).toEqual(['stage_sla', 'no_update']);
    expect(reasons[T.returned?.topicId as string]).toEqual(['rework', 'no_update']);
    // Raised after routing, two working days come before the stage's three: due first, listed first.
    expect(reasons[T.escalatedB?.topicId as string]).toEqual([
      'escalation_response',
      'stage_sla',
      'no_update',
    ]);
    // Company A's own with_curator row (40 calendar days) wins over the holding's 3 working days.
    expect(reasons[T.withCurator?.topicId as string]).toEqual(['no_update']);
    const rework = today.overdue.topics.find((x) => x.topicId === T.returned?.topicId)?.breaches[0];
    expect(rework?.rule).toEqual({
      source: 'deadline',
      key: 'authorRework',
      value: 10,
      unit: 'working_days',
      status: 'approved',
    });
    const row = today.overdue.topics.find((x) => x.topicId === T.returned?.topicId);
    expect(row).toMatchObject({ stage: 'with_curator', state: 'returned', title: SAMPLE_CARD.title });
    expect(Object.keys(row ?? {})).not.toContain('authorId');
  });
});

describe('read events: one per load, none per row', () => {
  it('Today records one dashboard event on the company, today:subtree, in the role it reads in', async () => {
    const before = (await readEventsOf(w.topExec.id)).length;
    const today = await loadToday(t.app, w.topExec.actor, { companyId: w.holding }, later(31 * DAY));
    expect(today.overdue.topics.length + (today.waiting?.length ?? 0)).toBeGreaterThan(2);
    expect((await readEventsOf(w.topExec.id)).slice(before)).toEqual([
      {
        subject_type: 'dashboard',
        subject_id: w.holding,
        scope: 'today:subtree',
        company_id: w.holding,
        actor_role: 'top_executive',
      },
    ]);
    const office = (await readEventsOf(w.officeA.id)).length;
    await loadToday(t.app, w.officeA.actor, { companyId: w.coA });
    expect((await readEventsOf(w.officeA.id)).slice(office)).toEqual([
      expect.objectContaining({
        subject_type: 'dashboard',
        actor_role: 'protocol_office',
        company_id: w.coA,
      }),
    ]);
  });

  it('the registry records one list event per page, whatever the filter or the page holds', async () => {
    const before = (await readEventsOf(w.officeA.id)).length;
    await listRegistry(t.app, w.officeA.actor, { companyId: w.coA });
    await listRegistry(t.app, w.officeA.actor, { companyId: w.coA, bands: ['flying'] });
    const events = (await readEventsOf(w.officeA.id)).slice(before);
    expect(events).toEqual([
      {
        subject_type: 'registry',
        subject_id: w.coA,
        scope: 'list:subtree',
        company_id: w.coA,
        actor_role: 'protocol_office',
      },
      expect.objectContaining({ subject_type: 'registry', scope: 'list:subtree' }),
    ]);
  });

  it('returns nothing when the read event cannot be written', async () => {
    const top = (await readEventsOf(w.topExec.id)).length;
    const office = (await readEventsOf(w.officeA.id)).length;
    await failReadEvents();
    await expect(loadToday(t.app, w.topExec.actor, { companyId: w.holding })).rejects.toThrow(
      'read event refused',
    );
    await expect(listRegistry(t.app, w.officeA.actor, { companyId: w.coA })).rejects.toThrow(
      'read event refused',
    );
    expect(await readEventsOf(w.topExec.id)).toHaveLength(top);
    expect(await readEventsOf(w.officeA.id)).toHaveLength(office);
  });
});

describe('the registry', () => {
  const ids = (rows: { topicId: string }[]) => rows.map((r) => r.topicId).sort();
  const of = (...names: string[]) => names.map((n) => T[n]?.topicId as string).sort();
  const A_TOPICS = ['scored', 'withCurator', 'returned', 'rejected', 'escalated', 'taken', 'levelTwo'];

  it('lists the company’s topics up to the actor’s level, newest first, without the author', async () => {
    const page = await listRegistry(t.app, w.officeA.actor, { companyId: w.coA });
    expect(page).toMatchObject({ companyId: w.coA, total: 7, page: 1, pageSize: 50, pageCount: 1 });
    expect(ids(page.rows)).toEqual(of(...A_TOPICS));
    const times = page.rows.map((r) => r.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(page.rows[0]).toMatchObject({
      band: null,
      assessmentMode: 'not_ai_assessed',
      title: SAMPLE_CARD.title,
    });
    for (const row of page.rows) expect(Object.keys(row)).not.toContain('authorId');
    expect(page.rows.find((r) => r.topicId === T.escalated?.topicId)).toMatchObject({
      escalated: true,
      stage: 'with_curator',
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    // Level 1 leaves out the level-2 topic; the holding's auditor sees every company.
    expect((await listRegistry(t.app, topExecA.actor, { companyId: w.coA })).total).toBe(6);
    expect((await listRegistry(t.app, w.auditor.actor, { companyId: w.holding })).total).toBe(9);
  });

  it('filters by stage, state, company, line, curator, date, assessment mode and band', async () => {
    const q = (extra: Record<string, unknown>) =>
      listRegistry(t.app, w.officeA.actor, { companyId: w.coA, ...extra }).then((p) => ids(p.rows));
    expect(await q({ states: ['returned'] })).toEqual(of('returned'));
    expect(await q({ stages: ['with_curator'] })).toEqual(
      of('withCurator', 'returned', 'rejected', 'escalated'),
    );
    expect(await q({ stages: ['department_review'], states: ['active'] })).toEqual(of('taken'));
    expect(await q({ businessLineIds: [w.lineA] })).toEqual(
      of('withCurator', 'returned', 'rejected', 'escalated', 'taken'),
    );
    expect(await q({ curatorIds: [w.curatorA.id] })).toHaveLength(5);
    expect(await q({ curatorIds: [w.curatorB.id] })).toEqual([]);
    expect(await q({ companyIds: [w.coB] })).toEqual([]);
    expect(await q({ assessmentModes: ['not_ai_assessed'] })).toHaveLength(7);
    expect(await q({ assessmentModes: ['pending'] })).toEqual([]);
    const tz = 'Asia/Almaty';
    expect(
      await q({
        createdFrom: localDateIn(new Date(Date.now() - 2 * DAY), tz),
        createdTo: localDateIn(new Date(Date.now() + DAY), tz),
      }),
    ).toHaveLength(7);
    expect(await q({ createdFrom: '2019-01-01', createdTo: '2020-01-01' })).toEqual([]);
    // No topic has a band before slice 1.7.
    expect(await q({ bands: ['flying', 'not_ours'] })).toEqual([]);
    const holding = await listRegistry(t.app, w.officeH.actor, {
      companyId: w.holding,
      assessmentModes: ['pending'],
    });
    expect(ids(holding.rows)).toEqual(of('fresh'));
  });

  it('pages with a stated maximum', async () => {
    const all = await listRegistry(t.app, w.officeA.actor, { companyId: w.coA });
    const second = await listRegistry(t.app, w.officeA.actor, { companyId: w.coA, page: 2, pageSize: 2 });
    expect(second).toMatchObject({ total: 7, page: 2, pageSize: 2, pageCount: 4 });
    expect(second.rows.map((r) => r.topicId)).toEqual(all.rows.slice(2, 4).map((r) => r.topicId));
    const last = await listRegistry(t.app, w.officeA.actor, { companyId: w.coA, page: 4, pageSize: 2 });
    expect(last.rows).toHaveLength(1);
    for (const bad of [
      { pageSize: 51 },
      { page: 0 },
      { stages: ['not_a_stage'] },
      { states: ['closed'] },
      { createdFrom: '2026-02-30' },
      { createdFrom: '2026-12-02', createdTo: '2026-12-01' },
      { bands: ['excellent'] },
      { surprise: true },
    ]) {
      await expect(
        listRegistry(t.app, w.officeA.actor, { companyId: w.coA, ...bad } as never),
        JSON.stringify(bad),
      ).rejects.toMatchObject({ code: 'errors.validation' });
    }
  });

  it('is refused to roles without registry.read and to staff without a second factor', async () => {
    await expect(listRegistry(t.app, w.curatorA.actor, { companyId: w.coA })).rejects.toMatchObject({
      code: 'errors.forbidden',
      action: 'registry.read',
    });
    await expect(listRegistry(t.app, w.officeA.actor, { companyId: w.holding })).rejects.toMatchObject({
      code: 'errors.forbidden',
    });
    await expect(listRegistry(t.app, officeNo2fa.actor, { companyId: w.coA })).rejects.toMatchObject({
      code: 'errors.auth.two_factor_required',
    });
  });
});

describe('meeting marks', () => {
  const todayLocal = () => localDateIn(new Date(), 'Asia/Almaty');
  const marks = async (owner: Db) => {
    const { rows } = await sql<{ n: number }>`select count(*)::int as n from tema.meeting_marks`.execute(
      owner,
    );
    return rows[0]?.n ?? 0;
  };

  it('the curator marks a meeting: the audit entry is in the same transaction', async () => {
    const topic = T.withCurator as ScoredTopic;
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.meeting_marked',
      rows: marks,
      act: () =>
        markMeeting(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          heldOn: todayLocal(),
        }),
    });
    expect(result).toMatchObject({
      topicId: topic.topicId,
      topicRevision: 3,
      heldOn: todayLocal(),
      role: 'curator',
    });
    const entry = await t.owner
      .selectFrom('audit.entries')
      .select(['action', 'subject_type', 'subject_id', 'company_id', 'actor_id', 'actor_role', 'after'])
      .where('action', '=', 'topic.meeting_marked')
      .orderBy('id', 'desc')
      .executeTakeFirstOrThrow();
    expect(entry).toMatchObject({
      subject_type: 'topic',
      subject_id: topic.topicId,
      company_id: w.coA,
      actor_id: w.curatorA.id,
      actor_role: 'curator',
      after: { mark_id: result.markId, held_on: todayLocal(), topic_revision: 3, topic_id: topic.topicId },
    });
    // The topic does not move.
    const row = await t.owner
      .selectFrom('tema.topics')
      .select(['revision', 'state'])
      .where('id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ revision: 3, state: 'active' });
  });

  it('staff read the mark with the role that made it, never the person; the author does not read it', async () => {
    const view = await getStaffTopic(t.app, w.curatorA.actor, T.withCurator?.topicId as string);
    expect(view.meetings).toHaveLength(1);
    expect(view.meetings[0]).toMatchObject({ role: 'curator', topicRevision: 3, heldOn: todayLocal() });
    expect(Object.keys(view.meetings[0] ?? {}).sort()).toEqual([
      'heldOn',
      'markId',
      'markedAt',
      'role',
      'topicRevision',
    ]);
    expect(
      await refusal(
        withActor(t.app, { userId: w.curatorA.id }, (tx) =>
          sql`select marked_by from tema.meeting_marks`.execute(tx),
        ),
      ),
    ).toBe('42501');
    const authorSees = await withActor(t.app, { userId: w.authorA.id }, (tx) =>
      tx.selectFrom('tema.meeting_marks').select('id').execute(),
    );
    expect(authorSees).toEqual([]);
    expect(await refusal(sql`select id from tema.meeting_marks`.execute(t.worker))).toBe('42501');
  });

  it('a mark is activity: the "no update" clock starts again from it', async () => {
    const { rows } = await withActor(t.app, { userId: w.topExec.id }, (tx) =>
      sql<{ last_activity_at: Date }>`select last_activity_at from tema.dashboard_overdue(${w.holding}::uuid)
                                     where topic_id = ${T.withCurator?.topicId}::uuid`.execute(tx),
    );
    const mark = await t.owner
      .selectFrom('tema.meeting_marks')
      .select('created_at')
      .where('topic_id', '=', T.withCurator?.topicId as string)
      .executeTakeFirstOrThrow();
    expect(rows[0]?.last_activity_at).toEqual(mark.created_at);
  });

  it('the top executive marks a meeting on any topic up to its level; other roles cannot', async () => {
    const done = await markMeeting(t.app, w.topExec.actor, {
      topicId: T.scored?.topicId as string,
      expectedRevision: 2,
      heldOn: todayLocal(),
    });
    expect(done.role).toBe('top_executive');
    await expect(
      markMeeting(t.app, w.officeA.actor, {
        topicId: T.scored?.topicId as string,
        expectedRevision: 2,
        heldOn: todayLocal(),
      }),
    ).rejects.toMatchObject({ code: 'errors.forbidden', action: 'topic.mark_meeting' });
    await expect(
      markMeeting(t.app, topExecA.actor, {
        topicId: T.levelTwo?.topicId as string,
        expectedRevision: 2,
        heldOn: todayLocal(),
      }),
    ).rejects.toMatchObject({ code: 'errors.not_found' });
    await expect(
      markMeeting(t.app, w.curatorB.actor, {
        topicId: T.withCurator?.topicId as string,
        expectedRevision: 3,
        heldOn: todayLocal(),
      }),
    ).rejects.toMatchObject({ code: 'errors.not_found' });
  });

  it('refuses a stale revision, a date after today or before registration, and a malformed input', async () => {
    const topicId = T.withCurator?.topicId as string;
    await expect(
      markMeeting(t.app, w.curatorA.actor, { topicId, expectedRevision: 2, heldOn: todayLocal() }),
    ).rejects.toMatchObject({ code: 'errors.conflict.stale_revision' });
    const tomorrow = localDateIn(new Date(Date.now() + DAY), 'Asia/Almaty');
    for (const heldOn of [tomorrow, '2020-01-01']) {
      await expect(
        markMeeting(t.app, w.curatorA.actor, { topicId, expectedRevision: 3, heldOn }),
      ).rejects.toMatchObject({
        code: 'errors.meeting.held_on_out_of_range',
      });
    }
    for (const heldOn of ['2026-02-30', '14.12.2026', '']) {
      await expect(
        markMeeting(t.app, w.curatorA.actor, { topicId, expectedRevision: 3, heldOn }),
      ).rejects.toMatchObject({
        code: 'errors.validation',
      });
    }
  });

  describe('database guards', () => {
    const insert = (who: Person, values: Record<string, unknown>) =>
      withActor(t.app, { userId: who.id }, (tx) =>
        tx
          .insertInto('tema.meeting_marks')
          .values({
            topic_id: T.withCurator?.topicId as string,
            topic_revision: 3,
            held_on: todayLocal(),
            marked_by: who.id,
            actor_role: 'curator',
            ...values,
          } as never)
          .execute(),
      );

    it('TM001: in someone else’s name; TM002: another revision; TM003: no grant; TM004: a date out of range', async () => {
      expect(await refusal(insert(w.curatorA, { marked_by: w.curatorA2.id }))).toBe('TM001');
      expect(await refusal(insert(w.curatorA, { topic_revision: 2 }))).toBe('TM002');
      expect(await refusal(insert(w.officeA, {}))).toBe('TM003');
      expect(await refusal(insert(w.curatorA, { actor_role: 'top_executive' }))).toBe('TM003');
      expect(
        await refusal(
          insert(w.curatorA, { held_on: localDateIn(new Date(Date.now() + 2 * DAY), 'Asia/Almaty') }),
        ),
      ).toBe('TM004');
      expect(await refusal(insert(w.curatorA, { held_on: '2020-01-01' }))).toBe('TM004');
      expect(await refusal(insert(w.curatorA, { topic_id: '00000000-0000-7000-8000-0000000000ff' }))).toBe(
        '23503',
      );
      expect(
        await refusal(
          sql`insert into tema.meeting_marks (topic_id, topic_revision, held_on, marked_by, actor_role)
        values (${T.withCurator?.topicId}::uuid, 3, current_date, ${w.curatorA.id}::uuid, 'curator')`.execute(
            t.app,
          ),
        ),
      ).toBe('TM001');
    });

    it('TJ001: a mark without its audit entry does not commit', async () => {
      const before = await marks(t.owner);
      expect(await refusal(insert(w.curatorA, {}))).toBe('TJ001');
      expect(await marks(t.owner)).toBe(before);
    });

    it('is insert-only', async () => {
      expect(
        await refusal(sql`update tema.meeting_marks set held_on = held_on`.execute(t.owner)),
      ).toBeDefined();
      expect(await refusal(sql`delete from tema.meeting_marks`.execute(t.owner))).toBeDefined();
      expect(await refusal(sql`truncate tema.meeting_marks`.execute(t.owner))).toBeDefined();
    });
  });
});

describe('the definer functions', () => {
  it('refuse without an actor and out of the actor’s scope (TL004), and are not callable by PUBLIC', async () => {
    expect(await refusal(sql`select * from tema.dashboard_funnel(${w.holding}::uuid)`.execute(t.app))).toBe(
      'TL004',
    );
    expect(await refusal(sql`select * from tema.dashboard_queue()`.execute(t.app))).toBe('TL004');
    expect(await refusal(sql`select * from tema.dashboard_overdue(${w.coA}::uuid)`.execute(t.app))).toBe(
      'TL004',
    );
    expect(
      await refusal(
        withActor(t.app, { userId: topExecA.id }, (tx) =>
          sql`select * from tema.dashboard_funnel(${w.holding}::uuid)`.execute(tx),
        ),
      ),
    ).toBe('TL004');
    expect(
      await refusal(
        withActor(t.app, { userId: w.curatorA.id }, (tx) =>
          sql`select * from tema.dashboard_overdue(${w.coA}::uuid)`.execute(tx),
        ),
      ),
    ).toBe('TL004');
    // A curator has no top-executive escalations: the queue is empty, not an error.
    const { rows } = await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      sql`select * from tema.dashboard_queue()`.execute(tx),
    );
    expect(rows).toEqual([]);
    expect(
      await refusal(
        withActor(t.app, { userId: w.topExec.id }, (tx) =>
          sql`select * from tema.dashboard_scope(${w.holding}::uuid, array['top_executive'])`.execute(tx),
        ),
      ),
    ).toBe('42501');
    expect(
      await refusal(sql`select * from tema.dashboard_funnel(${w.holding}::uuid)`.execute(t.worker)),
    ).toBe('42501');
  });

  it('return codes, counts, IDs and times only: no text column', async () => {
    const { rows } = await sql<{ fn: string; name: string; type: string }>`
      select p.proname as fn, a.name, format_type(a.type, null) as type
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        cross join lateral unnest(p.proargnames, p.proallargtypes::oid[], p.proargmodes::text[]) as a(name, type, mode)
       where n.nspname = 'tema' and p.proname like 'dashboard\\_%' and a.mode = 't'
         and format_type(a.type, null) = 'text'`.execute(t.owner);
    // Text columns are codes: stage codes, states, assessment modes, SLA units, the public topic ID.
    expect(rows.map((r) => `${r.fn}.${r.name}`).sort()).toEqual(
      [
        'dashboard_funnel.stage_code',
        'dashboard_overdue.assessment_mode',
        'dashboard_overdue.public_id',
        'dashboard_overdue.sla_unit',
        'dashboard_overdue.stage_code',
        'dashboard_overdue.state',
        'dashboard_queue.stage_code',
      ].sort(),
    );
  });
});

describe('EXPLAIN at seed scale', () => {
  it('the funnel’s scan of tema.topics can use topics_company_idx (company_id, stage_id, state)', async () => {
    const url = new URL(testUrls().admin);
    url.pathname = `/${t.name}`;
    const client = new pg.Client({ connectionString: url.toString() });
    client.on('error', () => undefined);
    const plans: string[] = [];
    client.on('notice', (msg) => plans.push(String(msg.message)));
    await client.connect();
    try {
      // auto_explain logs the plans of the statements inside the definer function. The fixture holds a
      // handful of topics, where a sequential scan is cheaper and rightly chosen; with sequential scans
      // priced out the planner must still find an index path for the topic predicates.
      await client.query(`LOAD 'auto_explain'`);
      await client.query('SET auto_explain.log_min_duration = 0');
      await client.query('SET auto_explain.log_nested_statements = on');
      await client.query('SET client_min_messages = log');
      await client.query('SET enable_seqscan = off');
      await client.query('SET ROLE tema_app');
      await client.query('BEGIN');
      await client.query(`SELECT set_config('tema.actor_id', $1, true)`, [w.topExec.id]);
      const funnel = await client.query('SELECT * FROM tema.dashboard_funnel($1::uuid)', [w.holding]);
      expect(funnel.rowCount).toBeGreaterThan(0);
      await client.query('SELECT * FROM tema.dashboard_overdue($1::uuid)', [w.holding]);
      await client.query('COMMIT');
    } finally {
      await client.end();
    }
    const topicScans = plans.flatMap((p) => p.split('\n')).filter((line) => / on topics t\b/.test(line));
    expect(topicScans.length).toBeGreaterThan(0);
    for (const line of topicScans) expect(line).toMatch(/topics_company_idx/);
  });
});
