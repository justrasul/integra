import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantConsent } from '../src/modules/access';
import { sql, withActor } from '../src/platform/db';
import {
  addLine,
  addReason,
  type DecideInput,
  decide,
  decideInTx,
  declareInTx,
  type FunnelWorld,
  funnelWorld,
  route,
  type ScoredTopic,
  scoredTopic,
  staff,
  topicRow,
  writeOwnedText,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { type Person, SAMPLE_CARD } from './topic-fixtures';

// Conflict declarations, decisions and escalations in the database (docs/plans/stage-1.md slice 1.4
// "Rules" and "Tests", §B.1 "tema.conflict_declarations", "tema.decisions", "tema.escalations";
// migration 20261214231100_decisions.sql; DB, runs here):
//   - declaration_id is unique; decided_by is the actor (TK001); a declaration of another revision or
//     person is refused (TK002, TK008); a conflict blocks every later decision of that person on the
//     topic, whatever later declarations say (TK003); the topic's author never decides on it (TK003);
//   - a rejection without reason or comment, with an inactive reason, a reason hidden from the author,
//     a reason of another company's dictionary, a blank comment, or another decision's comment is
//     refused (23514, TK006, TK007); a rework needs its comment;
//   - who may decide (TK004), from which position (TK005), with what the form showed (TK010);
//   - escalation: the curator escalates, the topic carries its open escalation, the curator can no
//     longer decide, the top executive resolves it (TK011 for a due date in the past);
//   - the worker never reads a conflict note.
// The audit entries of these steps are the domain's (part A2). All people, companies and texts are
// fictional; reasons are test codes.

let t: TestDatabase;
let w: FunnelWorld;

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterAll(async () => {
  await t?.close();
});

/** A topic of company A routed to line A and curator A (revision 3, with_curator). */
async function routedTopic(author: Person = w.authorA, companyId = w.coA): Promise<ScoredTopic> {
  const topic = await scoredTopic(t, author, {
    companyId: w.coA,
    proposedCompanyId: companyId,
    fields: { ...SAMPLE_CARD, proposed_company_id: companyId },
  });
  await route(t.app, companyId === w.coA ? w.officeA : w.officeH, topic.topicId, {
    revision: 2,
    companyId,
    lineId: companyId === w.coA ? w.lineA : null,
    curatorId: companyId === w.coA ? w.curatorA.id : null,
  });
  return { ...topic, revision: 3 };
}

function rejectWith(revision: number, extra: Partial<DecideInput> = {}): DecideInput {
  return {
    revision,
    kind: 'reject',
    reasonId: w.reasons.holding,
    comment: 'Outside the strategy this year.',
    ...extra,
  };
}

describe('conflict declarations', () => {
  it("are made in the actor's own name, for the current revision, by a decider", async () => {
    const topic = await routedTopic();
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, userId: w.topExec.id }),
      ),
    ).rejects.toMatchObject({ code: 'TK001' });
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 2 }),
      ),
    ).rejects.toMatchObject({ code: 'TK008' });
    for (const who of [w.member, w.officeA, w.auditor, w.topExec, w.curatorB]) {
      await expect(
        withActor(t.app, { userId: who.id }, (tx) => declareInTx(tx, who.id, topic.topicId, { revision: 3 })),
        who.actor.requestId,
      ).rejects.toMatchObject({ code: 'TK004' });
    }
    // A conflict names its relation.
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, hasConflict: true, relation: 'none' }),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const id = await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, note: 'I have never met the author.' }),
    );
    // Insert-only.
    await expect(
      sql`update tema.conflict_declarations set has_conflict = true where id = ${id}::uuid`.execute(t.owner),
    ).rejects.toThrow();
  });

  it("a note is the declaration's own original, committed with it (TK009, TX011)", async () => {
    const topic = await routedTopic();
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        writeOwnedText(tx, 'conflict_note', randomUUID(), 'A note without its declaration.'),
      ),
    ).rejects.toMatchObject({ code: 'TX011' });
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, async (tx) => {
        const other = await writeOwnedText(tx, 'conflict_note', randomUUID(), "Somebody else's note.");
        await tx
          .insertInto('tema.conflict_declarations')
          .values({
            topic_id: topic.topicId,
            topic_revision: 3,
            user_id: w.curatorA.id,
            has_conflict: false,
            relation: 'none',
            note_text_id: other,
          } as never)
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TK009' });
  });

  it('the worker never reads a conflict note', async () => {
    const topic = await routedTopic();
    await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, {
        revision: 3,
        note: 'The author is a former colleague.',
        hasConflict: true,
      }),
    );
    const notes = async (db: typeof t.owner) =>
      (
        await db
          .selectFrom('tema.content_texts')
          .select('id')
          .where('owner_type', '=', 'conflict_note')
          .execute()
      ).length;
    expect(await notes(t.owner)).toBeGreaterThan(0);
    expect(await notes(t.worker)).toBe(0);
    await expect(
      t.worker.selectFrom('tema.conflict_declarations').select('id').execute(),
    ).rejects.toMatchObject({
      code: '42501',
    });
  });
});

