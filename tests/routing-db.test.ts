import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendAudit, canonicalWrittenBody, routingProposedBody } from '../src/modules/audit';
import { sql, withActor } from '../src/platform/db';
import { verifyLog } from './config-fixtures';
import {
  addLine,
  decide,
  type FunnelWorld,
  funnelWorld,
  resubmit,
  route,
  scoredTopic,
  staff,
  topicRow,
  visibleTopics,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import { type Person, registeredTopic, SAMPLE_CARD } from './topic-fixtures';

// Routing in the database (docs/plans/stage-1.md slice 1.4 "Tests", §B.1 "tema.routing_proposals",
// "tema.routing_events", §B.4, §E.1; migrations 20261214231000_routing.sql and
// 20261214231100_decisions.sql; DB, runs here):
//   - business_lines.keywords_i18n: its CHECK, and a dictionary revision that carries the keywords;
//   - routing proposals: the worker writes them for the current revision with codes only (TR008), and
//     routing.proposed is appended in the same transaction;
//   - tema.route_topic: route and reroute with their events and transitions, the stale revision
//     (TT025), the position (TR003), scope (TR001, TR002), line and department (TR004), curator (TR005),
//     proposal (TR006), and the human canonical English title and summary (TR007);
//   - a curator of company A cannot route or decide for B; routed_at null keeps the topic invisible to
//     curators; tema.routing_candidates (TR010);
//   - resubmission with a company change goes back to scored with routed_at null.
// The audit entries of route, reroute, canonical text and resubmission are the domain's (part A2) and
// are tested there. All people, companies and texts are fictional; settings values are test values.

let t: TestDatabase;
let w: FunnelWorld;

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterAll(async () => {
  await t?.close();
});

/** A scored topic of author A proposed to company A (the card names the company, as intake keeps it). */
function topicOfA(author: Person = w.authorA) {
  return scoredTopic(t, author, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
  });
}

