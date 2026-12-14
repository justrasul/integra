import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/modules/access/policy';
import { getTopicLogExtract } from '../src/modules/audit';
import { getSubmissionSources, getTopicSources } from '../src/modules/intake';
import {
  type AssessmentSeen,
  decideTopic,
  escalateTopic,
  getConflictParties,
  getStaffTopic,
  getTopicAuthorIdentity,
  listDecisionQueue,
} from '../src/modules/pipeline';
import { confirmRouting } from '../src/modules/routing';
import { sql } from '../src/platform/db';
import { type FunnelWorld, funnelWorld, scoredTopic } from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { openSubmission, SAMPLE_CARD } from './topic-fixtures';

// Read-lane conventions for the loaders of slice 1.4 (docs/plans/stage-1.md §F.0.2, slice 1.4 "Audit
// conventions"; tests/read-events.test.ts holds the earlier slices'): each loader records exactly one
// read event with its subject and scope, in the transaction of the read and before the content returns;
// when the event cannot be written, the loader returns nothing.
//   - topic.viewed, view card: the staff topic view (getStaffTopic);
//   - topic.author_viewed: the author-identity view (getTopicAuthorIdentity);
//   - topic.parties_viewed: the parties at the conflict step (getConflictParties; the event is written
//     by tema.conflict_parties itself);
//   - audit.log_viewed: the topic's log extract (getTopicLogExtract; written by audit.topic_extract);
//   - submission.sources_viewed: the sources on the card review before confirmation
//     (getSubmissionSources).
//   - topic.sources_viewed for staff: the segment viewer now serves every staff reader of the topic
//     (getTopicSources through topicReadAccess and tema.topic_visible_to_actor).
//   - decision.queue_viewed: the decision queue (listDecisionQueue, part B), one list event per decider
//     membership's company.
// DB; runs here. All people, companies and texts are fictional.

let t: TestDatabase;
let w: FunnelWorld;
let topicId = '';

const NOT_AI: AssessmentSeen = { mode: 'not_ai_assessed', scoreId: null, band: null, flags: [] };

async function eventsOf(actorId: string) {
  return t.owner
    .selectFrom('audit.read_events')
    .select(['subject_type', 'subject_id', 'scope', 'company_id', 'actor_role'])
    .where('actor_id', '=', actorId)
    .orderBy('id')
    .execute();
}

/** Makes every insert into audit.read_events fail until afterEach drops the trigger. */
async function failReadEvents(): Promise<void> {
  await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
    begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
  await sql`create trigger zz_tests_fail_read before insert on audit.read_events
    for each row execute function audit.tests_fail_read()`.execute(t.owner);
}

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
  const topic = await scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
  });
  topicId = topic.topicId;
  await confirmRouting(t.app, w.officeA.actor, {
    topicId,
    expectedRevision: 2,
    companyId: w.coA,
    businessLineId: w.lineA,
    curatorId: w.curatorA.id,
  });
});
afterEach(async () => {
  await sql`drop trigger if exists zz_tests_fail_read on audit.read_events`.execute(t.owner);
  await sql`drop function if exists audit.tests_fail_read()`.execute(t.owner);
});
afterAll(async () => {
  await t?.close();
});

describe('topic.viewed (view card): the staff topic view', () => {
  it('records one card event on the topic’s company, by the reach of the reading role', async () => {
    const before = (await eventsOf(w.curatorA.id)).length;
    const view = await getStaffTopic(t.app, w.curatorA.actor, topicId);
    expect(view).toMatchObject({ topicId, stage: 'with_curator', decisionRoles: ['curator'] });
    expect((await eventsOf(w.curatorA.id)).slice(before)).toEqual([
      {
        subject_type: 'topic',
        subject_id: topicId,
        scope: 'card:company',
        company_id: w.coA,
        actor_role: 'curator',
      },
    ]);
    await getStaffTopic(t.app, w.officeH.actor, topicId);
    expect((await eventsOf(w.officeH.id)).at(-1)).toMatchObject({
      scope: 'card:subtree',
      actor_role: 'protocol_office',
    });
    // The author reads their own topic elsewhere; someone who cannot see it reads nothing.
    await expect(getStaffTopic(t.app, w.authorA.actor, topicId)).rejects.toMatchObject({
      code: 'errors.not_found',
    });
    await expect(getStaffTopic(t.app, w.curatorB.actor, topicId)).rejects.toMatchObject({
      code: 'errors.not_found',
    });
  });

  it('returns nothing when the read event cannot be written', async () => {
    const before = (await eventsOf(w.curatorA.id)).length;
    await failReadEvents();
    await expect(getStaffTopic(t.app, w.curatorA.actor, topicId)).rejects.toThrow('read event refused');
    expect(await eventsOf(w.curatorA.id)).toHaveLength(before);
  });
});