describe('tema.decisions_guard', () => {
  it('declaration_id is unique, and a declaration serves one decision only', async () => {
    const { rows } = await sql<{ cols: string[] }>`
      select array_agg(a.attname::text order by a.attname) as cols
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
       where c.conrelid = 'tema.decisions'::regclass and c.contype = 'u'
       group by c.oid`.execute(t.owner);
    expect(rows.map((r) => r.cols)).toContainEqual(['declaration_id']);
    const topic = await routedTopic();
    const declarationId = await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3 }),
    );
    await decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'take', declarationId });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'escalate', declarationId }),
    ).rejects.toMatchObject({ code: 'TK002' });
  });

  it('decided_by is the actor (TK001); the application writes decisions through decide_topic only', async () => {
    const topic = await routedTopic();
    await expect(
      withActor(t.owner, { userId: w.curatorA.id }, async (tx) => {
        const declarationId = await declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3 });
        await tx
          .insertInto('tema.decisions')
          .values({
            topic_id: topic.topicId,
            topic_revision: 3,
            declaration_id: declarationId,
            decided_by: w.curatorA2.id,
            actor_role: 'curator',
            kind: 'take',
            assessment_seen: JSON.stringify({
              score_id: null,
              band: null,
              flags: [],
              mode: 'not_ai_assessed',
            }),
          } as never)
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TK001' });
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        sql`insert into tema.decisions (topic_id, topic_revision, declaration_id, decided_by, actor_role, kind, assessment_seen)
            values (${topic.topicId}::uuid, 3, ${randomUUID()}::uuid, ${w.curatorA.id}::uuid, 'curator', 'take', '{}')`.execute(
          tx,
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        sql`update tema.topics set state = 'rejected' where id = ${topic.topicId}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('a declaration from another revision, or of another person, is refused (TK002)', async () => {
    const topic = await routedTopic();
    const old = await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3 }),
    );
    // The protocol office reroutes within the company: revision 4.
    await route(t.app, w.officeA, topic.topicId, {
      revision: 3,
      companyId: w.coA,
      lineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'take', declarationId: old }),
    ).rejects.toMatchObject({ code: 'TK002' });
    const lineCurator = await staff(t, 'curator-a-line', [
      { role: 'curator', companyId: w.coA, line: w.lineA },
    ]);
    const theirs = await withActor(t.app, { userId: lineCurator.id }, (tx) =>
      declareInTx(tx, lineCurator.id, topic.topicId, { revision: 4 }),
    );
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'take', declarationId: theirs }),
    ).rejects.toMatchObject({ code: 'TK002' });
    // A fresh declaration of the right revision works.
    expect(await decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'take' })).toMatchObject({
      to_stage: 'department_review',
    });
  });

  it('a conflict blocks later decisions, even after a new "no conflict" declaration (TK003)', async () => {
    const topic = await routedTopic();
    const conflict = await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, hasConflict: true, relation: 'family' }),
    );
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'take', declarationId: conflict }),
    ).rejects.toMatchObject({ code: 'TK003' });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'take' }),
    ).rejects.toMatchObject({
      code: 'TK003',
    });
    // Rerouted back to the same curator: still blocked.
    await route(t.app, w.officeA, topic.topicId, {
      revision: 3,
      companyId: w.coA,
      lineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'take' }),
    ).rejects.toMatchObject({
      code: 'TK003',
    });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'escalate' }),
    ).rejects.toMatchObject({ code: 'TK003' });
    // Another curator of the line decides.
    const other = await staff(t, 'curator-a-other', [{ role: 'curator', companyId: w.coA, line: w.lineA }]);
    expect(await decide(t.app, other, topic.topicId, { revision: 4, kind: 'take' })).toMatchObject({
      to_stage: 'department_review',
    });
  });

  it("the topic's author never decides on it (TK003)", async () => {
    const both = await staff(t, 'curator-author', [
      { role: 'curator', companyId: w.coA, line: w.lineA, level: 2 },
      { role: 'author', companyId: w.coA },
    ]);
    await grantConsent(t.app, both.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    const topic = await routedTopic(both);
    await expect(decide(t.app, both, topic.topicId, { revision: 3, kind: 'take' })).rejects.toMatchObject({
      code: 'TK003',
    });
  });

  it('a rejection always has an active reason visible to the author and a comment', async () => {
    const topic = await routedTopic();
    const attempt = (extra: Partial<DecideInput>) =>
      decide(t.app, w.curatorA, topic.topicId, rejectWith(3, extra));
    await expect(attempt({ reasonId: null })).rejects.toMatchObject({ code: 'TK006' });
    await expect(attempt({ comment: null })).rejects.toMatchObject({ code: '23514' });
    await expect(attempt({ comment: '   ' })).rejects.toMatchObject({ code: '23514' });
    await expect(attempt({ reasonId: w.reasons.inactive })).rejects.toMatchObject({ code: 'TK006' });
    await expect(attempt({ reasonId: w.reasons.hidden })).rejects.toMatchObject({ code: 'TK006' });
    await expect(attempt({ reasonId: w.reasons.ofB })).rejects.toMatchObject({ code: 'TK006' });
    await expect(attempt({ reasonId: randomUUID() })).rejects.toMatchObject({ code: 'TK006' });
    // Another decision's comment.
    const elsewhere = await routedTopic();
    await decide(t.app, w.curatorA, elsewhere.topicId, {
      revision: 3,
      kind: 'rework',
      comment: 'More detail, please.',
    });
    const theirComment = await t.owner
      .selectFrom('tema.decisions')
      .select('comment_text_id')
      .where('topic_id', '=', elsewhere.topicId)
      .executeTakeFirstOrThrow();
    await expect(attempt({ commentTextId: theirComment.comment_text_id })).rejects.toMatchObject({
      code: 'TK007',
    });
    // A comment written for another owner ID in the same transaction.
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, async (tx) => {
        const stray = await writeOwnedText(tx, 'decision', randomUUID(), 'A stray comment.');
        return decideInTx(tx, w.curatorA.id, topic.topicId, rejectWith(3, { commentTextId: stray }));
      }),
    ).rejects.toMatchObject({ code: 'TK007' });
    expect(await topicRow(t, topic.topicId)).toMatchObject({ state: 'active', revision: 3 });
    // A reason of the topic company's dictionary works; so does one of the holding.
    expect(await attempt({ reasonId: w.reasons.ofA })).toMatchObject({
      to_state: 'rejected',
      to_stage: 'with_curator',
    });
    const decision = await t.owner
      .selectFrom('tema.decisions')
      .select(['kind', 'rejection_reason_id', 'decided_by', 'actor_role'])
      .where('topic_id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    expect(decision).toEqual({
      kind: 'reject',
      rejection_reason_id: w.reasons.ofA,
      decided_by: w.curatorA.id,
      actor_role: 'curator',
    });
  });

  it("a reason of a parent company's dictionary is accepted for a subsidiary's topic", async () => {
    const lineA1 = await addLine(t, w.coA1, 'line-a1');
    const topic = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA1,
      fields: { ...SAMPLE_CARD, proposed_company_id: w.coA1 },
    });
    await route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA1, lineId: lineA1 });
    const curatorA1 = await staff(t, 'curator-a1', [{ role: 'curator', companyId: w.coA1 }]);
    expect(
      await decide(t.app, curatorA1, topic.topicId, rejectWith(3, { reasonId: w.reasons.ofA })),
    ).toMatchObject({ to_state: 'rejected' });
    const ofA1 = await addReason(t, 'a1_only', { companyId: w.coA1 });
    const topicA = await routedTopic();
    await expect(
      decide(t.app, w.curatorA, topicA.topicId, rejectWith(3, { reasonId: ofA1 })),
    ).rejects.toMatchObject({
      code: 'TK006',
    });
  });

  it('a rework has its comment; only a rejection has a reason', async () => {
    const topic = await routedTopic();
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'rework' }),
    ).rejects.toMatchObject({
      code: '23514',
    });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'take', reasonId: w.reasons.holding }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(
      await decide(t.app, w.curatorA, topic.topicId, {
        revision: 3,
        kind: 'rework',
        comment: 'Add the volumes.',
      }),
    ).toMatchObject({ to_state: 'returned', to_stage: 'with_curator' });
  });

  it('who may decide, from which position, with what the form showed', async () => {
    const topic = await routedTopic();
    for (const who of [w.officeA, w.auditor, w.member, w.curatorB]) {
      await expect(
        decide(t.app, who, topic.topicId, { revision: 3, kind: 'take' }),
        who.actor.requestId,
      ).rejects.toMatchObject({ code: 'TK004' });
    }
    // The top executive decides only on an escalated topic.
    await expect(
      decide(t.app, w.topExec, topic.topicId, { revision: 3, kind: 'take', role: 'top_executive' }),
    ).rejects.toMatchObject({ code: 'TK004' });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'take', role: 'top_executive' }),
    ).rejects.toMatchObject({ code: 'TK004' });
    // A stale revision.
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, async (tx) => {
        const declarationId = await declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3 });
        return decideInTx(tx, w.curatorA.id, topic.topicId, { revision: 2, kind: 'take', declarationId });
      }),
    ).rejects.toMatchObject({ code: 'TT025' });
    // What the form showed must be the topic's assessment, in the agreed shape.
    await expect(
      decide(t.app, w.curatorA, topic.topicId, {
        revision: 3,
        kind: 'take',
        seen: { score_id: randomUUID(), band: 'strong', flags: [], mode: 'ai' },
      }),
    ).rejects.toMatchObject({ code: 'TK010' });
    await expect(
      decide(t.app, w.curatorA, topic.topicId, {
        revision: 3,
        kind: 'take',
        seen: { mode: 'not_ai_assessed' },
      }),
    ).rejects.toMatchObject({ code: '23514' });
    await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'reject',
      reasonId: w.reasons.holding,
      comment: 'No.',
    });
    // A rejected topic takes no further decision, nor a declaration.
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'take' }),
    ).rejects.toMatchObject({
      code: 'TK005',
    });
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 4 }),
      ),
    ).rejects.toMatchObject({ code: 'TK005' });
  });
});

describe('escalation', () => {
  it('the curator escalates, the top executive resolves', async () => {
    const topic = await routedTopic();
    await expect(
      decide(t.app, w.curatorA, topic.topicId, {
        revision: 3,
        kind: 'escalate',
        dueAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: 'TK011' });
    const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const raised = await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'escalate',
      dueAt: due,
    });
    expect(raised).toMatchObject({
      to_stage: 'with_curator',
      to_state: 'active',
      resolved_escalation_id: null,
    });
    expect(raised.escalation_id).toBeTruthy();
    expect((await topicRow(t, topic.topicId)).open_escalation_id).toBe(raised.escalation_id);
    // The curator can no longer decide; the protocol office cannot reroute it while it is open.
    await expect(
      decide(t.app, w.curatorA, topic.topicId, { revision: 4, kind: 'take' }),
    ).rejects.toMatchObject({
      code: 'TK005',
    });
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 4, companyId: w.coA, lineId: w.lineA }),
    ).rejects.toMatchObject({ code: 'TR003' });
    // The top executive resolves it.
    const resolved = await decide(t.app, w.topExec, topic.topicId, {
      revision: 4,
      kind: 'take',
      role: 'top_executive',
    });
    expect(resolved).toMatchObject({
      resolved_escalation_id: raised.escalation_id,
      escalation_id: null,
      to_stage: 'department_review',
    });
    expect((await topicRow(t, topic.topicId)).open_escalation_id).toBeNull();
    const resolution = await t.owner
      .selectFrom('tema.escalation_resolutions')
      .select(['escalation_id', 'decision_id'])
      .where('escalation_id', '=', raised.escalation_id as string)
      .executeTakeFirstOrThrow();
    expect(resolution.decision_id).toBe(resolved.decision_id);
    // Once resolved, the top executive no longer decides.
    await expect(
      decide(t.app, w.topExec, topic.topicId, {
        revision: 5,
        kind: 'reject',
        role: 'top_executive',
        reasonId: w.reasons.holding,
        comment: 'No.',
      }),
    ).rejects.toMatchObject({ code: 'TK004' });
    const transitions = await t.owner
      .selectFrom('tema.stage_transitions')
      .select(['revision', 'action', 'actor_role', 'decision_id'])
      .where('topic_id', '=', topic.topicId)
      .where('revision', '>', 3)
      .orderBy('revision')
      .execute();
    expect(transitions).toEqual([
      { revision: 4, action: 'escalate', actor_role: 'curator', decision_id: raised.decision_id },
      { revision: 5, action: 'take', actor_role: 'top_executive', decision_id: resolved.decision_id },
    ]);
  });

  it('an escalation and the open escalation are written only by decide_topic', async () => {
    const topic = await routedTopic();
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        sql`insert into tema.escalations (topic_id, raised_by_decision_id) values (${topic.topicId}::uuid, ${randomUUID()}::uuid)`.execute(
          tx,
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // Even the owner cannot open one without its escalate decision.
    await expect(
      withActor(t.owner, { userId: w.curatorA.id }, async (tx) => {
        const d = await decideInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, kind: 'take' });
        await sql`insert into tema.escalations (topic_id, raised_by_decision_id)
                  values (${topic.topicId}::uuid, ${d.decision_id}::uuid)`.execute(tx);
      }),
    ).rejects.toMatchObject({ code: 'TK011' });
  });
});
