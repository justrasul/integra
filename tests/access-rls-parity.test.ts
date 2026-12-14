import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { can, type Resource, type RoleAction } from '../src/modules/access';
import { sql, withActor } from '../src/platform/db';
import { scopeOf } from './config-fixtures';
import {
  addLine,
  decide,
  type FunnelWorld,
  funnelWorld,
  route,
  scoredTopic,
  staff,
  visibleTopics,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { addAuthor, type Person, SAMPLE_CARD } from './topic-fixtures';

// Policy and row-level security agree on the topic actions of slice 1.4 (docs/plans/stage-1.md §C.1
// "access-rls-parity", §C.2, §B.4; src/modules/access/policy.ts RELATIONS and
// tema.actor_topic_grants / tema.topic_rights / topics_app_read in 20261214231100_decisions.sql; DB,
// runs here). For a grid of people (every staff role at several companies, lines, departments and
// levels, without a second factor, authors) and topics (unrouted, routed with and without line and
// department, assigned, C2, escalated, returned, rejected, in a subsidiary, of the holding), with the
// resource attributes the domain derives from the topic row:
//   - for each role the person holds, can(action) equals the SQL grant of that role, with the same
//     reach (company when the membership is in the topic's company, subtree above it, own for the author);
//   - the topic is visible through row-level security exactly when can(topic.read) holds.
// All people, companies and texts are fictional.

const SLICE_ACTIONS = [
  'topic.read',
  'attachment.read',
  'topic.read_author_identity',
  'topic.read_parties_for_conflict',
  'topic.read_log',
  'topic.route',
  'topic.write_canonical',
  'topic.declare_conflict',
  'topic.decide',
  'topic.escalate',
  'topic.resubmit',
  'topic.mark_meeting',
] as const satisfies readonly RoleAction[];

let t: TestDatabase;
let w: FunnelWorld;
let people: Record<string, Person> = {};
let topics: Record<string, string> = {};

interface TopicFacts {
  id: string;
  company_id: string;
  author_company_id: string;
  author_id: string;
  confidentiality: 1 | 2 | 3;
  business_line_id: string | null;
  department_id: string | null;
  curator_id: string | null;
  routed_at: Date | null;
  open_escalation_id: string | null;
  state: string;
}

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
  const lineA1 = await addLine(t, w.coA1, 'line-a1');
  const authorA2 = await addAuthor(t, 'author-a-c2', w.coA, { maxLevel: 2 });
  people = {
    officeH: w.officeH,
    officeLevel1: w.office,
    officeA: w.officeA,
    curatorA: w.curatorA,
    curatorA2: w.curatorA2,
    curatorB: w.curatorB,
    topExec: w.topExec,
    auditor: w.auditor,
    member: w.member,
    finance: w.finance,
    authorA: w.authorA,
    authorB: w.authorB,
    authorA2,
    curatorHolding: await staff(t, 'curator-holding', [{ role: 'curator', companyId: w.holding }]),
    curatorA1: await staff(t, 'curator-a1', [{ role: 'curator', companyId: w.coA1, line: lineA1 }]),
    memberNoDepartment: await staff(t, 'member-no-dept', [{ role: 'department_member', companyId: w.coA }]),
    memberA2: await staff(t, 'member-a2', [
      { role: 'department_member', companyId: w.coA, line: null, department: w.deptA2, level: 2 },
    ]),
    auditorA: await staff(t, 'auditor-a', [{ role: 'auditor', companyId: w.coA }]),
    topExecB: await staff(t, 'top-exec-b', [{ role: 'top_executive', companyId: w.coB }]),
    noSecondFactor: await staff(
      t,
      'office-no-2fa',
      [
        { role: 'protocol_office', companyId: w.holding, level: 3 },
        { role: 'curator', companyId: w.coA, level: 3 },
      ],
      { secondFactor: false },
    ),
    several: await staff(t, 'several-roles', [
      { role: 'curator', companyId: w.coA, line: w.lineA2 },
      { role: 'auditor', companyId: w.coB, level: 2 },
      { role: 'top_executive', companyId: w.coA },
    ]),
  };

  const ofA = (author = w.authorA, extra: { confidentiality?: 1 | 2 } = {}) =>
    scoredTopic(t, author, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
      ...extra,
    });

  const unrouted = await ofA();
  const routedLineDept = await ofA();
  await route(t.app, w.officeA, routedLineDept.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    departmentId: w.deptA,
    curatorId: w.curatorA.id,
  });
  const routedOtherLine = await ofA();
  await route(t.app, w.officeA, routedOtherLine.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA2,
    departmentId: w.deptA2,
  });
  const routedNoLine = await ofA();
  await route(t.app, w.officeA, routedNoLine.topicId, { revision: 2, companyId: w.coA });
  const levelTwo = await ofA(authorA2, { confidentiality: 2 });
  await route(t.app, w.officeA, levelTwo.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  const escalated = await scoredTopic(t, w.authorB, {
    companyId: w.coB,
    proposedCompanyId: w.coB,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
  });
  await route(t.app, w.officeH, escalated.topicId, {
    revision: 2,
    companyId: w.coB,
    lineId: w.lineB,
    curatorId: w.curatorB.id,
  });
  await decide(t.app, w.curatorB, escalated.topicId, { revision: 3, kind: 'escalate' });
  const returned = await ofA();
  await route(t.app, w.officeA, returned.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  await decide(t.app, w.curatorA, returned.topicId, {
    revision: 3,
    kind: 'rework',
    comment: 'Add the volumes.',
  });
  const rejected = await ofA();
  await route(t.app, w.officeA, rejected.topicId, { revision: 2, companyId: w.coA, lineId: w.lineA });
  await decide(t.app, w.curatorA, rejected.topicId, {
    revision: 3,
    kind: 'reject',
    reasonId: w.reasons.holding,
    comment: 'Outside the strategy.',
  });
  const subsidiary = await scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coA1,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA1 },
  });
  await route(t.app, w.officeA, subsidiary.topicId, { revision: 2, companyId: w.coA1, lineId: lineA1 });
  const ofHolding = await scoredTopic(t, w.authorB, { companyId: w.coB });
  for (const [label, p] of Object.entries(people)) people[label] = await fresh(p);
  topics = {
    unrouted: unrouted.topicId,
    routedLineDept: routedLineDept.topicId,
    routedOtherLine: routedOtherLine.topicId,
    routedNoLine: routedNoLine.topicId,
    levelTwo: levelTwo.topicId,
    escalated: escalated.topicId,
    returned: returned.topicId,
    rejected: rejected.topicId,
    subsidiary: subsidiary.topicId,
    ofHolding: ofHolding.topicId,
  };
});
afterAll(async () => {
  await t?.close();
});