describe('topic.author_viewed: who wrote the topic', () => {
  it('records one author_identity event for the protocol office and the auditor, refuses the curator', async () => {
    const identity = await getTopicAuthorIdentity(t.app, w.officeA.actor, topicId);
    expect(identity).toMatchObject({
      topicId,
      userId: w.authorA.id,
      displayName: 'author-a',
      companyId: w.coA,
    });
    expect((await eventsOf(w.officeA.id)).at(-1)).toEqual({
      subject_type: 'topic',
      subject_id: topicId,
      scope: 'author_identity:company',
      company_id: w.coA,
      actor_role: 'protocol_office',
    });
    await getTopicAuthorIdentity(t.app, w.auditor.actor, topicId);
    expect((await eventsOf(w.auditor.id)).at(-1)).toMatchObject({
      scope: 'author_identity:subtree',
      actor_role: 'auditor',
    });
    const curatorEvents = (await eventsOf(w.curatorA.id)).length;
    await expect(getTopicAuthorIdentity(t.app, w.curatorA.actor, topicId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await eventsOf(w.curatorA.id)).toHaveLength(curatorEvents);
  });

  it('returns nothing when the read event cannot be written', async () => {
    await failReadEvents();
    await expect(getTopicAuthorIdentity(t.app, w.officeA.actor, topicId)).rejects.toThrow(
      'read event refused',
    );
  });
});

describe('topic.parties_viewed: the parties at the conflict step', () => {
  it('shows the decider the author with the company, one conflict_parties event', async () => {
    const before = (await eventsOf(w.curatorA.id)).length;
    const parties = await getConflictParties(t.app, w.curatorA.actor, topicId);
    expect(parties).toEqual([
      { party: 'author', userId: w.authorA.id, displayName: 'author-a', companyId: w.coA },
    ]);
    expect((await eventsOf(w.curatorA.id)).slice(before)).toEqual([
      {
        subject_type: 'topic',
        subject_id: topicId,
        scope: 'conflict_parties:company',
        company_id: w.coA,
        actor_role: 'curator',
      },
    ]);
    // Only a decider with a decision open: the office and the top executive (not escalated) are refused.
    await expect(getConflictParties(t.app, w.officeA.actor, topicId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getConflictParties(t.app, w.topExec.actor, topicId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getConflictParties(t.app, w.authorA.actor, topicId)).rejects.toMatchObject({
      code: 'errors.not_found',
    });
  });

  it('returns nothing when the read event cannot be written', async () => {
    await failReadEvents();
    await expect(getConflictParties(t.app, w.curatorA.actor, topicId)).rejects.toThrow('read event refused');
  });
});

describe('audit.log_viewed: the topic’s log extract', () => {
  it('records one log event per extract, for staff and for the author', async () => {
    const entries = await getTopicLogExtract(t.app, w.auditor.actor, topicId);
    expect(entries.map((e) => e.action)).toEqual(expect.arrayContaining(['topic.routed']));
    expect(entries.length).toBeGreaterThan(0);
    expect((await eventsOf(w.auditor.id)).at(-1)).toEqual({
      subject_type: 'topic',
      subject_id: topicId,
      scope: 'log:subtree',
      company_id: w.coA,
      actor_role: 'auditor',
    });
    const own = await getTopicLogExtract(t.app, w.authorA.actor, topicId);
    expect(own.length).toBeGreaterThan(0);
    expect((await eventsOf(w.authorA.id)).at(-1)).toMatchObject({ scope: 'log:own', actor_role: 'author' });
    await expect(getTopicLogExtract(t.app, w.curatorB.actor, topicId)).rejects.toMatchObject({
      code: 'errors.not_found',
    });
    await expect(getTopicLogExtract(t.app, w.auditor.actor, 'not-a-topic')).rejects.toMatchObject({
      code: 'errors.not_found',
    });
  });

  it('returns nothing when the read event cannot be written', async () => {
    await failReadEvents();
    await expect(getTopicLogExtract(t.app, w.auditor.actor, topicId)).rejects.toThrow('read event refused');
  });
});

describe('submission.sources_viewed: the sources on the card review', () => {
  it('records one card_review event on the submission, for its author only', async () => {
    const open = await openSubmission(t, w.authorA, { companyId: w.coA });
    const sources = await getSubmissionSources(t.app, w.authorA.actor, open.submissionId);
    expect(sources.segments.map((s) => s.segmentId)).toEqual([open.segmentId]);
    expect((await eventsOf(w.authorA.id)).at(-1)).toEqual({
      subject_type: 'submission',
      subject_id: open.submissionId,
      scope: 'card_review:own',
      company_id: w.coA,
      actor_role: 'author',
    });
    await expect(getSubmissionSources(t.app, w.authorB.actor, open.submissionId)).rejects.toMatchObject({
      code: 'errors.not_found',
    });
  });

  it('returns nothing when the read event cannot be written', async () => {
    const open = await openSubmission(t, w.authorA, { companyId: w.coA });
    await failReadEvents();
    await expect(getSubmissionSources(t.app, w.authorA.actor, open.submissionId)).rejects.toThrow(
      'read event refused',
    );
  });
});

describe('topic.sources_viewed: the segment viewer for every staff reader', () => {
  it('lets the assigned curator and the top executive open the sources, one segments event each', async () => {
    const topic = await t.owner
      .selectFrom('tema.topics')
      .select('submission_id')
      .where('id', '=', topicId)
      .executeTakeFirstOrThrow();
    for (const [who, scope] of [
      [w.curatorA, 'segments:company'],
      [w.topExec, 'segments:subtree'],
    ] as const) {
      const sources = await getTopicSources(t.app, who.actor, topicId);
      expect(sources.segments.length).toBeGreaterThan(0);
      expect((await eventsOf(who.id)).at(-1)).toMatchObject({
        subject_type: 'submission',
        subject_id: topic.submission_id,
        scope,
      });
    }
    await expect(getTopicSources(t.app, w.curatorB.actor, topicId)).rejects.toMatchObject({
      code: 'errors.not_found',
    });
  });
});

describe('decision.queue_viewed: the decision queue', () => {
  it('records one list event per decider company and returns only the topics a decision is open on', async () => {
    const before = (await eventsOf(w.curatorA.id)).length;
    const rows = await listDecisionQueue(t.app, w.curatorA.actor);
    expect(rows.map((r) => [r.topicId, r.roles])).toEqual([[topicId, ['curator']]]);
    expect((await eventsOf(w.curatorA.id)).slice(before)).toEqual([
      {
        subject_type: 'decision_queue',
        subject_id: w.coA,
        scope: 'list:subtree',
        company_id: w.coA,
        actor_role: 'curator',
      },
    ]);
    // Another company's curator and the top executive (nothing escalated) get an empty list, logged.
    expect(await listDecisionQueue(t.app, w.curatorB.actor)).toEqual([]);
    expect(await listDecisionQueue(t.app, w.topExec.actor)).toEqual([]);
    expect((await eventsOf(w.topExec.id)).at(-1)).toMatchObject({
      subject_type: 'decision_queue',
      scope: 'list:subtree',
      actor_role: 'top_executive',
    });
    // No decider role, no queue.
    await expect(listDecisionQueue(t.app, w.officeA.actor)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('puts an escalated topic first for the top executive and drops it from the curator’s list', async () => {
    const second = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
    });
    await confirmRouting(t.app, w.officeA.actor, {
      topicId: second.topicId,
      expectedRevision: 2,
      companyId: w.coA,
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    await escalateTopic(t.app, w.curatorA.actor, {
      topicId: second.topicId,
      expectedRevision: 3,
      declaration: { noConflict: true },
      assessmentSeen: NOT_AI,
    });
    const executive = await listDecisionQueue(t.app, w.topExec.actor);
    expect(executive.map((r) => [r.topicId, r.roles])).toEqual([[second.topicId, ['top_executive']]]);
    expect(executive[0]?.escalation).toMatchObject({ dueAt: null });
    const curator = await listDecisionQueue(t.app, w.curatorA.actor);
    expect(curator.map((r) => r.topicId)).toEqual([topicId]);
  });

  it('returns nothing when the read event cannot be written', async () => {
    const before = (await eventsOf(w.curatorA.id)).length;
    await failReadEvents();
    await expect(listDecisionQueue(t.app, w.curatorA.actor)).rejects.toThrow('read event refused');
    expect(await eventsOf(w.curatorA.id)).toHaveLength(before);
  });
});

describe('a decision does not record a read event', () => {
  it('the decision form’s writes are on the decision lane only', async () => {
    const before = (await eventsOf(w.curatorA.id)).length;
    await decideTopic(t.app, w.curatorA.actor, {
      topicId,
      expectedRevision: 3,
      kind: 'take',
      declaration: { noConflict: true },
      assessmentSeen: NOT_AI,
    });
    expect(await eventsOf(w.curatorA.id)).toHaveLength(before);
  });
});
