import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendAudit,
  listTopicReadEvents,
  TOPIC_READ_EVENTS_LIMIT,
  topicRoutedBody,
} from '../src/modules/audit';
import { hasWords } from '../src/modules/content';
import { getStaffTopic, readTopicRow, topicAuthoredBy } from '../src/modules/pipeline';
import { sql, type Tx, withActor } from '../src/platform/db';
import {
  decide,
  declareInTx,
  type FunnelWorld,
  funnelWorld,
  NOT_AI_SEEN,
  newAuthorDraft,
  route,
  type ScoredTopic,
  scoredTopic,
  writeOwnedText,
} from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { type Person, SAMPLE_CARD } from './topic-fixtures';

// Review fixes of slice 1.4 in the database (docs/plans/stage-1.md slice 1.4 "Review fixes"; migrations
// 20261214231300 to 20261214231700; DB, runs here):
//   - a topic move, a conflict declaration and a person's canonical text commit only with their audit
//     entry from the same transaction (TJ001): a tema_app session that calls the function and commits
//     without the entry is refused, the topic is unchanged;
//   - staff without topic.read_author_identity cannot read the author's row in tema.users; the protocol
//     office and the auditor can; staff still read their staff colleagues;
//   - the log extract gives the author's actor ID only with topic.read_author_identity (not to the top
//     executive), and gives the author no conflict.declared entry;
//   - the topic row the application loads carries the author's ID for the author and the system only;
//   - the auditor's reads list says when it left older reads out;
//   - the staff view gives a decider the author's locale for the preview (none to other readers);
//   - tema.topic_author_locale gives a person who sees the topic the author's locale code (TL002 else);
//   - a decision comment or conflict note without a letter or digit is refused (content_texts_words), and
//     the application's hasWords agrees with the database on the same strings.
// All people, companies and texts are fictional.

let t: TestDatabase;
let w: FunnelWorld;

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterAll(async () => {
  await t?.close();
});

async function scored(): Promise<ScoredTopic> {
  return scoredTopic(t, w.authorA, {
    companyId: w.coA,
    proposedCompanyId: w.coA,
    fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
  });
}

async function routed(): Promise<ScoredTopic> {
  const topic = await scored();
  await route(t.app, w.officeA, topic.topicId, {
    revision: 2,
    companyId: w.coA,
    lineId: w.lineA,
    curatorId: w.curatorA.id,
  });
  return { ...topic, revision: 3 };
}

async function revisionOf(topicId: string): Promise<number> {
  const row = await t.owner
    .selectFrom('tema.topics')
    .select('revision')
    .where('id', '=', topicId)
    .executeTakeFirstOrThrow();
  return row.revision;
}

function asActor<T>(who: Person, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withActor(t.app, { userId: who.id }, fn);
}

