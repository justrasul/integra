import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/modules/access/policy';
import { proposeCalendar } from '../src/modules/config';
import { prefill, resubmitCard } from '../src/modules/intake';
import {
  type AssessmentSeen,
  decideTopic,
  declareConflict,
  escalateTopic,
  escalationDueAt,
  getOwnTopic,
  getStaffTopic,
  listRoutingQueue,
  writeTopicCanonical,
} from '../src/modules/pipeline';
import {
  confirmRouting,
  getRoutingProposal,
  listRoutingCandidates,
  proposeRouting,
} from '../src/modules/routing';
import { type Db, sql, withActor } from '../src/platform/db';
import { InMemoryJobQueue } from '../src/platform/jobs';
import { verifyLog } from './config-fixtures';
import { type FunnelWorld, funnelWorld, scoredTopic, topicRow, visibleTopics } from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import { type Person, SAMPLE_CARD } from './topic-fixtures';

// The domain functions of the human funnel against a real database (docs/plans/stage-1.md slice 1.4
// "Tests", part A2; skill audit-log "Adding a new action"). DB; runs here.
//   - routing: the system's proposal in the worker's transaction (routing.proposed), route and reroute
//     by the protocol office (topic.routed, topic.rerouted), the human canonical English title and
//     summary (content.canonical_written), the refusals as catalog codes;
//   - the conflict step (conflict.declared) and the decisions take, rework, reject (topic.taken,
//     topic.returned, topic.rejected), escalation and its resolution by the top executive
//     (topic.escalated, topic.escalation_resolved), the reason and comment rules, assessment_seen;
//   - resubmission (card.edited, topic.resubmitted): the same company stays with the same curator and
//     asks for a new score; a changed company goes back to the routing queue, "Re-routing required";
//   - a curator of company A cannot route or decide for B; every refusal leaves no row and no entry;
//   - the author's result (tema.author_topic_decisions) and the staff view of decisions.
// Each state-changing step is checked with expectAuditSameTx: when its entry cannot be written the step
// leaves nothing; when it can, it writes exactly its entries. The read events of the loaders are in
// tests/funnel-read-events.test.ts, the content canary in tests/funnel-canary.test.ts. All people,
// companies and texts are fictional; settings values are test values.

let t: TestDatabase;
let w: FunnelWorld;

const NOT_AI: AssessmentSeen = { mode: 'not_ai_assessed', scoreId: null, band: null, flags: [] };
const NO_CONFLICT = { noConflict: true } as const;

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterAll(async () => {
  await t?.close();
});

/** Row count of a table, past row-level security. */
function count(table: string, where = 'true'): (owner: Db) => Promise<number> {
  return async (owner) =>
    Number(
      (
        await sql<{
          n: string;
        }>`select count(*)::text as n from ${sql.raw(table)} where ${sql.raw(where)}`.execute(owner)
      ).rows[0]?.n,
    );
}

/** Rows a refusal must leave untouched: every audit entry and every row the funnel writes. */
async function funnelRows(): Promise<number[]> {
  const tables = [
    'audit.entries',
    'tema.routing_events',
    'tema.routing_proposals',
    'tema.conflict_declarations',
    'tema.decisions',
    'tema.escalations',
    'tema.content_texts',
    'tema.topic_card_versions',
    'tema.card_drafts',
  ];
  return Promise.all(tables.map((table) => count(table)(t.owner)));
}

/** A scored topic of author A whose card proposes company A (stage scored, revision 2). */
function topicOfA(author: Person = w.authorA, fields: Record<string, unknown> = {}) {
  return scoredTopic(t, author, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA, ...fields },
  });
}

