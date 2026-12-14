import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { appendAudit, routingProposedBody } from '../src/modules/audit';
import { sql, withActor } from '../src/platform/db';
import { type FunnelWorld, funnelWorld, route, type ScoredTopic, scoredTopic } from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { type Person, SAMPLE_CARD } from './topic-fixtures';

// A topic's log extract (docs/plans/stage-1.md slice 1.4 "Audit conventions" and "Tests", §C.2
// "Topic log extract", §F.0.1, §F.0.2; migration 20261214231200_topic_extract.sql; DB, runs here):
//   - audit.topic_extract returns the topic's entries across every chain that carries them (the
//     submission company's and the topic company's), in time order, with the per-chain status of the
//     last verifier run (not_verified, verified, failed);
//   - actor_id only to a topic.read_log holder; null, with the role code, to a curator and to the
//     author; the curator_id keys of before and after are nulled for them too;
//   - refused when the topic is not visible to the actor (TL002);
//   - one read event per call (subject topic, scope log:<reach>), written first: when it cannot be
//     written, nothing is returned.
// All people, companies and texts are fictional.

let t: TestDatabase;
let w: FunnelWorld;
let topic: ScoredTopic;

interface ExtractRow {
  entry_id: string;
  company_id: string;
  seq: string;
  action: string;
  actor_id: string | null;
  actor_role: string | null;
  subject_type: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  hash: string;
  chain_status: 'not_verified' | 'verified' | 'failed';
  chain_verified_at: Date | null;
}

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
  // Submitted in company A, proposed to company B: topic.registered goes on A's chain, topic.assessed on B's.
  topic = await scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coB,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coB },
  });
  await route(t.app, w.officeH, topic.topicId, {
    revision: 2,
    companyId: w.coB,
    lineId: w.lineB,
    curatorId: w.curatorB.id,
  });
  // An entry that names a curator in its body, as the routing entries of part A2 will (written by the owner,
  // who is not bound by the writer rules).
  await appendAudit(t.owner, {
    companyId: w.coB,
    ...routingProposedBody({
      topicId: topic.topicId,
      submissionId: topic.submissionId,
      proposalId: topic.topicId,
      ruleIds: ['test-entry'],
      settingsVersionId: null,
    }),
    before: { curator_id: null },
    after: {
      topic_id: topic.topicId,
      submission_id: topic.submissionId,
      curator_id: w.curatorB.id,
      rule_ids: ['test-entry'],
    },
    actor: { id: w.officeH.id, role: 'protocol_office' },
  });
});
afterEach(async () => {
  await sql`drop trigger if exists zz_tests_fail_read on audit.read_events`.execute(t.owner);
  await sql`drop function if exists audit.tests_fail_read()`.execute(t.owner);
});
afterAll(async () => {
  await t?.close();
});

function extract(who: Person, topicId = topic.topicId, requestId: string | null = null) {
  return withActor(t.app, { userId: who.id }, async (tx) => {
    const { rows } =
      await sql<ExtractRow>`select * from audit.topic_extract(${topicId}::uuid, ${requestId})`.execute(tx);
    return rows;
  });
}

async function logEvents(actorId: string) {
  return t.owner
    .selectFrom('audit.read_events')
    .select(['company_id', 'actor_role', 'subject_type', 'subject_id', 'scope', 'request_id'])
    .where('actor_id', '=', actorId)
    .where('scope', 'like', 'log:%')
    .orderBy('id')
    .execute();
}

/** Records a verifier run as audit.chain_verified, the way verifyNow does, as the holding's auditor. */
async function verifierRun(companyId: string, scope: 'holding' | 'company', ok: boolean) {
  return withActor(t.app, { userId: w.auditor.id }, (tx) =>
    appendAudit(tx, {
      companyId,
      action: 'audit.chain_verified',
      actor: { id: w.auditor.id, role: 'auditor' },
      subject: { type: 'audit_log', id: companyId },
      after: {
        ok,
        scope,
        problems: ok ? 0 : 1,
        chains: 3,
        entries: 10,
        read_batches: 0,
        anchors: 0,
        witness_files: null,
      },
    }),
  );
}

