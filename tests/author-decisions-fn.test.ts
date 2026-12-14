import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withActor } from '../src/platform/db';
import {
  addReason,
  decide,
  type FunnelWorld,
  funnelWorld,
  route,
  type ScoredTopic,
  scoredTopic,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { type Person, SAMPLE_CARD } from './topic-fixtures';

// The author's result and the author on the staff view (docs/plans/stage-1.md slice 1.4 "Rules" and
// "Tests", §B.4; migration 20261214231100_decisions.sql; DB, runs here):
//   - an author cannot select decisions, declarations, escalations, routing proposals or events, nor the
//     decision comment rows, directly, and sees only author and system transitions;
//   - tema.author_topic_decisions gives the author every decision with its kind, time, decider role code,
//     reason (ID and name_i18n) and comment, never the decider, and no escalation comment (a note to the
//     top executive; migration 20261214231300); the reason is still returned after it is
//     deactivated or hidden in the dictionary; nobody else calls it (TL003);
//   - tema.topic_author_ref returns a role code and a company ID only, to staff who see the topic (TL002).
// All people, companies and texts are fictional; reasons are test codes.

let t: TestDatabase;
let w: FunnelWorld;

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterAll(async () => {
  await t?.close();
});

async function routedTopic(): Promise<ScoredTopic> {
  const topic = await scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
  });
  await route(t.app, w.officeA, topic.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  return { ...topic, revision: 3 };
}

interface AuthorDecision {
  decision_id: string;
  topic_revision: number;
  kind: string;
  actor_role: string;
  decided_at: Date;
  reason_id: string | null;
  reason_name_i18n: Record<string, string> | null;
  comment_texts: Array<{
    text_id: string;
    locale: string;
    text: string;
    engine: string;
    is_original: boolean;
  }>;
}

function authorDecisions(who: Person, topicId: string) {
  return withActor(t.app, { userId: who.id }, async (tx) => {
    const { rows } =
      await sql<AuthorDecision>`select * from tema.author_topic_decisions(${topicId}::uuid)`.execute(tx);
    return rows;
  });
}