describe('funnel changes need their audit entry at commit (TJ001)', () => {
  it('refuses a route committed without topic.routed', async () => {
    const topic = await scored();
    await expect(
      asActor(w.officeA, (tx) =>
        sql`select * from tema.route_topic(${topic.topicId}::uuid, 2, ${w.coA}::uuid, ${w.lineA}::uuid,
                                             null, ${w.curatorA.id}::uuid, null)`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TJ001' });
    expect(await revisionOf(topic.topicId)).toBe(2);
  });

  it('refuses a declaration committed without conflict.declared', async () => {
    const topic = await routed();
    await expect(
      asActor(w.curatorA, (tx) =>
        tx
          .insertInto('tema.conflict_declarations')
          .values({
            topic_id: topic.topicId,
            topic_revision: 3,
            user_id: w.curatorA.id,
            has_conflict: false,
            relation: 'none',
            note_text_id: null,
          } as never)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TJ001' });
  });

  it('refuses a decision committed without its topic entry', async () => {
    const topic = await routed();
    const declarationId = await asActor(w.curatorA, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, role: 'curator' }),
    );
    await expect(
      asActor(w.curatorA, (tx) =>
        sql`select * from tema.decide_topic(${topic.topicId}::uuid, 3, gen_random_uuid(), ${declarationId}::uuid,
                                              'take', 'curator', null, null,
                                              ${JSON.stringify(NOT_AI_SEEN)}::jsonb, null)`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TJ001' });
    expect(await revisionOf(topic.topicId)).toBe(3);
    const decisions = await t.owner
      .selectFrom('tema.decisions')
      .select('id')
      .where('topic_id', '=', topic.topicId)
      .execute();
    expect(decisions).toEqual([]);
  });

  it('refuses a resubmission committed without topic.resubmitted', async () => {
    const topic = await routed();
    await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'rework',
      comment: 'Please add the volumes.',
    });
    const fields = { ...SAMPLE_CARD, title: 'A siding with volumes', proposed_company_id: w.coA };
    await expect(
      asActor(w.authorA, async (tx) => {
        await newAuthorDraft(tx, topic.submissionId, fields);
        const { rows } = await sql<{ card_version_id: string }>`
          select card_version_id from tema.resubmit_topic(${topic.topicId}::uuid, 4, null)`.execute(tx);
        for (const field of ['title', 'summary'] as const) {
          await tx
            .insertInto('tema.content_texts')
            .values({
              owner_type: 'card',
              owner_id: rows[0]?.card_version_id,
              field,
              locale: 'en',
              text: fields[field],
              engine: 'original',
              is_original: true,
            } as never)
            .execute();
        }
      }),
    ).rejects.toMatchObject({ code: 'TJ001' });
    expect(await revisionOf(topic.topicId)).toBe(4);
  });

  it('refuses a canonical text committed without content.canonical_written', async () => {
    const topic = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      language: 'ru',
      fields: {
        ...SAMPLE_CARD,
        title: 'Общий тупик',
        summary: 'Два завода на одном тупике.',
        proposed_company_id: w.coA,
      },
    });
    await expect(
      asActor(w.officeA, (tx) =>
        tx
          .insertInto('tema.content_texts')
          .values({
            owner_type: 'card',
            owner_id: topic.cardVersionId,
            field: 'title',
            locale: 'en',
            text: 'A shared siding',
            engine: 'human',
            is_original: false,
            is_canonical: true,
          } as never)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TJ001' });
  });

  it('does not take an entry of another revision or action as the move’s', async () => {
    const topic = await scored();
    await expect(
      asActor(w.officeA, async (tx) => {
        await sql`select * from tema.route_topic(${topic.topicId}::uuid, 2, ${w.coA}::uuid, ${w.lineA}::uuid,
                                                   null, ${w.curatorA.id}::uuid, null)`.execute(tx);
        // A body for revision 2 (the one before the move) does not name the transition of revision 3.
        const body = topicRoutedBody({
          action: 'route',
          topicId: topic.topicId,
          submissionId: topic.submissionId,
          routingEventId: crypto.randomUUID(),
          proposalId: null,
          followedProposal: false,
          before: {
            companyId: w.coA,
            businessLineId: null,
            departmentId: null,
            curatorId: null,
            stage: 'scored',
          },
          after: { companyId: w.coA, businessLineId: w.lineA, departmentId: null, curatorId: w.curatorA.id },
          toStage: 'routed',
          revision: 2,
        });
        await appendAudit(tx, {
          companyId: w.coA,
          action: body.action,
          subject: body.subject,
          before: body.before,
          after: body.after,
          actor: { id: w.officeA.id, role: 'protocol_office' },
          requestId: null,
        });
      }),
    ).rejects.toMatchObject({ code: 'TJ001' });
    expect(await revisionOf(topic.topicId)).toBe(2);
  });
});

describe("the author's row in tema.users", () => {
  async function seesAuthor(who: Person): Promise<boolean> {
    const rows = await asActor(who, (tx) =>
      tx
        .selectFrom('tema.users')
        .select(['id', 'display_name', 'email'])
        .where('id', '=', w.authorA.id)
        .execute(),
    );
    return rows.length === 1;
  }

  it('is hidden from curators, department members and the top executive, shown to the office and the auditor', async () => {
    await routed();
    for (const who of [w.curatorA, w.curatorA2, w.member, w.topExec, w.finance]) {
      expect(await seesAuthor(who), who.actor.requestId).toBe(false);
    }
    for (const who of [w.officeA, w.officeH, w.auditor, w.authorA]) {
      expect(await seesAuthor(who), who.actor.requestId).toBe(true);
    }
  });

  it('still shows staff colleagues to staff', async () => {
    const colleagues = await asActor(w.curatorA, (tx) =>
      tx
        .selectFrom('tema.users')
        .select('id')
        .where('id', 'in', [w.curatorA2.id, w.member.id, w.officeA.id])
        .execute(),
    );
    expect(colleagues.map((r) => r.id).sort()).toEqual([w.curatorA2.id, w.member.id, w.officeA.id].sort());
  });
});

describe('the topic row in staff memory (readTopicRow)', () => {
  it("carries the author's ID for the author and the system, not for staff", async () => {
    const topic = await routed();
    for (const who of [w.curatorA, w.officeA, w.topExec, w.auditor]) {
      const row = await asActor(who, (tx) => readTopicRow(tx, topic.topicId));
      expect(row?.topicId, who.actor.requestId).toBe(topic.topicId);
      expect(row?.authorId, who.actor.requestId).toBeNull();
    }
    expect((await asActor(w.authorA, (tx) => readTopicRow(tx, topic.topicId)))?.authorId).toBe(w.authorA.id);
    const asSystem = await t.worker.transaction().execute((tx) => readTopicRow(tx, topic.topicId));
    expect(asSystem?.authorId).toBe(w.authorA.id);
    // The routing form asks whether a person wrote the topic and gets yes or no.
    expect(await asActor(w.officeA, (tx) => topicAuthoredBy(tx, topic.topicId, w.authorA.id))).toBe(true);
    expect(await asActor(w.officeA, (tx) => topicAuthoredBy(tx, topic.topicId, w.curatorA.id))).toBe(false);
  });
});

interface ExtractRow {
  action: string;
  actor_id: string | null;
  actor_role: string | null;
  after: Record<string, unknown> | null;
}

function extract(who: Person, topicId: string): Promise<ExtractRow[]> {
  return asActor(who, async (tx) => {
    const { rows } = await sql<ExtractRow>`
      select action, actor_id, actor_role, after from audit.topic_extract(${topicId}::uuid)`.execute(tx);
    return rows;
  });
}

describe('the log extract and the author', () => {
  it("gives the author's actor ID only with topic.read_author_identity", async () => {
    const topic = await routed();
    await decide(t.app, w.curatorA, topic.topicId, { revision: 3, kind: 'escalate' });
    const authorEntries = (rows: ExtractRow[]) => rows.filter((r) => r.actor_role === 'author');
    // The top executive holds topic.read_log, not topic.read_author_identity.
    const asTop = await extract(w.topExec, topic.topicId);
    expect(authorEntries(asTop).length).toBeGreaterThan(0);
    expect(authorEntries(asTop).every((r) => r.actor_id === null)).toBe(true);
    // Other actors stay visible to the holder.
    expect(asTop.find((r) => r.action === 'topic.escalated')?.actor_id).toBe(w.curatorA.id);
    for (const who of [w.auditor, w.officeA]) {
      const rows = authorEntries(await extract(who, topic.topicId));
      expect(rows.length, who.actor.requestId).toBeGreaterThan(0);
      expect(
        rows.every((r) => r.actor_id === w.authorA.id),
        who.actor.requestId,
      ).toBe(true);
    }
  });

  it("gives the author no decider's conflict declaration", async () => {
    const topic = await routed();
    await asActor(w.curatorA, (tx) =>
      declareInTx(tx, w.curatorA.id, topic.topicId, {
        revision: 3,
        hasConflict: true,
        relation: 'family',
        role: 'curator',
      }),
    );
    const asAuthor = await extract(w.authorA, topic.topicId);
    expect(asAuthor.map((r) => r.action)).not.toContain('conflict.declared');
    expect(JSON.stringify(asAuthor)).not.toContain('family');
    const asOffice = await extract(w.officeA, topic.topicId);
    expect(asOffice.find((r) => r.action === 'conflict.declared')?.after).toMatchObject({
      has_conflict: true,
      relation: 'family',
    });
  });
});

describe("the auditor's reads list", () => {
  it('says when older reads were left out (TOPIC_READ_EVENTS_LIMIT)', async () => {
    const topic = await routed();
    const first = await listTopicReadEvents(t.app, w.auditor.actor, topic.topicId);
    expect(first.truncated).toBe(false);
    const missing = TOPIC_READ_EVENTS_LIMIT + 1 - first.events.length;
    await sql`insert into audit.read_events (company_id, actor_id, actor_role, subject_type, subject_id, scope)
              select ${w.coA}::uuid, ${w.curatorA.id}::uuid, 'curator', 'topic', ${topic.topicId}, 'card:company'
                from generate_series(1, ${missing}::int)`.execute(t.owner);
    const all = await listTopicReadEvents(t.app, w.auditor.actor, topic.topicId);
    expect(all.events).toHaveLength(TOPIC_READ_EVENTS_LIMIT);
    expect(all.truncated).toBe(true);
  });
});

describe('the decider preview locale on the staff view', () => {
  it("is the author's locale for a decider, none for a reader without a decision", async () => {
    const topic = await routed();
    await sql`update tema.users set locale = 'ru' where id = ${w.authorA.id}::uuid`.execute(t.owner);
    try {
      expect((await getStaffTopic(t.app, w.curatorA.actor, topic.topicId)).authorLocale).toBe('ru');
      expect((await getStaffTopic(t.app, w.auditor.actor, topic.topicId)).authorLocale).toBeNull();
    } finally {
      await sql`update tema.users set locale = 'en' where id = ${w.authorA.id}::uuid`.execute(t.owner);
    }
  });
});

describe('tema.topic_author_locale', () => {
  it("gives a person who sees the topic the author's locale code, nobody else (TL002)", async () => {
    const topic = await routed();
    await sql`update tema.users set locale = 'kk' where id = ${w.authorA.id}::uuid`.execute(t.owner);
    try {
      for (const who of [w.curatorA, w.officeA, w.topExec, w.auditor, w.authorA]) {
        const locale = await asActor(who, async (tx) => {
          const { rows } = await sql<{ locale: string }>`
            select tema.topic_author_locale(${topic.topicId}::uuid) as locale`.execute(tx);
          return rows[0]?.locale;
        });
        expect(locale, who.actor.requestId).toBe('kk');
      }
      for (const who of [w.curatorB, w.curatorA2, w.authorB, w.finance]) {
        await expect(
          asActor(who, (tx) => sql`select tema.topic_author_locale(${topic.topicId}::uuid)`.execute(tx)),
          who.actor.requestId,
        ).rejects.toMatchObject({ code: 'TL002' });
      }
    } finally {
      await sql`update tema.users set locale = 'en' where id = ${w.authorA.id}::uuid`.execute(t.owner);
    }
  });
});

describe('a comment says something (content_texts_words)', () => {
  const BLANK = ['\n', '\t\t', '\u00a0', '\u200b', '\u2060', ' \u200b\ufeff ', '...', '\u0661\u0662'];
  const WORDS = ['No', 'Нет', 'Жоқ', '12', 'ok.', '中'];

  it('refuses a rejection whose comment has no letter or digit, and the application agrees', async () => {
    const topic = await routed();
    for (const text of BLANK) {
      expect(hasWords(text), JSON.stringify(text)).toBe(false);
      await expect(
        asActor(w.curatorA, (tx) => writeOwnedText(tx, 'decision', crypto.randomUUID(), text)),
        JSON.stringify(text),
      ).rejects.toMatchObject({ code: '23514', constraint: 'content_texts_words' });
    }
    for (const text of WORDS) {
      expect(hasWords(text), text).toBe(true);
      // Accepted by the CHECK; refused only at commit because no decision names it (TX011).
      await expect(
        asActor(w.curatorA, (tx) => writeOwnedText(tx, 'decision', crypto.randomUUID(), text)),
        text,
      ).rejects.toMatchObject({ code: 'TX011' });
    }
    // A rejection with a meaningful comment still goes through.
    const done = await decide(t.app, w.curatorA, topic.topicId, {
      revision: 3,
      kind: 'reject',
      reasonId: w.reasons.holding,
      comment: 'Нет',
    });
    expect(done.to_state).toBe('rejected');
  });

  it('refuses a conflict note without a letter or digit', async () => {
    const topic = await routed();
    await expect(
      asActor(w.curatorA, (tx) =>
        declareInTx(tx, w.curatorA.id, topic.topicId, { revision: 3, note: '\u200b', role: 'curator' }),
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'content_texts_words' });
  });
});