/**
 * The person's actor with the company scope as it is now: the base fixture's protocol office was built
 * before company A1 existed, and the application loads the actor per request.
 */
async function fresh(p: Person): Promise<Person> {
  const roles = await Promise.all(
    p.actor.roles.map(async (r) => ({ ...r, scopeCompanyIds: await scopeOf(t, r.companyId) })),
  );
  return {
    ...p,
    actor: { ...p.actor, roles, companyIds: [...new Set(roles.flatMap((r) => r.scopeCompanyIds))] },
  };
}

async function facts(topicId: string): Promise<TopicFacts> {
  const { rows } = await sql<TopicFacts>`
    select id, company_id, author_company_id, author_id, confidentiality, business_line_id, department_id,
           curator_id, routed_at, open_escalation_id, state
      from tema.topics where id = ${topicId}::uuid`.execute(t.owner);
  const row = rows[0];
  if (!row) throw new Error(`no topic ${topicId}`);
  return row;
}

/** The resource as the domain derives it from the topic row (part A2 builds it the same way). */
function resourceOf(f: TopicFacts, companyId: string): Resource {
  return {
    companyId,
    ownerId: f.author_id,
    confidentiality: f.confidentiality,
    curatorId: f.curator_id,
    businessLineId: f.business_line_id,
    departmentId: f.department_id,
    routed: f.routed_at !== null,
    escalated: f.open_escalation_id !== null,
    state: f.state,
  };
}

/** action|role|reach for every role the person holds, by the policy. */
function policyRights(p: Person, f: TopicFacts): string[] {
  const out = new Set<string>();
  for (const role of p.actor.roles) {
    const single = { ...p.actor, roles: [role] };
    for (const action of SLICE_ACTIONS) {
      if (role.role === 'author') {
        // The author reads and acts on their own topic in the submission company (src/modules/pipeline/read.ts).
        if (can(single, action, resourceOf(f, f.author_company_id))) out.add(`${action}|author|own`);
      } else if (can(single, action, resourceOf(f, f.company_id))) {
        out.add(`${action}|${role.role}|${role.companyId === f.company_id ? 'company' : 'subtree'}`);
      }
    }
  }
  return [...out].sort();
}

async function sqlRights(p: Person, topicId: string): Promise<string[]> {
  const { rows } = await withActor(t.app, { userId: p.id }, (tx) =>
    sql<{ action: string; role_code: string; reach: string }>`
      select action, role_code, reach from tema.topic_rights(${topicId}::uuid)`.execute(tx),
  );
  return [...new Set(rows.map((r) => `${r.action}|${r.role_code}|${r.reach}`))].sort();
}