describe('tema.author_topic_decisions', () => {
  it('gives the author the decision, the reason and the comment, never the decider', async () => {
    const topic = await routedTopic();
    const reason = await addReason(t, 'later_hidden', { companyId: w.coA });
    const decision = await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'reject',
      reasonId: reason,
      comment: 'The siding is already planned by the railway operator.',
    });

    // Directly: nothing.
    const direct = await withActor(t.app, { userId: w.authorA.id }, async (tx) => ({
      decisions: await tx
        .selectFrom('tema.decisions')
        .select('id')
        .where('topic_id', '=', topic.topicId)
        .execute(),
      declarations: await tx
        .selectFrom('tema.conflict_declarations')
        .select('id')
        .where('topic_id', '=', topic.topicId)
        .execute(),
      events: await tx
        .selectFrom('tema.routing_events')
        .select('id')
        .where('topic_id', '=', topic.topicId)
        .execute(),
      proposals: await tx
        .selectFrom('tema.routing_proposals')
        .select('id')
        .where('topic_id', '=', topic.topicId)
        .execute(),
      comments: await tx
        .selectFrom('tema.content_texts')
        .select('id')
        .where('owner_type', '=', 'decision')
        .where('owner_id', '=', decision.decision_id)
        .execute(),
      transitions: await tx
        .selectFrom('tema.stage_transitions')
        .select(['action', 'actor_role', 'actor_id'])
        .where('topic_id', '=', topic.topicId)
        .orderBy('revision')
        .execute(),
    }));
    expect(direct.decisions).toEqual([]);
    expect(direct.declarations).toEqual([]);
    expect(direct.events).toEqual([]);
    expect(direct.proposals).toEqual([]);
    expect(direct.comments).toEqual([]);
    expect(direct.transitions.map((r) => r.action)).toEqual(['register', 'assess']);
    expect(direct.transitions.map((r) => r.actor_id)).not.toContain(w.curatorA.id);

    // Through the function: kind, role code, reason and comment.
    const rows = await authorDecisions(w.authorA, topic.topicId);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(Object.keys(row as object).sort()).toEqual(
      [
        'comment_texts',
        'decided_at',
        'decision_id',
        'kind',
        'actor_role',
        'reason_id',
        'reason_name_i18n',
        'topic_revision',
      ].sort(),
    );
    expect(row).toMatchObject({
      decision_id: decision.decision_id,
      topic_revision: 3,
      kind: 'reject',
      actor_role: 'curator',
      reason_id: reason,
      reason_name_i18n: { en: 'Reason later_hidden', ru: 'Причина later_hidden' },
    });
    expect(row?.comment_texts).toEqual([
      {
        text_id: expect.any(String),
        locale: 'en',
        text: 'The siding is already planned by the railway operator.',
        engine: 'original',
        is_original: true,
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain(w.curatorA.id);

    // The reason stays readable after it is hidden from authors and deactivated.
    await sql`update tema.rejection_reasons set visible_to_author = false, active = false, revision = revision + 1
               where id = ${reason}::uuid`.execute(t.owner);
    const later = await authorDecisions(w.authorA, topic.topicId);
    expect(later[0]).toMatchObject({ reason_id: reason, reason_name_i18n: { en: 'Reason later_hidden' } });
    expect(later[0]?.comment_texts).toHaveLength(1);
  });

  it("lists every decision in order: escalation, the top executive's rework", async () => {
    const topic = await routedTopic();
    // The escalation comment is a note to the top executive, not to the author (slice 1.4 review fix,
    // migration 20261214231300): the author gets the escalation without it; the top executive reads it.
    const escalation = await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'escalate',
      comment: 'Above my approval level; the budget is the holding call.',
    });
    await decide(t.app, w.topExec, topic.topicId, {
      revision: 4,
      kind: 'rework',
      role: 'top_executive',
      comment: 'Please add the expected volumes.',
    });
    const rows = await authorDecisions(w.authorA, topic.topicId);
    expect(rows.map((r) => [r.topic_revision, r.kind, r.actor_role, r.reason_id])).toEqual([
      [3, 'escalate', 'curator', null],
      [4, 'rework', 'top_executive', null],
    ]);
    expect(rows[0]?.comment_texts).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain('approval level');
    expect(rows[1]?.comment_texts.map((c) => c.text)).toEqual(['Please add the expected volumes.']);
    const staffSide = await withActor(t.app, { userId: w.topExec.id }, (tx) =>
      tx
        .selectFrom('tema.content_texts')
        .select('text')
        .where('owner_type', '=', 'decision')
        .where('owner_id', '=', escalation.decision_id)
        .execute(),
    );
    expect(staffSide.map((r) => r.text)).toEqual([
      'Above my approval level; the budget is the holding call.',
    ]);
  });

  it("is read by the topic's author only (TL003)", async () => {
    const topic = await routedTopic();
    for (const who of [w.authorB, w.curatorA, w.officeA, w.topExec, w.auditor]) {
      await expect(authorDecisions(who, topic.topicId), who.actor.requestId).rejects.toMatchObject({
        code: 'TL003',
      });
    }
    expect(await authorDecisions(w.authorA, topic.topicId)).toEqual([]);
  });
});

describe('tema.topic_author_ref', () => {
  async function authorRef(who: Person, topicId: string) {
    return withActor(t.app, { userId: who.id }, async (tx) => {
      const { rows } = await sql<
        Record<string, unknown>
      >`select * from tema.topic_author_ref(${topicId}::uuid)`.execute(tx);
      return rows;
    });
  }

  it('returns a role code and a company ID only', async () => {
    const topic = await routedTopic();
    const kind = await t.owner
      .selectFrom('tema.users')
      .select('kind')
      .where('id', '=', w.authorA.id)
      .executeTakeFirstOrThrow();
    for (const who of [w.curatorA, w.officeA, w.topExec, w.auditor, w.authorA]) {
      expect(await authorRef(who, topic.topicId), who.actor.requestId).toEqual([
        { role_code: kind.kind, company_id: w.coA },
      ]);
    }
    for (const who of [w.curatorB, w.curatorA2, w.authorB, w.finance]) {
      await expect(authorRef(who, topic.topicId), who.actor.requestId).rejects.toMatchObject({
        code: 'TL002',
      });
    }
  });
});
