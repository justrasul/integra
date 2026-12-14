import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withActor } from '../src/platform/db';
import {
  decide,
  type FunnelWorld,
  funnelWorld,
  newAuthorDraft,
  route,
  type ScoredTopic,
  scoredTopic,
  topicRow,
  writeOwnedText,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { SAMPLE_CARD } from './topic-fixtures';

// The records that move a topic, checked in the database even when the topic functions are bypassed
// (docs/plans/stage-1.md slice 1.4; migrations 20261214231000_routing.sql and
// 20261214231100_decisions.sql; DB, runs here):
//   - a routing event is the actor's and shows on the topic row (TR009);
//   - a route transition has its routing event (TT028);
//   - the open escalation follows the last transition, checked at commit (TT026);
//   - a later card version comes with its resubmission, checked at commit (TT024);
//   - a decision comment is written by a person before its decision (TX010).
// The owner role stands in for a caller that skips the functions: it bypasses row-level security but
// not the ENABLE ALWAYS guards. All people, companies and texts are fictional.

let t: TestDatabase;
let w: FunnelWorld;

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterAll(async () => {
  await t?.close();
});

/** A scored topic of company A (revision 2). */
function topicOfA(): Promise<ScoredTopic> {
  return scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
  });
}

/** Routed to line A and curator A (revision 3, with_curator). */
async function routedOfA(): Promise<ScoredTopic> {
  const topic = await topicOfA();
  await route(t.app, w.officeA, topic.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  return { ...topic, revision: 3 };
}

describe('routing events', () => {
  it("are the actor's and show on the topic row (TR009)", async () => {
    const topic = await topicOfA();
    const event = (decidedBy: string, revision: number) => ({
      topic_id: topic.topicId,
      topic_revision: revision,
      company_id: w.coA,
      decided_by: decidedBy,
    });
    // Another person named as the decider.
    await expect(
      withActor(t.owner, { userId: w.officeA.id }, (tx) =>
        tx
          .insertInto('tema.routing_events')
          .values(event(w.officeH.id, 2) as never)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TR009' });
    // No actor at all.
    await expect(
      t.owner
        .insertInto('tema.routing_events')
        .values(event(w.officeA.id, 2) as never)
        .execute(),
    ).rejects.toMatchObject({ code: 'TR009' });
    // The actor, but the topic is not routed: the row does not show the event.
    await expect(
      withActor(t.owner, { userId: w.officeA.id }, (tx) =>
        tx
          .insertInto('tema.routing_events')
          .values(event(w.officeA.id, 2) as never)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TR009' });
  });
});

describe('transitions name what caused them', () => {
  it('a route transition without its routing event is refused (TT028)', async () => {
    const topic = await topicOfA();
    await expect(
      withActor(t.owner, { userId: w.officeA.id }, async (tx) => {
        await sql`update tema.topics
                     set company_id = ${w.coA}::uuid, routed_at = now(), revision = 3,
                         stage_id = (select id from tema.stages where code = 'with_curator' and system)
                   where id = ${topic.topicId}::uuid`.execute(tx);
        await sql`insert into tema.stage_transitions (topic_id, revision, action, actor_id, actor_role)
                  values (${topic.topicId}::uuid, 3, 'route', ${w.officeA.id}::uuid, 'protocol_office')`.execute(
          tx,
        );
      }),
    ).rejects.toMatchObject({ code: 'TT028' });
    expect(await topicRow(t, topic.topicId)).toMatchObject({ revision: 2, stage: 'scored', routed_at: null });
  });

  it('the open escalation follows the last transition, checked at commit (TT026)', async () => {
    const topic = await routedOfA();
    const escalated = await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'escalate',
      comment: 'Needs a holding-level view.',
    });
    expect(escalated.escalation_id).not.toBeNull();
    // A system reassessment that also clears the open escalation: the transition says the
    // escalation is still open, the row says it is not.
    await expect(
      t.owner.transaction().execute(async (tx) => {
        await sql`update tema.topics set open_escalation_id = null, revision = 5
                   where id = ${topic.topicId}::uuid`.execute(tx);
        await sql`insert into tema.stage_transitions (topic_id, revision, action, actor_role)
                  values (${topic.topicId}::uuid, 5, 'reassess', 'system')`.execute(tx);
      }),
    ).rejects.toMatchObject({ code: 'TT026' });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      revision: 4,
      open_escalation_id: escalated.escalation_id,
    });
  });
});

describe('resubmission', () => {
  it('a later card version without its resubmission fails at commit (TT024)', async () => {
    const topic = await routedOfA();
    await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'rework',
      comment: 'Add the volumes.',
    });
    const fields = {
      ...SAMPLE_CARD,
      summary: 'Two plants could load 2 Mt of ore a year at one siding.',
      proposed_company_id: w.coA,
    };
    const structured = Object.fromEntries(
      Object.entries(fields).filter(
        ([k]) => !['title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings'].includes(k),
      ),
    );
    await expect(
      withActor(t.app, { userId: w.authorA.id }, async (tx) => {
        const draftId = await newAuthorDraft(tx, topic.submissionId, fields);
        await tx
          .insertInto('tema.topic_card_versions')
          .values({
            id: randomUUID(),
            topic_id: topic.topicId,
            card_draft_id: draftId,
            fields: JSON.stringify(structured),
          } as never)
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TT024' });
    const versions = await t.owner
      .selectFrom('tema.topic_card_versions')
      .select('version')
      .where('topic_id', '=', topic.topicId)
      .execute();
    expect(versions.map((v) => v.version)).toEqual([1]);
  });
});

describe('decision comments', () => {
  it('are written by a person, before their decision (TX010)', async () => {
    const topic = await routedOfA();
    const done = await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'rework',
      comment: 'Add the volumes.',
    });
    // A second comment for a decision that already exists.
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        writeOwnedText(tx, 'decision', done.decision_id, 'One more thing.'),
      ),
    ).rejects.toMatchObject({ code: 'TX010' });
    // No person at all.
    await expect(
      t.owner
        .transaction()
        .execute((tx) => writeOwnedText(tx, 'decision', randomUUID(), 'Nobody wrote this.')),
    ).rejects.toMatchObject({ code: 'TX010' });
  });
});
