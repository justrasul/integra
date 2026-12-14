import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sql, withActor } from '../src/platform/db';
import {
  decide,
  type FunnelWorld,
  funnelWorld,
  route,
  type ScoredTopic,
  scoredTopic,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { addAuthor, type Person, SAMPLE_CARD } from './topic-fixtures';

// The parties at the conflict-declaration step (docs/plans/stage-1.md slice 1.4 "Parties at the
// conflict step" and "Tests", §B.4, §F.0.2; migration 20261214231100_decisions.sql; DB, runs here):
//   - tema.conflict_parties returns the author and the sponsor who issued the author's access code, with
//     their companies, to a decider of the topic (the curator; the top executive on an escalated topic);
//   - refused without topic.read_parties_for_conflict, and on a topic the actor cannot decide on (TL001);
//   - one read event per call (subject topic, scope conflict_parties:<reach>), written first in the
//     caller's transaction: when it cannot be written, nothing is returned.
// The caller records no read event of its own for this read. All people and companies are fictional.

let t: TestDatabase;
let w: FunnelWorld;
let author: Person;
let sponsorCodeCompany = '';

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
  // An external author who joined with an access code issued by company A's protocol office.
  author = await addAuthor(t, 'author-with-code', w.coA, { maxLevel: 1 });
  const code = await t.owner
    .insertInto('tema.access_codes')
    .values({
      company_id: w.coA,
      code_hash: 'a'.repeat(64),
      code_hint: 'AB12',
      label: 'Fictional supplier day',
      issued_by: w.officeA.id,
      expires_at: new Date(Date.now() + 86_400_000),
    } as never)
    .returning(['id', 'company_id'])
    .executeTakeFirstOrThrow();
  sponsorCodeCompany = code.company_id;
  await t.owner
    .insertInto('tema.access_code_redemptions')
    .values({ access_code_id: code.id, company_id: w.coA, user_id: author.id } as never)
    .execute();
});
afterEach(async () => {
  await sql`drop trigger if exists zz_tests_fail_read on audit.read_events`.execute(t.owner);
  await sql`drop function if exists audit.tests_fail_read()`.execute(t.owner);
});
afterAll(async () => {
  await t?.close();
});

async function routedTopic(by: Person = author): Promise<ScoredTopic> {
  const topic = await scoredTopic(t, by, {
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

interface Party {
  party: string;
  user_id: string;
  display_name: string;
  company_id: string | null;
}

function parties(who: Person, topicId: string, requestId: string | null = null) {
  return withActor(t.app, { userId: who.id }, async (tx) => {
    const { rows } =
      await sql<Party>`select * from tema.conflict_parties(${topicId}::uuid, ${requestId})`.execute(tx);
    return rows;
  });
}

async function eventsOn(topicId: string) {
  return t.owner
    .selectFrom('audit.read_events')
    .select(['company_id', 'actor_id', 'actor_role', 'subject_type', 'subject_id', 'scope', 'request_id'])
    .where('subject_id', '=', topicId)
    .orderBy('id')
    .execute();
}

async function failReadEvents(): Promise<void> {
  await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
    begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
  await sql`create trigger zz_tests_fail_read before insert on audit.read_events
    for each row execute function audit.tests_fail_read()`.execute(t.owner);
}

async function name(userId: string): Promise<string> {
  return (
    await t.owner
      .selectFrom('tema.users')
      .select('display_name')
      .where('id', '=', userId)
      .executeTakeFirstOrThrow()
  ).display_name;
}

describe('tema.conflict_parties', () => {
  it('gives the curator the author and the sponsor with their companies, logged once per call', async () => {
    const topic = await routedTopic();
    const rows = await parties(w.curatorA, topic.topicId, 'req-parties-1');
    expect(rows).toEqual([
      { party: 'author', user_id: author.id, display_name: await name(author.id), company_id: w.coA },
      {
        party: 'sponsor',
        user_id: w.officeA.id,
        display_name: await name(w.officeA.id),
        company_id: sponsorCodeCompany,
      },
    ]);
    await parties(w.curatorA, topic.topicId, 'req-parties-2');
    expect(await eventsOn(topic.topicId)).toEqual([
      {
        company_id: w.coA,
        actor_id: w.curatorA.id,
        actor_role: 'curator',
        subject_type: 'topic',
        subject_id: topic.topicId,
        scope: 'conflict_parties:company',
        request_id: 'req-parties-1',
      },
      {
        company_id: w.coA,
        actor_id: w.curatorA.id,
        actor_role: 'curator',
        subject_type: 'topic',
        subject_id: topic.topicId,
        scope: 'conflict_parties:company',
        request_id: 'req-parties-2',
      },
    ]);
  });

  it('gives an author without an access code alone', async () => {
    const topic = await routedTopic(w.authorA);
    expect((await parties(w.curatorA, topic.topicId)).map((r) => [r.party, r.user_id])).toEqual([
      ['author', w.authorA.id],
    ]);
  });

  it('is refused without the permission, and on a topic the actor cannot decide on (TL001)', async () => {
    const topic = await routedTopic();
    // Staff who see the topic but do not decide on it.
    for (const who of [w.officeA, w.officeH, w.auditor, w.member, w.topExec]) {
      await expect(parties(who, topic.topicId), who.actor.requestId).rejects.toMatchObject({ code: 'TL001' });
    }
    // Curators who cannot decide on it, the author, and someone with no topic role.
    for (const who of [w.curatorA2, w.curatorB, author, w.finance]) {
      await expect(parties(who, topic.topicId), who.actor.requestId).rejects.toMatchObject({ code: 'TL001' });
    }
    expect(await eventsOn(topic.topicId)).toEqual([]);
  });

  it('gives the top executive the parties of an escalated topic, in the subtree reach', async () => {
    const topic = await routedTopic();
    await decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'escalate' });
    // The curator no longer decides on it.
    await expect(parties(w.curatorA, topic.topicId)).rejects.toMatchObject({ code: 'TL001' });
    expect((await parties(w.topExec, topic.topicId)).map((r) => r.party)).toEqual(['author', 'sponsor']);
    expect(await eventsOn(topic.topicId)).toEqual([
      expect.objectContaining({
        actor_id: w.topExec.id,
        actor_role: 'top_executive',
        scope: 'conflict_parties:subtree',
      }),
    ]);
  });

  it('returns nothing when its read event cannot be written', async () => {
    const topic = await routedTopic();
    await failReadEvents();
    await expect(parties(w.curatorA, topic.topicId)).rejects.toThrow(/read event refused by the test/);
    expect(await eventsOn(topic.topicId)).toEqual([]);
  });
});