/** A topic of A routed by the office of A to line A and curator A (stage with_curator, revision 3). */
async function routedToA() {
  const topic = await topicOfA();
  await confirmRouting(t.app, w.officeA.actor, {
    topicId: topic.topicId,
    expectedRevision: 2,
    companyId: w.coA,
    businessLineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  return { ...topic, revision: 3 };
}

/** A topic of B routed by the holding office to curator B (stage with_curator, revision 3). */
async function routedToB() {
  const topic = await scoredTopic(t, w.authorB, {
    companyId: w.coB,
    proposedCompanyId: w.coB,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
  });
  await confirmRouting(t.app, w.officeH.actor, {
    topicId: topic.topicId,
    expectedRevision: 2,
    companyId: w.coB,
    businessLineId: w.lineB,
    curatorId: w.curatorB.id,
  });
  return { ...topic, revision: 3 };
}

function propose(topicId: string) {
  return t.worker
    .transaction()
    .execute((tx) => proposeRouting(tx, { topicId, matcher: prefill.matchDictionary }));
}

async function lastEntry(action: string) {
  const { rows } = await sql<{
    company_id: string;
    actor_id: string | null;
    actor_role: string | null;
    subject_type: string | null;
    subject_id: string | null;
    after: Record<string, unknown> | null;
  }>`select company_id, actor_id, actor_role, subject_type, subject_id, after
       from audit.entries where action = ${action} order by id desc limit 1`.execute(t.owner);
  return rows[0];
}

const code = (c: string) => expect.objectContaining({ code: c });

describe('the routing proposal of the system', () => {
  it('proposes the card company, the line by keyword and the single curator, with routing.proposed', async () => {
    const topic = await topicOfA();
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'routing.proposed',
      rows: count('tema.routing_proposals'),
      act: () => propose(topic.topicId),
    });
    expect(result).toMatchObject({
      status: 'proposed',
      companyId: w.coA,
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
      ruleIds: ['company.from_card', 'line.keyword', 'curator.single_candidate'],
    });
    expect(await lastEntry('routing.proposed')).toMatchObject({
      company_id: w.coA,
      actor_id: null,
      actor_role: 'system',
      subject_type: 'topic',
      subject_id: topic.topicId,
    });
    // Once per revision.
    expect(await propose(topic.topicId)).toMatchObject({ status: 'skipped', why: 'already_proposed' });

    // The protocol office reads it as IDs and codes; the author and curators do not.
    if (result.status !== 'proposed') throw new Error('not proposed');
    const view = await getRoutingProposal(t.app, w.officeA.actor, topic.topicId);
    expect(view).toMatchObject({
      proposalId: result.proposalId,
      revision: 2,
      companyId: w.coA,
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
      explanation: { rule_ids: result.ruleIds, line_via: 'keyword' },
    });
    await expect(getRoutingProposal(t.app, w.authorA.actor, topic.topicId)).rejects.toEqual(
      code('errors.not_found'),
    );
    await expect(getRoutingProposal(t.app, w.curatorA.actor, topic.topicId)).rejects.toEqual(
      code('errors.not_found'),
    );
    expect((await verifyLog(t)).ok).toBe(true);
  });

  it('skips a topic that is not waiting for routing', async () => {
    const routed = await routedToA();
    expect(await propose(routed.topicId)).toMatchObject({ status: 'skipped', why: 'not_in_queue' });
    expect(await propose(randomUUID())).toMatchObject({ status: 'skipped', why: 'not_found' });
  });

  it('gives the candidates of a company and line to its protocol office only', async () => {
    const candidates = await listRoutingCandidates(t.app, w.officeA.actor, {
      companyId: w.coA,
      businessLineId: w.lineA,
    });
    expect(candidates.map((c) => c.userId)).toEqual([w.curatorA.id]);
    expect(
      await listRoutingCandidates(t.app, w.officeA.actor, {
        companyId: w.coA,
        businessLineId: w.lineA,
        level: 3,
      }),
    ).toEqual([]);
    await expect(
      listRoutingCandidates(t.app, w.curatorA.actor, { companyId: w.coA, businessLineId: w.lineA }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listRoutingCandidates(t.app, w.officeA.actor, { companyId: w.coB })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('routing by the protocol office', () => {
  it('routes with the proposal: topic.routed on the target company chain, in the same transaction', async () => {
    const topic = await topicOfA();
    const proposal = await propose(topic.topicId);
    if (proposal.status !== 'proposed') throw new Error('not proposed');
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.routed',
      rows: count('tema.routing_events'),
      act: () =>
        confirmRouting(t.app, w.officeA.actor, {
          topicId: topic.topicId,
          expectedRevision: 2,
          companyId: w.coA,
          businessLineId: w.lineA,
          curatorId: w.curatorA.id,
          proposalId: proposal.proposalId,
        }),
    });
    expect(result).toMatchObject({
      action: 'route',
      revision: 3,
      followedProposal: true,
      companyId: w.coA,
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
      canonical: [],
    });
    const row = await topicRow(t, topic.topicId);
    expect(row).toMatchObject({
      stage: 'with_curator',
      company_id: w.coA,
      curator_id: w.curatorA.id,
      revision: 3,
    });
    expect(row.routed_at).not.toBeNull();
    expect(await lastEntry('topic.routed')).toMatchObject({
      company_id: w.coA,
      actor_id: w.officeA.id,
      actor_role: 'protocol_office',
      subject_type: 'topic',
      subject_id: topic.topicId,
    });
    expect(await visibleTopics(t.app, w.curatorA)).toContain(topic.topicId);
    expect((await verifyLog(t)).ok).toBe(true);
  });

  it('reroutes a topic with a curator: topic.rerouted', async () => {
    const topic = await routedToA();
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.rerouted',
      rows: count('tema.routing_events'),
      act: () =>
        confirmRouting(t.app, w.officeA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          companyId: w.coA,
          businessLineId: w.lineA2,
          curatorId: w.curatorA2.id,
        }),
    });
    expect(result).toMatchObject({ action: 'reroute', revision: 4, followedProposal: false });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      stage: 'with_curator',
      business_line_id: w.lineA2,
      curator_id: w.curatorA2.id,
    });
  });

  it('refuses with catalog codes and leaves nothing behind', async () => {
    const topic = await topicOfA();
    const other = await topicOfA();
    const otherProposal = await propose(other.topicId);
    if (otherProposal.status !== 'proposed') throw new Error('not proposed');
    const before = await funnelRows();
    const base = { topicId: topic.topicId, expectedRevision: 2, companyId: w.coA };
    const office = (input: Partial<typeof base> & Record<string, unknown>) => () =>
      confirmRouting(t.app, w.officeA.actor, { ...base, ...input });
    const refusals: [string, () => Promise<unknown>][] = [
      ['errors.conflict.stale_revision', office({ expectedRevision: 1 })],
      ['errors.routing.company_not_allowed', office({ companyId: w.coB })],
      ['errors.routing.line_or_department_invalid', office({ businessLineId: w.lineB })],
      ['errors.routing.line_or_department_invalid', office({ departmentId: randomUUID() })],
      ['errors.routing.curator_not_candidate', office({ businessLineId: w.lineA, curatorId: w.curatorB.id })],
      ['errors.routing.curator_not_candidate', office({ curatorId: w.authorA.id })],
      ['errors.routing.proposal_mismatch', office({ proposalId: otherProposal.proposalId })],
      ['errors.field.invalid_format', office({ companyId: 'co-a' })],
      ['errors.field.required', office({ companyId: '' })],
      ['errors.content.canonical_not_needed', office({ canonical: { title: 'Title' } })],
      ['errors.not_found', () => confirmRouting(t.app, w.authorA.actor, base)],
      ['errors.not_found', () => confirmRouting(t.app, w.curatorA.actor, base)],
      ['errors.forbidden', () => confirmRouting(t.app, w.topExec.actor, base)],
    ];
    for (const [expected, refusal] of refusals) {
      await expect(refusal(), expected).rejects.toEqual(code(expected));
    }
    expect(await funnelRows()).toEqual(before);
    // A topic that is not in a routable position.
    const taken = await routedToA();
    await decideTopic(t.app, w.curatorA.actor, {
      topicId: taken.topicId,
      expectedRevision: 3,
      kind: 'take',
      declaration: NO_CONFLICT,
      assessmentSeen: NOT_AI,
    });
    await expect(
      confirmRouting(t.app, w.officeA.actor, {
        topicId: taken.topicId,
        expectedRevision: 4,
        companyId: w.coA,
      }),
    ).rejects.toEqual(code('errors.routing.not_routable'));
  });

  it('asks for the English title and summary written by a person when the card is not in English', async () => {
    const topic = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      language: 'ru',
      fields: {
        ...SAMPLE_CARD,
        title: 'Общий железнодорожный тупик для двух заводов',
        summary: 'Два завода могли бы грузить руду на одном тупике.',
        proposed_company_id: w.coA,
      },
    });
    const base = { topicId: topic.topicId, expectedRevision: 2, companyId: w.coA };
    await expect(confirmRouting(t.app, w.officeA.actor, base)).rejects.toEqual(
      code('errors.routing.canonical_required'),
    );
    await expect(
      confirmRouting(t.app, w.officeA.actor, {
        ...base,
        canonical: { title: 'Shared rail siding for two plants' },
      }),
    ).rejects.toEqual(code('errors.routing.canonical_required'));
    const canonical = {
      title: 'Shared rail siding for two plants',
      summary: 'Two plants could load ore at one siding.',
    };
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'content.canonical_written',
      actions: ['content.canonical_written', 'content.canonical_written', 'topic.routed'],
      rows: count('tema.content_texts', 'is_canonical'),
      act: () => confirmRouting(t.app, w.officeA.actor, { ...base, canonical }),
    });
    expect(result.canonical.map((c) => c.field).sort()).toEqual(['summary', 'title']);
    const rows = await t.owner
      .selectFrom('tema.content_texts')
      .select(['field', 'locale', 'engine', 'is_canonical', 'is_original', 'created_by'])
      .where('owner_id', '=', topic.cardVersionId)
      .where('is_canonical', '=', true)
      .orderBy('field')
      .execute();
    expect(rows).toEqual([
      {
        field: 'summary',
        locale: 'en',
        engine: 'human',
        is_canonical: true,
        is_original: false,
        created_by: w.officeA.id,
      },
      {
        field: 'title',
        locale: 'en',
        engine: 'human',
        is_canonical: true,
        is_original: false,
        created_by: w.officeA.id,
      },
    ]);
    const entry = await lastEntry('content.canonical_written');
    expect(entry).toMatchObject({
      company_id: w.coA,
      actor_role: 'protocol_office',
      subject_type: 'content_text',
    });
    expect(JSON.stringify(entry)).not.toContain('Two plants');
  });

  it('lets the author write the canonical texts on their own chain', async () => {
    const topic = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      language: 'ru',
      fields: {
        ...SAMPLE_CARD,
        title: 'Тупик',
        summary: 'Один тупик на два завода.',
        proposed_company_id: w.coA,
      },
    });
    const written = await expectAuditSameTx({
      owner: t.owner,
      action: 'content.canonical_written',
      rows: count('tema.content_texts', 'is_canonical'),
      act: () =>
        writeTopicCanonical(t.app, w.authorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 2,
          title: 'Siding',
        }),
    });
    expect(written).toHaveLength(1);
    expect(await lastEntry('content.canonical_written')).toMatchObject({
      company_id: w.coA,
      actor_role: 'author',
    });
    // The same words again are no new text; different words are refused.
    expect(
      await writeTopicCanonical(t.app, w.authorA.actor, {
        topicId: topic.topicId,
        expectedRevision: 2,
        title: 'Siding',
      }),
    ).toEqual([]);
    await expect(
      writeTopicCanonical(t.app, w.authorA.actor, {
        topicId: topic.topicId,
        expectedRevision: 2,
        title: 'Other',
      }),
    ).rejects.toEqual(code('errors.content.canonical_exists'));
    await expect(
      writeTopicCanonical(t.app, w.curatorA.actor, {
        topicId: topic.topicId,
        expectedRevision: 2,
        title: 'Other',
      }),
    ).rejects.toEqual(code('errors.not_found'));
  });
});