describe('access-rls-parity (slice 1.4)', () => {
  it('policy.ts and the SQL grants agree for every person, topic, role and action', async () => {
    let compared = 0;
    let granted = 0;
    for (const [topicLabel, topicId] of Object.entries(topics)) {
      const f = await facts(topicId);
      for (const [label, p] of Object.entries(people)) {
        const expected = policyRights(p, f);
        expect(await sqlRights(p, topicId), `${label} on ${topicLabel}`).toEqual(expected);
        compared += 1;
        granted += expected.length;
      }
    }
    // The grid is not vacuous.
    expect(compared).toBe(Object.keys(topics).length * Object.keys(people).length);
    expect(granted).toBeGreaterThan(100);
  });

  it('row-level security shows a topic exactly when the policy allows topic.read', async () => {
    for (const [label, p] of Object.entries(people)) {
      const visible = new Set(await visibleTopics(t.app, p));
      for (const [topicLabel, topicId] of Object.entries(topics)) {
        const f = await facts(topicId);
        const readable = policyRights(p, f).some((r) => r.startsWith('topic.read|'));
        expect(visible.has(topicId), `${label} on ${topicLabel}`).toBe(readable);
      }
    }
  });

  it('the child tables of a topic widen with it, and no further (§B.4)', async () => {
    for (const [label, p] of Object.entries(people)) {
      const visible = new Set(await visibleTopics(t.app, p));
      for (const [topicLabel, topicId] of Object.entries(topics)) {
        const f = await facts(topicId);
        const seen = await withActor(t.app, { userId: p.id }, async (tx) => ({
          versions: (
            await tx
              .selectFrom('tema.topic_card_versions')
              .select('id')
              .where('topic_id', '=', topicId)
              .execute()
          ).length,
          transitions: await tx
            .selectFrom('tema.stage_transitions')
            .select('actor_role')
            .where('topic_id', '=', topicId)
            .execute(),
          segments: (
            await sql<{ n: number }>`select count(*)::int as n from tema.content_segments s
                                       join tema.topics x on x.submission_id = s.submission_id
                                      where x.id = ${topicId}::uuid`.execute(tx)
          ).rows[0]?.n,
        }));
        const where = `${label} on ${topicLabel}`;
        expect(seen.versions > 0, where).toBe(visible.has(topicId));
        expect((seen.segments ?? 0) > 0, where).toBe(visible.has(topicId));
        if (!visible.has(topicId)) expect(seen.transitions, where).toEqual([]);
        else if (f.author_id === p.id)
          expect(new Set(seen.transitions.map((r) => r.actor_role)), where).toEqual(
            new Set(['author', 'system']),
          );
        else expect(seen.transitions.length, where).toBeGreaterThan(0);
      }
    }
  });

  it('covers the cases that matter', async () => {
    const has = async (who: string, topic: string, right: string) =>
      policyRights(people[who] as Person, await facts(topics[topic] as string)).includes(right);
    expect(await has('curatorA', 'unrouted', 'topic.read|curator|company')).toBe(false);
    expect(await has('curatorA', 'routedLineDept', 'topic.decide|curator|company')).toBe(true);
    expect(await has('curatorA', 'routedOtherLine', 'topic.read|curator|company')).toBe(false);
    expect(await has('curatorHolding', 'routedOtherLine', 'topic.decide|curator|subtree')).toBe(true);
    expect(await has('member', 'routedLineDept', 'topic.read|department_member|company')).toBe(true);
    expect(await has('member', 'routedLineDept', 'topic.decide|department_member|company')).toBe(false);
    expect(await has('officeLevel1', 'levelTwo', 'topic.read|protocol_office|subtree')).toBe(false);
    expect(await has('topExec', 'escalated', 'topic.decide|top_executive|subtree')).toBe(true);
    expect(await has('topExec', 'routedLineDept', 'topic.decide|top_executive|subtree')).toBe(false);
    expect(await has('authorA', 'returned', 'topic.resubmit|author|own')).toBe(true);
    expect(await has('authorA', 'rejected', 'topic.resubmit|author|own')).toBe(false);
    expect(await has('curatorA1', 'subsidiary', 'topic.decide|curator|company')).toBe(true);
    expect(await has('officeA', 'subsidiary', 'topic.route|protocol_office|subtree')).toBe(true);
    expect(await has('noSecondFactor', 'unrouted', 'topic.read|protocol_office|subtree')).toBe(false);
  });
});