describe('audit.topic_extract', () => {
  it('returns the entries across chains, with actor IDs for a topic.read_log holder', async () => {
    const rows = await extract(w.auditor, topic.topicId, 'req-log-1');
    const actions = rows.map((r) => [r.action, r.company_id]);
    expect(actions).toEqual([
      ['topic.registered', w.coA],
      ['topic.assessed', w.coB],
      ['topic.routed', w.coB],
      ['routing.proposed', w.coB],
    ]);
    expect(new Set(rows.map((r) => r.company_id)).size).toBe(2);
    expect(rows[0]).toMatchObject({ actor_id: w.authorA.id, actor_role: 'author', subject_type: 'topic' });
    expect(rows[1]).toMatchObject({ actor_id: null, actor_role: 'system' });
    expect(rows[2]).toMatchObject({ actor_id: w.officeH.id, actor_role: 'protocol_office' });
    expect(rows[3]?.after).toMatchObject({ curator_id: w.curatorB.id });
    expect(rows[3]).toMatchObject({ actor_id: w.officeH.id, actor_role: 'protocol_office' });
    for (const r of rows) expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
    // The holding's protocol office and top executive hold topic.read_log too. The author's ID goes only
    // to a holder of topic.read_author_identity: the protocol office, not the top executive (slice 1.4
    // review fix, migration 20261214231500).
    expect((await extract(w.officeH)).map((r) => r.actor_id)).toContain(w.authorA.id);
    const asTop = (await extract(w.topExec)).map((r) => r.actor_id);
    expect(asTop).not.toContain(w.authorA.id);
    expect(asTop).toContain(w.officeH.id);
  });

  it('gives a curator and the author role codes only, never actor IDs or the curator', async () => {
    for (const who of [w.curatorB, w.authorA]) {
      const rows = await extract(who);
      expect(
        rows.map((r) => r.action),
        who.actor.requestId,
      ).toEqual(['topic.registered', 'topic.assessed', 'topic.routed', 'routing.proposed']);
      expect(rows.map((r) => r.actor_id)).toEqual([null, null, null, null]);
      expect(rows.map((r) => r.actor_role)).toEqual([
        'author',
        'system',
        'protocol_office',
        'protocol_office',
      ]);
      expect(rows[2]?.after).toMatchObject({ curator_id: null });
      expect(rows[3]?.after).toMatchObject({ curator_id: null });
      expect(rows[3]?.before).toEqual({ curator_id: null });
      const text = JSON.stringify(rows);
      expect(text).not.toContain(w.curatorB.id);
      expect(text).not.toContain(w.officeH.id);
      if (who !== w.authorA) expect(text).not.toContain(w.authorA.id);
    }
  });

  it('is refused when the topic is not visible to the actor (TL002)', async () => {
    for (const who of [w.curatorA, w.officeA, w.member, w.authorB, w.finance]) {
      await expect(extract(who), who.actor.requestId).rejects.toMatchObject({ code: 'TL002' });
      expect(await logEvents(who.id)).toEqual([]);
    }
  });

  it("records one read event per call, in the reader's reach", async () => {
    const before = await logEvents(w.curatorB.id);
    await extract(w.curatorB, topic.topicId, 'req-log-curator');
    await extract(w.authorA, topic.topicId, 'req-log-author');
    await extract(w.officeH, topic.topicId, 'req-log-office');
    expect((await logEvents(w.curatorB.id)).slice(before.length)).toEqual([
      {
        company_id: w.coB,
        actor_role: 'curator',
        subject_type: 'topic',
        subject_id: topic.topicId,
        scope: 'log:company',
        request_id: 'req-log-curator',
      },
    ]);
    expect((await logEvents(w.authorA.id)).at(-1)).toEqual({
      company_id: w.coA,
      actor_role: 'author',
      subject_type: 'topic',
      subject_id: topic.topicId,
      scope: 'log:own',
      request_id: 'req-log-author',
    });
    expect((await logEvents(w.officeH.id)).at(-1)).toMatchObject({
      company_id: w.coB,
      actor_role: 'protocol_office',
      scope: 'log:subtree',
    });
  });

  it('returns nothing when its read event cannot be written', async () => {
    const before = (await logEvents(w.auditor.id)).length;
    await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
      begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
    await sql`create trigger zz_tests_fail_read before insert on audit.read_events
      for each row execute function audit.tests_fail_read()`.execute(t.owner);
    await expect(extract(w.auditor)).rejects.toThrow(/read event refused by the test/);
    expect(await logEvents(w.auditor.id)).toHaveLength(before);
  });

  it('gives each chain the status of the last verifier run that covered it', async () => {
    // Earlier tests may have recorded runs in this database; this one starts from its own runs.
    const status = async () =>
      Object.fromEntries(
        (await extract(w.auditor)).map((r) => [r.action, [r.chain_status, r.chain_verified_at !== null]]),
      );
    const hadRun = await t.owner
      .selectFrom('audit.entries')
      .select('id')
      .where('action', '=', 'audit.chain_verified')
      .executeTakeFirst();
    if (!hadRun) {
      expect(await status()).toEqual({
        'topic.registered': ['not_verified', false],
        'topic.assessed': ['not_verified', false],
        'topic.routed': ['not_verified', false],
        'routing.proposed': ['not_verified', false],
      });
    }
    // A full run that verified: every chain verified up to it.
    await verifierRun(w.holding, 'holding', true);
    expect(await status()).toEqual({
      'topic.registered': ['verified', true],
      'topic.assessed': ['verified', true],
      'topic.routed': ['verified', true],
      'routing.proposed': ['verified', true],
    });
    // A later one-company run of B that failed: B's chain is failed, A's stays verified.
    await verifierRun(w.coB, 'company', false);
    expect(await status()).toEqual({
      'topic.registered': ['verified', true],
      'topic.assessed': ['failed', true],
      'topic.routed': ['failed', true],
      'routing.proposed': ['failed', true],
    });
    // An entry newer than the last run of its chain is not verified yet.
    await t.worker.transaction().execute((tx) =>
      appendAudit(tx, {
        companyId: w.coA,
        ...routingProposedBody({
          topicId: topic.topicId,
          submissionId: topic.submissionId,
          proposalId: topic.submissionId,
          ruleIds: ['newer-entry'],
          settingsVersionId: null,
        }),
        actor: { id: null, role: 'system' },
      }),
    );
    const rows = await extract(w.auditor);
    expect(rows.at(-1)).toMatchObject({
      action: 'routing.proposed',
      company_id: w.coA,
      chain_status: 'not_verified',
    });
    expect(rows.at(-1)?.chain_verified_at).not.toBeNull();
    // A full run that verified again covers every chain.
    await verifierRun(w.holding, 'holding', true);
    expect(new Set((await extract(w.auditor)).map((r) => r.chain_status))).toEqual(new Set(['verified']));
  });
});