describe('the conflict step', () => {
  it('declares for the current revision: conflict.declared in the same transaction, the note as a text', async () => {
    const topic = await routedToA();
    const declaration = await expectAuditSameTx({
      owner: t.owner,
      action: 'conflict.declared',
      rows: count('tema.conflict_declarations'),
      act: () =>
        declareConflict(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          hasConflict: true,
          relation: 'family',
          note: 'My cousin works for the counterparty.',
        }),
    });
    expect(declaration).toMatchObject({ topicRevision: 3, hasConflict: true, role: 'curator' });
    const row = await t.owner
      .selectFrom('tema.conflict_declarations')
      .select(['user_id', 'relation', 'note_text_id'])
      .where('id', '=', declaration.declarationId)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ user_id: w.curatorA.id, relation: 'family' });
    const entry = await lastEntry('conflict.declared');
    expect(entry).toMatchObject({
      company_id: w.coA,
      actor_id: w.curatorA.id,
      actor_role: 'curator',
      subject_type: 'conflict_declaration',
      subject_id: declaration.declarationId,
    });
    expect(JSON.stringify(entry)).not.toContain('cousin');
    expect(JSON.stringify(entry)).toContain(String(row.note_text_id));

    // A declared conflict blocks every decision of that person on the topic.
    for (const decl of [{ declarationId: declaration.declarationId }, NO_CONFLICT] as const) {
      await expect(
        decideTopic(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          kind: 'take',
          declaration: decl,
          assessmentSeen: NOT_AI,
        }),
      ).rejects.toEqual(code('errors.decision.conflict_declared'));
    }
  });

  it('refuses a declaration that does not fit', async () => {
    const topic = await routedToA();
    const base = {
      topicId: topic.topicId,
      expectedRevision: 3,
      hasConflict: false,
      relation: 'none',
    } as const;
    const before = await funnelRows();
    await expect(declareConflict(t.app, w.curatorA.actor, { ...base, expectedRevision: 2 })).rejects.toEqual(
      code('errors.conflict.stale_revision'),
    );
    await expect(declareConflict(t.app, w.curatorA.actor, { ...base, relation: 'family' })).rejects.toEqual(
      code('errors.validation'),
    );
    await expect(declareConflict(t.app, w.curatorA2.actor, base)).rejects.toEqual(code('errors.not_found'));
    await expect(declareConflict(t.app, w.authorA.actor, base)).rejects.toEqual(code('errors.not_found'));
    await expect(declareConflict(t.app, w.officeA.actor, base)).rejects.toBeInstanceOf(ForbiddenError);
    // The top executive decides only on an escalated topic.
    await expect(declareConflict(t.app, w.topExec.actor, base)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await funnelRows()).toEqual(before);
  });
});