describe('business_lines.keywords_i18n', () => {
  it('accepts keywords per locale and refuses anything else', async () => {
    const ok = await addLine(t, w.coA, 'kw-ok', {
      keywords: { en: ['copper'], ru: ['медь'], 'kk-KZ': ['мыс'] },
    });
    expect(ok).toBeTruthy();
    for (const [i, bad] of [
      { en: 'copper' },
      { EN: ['copper'] },
      { en: [''] },
      { en: ['two\nlines'] },
      { en: [1] },
      ['copper'],
      { en: ['x'.repeat(101)] },
    ].entries()) {
      await expect(
        addLine(t, w.coA, `kw-bad-${i}`, { keywords: bad as unknown as Record<string, string[]> }),
        JSON.stringify(bad),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });

  it('is revisioned with the row: the revision carries the keywords and must match them', async () => {
    const lineId = await addLine(t, w.coA, 'kw-rev');
    await withActor(t.app, { userId: w.officeA.id }, async (tx) => {
      await sql`update tema.business_lines set keywords_i18n = ${JSON.stringify({ en: ['ore'] })}::jsonb,
                       revision = revision + 1 where id = ${lineId}::uuid`.execute(tx);
      await sql`insert into tema.dictionary_revisions (kind, entity_id, company_id, revision, data, changed_by)
                select 'business_line', b.id, b.company_id, b.revision, to_jsonb(b), tema.actor_id()
                  from tema.business_lines b where b.id = ${lineId}::uuid`.execute(tx);
    });
    const rev = await t.owner
      .selectFrom('tema.dictionary_revisions')
      .select(['revision', 'data'])
      .where('entity_id', '=', lineId)
      .executeTakeFirstOrThrow();
    expect(rev.revision).toBe(2);
    expect((rev.data as Record<string, unknown>).keywords_i18n).toEqual({ en: ['ore'] });

    // A revision that leaves the keywords out is not the row's state.
    await expect(
      withActor(t.app, { userId: w.officeA.id }, async (tx) => {
        await sql`update tema.business_lines set keywords_i18n = ${JSON.stringify({ en: ['ore', 'rail'] })}::jsonb,
                         revision = revision + 1 where id = ${lineId}::uuid`.execute(tx);
        await sql`insert into tema.dictionary_revisions (kind, entity_id, company_id, revision, data, changed_by)
                  select 'business_line', b.id, b.company_id, b.revision, to_jsonb(b) - 'keywords_i18n', tema.actor_id()
                    from tema.business_lines b where b.id = ${lineId}::uuid`.execute(tx);
      }),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('is changed by the protocol office of the line company only', async () => {
    await expect(
      withActor(t.app, { userId: w.curatorA.id }, (tx) =>
        sql`update tema.business_lines set keywords_i18n = '{}'::jsonb, revision = revision + 1
             where id = ${w.lineA}::uuid`.execute(tx),
      ),
    ).resolves.toMatchObject({ numAffectedRows: 0n });
  });
});

describe('routing proposals', () => {
  async function propose(
    topicId: string,
    revision: number,
    parts: { company?: string; line?: string | null; curator?: string | null; explanation?: unknown } = {},
  ) {
    return t.worker
      .insertInto('tema.routing_proposals')
      .values({
        topic_id: topicId,
        topic_revision: revision,
        proposed_company_id: parts.company ?? w.coA,
        proposed_business_line_id: parts.line === undefined ? w.lineA : parts.line,
        proposed_department_id: null,
        proposed_curator_id: parts.curator === undefined ? w.curatorA.id : parts.curator,
        settings_version_id: null,
        explanation: JSON.stringify(
          parts.explanation ?? { rule_ids: ['line-keyword:rail', 'single-curator'] },
        ),
      } as never)
      .returning('id')
      .executeTakeFirstOrThrow();
  }

  it('are written by the worker for the current revision, with codes only', async () => {
    const topic = await topicOfA();
    const p = await propose(topic.topicId, topic.revision);
    expect(p.id).toBeTruthy();
    await expect(propose(topic.topicId, 1)).rejects.toMatchObject({ code: 'TR008' });
    // Parts that do not belong together.
    await expect(
      propose(topic.topicId, topic.revision, { line: w.lineB, curator: null }),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(propose(topic.topicId, topic.revision, { curator: w.curatorB.id })).rejects.toMatchObject({
      code: 'TR008',
    });
    await expect(
      propose(topic.topicId, topic.revision, { line: w.lineA2, curator: w.curatorA.id }),
    ).rejects.toMatchObject({ code: 'TR008' });
    // A sentence, a quote or a name is not a code.
    for (const explanation of [
      { rule_ids: ['line-keyword:rail'], matched: 'Shared rail siding' },
      { rule_ids: ['Line keyword'] },
      { rule_ids: 'line-keyword' },
      { matched: ['rail'] },
      { rule_ids: [], note: 'x'.repeat(65) },
    ]) {
      await expect(
        propose(topic.topicId, topic.revision, { explanation }),
        JSON.stringify(explanation),
      ).rejects.toMatchObject({ code: '23514' });
    }
    // Insert-only.
    await expect(
      sql`update tema.routing_proposals set explanation = '{"rule_ids":[]}' where id = ${p.id}::uuid`.execute(
        t.owner,
      ),
    ).rejects.toThrow();
  });

  it('are read by the staff who see the topic, never by its author', async () => {
    const topic = await topicOfA();
    const p = await propose(topic.topicId, topic.revision);
    const read = (who: Person) =>
      withActor(t.app, { userId: who.id }, (tx) =>
        tx.selectFrom('tema.routing_proposals').select('id').where('id', '=', p.id).execute(),
      );
    expect(await read(w.officeA)).toHaveLength(1);
    expect(await read(w.officeH)).toHaveLength(1);
    expect(await read(w.authorA)).toHaveLength(0);
    expect(await read(w.curatorA)).toHaveLength(0); // not routed yet
  });

  it('routing.proposed is appended in the same transaction', async () => {
    const topic = await topicOfA();
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'routing.proposed',
      rows: async (owner) =>
        Number(
          (await sql<{ n: string }>`select count(*)::text as n from tema.routing_proposals`.execute(owner))
            .rows[0]?.n,
        ),
      act: () =>
        t.worker.transaction().execute(async (tx) => {
          const id = randomUUID();
          await tx
            .insertInto('tema.routing_proposals')
            .values({
              id,
              topic_id: topic.topicId,
              topic_revision: topic.revision,
              proposed_company_id: w.coA,
              proposed_business_line_id: w.lineA,
              proposed_department_id: null,
              proposed_curator_id: null,
              settings_version_id: null,
              explanation: JSON.stringify({ rule_ids: ['line-keyword:rail'] }),
            } as never)
            .execute();
          await appendAudit(tx, {
            companyId: w.coA,
            ...routingProposedBody({
              topicId: topic.topicId,
              submissionId: topic.submissionId,
              proposalId: id,
              ruleIds: ['line-keyword:rail'],
              settingsVersionId: null,
            }),
            actor: { id: null, role: 'system' },
          });
          return id;
        }),
    });
    expect(result).toBeTruthy();
    expect((await verifyLog(t)).ok).toBe(true);
  });
});

describe('tema.route_topic', () => {
  it('routes a scored topic: next revision, routing event, transition, followed proposal', async () => {
    const topic = await topicOfA();
    const proposal = await t.worker
      .insertInto('tema.routing_proposals')
      .values({
        topic_id: topic.topicId,
        topic_revision: topic.revision,
        proposed_company_id: w.coA,
        proposed_business_line_id: w.lineA,
        proposed_department_id: w.deptA,
        proposed_curator_id: w.curatorA.id,
        settings_version_id: null,
        explanation: JSON.stringify({ rule_ids: ['line-keyword:rail'] }),
      } as never)
      .returning('id')
      .executeTakeFirstOrThrow();
    const result = await route(t.app, w.officeA, topic.topicId, {
      revision: topic.revision,
      companyId: w.coA,
      lineId: w.lineA,
      departmentId: w.deptA,
      curatorId: w.curatorA.id,
      proposalId: proposal.id,
    });
    expect(result).toMatchObject({
      action: 'route',
      revision: 3,
      followed_proposal: true,
      from_stage: 'scored',
      to_stage: 'with_curator',
      before_company_id: w.coA,
      before_business_line_id: null,
      before_curator_id: null,
    });
    const row = await topicRow(t, topic.topicId);
    expect(row).toMatchObject({
      stage: 'with_curator',
      company_id: w.coA,
      business_line_id: w.lineA,
      department_id: w.deptA,
      curator_id: w.curatorA.id,
      revision: 3,
    });
    expect(row.routed_at).not.toBeNull();
    const event = await t.owner
      .selectFrom('tema.routing_events')
      .selectAll()
      .where('id', '=', result.routing_event_id)
      .executeTakeFirstOrThrow();
    expect(event).toMatchObject({ topic_revision: 3, decided_by: w.officeA.id, followed_proposal: true });
    const transition = await t.owner
      .selectFrom('tema.stage_transitions')
      .select(['action', 'actor_id', 'actor_role'])
      .where('topic_id', '=', topic.topicId)
      .where('revision', '=', 3)
      .executeTakeFirstOrThrow();
    expect(transition).toEqual({ action: 'route', actor_id: w.officeA.id, actor_role: 'protocol_office' });
  });

  it('records a proposal not followed as such', async () => {
    const topic = await topicOfA();
    const proposal = await t.worker
      .insertInto('tema.routing_proposals')
      .values({
        topic_id: topic.topicId,
        topic_revision: topic.revision,
        proposed_company_id: w.coA,
        proposed_business_line_id: w.lineA,
        proposed_department_id: null,
        proposed_curator_id: null,
        settings_version_id: null,
        explanation: JSON.stringify({ rule_ids: [] }),
      } as never)
      .returning('id')
      .executeTakeFirstOrThrow();
    const result = await route(t.app, w.officeA, topic.topicId, {
      revision: topic.revision,
      companyId: w.coA,
      lineId: w.lineA2,
      proposalId: proposal.id,
    });
    expect(result.followed_proposal).toBe(false);
  });

  it('reroutes a topic with its curator, across companies, for the holding office', async () => {
    const topic = await topicOfA();
    await route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA, lineId: w.lineA });
    // Company A's office cannot send it to B.
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 3, companyId: w.coB }),
    ).rejects.toMatchObject({ code: 'TR002' });
    const result = await route(t.app, w.officeH, topic.topicId, {
      revision: 3,
      companyId: w.coB,
      lineId: w.lineB,
      curatorId: w.curatorB.id,
    });
    expect(result).toMatchObject({
      action: 'reroute',
      revision: 4,
      from_stage: 'with_curator',
      before_company_id: w.coA,
      before_business_line_id: w.lineA,
    });
    expect(await topicRow(t, topic.topicId)).toMatchObject({ company_id: w.coB, curator_id: w.curatorB.id });
    // Company A's office no longer sees it, and cannot route it.
    expect(await visibleTopics(t.app, w.officeA)).not.toContain(topic.topicId);
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 4, companyId: w.coA }),
    ).rejects.toMatchObject({ code: 'TR001' });
  });

  it('refuses what the protocol office may not do', async () => {
    const fresh = await registeredTopic(t, w.authorA, { companyId: w.coA, proposedCompanyId: w.coA });
    // Stage new: not scored yet.
    await expect(
      route(t.app, w.officeA, fresh.topicId, { revision: 1, companyId: w.coA }),
    ).rejects.toMatchObject({
      code: 'TR003',
    });
    const topic = await topicOfA();
    // A stale revision.
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 1, companyId: w.coA }),
    ).rejects.toMatchObject({
      code: 'TT025',
    });
    // Not the protocol office.
    for (const who of [w.curatorA, w.topExec, w.auditor, w.member, w.authorA, w.finance]) {
      await expect(
        route(t.app, who, topic.topicId, { revision: 2, companyId: w.coA }),
        who.actor.requestId,
      ).rejects.toMatchObject({ code: 'TR001' });
    }
    // The holding's level-1 office cannot route a level-2 topic.
    const secret = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      confidentiality: 2,
    });
    await expect(
      route(t.app, w.office, secret.topicId, { revision: 2, companyId: w.coA }),
    ).rejects.toMatchObject({
      code: 'TR001',
    });
    // A line or department of another company; an inactive line.
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA, lineId: w.lineB }),
    ).rejects.toMatchObject({ code: 'TR004' });
    const retired = await addLine(t, w.coA, 'retired');
    await sql`update tema.business_lines set active = false, revision = revision + 1 where id = ${retired}::uuid`.execute(
      t.owner,
    );
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA, lineId: retired }),
    ).rejects.toMatchObject({ code: 'TR004' });
    // A curator who is not a candidate there: of another company, of another line, below the level.
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA, curatorId: w.curatorB.id }),
    ).rejects.toMatchObject({ code: 'TR005' });
    await expect(
      route(t.app, w.officeA, topic.topicId, {
        revision: 2,
        companyId: w.coA,
        lineId: w.lineA,
        curatorId: w.curatorA2.id,
      }),
    ).rejects.toMatchObject({ code: 'TR005' });
    await expect(
      route(t.app, w.officeA, secret.topicId, { revision: 2, companyId: w.coA, curatorId: w.curatorA2.id }),
    ).rejects.toMatchObject({ code: 'TR005' });
    // A proposal of another topic.
    const other = await topicOfA();
    const proposal = await t.worker
      .insertInto('tema.routing_proposals')
      .values({
        topic_id: other.topicId,
        topic_revision: other.revision,
        proposed_company_id: w.coA,
        proposed_business_line_id: null,
        proposed_department_id: null,
        proposed_curator_id: null,
        settings_version_id: null,
        explanation: JSON.stringify({ rule_ids: [] }),
      } as never)
      .returning('id')
      .executeTakeFirstOrThrow();
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA, proposalId: proposal.id }),
    ).rejects.toMatchObject({ code: 'TR006' });
    // Nothing moved.
    expect(await topicRow(t, topic.topicId)).toMatchObject({ stage: 'scored', revision: 2, routed_at: null });
  });

  it('is the only writer of routing events and route transitions', async () => {
    const topic = await topicOfA();
    await expect(
      withActor(t.app, { userId: w.officeA.id }, (tx) =>
        sql`insert into tema.routing_events (topic_id, topic_revision, company_id, decided_by)
            values (${topic.topicId}::uuid, 3, ${w.coA}::uuid, ${w.officeA.id}::uuid)`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      withActor(t.app, { userId: w.officeA.id }, (tx) =>
        sql`update tema.topics set routed_at = now() where id = ${topic.topicId}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('the human canonical English title and summary (AC11 while machine translation is off)', () => {
  async function russianTopic() {
    return scoredTopic(t, w.authorA, {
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
  }

  // The row and, as the domain does (pipeline/canonical.ts), its content.canonical_written entry in the
  // same transaction: the database requires it at commit (TJ001).
  async function writeCanonical(who: Person, cardVersionId: string, field: string, text: string) {
    return withActor(t.app, { userId: who.id }, async (tx) => {
      const row = await tx
        .insertInto('tema.content_texts')
        .values({
          owner_type: 'card',
          owner_id: cardVersionId,
          field,
          locale: 'en',
          text,
          engine: 'human',
          is_original: false,
          is_canonical: true,
        } as never)
        .returning(['id', 'source_sha256', 'created_by'])
        .executeTakeFirstOrThrow();
      const topic = await tx
        .selectFrom('tema.topic_card_versions as v')
        .innerJoin('tema.topics as tp', 'tp.id', 'v.topic_id')
        .select(['tp.id', 'tp.submission_id', 'tp.company_id', 'tp.author_company_id'])
        .where('v.id', '=', cardVersionId)
        .executeTakeFirstOrThrow();
      const own = who.actor.roles.some((r) => r.role === 'author');
      await appendAudit(tx, {
        companyId: own ? topic.author_company_id : topic.company_id,
        ...canonicalWrittenBody({
          textId: row.id,
          topicId: topic.id,
          submissionId: topic.submission_id,
          cardVersionId,
          field: field as 'title' | 'summary',
          locale: 'en',
          sourceSha256: row.source_sha256,
        }),
        actor: { id: who.id, role: own ? 'author' : 'protocol_office' },
        requestId: null,
      });
      return row;
    });
  }

  it('routing waits for the English title and summary written by a person (TR007)', async () => {
    const topic = await russianTopic();
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA }),
    ).rejects.toMatchObject({
      code: 'TR007',
    });
    const title = await writeCanonical(
      w.officeA,
      topic.cardVersionId,
      'title',
      'Shared rail siding for two plants',
    );
    const original = await t.owner
      .selectFrom('tema.content_texts')
      .select('source_sha256')
      .where('owner_id', '=', topic.cardVersionId)
      .where('field', '=', 'title')
      .where('is_original', '=', true)
      .executeTakeFirstOrThrow();
    expect(title).toEqual({
      id: expect.any(String),
      source_sha256: original.source_sha256,
      created_by: w.officeA.id,
    });
    await expect(
      route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA }),
    ).rejects.toMatchObject({
      code: 'TR007',
    });
    // The author may write it too.
    await writeCanonical(
      w.authorA,
      topic.cardVersionId,
      'summary',
      'Two plants could load ore at one siding.',
    );
    const result = await route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA });
    expect(result.action).toBe('route');
  });

  it('is written by the topic author or its protocol office only, for a non-English original', async () => {
    const topic = await russianTopic();
    const officeB = await staff(t, 'office-b-canonical', [
      { role: 'protocol_office', companyId: w.coB, level: 2 },
    ]);
    for (const who of [w.curatorA, officeB, w.authorB, w.topExec]) {
      await expect(
        writeCanonical(who, topic.cardVersionId, 'title', 'An English title'),
        who.actor.requestId,
      ).rejects.toMatchObject({ code: 'TX004' });
    }
    await expect(
      writeCanonical(w.officeA, topic.cardVersionId, 'ask', 'An English ask'),
    ).rejects.toMatchObject({
      code: 'TX009',
    });
    const english = await topicOfA();
    await expect(
      writeCanonical(w.officeA, english.cardVersionId, 'title', 'Another title'),
    ).rejects.toMatchObject({
      code: 'TX009',
    });
    // Insert-only, as every content text.
    const row = await writeCanonical(w.officeA, topic.cardVersionId, 'title', 'Shared siding');
    await expect(
      sql`update tema.content_texts set text = 'Changed' where id = ${row.id}::uuid`.execute(t.owner),
    ).rejects.toThrow();
  });
});

describe('who sees and moves a routed topic', () => {
  it('routed_at null keeps the topic invisible to curators and department members', async () => {
    const topic = await topicOfA();
    for (const who of [w.curatorA, w.curatorA2, w.member]) {
      expect(await visibleTopics(t.app, who), who.actor.requestId).not.toContain(topic.topicId);
    }
    expect(await visibleTopics(t.app, w.officeA)).toContain(topic.topicId);
    expect(await visibleTopics(t.app, w.topExec)).toContain(topic.topicId);
    expect(await visibleTopics(t.app, w.auditor)).toContain(topic.topicId);
    await route(t.app, w.officeA, topic.topicId, {
      revision: 2,
      companyId: w.coA,
      lineId: w.lineA,
      departmentId: w.deptA,
    });
    expect(await visibleTopics(t.app, w.curatorA)).toContain(topic.topicId);
    expect(await visibleTopics(t.app, w.member)).toContain(topic.topicId);
    // Another line's curator sees it only when assigned.
    expect(await visibleTopics(t.app, w.curatorA2)).not.toContain(topic.topicId);
    expect(await visibleTopics(t.app, w.curatorB)).not.toContain(topic.topicId);
    expect(await visibleTopics(t.app, w.finance)).not.toContain(topic.topicId);
  });

  it('a curator of company A cannot route or decide for company B', async () => {
    const topicB = await scoredTopic(t, w.authorB, {
      companyId: w.coB,
      proposedCompanyId: w.coB,
      fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
    });
    await expect(
      route(t.app, w.curatorA, topicB.topicId, { revision: 2, companyId: w.coB }),
    ).rejects.toMatchObject({
      code: 'TR001',
    });
    await route(t.app, w.officeH, topicB.topicId, {
      revision: 2,
      companyId: w.coB,
      curatorId: w.curatorB.id,
    });
    await expect(
      decide(t.app, w.curatorA, topicB.topicId, { revision: 3, kind: 'take' }),
    ).rejects.toMatchObject({
      code: 'TK004',
    });
    await expect(
      decide(t.app, w.curatorA, topicB.topicId, {
        revision: 3,
        kind: 'reject',
        reasonId: w.reasons.holding,
        comment: 'No',
      }),
    ).rejects.toMatchObject({ code: 'TK004' });
    expect(await topicRow(t, topicB.topicId)).toMatchObject({ stage: 'with_curator', revision: 3 });
    // Company B's curator can.
    const taken = await decide(t.app, w.curatorB, topicB.topicId, { revision: 3, kind: 'take' });
    expect(taken).toMatchObject({ to_stage: 'department_review', to_state: 'active' });
  });
});

describe('tema.routing_candidates', () => {
  it('lists the curators of the company and line for its protocol office and the worker', async () => {
    const extra = await staff(t, 'curator-a1-all', [{ role: 'curator', companyId: w.coA1 }]);
    const holdingCurator = await staff(t, 'curator-h', [{ role: 'curator', companyId: w.holding, level: 3 }]);
    const noFactor = await staff(t, 'curator-nf', [{ role: 'curator', companyId: w.coA }], {
      secondFactor: false,
    });
    const candidates = async (who: Person | 'worker', company: string, line: string | null) => {
      const query = sql<{ user_id: string; default_curator: boolean; max_confidentiality: number }>`
        select * from tema.routing_candidates(${company}::uuid, ${line}::uuid)`;
      const { rows } =
        who === 'worker'
          ? await query.execute(t.worker)
          : await withActor(t.app, { userId: who.id }, (tx) => query.execute(tx));
      return rows;
    };
    const onLineA = (await candidates(w.officeA, w.coA, w.lineA)).map((r) => r.user_id);
    expect(onLineA).toContain(w.curatorA.id);
    expect(onLineA).toContain(holdingCurator.id);
    expect(onLineA).not.toContain(w.curatorA2.id);
    expect(onLineA).not.toContain(w.curatorB.id);
    expect(onLineA).not.toContain(extra.id);
    expect(onLineA).not.toContain(noFactor.id);
    const inA1 = (await candidates('worker', w.coA1, null)).map((r) => r.user_id);
    expect(inA1).toContain(extra.id);
    expect(inA1).toContain(holdingCurator.id);
    expect(inA1).not.toContain(w.curatorA.id); // a line curator of the parent: not for a topic without its line
    const row = (await candidates(w.officeH, w.coA, w.lineA)).find((r) => r.user_id === holdingCurator.id);
    expect(row).toMatchObject({ max_confidentiality: 3, default_curator: false });
    // Only the protocol office of that company.
    await expect(candidates(w.officeA, w.coB, null)).rejects.toMatchObject({ code: 'TR010' });
    await expect(candidates(w.curatorA, w.coA, w.lineA)).rejects.toMatchObject({ code: 'TR010' });
  });

  it('marks the line default curator', async () => {
    const lineD = await addLine(t, w.coB, 'line-default', { defaultCuratorId: w.curatorB.id });
    const { rows } = await sql<{ user_id: string; default_curator: boolean }>`
      select * from tema.routing_candidates(${w.coB}::uuid, ${lineD}::uuid)`.execute(t.worker);
    expect(rows.find((r) => r.user_id === w.curatorB.id)?.default_curator).toBe(true);
  });
});

describe('resubmission', () => {
  it('with a company change goes back to scored, unrouted, for the protocol office', async () => {
    const topic = await topicOfA();
    await route(t.app, w.officeA, topic.topicId, {
      revision: 2,
      companyId: w.coA,
      lineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'rework',
      comment: 'Add the volumes.',
    });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      state: 'returned',
      stage: 'with_curator',
      revision: 4,
    });
    const result = await resubmit(t.app, w.authorA, topic, 4, {
      ...SAMPLE_CARD,
      summary: 'Two plants could load 2 Mt of ore a year at one siding.',
      proposed_company_id: w.coB,
    });
    expect(result).toMatchObject({
      action: 'resubmit_reroute',
      rerouting_required: true,
      version: 2,
      revision: 5,
      company_id: w.coB,
      from_stage: 'with_curator',
      from_state: 'returned',
      to_stage: 'scored',
      to_state: 'active',
    });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      stage: 'scored',
      state: 'active',
      company_id: w.coB,
      business_line_id: null,
      department_id: null,
      curator_id: null,
      routed_at: null,
      card_version_id: result.card_version_id,
    });
    expect(await visibleTopics(t.app, w.curatorA)).not.toContain(topic.topicId);
    // Back in the routing queue: the holding office routes it again.
    const again = await route(t.app, w.officeH, topic.topicId, { revision: 5, companyId: w.coB });
    expect(again.action).toBe('route');
  });

  it('without a company change stays with the same curator', async () => {
    const topic = await topicOfA();
    await route(t.app, w.officeA, topic.topicId, {
      revision: 2,
      companyId: w.coA,
      lineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'rework',
      comment: 'Add the volumes.',
    });
    const result = await resubmit(t.app, w.authorA, topic, 4, {
      ...SAMPLE_CARD,
      summary: 'Two plants could load 2 Mt of ore a year at one siding.',
      proposed_company_id: w.coA,
    });
    expect(result).toMatchObject({ action: 'resubmit', rerouting_required: false, to_stage: 'with_curator' });
    expect(await topicRow(t, topic.topicId)).toMatchObject({
      stage: 'with_curator',
      state: 'active',
      company_id: w.coA,
      curator_id: w.curatorA.id,
    });
    expect((await topicRow(t, topic.topicId)).routed_at).not.toBeNull();
  });

  it("is the author's, of a returned topic, at its revision", async () => {
    const topic = await topicOfA();
    await expect(
      resubmit(t.app, w.authorA, topic, 2, { ...SAMPLE_CARD, proposed_company_id: w.coA }),
    ).rejects.toMatchObject({ code: 'TS007' });
    await route(t.app, w.officeA, topic.topicId, { revision: 2, companyId: w.coA, lineId: w.lineA });
    await decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'rework', comment: 'More detail.' });
    await expect(
      withActor(t.app, { userId: w.authorB.id }, (tx) =>
        sql`select * from tema.resubmit_topic(${topic.topicId}::uuid, 4, null)`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TT027' });
    await expect(
      resubmit(t.app, w.authorA, topic, 3, { ...SAMPLE_CARD, proposed_company_id: w.coA }),
    ).rejects.toMatchObject({ code: 'TT025' });
  });
});