describe('decisions', () => {
  it('take: department review, topic.taken with the form’s “no conflict” declaration', async () => {
    const topic = await routedToA();
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.taken',
      actions: ['conflict.declared', 'topic.taken'],
      rows: count('tema.decisions'),
      act: () =>
        decideTopic(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          kind: 'take',
          declaration: NO_CONFLICT,
          assessmentSeen: NOT_AI,
        }),
    });
    expect(result).toMatchObject({
      kind: 'take',
      role: 'curator',
      revision: 4,
      toStage: 'department_review',
      toState: 'active',
      escalationId: null,
      resolvedEscalationId: null,
    });
    const decision = await t.owner
      .selectFrom('tema.decisions')
      .select(['declaration_id', 'assessment_seen', 'comment_text_id', 'rejection_reason_id'])
      .where('id', '=', result.decisionId)
      .executeTakeFirstOrThrow();
    expect(decision).toEqual({
      declaration_id: result.declarationId,
      assessment_seen: { score_id: null, band: null, flags: [], mode: 'not_ai_assessed' },
      comment_text_id: null,
      rejection_reason_id: null,
    });
    expect(await lastEntry('topic.taken')).toMatchObject({
      company_id: w.coA,
      actor_id: w.curatorA.id,
      actor_role: 'curator',
      subject_type: 'topic',
      subject_id: topic.topicId,
    });
    expect((await verifyLog(t)).ok).toBe(true);
  });

  it('rework: returned, topic.returned, the comment stored as the decision’s original text', async () => {
    const topic = await routedToA();
    const declaration = await declareConflict(t.app, w.curatorA.actor, {
      topicId: topic.topicId,
      expectedRevision: 3,
      hasConflict: false,
      relation: 'none',
    });
    const comment = 'Please add the yearly volumes of ore.';
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.returned',
      rows: count('tema.decisions'),
      act: () =>
        decideTopic(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          kind: 'rework',
          declaration: { declarationId: declaration.declarationId },
          assessmentSeen: NOT_AI,
          comment,
        }),
    });
    expect(result).toMatchObject({ toStage: 'with_curator', toState: 'returned', revision: 4 });
    const text = await t.owner
      .selectFrom('tema.decisions as d')
      .innerJoin('tema.content_texts as c', 'c.id', 'd.comment_text_id')
      .select(['c.owner_type', 'c.owner_id', 'c.field', 'c.text', 'c.is_original'])
      .where('d.id', '=', result.decisionId)
      .executeTakeFirstOrThrow();
    expect(text).toEqual({
      owner_type: 'decision',
      owner_id: result.decisionId,
      field: 'comment',
      text: comment,
      is_original: true,
    });
    expect(JSON.stringify(await lastEntry('topic.returned'))).not.toContain('volumes');
  });

  it('reject: a dictionary reason and a comment, topic.rejected; the author sees the result, not who', async () => {
    const topic = await routedToA();
    const comment = 'The plants already share a siding.';
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.rejected',
      actions: ['conflict.declared', 'topic.rejected'],
      rows: count('tema.decisions'),
      act: () =>
        decideTopic(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          kind: 'reject',
          declaration: NO_CONFLICT,
          assessmentSeen: NOT_AI,
          reasonId: w.reasons.ofA,
          comment,
        }),
    });
    expect(result).toMatchObject({ toState: 'rejected', revision: 4 });
    expect((await lastEntry('topic.rejected'))?.after).toMatchObject({ rejection_reason_id: w.reasons.ofA });

    const own = await getOwnTopic(t.app, w.authorA.actor, topic.topicId);
    expect(own.decisions).toEqual([
      {
        decisionId: result.decisionId,
        revision: 3,
        kind: 'reject',
        actorRole: 'curator',
        decidedAt: expect.any(Date),
        reasonId: w.reasons.ofA,
        reasonNames: { en: 'Reason a_only', ru: 'Причина a_only' },
        comments: [
          { textId: expect.any(String), locale: 'en', text: comment, engine: 'original', isOriginal: true },
        ],
      },
    ]);
    expect(JSON.stringify(own)).not.toContain(w.curatorA.id);

    // Staff read the decision with the role that decided, and the author as a role and a company.
    const view = await getStaffTopic(t.app, w.officeA.actor, topic.topicId);
    expect(view.decisions).toEqual([
      expect.objectContaining({ kind: 'reject', actorRole: 'curator', reasonId: w.reasons.ofA }),
    ]);
    expect(view.decisions[0]?.comment?.text).toBe(comment);
    expect(view.author).toEqual({
      roleCode: expect.stringMatching(/^(external|employee)$/),
      companyId: w.coA,
    });
    expect(JSON.stringify(view)).not.toContain(w.authorA.id);
    expect(JSON.stringify(view)).not.toContain('author-a');
  });

  it('refuses a rejection without a fitting reason or a comment, and a stale or changed form', async () => {
    const topic = await routedToA();
    const base = {
      topicId: topic.topicId,
      expectedRevision: 3,
      kind: 'reject' as const,
      declaration: NO_CONFLICT,
      assessmentSeen: NOT_AI,
      reasonId: w.reasons.holding,
      comment: 'Outside the strategy.',
    };
    const before = await funnelRows();
    const refusals: [string, Record<string, unknown>][] = [
      ['errors.field.required', { comment: '  ' }],
      ['errors.field.required', { reasonId: null }],
      ['errors.decision.reason_not_allowed', { reasonId: w.reasons.hidden }],
      ['errors.decision.reason_not_allowed', { reasonId: w.reasons.inactive }],
      ['errors.decision.reason_not_allowed', { reasonId: w.reasons.ofB }],
      ['errors.conflict.stale_revision', { expectedRevision: 2 }],
      [
        'errors.decision.assessment_changed',
        { assessmentSeen: { mode: 'ai', scoreId: randomUUID(), band: 'promising', flags: [] } },
      ],
      ['errors.validation', { assessmentSeen: { ...NOT_AI, band: 'promising' } }],
      ['errors.validation', { kind: 'take', reasonId: w.reasons.holding }],
      ['errors.validation', { kind: 'escalate' }],
      ['errors.decision.declaration_required', { declaration: { declarationId: 'none' } }],
      ['errors.field.required', { kind: 'rework', comment: null }],
    ];
    for (const [expected, change] of refusals) {
      await expect(
        decideTopic(t.app, w.curatorA.actor, { ...base, ...change } as never),
        `${expected} ${JSON.stringify(change)}`,
      ).rejects.toEqual(code(expected));
    }
    expect(await funnelRows()).toEqual(before);
    // The holding's reason fits a topic of A.
    await expect(decideTopic(t.app, w.curatorA.actor, base)).resolves.toMatchObject({ toState: 'rejected' });
  });

  it('a curator of company A cannot route or decide for company B', async () => {
    const topicB = await routedToB();
    const topicA = await routedToA();
    const before = await funnelRows();
    const asA = w.curatorA.actor;
    await expect(
      confirmRouting(t.app, asA, { topicId: topicB.topicId, expectedRevision: 3, companyId: w.coB }),
    ).rejects.toEqual(code('errors.not_found'));
    await expect(
      decideTopic(t.app, asA, {
        topicId: topicB.topicId,
        expectedRevision: 3,
        kind: 'take',
        declaration: NO_CONFLICT,
        assessmentSeen: NOT_AI,
      }),
    ).rejects.toEqual(code('errors.not_found'));
    await expect(
      escalateTopic(t.app, asA, {
        topicId: topicB.topicId,
        expectedRevision: 3,
        declaration: NO_CONFLICT,
        assessmentSeen: NOT_AI,
      }),
    ).rejects.toEqual(code('errors.not_found'));
    await expect(
      declareConflict(t.app, asA, {
        topicId: topicB.topicId,
        expectedRevision: 3,
        hasConflict: false,
        relation: 'none',
      }),
    ).rejects.toEqual(code('errors.not_found'));
    // The office of A cannot route into B, nor reroute B's topic.
    await expect(
      confirmRouting(t.app, w.officeA.actor, {
        topicId: topicB.topicId,
        expectedRevision: 3,
        companyId: w.coA,
      }),
    ).rejects.toEqual(code('errors.not_found'));
    // And the other way round: the curator of B on a topic of A.
    await expect(
      decideTopic(t.app, w.curatorB.actor, {
        topicId: topicA.topicId,
        expectedRevision: 3,
        kind: 'take',
        declaration: NO_CONFLICT,
        assessmentSeen: NOT_AI,
      }),
    ).rejects.toEqual(code('errors.not_found'));
    expect(await funnelRows()).toEqual(before);
  });
});

describe('escalation', () => {
  it('escalates with the draft deadline on the work calendar, and the top executive’s decision resolves it', async () => {
    const topic = await routedToA();
    // No calendar stored: nothing to count working days against.
    expect(await withActor(t.app, { userId: w.curatorA.id }, (tx) => escalationDueAt(tx, w.coA))).toBeNull();

    const escalated = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.escalated',
      actions: ['conflict.declared', 'topic.escalated'],
      rows: count('tema.escalations'),
      act: () =>
        escalateTopic(t.app, w.curatorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 3,
          declaration: NO_CONFLICT,
          assessmentSeen: NOT_AI,
          comment: 'Needs the holding’s view.',
        }),
    });
    expect(escalated).toMatchObject({
      kind: 'escalate',
      role: 'curator',
      toStage: 'with_curator',
      revision: 4,
    });
    expect(escalated.escalationId).toBeTruthy();
    expect((await lastEntry('topic.escalated'))?.after).toMatchObject({
      escalation_id: escalated.escalationId,
      due_at: null,
    });
    expect((await topicRow(t, topic.topicId)).open_escalation_id).toBe(escalated.escalationId);

    // The curator decides no more until the escalation is resolved.
    await expect(
      decideTopic(t.app, w.curatorA.actor, {
        topicId: topic.topicId,
        expectedRevision: 4,
        kind: 'take',
        declaration: NO_CONFLICT,
        assessmentSeen: NOT_AI,
      }),
    ).rejects.toEqual(code('errors.decision.not_open'));

    const resolved = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.escalation_resolved',
      actions: ['conflict.declared', 'topic.taken', 'topic.escalation_resolved'],
      rows: count('tema.escalation_resolutions'),
      act: () =>
        decideTopic(t.app, w.topExec.actor, {
          topicId: topic.topicId,
          expectedRevision: 4,
          kind: 'take',
          declaration: NO_CONFLICT,
          assessmentSeen: NOT_AI,
        }),
    });
    expect(resolved).toMatchObject({
      role: 'top_executive',
      toStage: 'department_review',
      resolvedEscalationId: escalated.escalationId,
    });
    expect(await lastEntry('topic.escalation_resolved')).toMatchObject({
      company_id: w.coA,
      actor_id: w.topExec.id,
      actor_role: 'top_executive',
      subject_type: 'escalation',
      subject_id: escalated.escalationId,
    });
    expect((await topicRow(t, topic.topicId)).open_escalation_id).toBeNull();
    expect((await verifyLog(t)).ok).toBe(true);
  });

  it('counts the due time in working days once a calendar is stored', async () => {
    await proposeCalendar(
      t.app,
      w.office.actor,
      {
        schemaVersion: 1,
        weekendDays: [6, 7],
        daysOff: [{ date: '2031-01-15', kind: 'public_holiday' }],
        workingDays: [],
        source: { kind: 'fictional' },
      },
      'Fictional calendar for the escalation test',
    );
    // Tuesday 14 January 2031, 10:00 in Almaty: two working days later skips the day off on Wednesday.
    const clock = { now: () => new Date('2031-01-14T05:00:00Z') };
    const due = await withActor(t.app, { userId: w.curatorA.id }, (tx) =>
      escalationDueAt(tx, w.coA, clock as never),
    );
    expect(due?.toISOString()).toBe('2031-01-17T05:00:00.000Z');
  });
});

describe('resubmission', () => {
  async function returned() {
    const topic = await routedToA();
    await decideTopic(t.app, w.curatorA.actor, {
      topicId: topic.topicId,
      expectedRevision: 3,
      kind: 'rework',
      declaration: NO_CONFLICT,
      assessmentSeen: NOT_AI,
      comment: 'Add the volumes.',
    });
    return { ...topic, revision: 4 };
  }

  it('to the same company stays with the same curator and asks for a new score, with no routing', async () => {
    const topic = await returned();
    const jobs = new InMemoryJobQueue();
    const routingEvents = count('tema.routing_events', `topic_id = '${topic.topicId}'`);
    const eventsBefore = await routingEvents(t.owner);
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.resubmitted',
      actions: ['card.edited', 'topic.resubmitted'],
      rows: count('tema.topic_card_versions'),
      act: () =>
        resubmitCard(t.app, w.authorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 4,
          fields: {
            ...SAMPLE_CARD,
            summary: 'Two plants could load 2 Mt of ore a year at one siding.',
            proposed_company_id: w.coA,
          },
          jobs,
        }),
    });
    expect(result).toMatchObject({
      reroutingRequired: false,
      revision: 5,
      cardVersion: 2,
      companyId: w.coA,
      toStage: 'with_curator',
      draftRevision: 2,
    });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      stage: 'with_curator',
      state: 'active',
      curator_id: w.curatorA.id,
      card_version_id: result.cardVersionId,
    });
    expect(await routingEvents(t.owner)).toBe(eventsBefore);
    expect(await lastEntry('topic.resubmitted')).toMatchObject({
      company_id: w.coA,
      actor_id: w.authorA.id,
      actor_role: 'author',
    });
    const committed = await jobs.committed(t.owner);
    expect(committed.map((j) => [j.queue, j.payload])).toEqual([
      ['scoring.score', { topic_id: topic.topicId, revision: 5, trigger: 'resubmission' }],
    ]);
    // The topic is not in the routing queue: no proposal.
    expect(await propose(topic.topicId)).toMatchObject({ status: 'skipped', why: 'not_in_queue' });
    // The new card's texts are the topic's.
    expect((await getOwnTopic(t.app, w.authorA.actor, topic.topicId)).texts.summary).toContain('2 Mt');
  });

  it('to another company goes back to the routing queue, "Re-routing required", topic.resubmitted on the author’s chain', async () => {
    const topic = await returned();
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.resubmitted',
      actions: ['card.edited', 'topic.resubmitted'],
      rows: count('tema.topic_card_versions'),
      act: () =>
        resubmitCard(t.app, w.authorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 4,
          fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
          jobs: new InMemoryJobQueue(),
        }),
    });
    expect(result).toMatchObject({
      reroutingRequired: true,
      revision: 5,
      companyId: w.coB,
      toStage: 'scored',
    });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      stage: 'scored',
      company_id: w.coB,
      business_line_id: null,
      curator_id: null,
      routed_at: null,
    });
    // On the submission company's chain (A), not the new current company (B).
    expect(await lastEntry('topic.resubmitted')).toMatchObject({ company_id: w.coA, actor_role: 'author' });
    expect(await visibleTopics(t.app, w.curatorA)).not.toContain(topic.topicId);
    const queue = await listRoutingQueue(t.app, w.officeH.actor, { companyId: w.holding });
    const row = queue.groups.flatMap((g) => g.topics).find((x) => x.topicId === topic.topicId);
    expect(row).toMatchObject({ reroutingRequired: true, revision: 5, companyId: w.coB });
    // The scoring job proposes a routing again, for the new revision.
    expect(await propose(topic.topicId)).toMatchObject({ status: 'proposed', companyId: w.coB });
  });

  it('is refused for a topic that is not returned, someone else’s or stale', async () => {
    const active = await routedToA();
    const fields = { ...SAMPLE_CARD, proposed_company_id: w.coA };
    const jobs = new InMemoryJobQueue();
    const before = await funnelRows();
    await expect(
      resubmitCard(t.app, w.authorA.actor, { topicId: active.topicId, expectedRevision: 3, fields, jobs }),
    ).rejects.toEqual(code('errors.resubmit.not_returned'));
    const topic = await returned();
    // Returned: the curator has no decision open until the author resubmits.
    await expect(
      declareConflict(t.app, w.curatorA.actor, {
        topicId: topic.topicId,
        expectedRevision: 4,
        hasConflict: false,
        relation: 'none',
      }),
    ).rejects.toEqual(code('errors.decision.not_open'));
    const afterReturn = await funnelRows();
    expect(afterReturn[0]).toBeGreaterThan(before[0] ?? 0);
    await expect(
      resubmitCard(t.app, w.authorB.actor, { topicId: topic.topicId, expectedRevision: 4, fields, jobs }),
    ).rejects.toEqual(code('errors.not_found'));
    await expect(
      resubmitCard(t.app, w.authorA.actor, { topicId: topic.topicId, expectedRevision: 3, fields, jobs }),
    ).rejects.toEqual(code('errors.conflict.stale_revision'));
    await expect(
      resubmitCard(t.app, w.authorA.actor, {
        topicId: topic.topicId,
        expectedRevision: 4,
        fields: { ...fields, confidentiality: 2 },
        jobs,
      }),
    ).rejects.toEqual(code('errors.intake.level_fixed'));
    expect(await funnelRows()).toEqual(afterReturn);
    expect(await jobs.committed(t.owner)).toEqual([]);
  });
});
