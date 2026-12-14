import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import { assessManual, TOPIC_ID_RE } from '../src/modules/pipeline';
import { systemClock } from '../src/platform/clock';
import { type Db, sql, withActor } from '../src/platform/db';
import { InMemoryJobQueue, OutboxJobQueue } from '../src/platform/jobs';
import { runScoringScore } from '../src/worker/jobs/scoring-score';
import { auditEntries, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import {
  addAuthor,
  addSettingsVersion,
  confirm,
  type OpenSubmission,
  OWN_STAGE_CODE,
  openSubmission,
  type Person,
  person,
  registeredTopic,
  SAMPLE_CARD,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// Topics in the database (docs/plans/stage-1.md §B.1 "Topic", §B.2, §B.4, §E.1, slice 1.3 "Tests";
// migrations 20261214170000_topics.sql, 20261214180000_content_texts.sql,
// 20261214190000_audit_topic_indexes.sql; DB, runs here):
//   - registration through registerTopic: the row, card version 1, the register transition, the card
//     originals, topic.registered and the scoring job, in the author's transaction;
//   - a revision change without its transition is refused at commit (TT008); the topic row and the
//     transition guard refuse what the machine does not allow;
//   - row-level security: the author sees only their own; a curator cannot see an unrouted topic (no
//     curator reads a topic before slice 1.4); company A's protocol office cannot see B; the level;
//   - the worker: scoring.score marks the topic "Not AI-assessed" (settings_off) with topic.assessed as
//     the system; a redelivery changes nothing; the worker records assess and reassess only;
//   - system stages keep their code and stay active;
//   - audit in the same transaction for topic.registered and topic.assessed, and the chains verify.
// All people, companies and texts are fictional; settings values are test values.

let t: TestDatabase;
let world: TopicWorld;
let authorA: Person;
let authorB: Person;
let officeA: Person;
let curatorA: Person;

const log = pino({ level: 'silent' });

function workerCtx(db: Db) {
  return {
    db,
    jobs: new InMemoryJobQueue(),
    clock: systemClock,
    log,
    jobId: 'job-topics-db',
    signal: new AbortController().signal,
  };
}

beforeAll(async () => {
  t = await createTestDatabase();
  world = await topicWorld(t);
  await addSettingsVersion(world, DRAFT_SETTINGS_V2);
  authorA = await addAuthor(t, 'author-a', world.coA);
  authorB = await addAuthor(t, 'author-b', world.coB);
  officeA = await person(t, 'office-a', [{ role: 'protocol_office', companyId: world.coA }]);
  curatorA = await person(t, 'curator-a', [{ role: 'curator', companyId: world.coA }]);
});
afterAll(async () => {
  await t?.close();
});

describe('registerTopic', () => {
  it('registers the confirmed submission in one transaction', async () => {
    const jobs = new InMemoryJobQueue();
    const topic = await registeredTopic(
      t,
      authorA,
      { companyId: world.coA, proposedCompanyId: world.coB },
      jobs,
    );
    expect(topic).toMatchObject({
      authorCompanyId: world.coA,
      companyId: world.coB,
      confidentiality: 1,
      originalLanguage: 'en',
      languageSource: 'detected',
      stage: 'new',
      revision: 1,
    });
    expect(topic.publicId).toMatch(TOPIC_ID_RE);

    const row = await t.owner
      .selectFrom('tema.topics')
      .selectAll()
      .where('id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      public_id: topic.publicId,
      author_id: authorA.id,
      stage_id: world.stages.new,
      state: 'active',
      assessment_mode: 'pending',
      assessment_reason: null,
      card_version_id: topic.cardVersionId,
      curator_id: null,
      routed_at: null,
    });
    const version = await t.owner
      .selectFrom('tema.topic_card_versions')
      .selectAll()
      .where('topic_id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    // Structured fields only: the free text is in content_texts.
    expect(version).toMatchObject({ id: topic.cardVersionId, version: 1, created_by: authorA.id });
    expect(version.fields).toEqual({
      amount_minor: SAMPLE_CARD.amount_minor,
      currency: SAMPLE_CARD.currency,
    });
    const texts = await t.owner
      .selectFrom('tema.content_texts')
      .select(['field', 'text', 'locale', 'created_by', 'is_original', 'engine'])
      .where('owner_id', '=', topic.cardVersionId)
      .orderBy('field')
      .execute();
    expect(texts).toEqual(
      (['ask', 'summary', 'title'] as const).map((field) => ({
        field,
        text: SAMPLE_CARD[field],
        locale: 'en',
        created_by: authorA.id,
        is_original: true,
        engine: 'original',
      })),
    );
    const transitions = await t.owner
      .selectFrom('tema.stage_transitions')
      .selectAll()
      .where('topic_id', '=', topic.topicId)
      .execute();
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({
      revision: 1,
      action: 'register',
      from_stage_id: null,
      to_stage_id: world.stages.new,
      to_state: 'active',
      actor_id: authorA.id,
      actor_role: 'author',
    });
    const submission = await t.owner
      .selectFrom('tema.submissions')
      .select(['state', 'confirmed_at'])
      .where('id', '=', topic.submissionId)
      .executeTakeFirstOrThrow();
    expect(submission.state).toBe('confirmed');
    expect(submission.confirmed_at).not.toBeNull();

    const committed = await jobs.committed(t.owner);
    expect(committed.map((j) => [j.queue, j.payload])).toEqual([
      ['scoring.score', { topic_id: topic.topicId, revision: 1, trigger: 'registration' }],
    ]);
    const entries = await auditEntries(t, topic.topicId);
    expect(entries).toEqual([
      {
        company_id: world.coA,
        action: 'topic.registered',
        actor_id: authorA.id,
        actor_role: 'author',
        subject_type: 'topic',
        subject_id: topic.topicId,
        before: null,
        after: {
          topic_id: topic.topicId,
          submission_id: topic.submissionId,
          public_id: topic.publicId,
          card_version_id: topic.cardVersionId,
          confidentiality: 1,
          to_stage: 'new',
          revision: 1,
        },
      },
    ]);
  });

  it('puts an unrouted topic without a proposal under the holding', async () => {
    const topic = await registeredTopic(t, authorA, { companyId: world.coA });
    expect(topic.companyId).toBe(world.holding);
  });

  it('confirms only the latest draft, with a language of the original', async () => {
    const open = await openSubmission(t, authorA, { companyId: world.coA });
    const second = await withActor(t.app, { userId: authorA.id }, (tx) =>
      tx
        .insertInto('tema.card_drafts')
        .values({
          submission_id: open.submissionId,
          revision: 2,
          origin: 'author',
          fields: JSON.stringify({ title: 'Edited title' }),
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await expect(confirm(t.app, authorA, open)).rejects.toMatchObject({
      code: 'errors.conflict.stale_revision',
    });
    await expect(confirm(t.app, authorA, { ...open, draftId: second.id })).rejects.toMatchObject({
      code: 'errors.field.required',
      values: { field: 'language' },
    });
    await expect(
      confirm(t.app, authorA, { ...open, draftId: '01938a6e-7a1b-7c2d-8e3f-405162738495' }),
    ).rejects.toMatchObject({ code: 'errors.not_found' });
    // Nothing of the failed confirmations stayed.
    const s = await t.owner
      .selectFrom('tema.submissions')
      .select('state')
      .where('id', '=', open.submissionId)
      .executeTakeFirstOrThrow();
    expect(s.state).toBe('draft');
  });

  it('refuses a topic of a submission that is not confirmed (TT002) or of another person (TT003)', async () => {
    const open = await openSubmission(t, authorA, { companyId: world.coA });
    const insert = (who: Person) =>
      withActor(t.app, { userId: who.id }, (tx) =>
        tx
          .insertInto('tema.topics')
          .values({
            submission_id: open.submissionId,
            original_language: 'en',
            language_source: 'detected',
            card_version_id: '01938a6e-7a1b-7c2d-8e3f-405162738495',
          })
          .execute(),
      );
    await expect(insert(authorA)).rejects.toMatchObject({ code: 'TT002' });
    await expect(
      withActor(t.app, { userId: authorA.id }, async (tx) => {
        for (const state of ['processing', 'awaiting_confirmation', 'confirmed'] as const) {
          await tx
            .updateTable('tema.submissions')
            .set({ state })
            .where('id', '=', open.submissionId)
            .execute();
        }
        await sql`select set_config('tema.actor_id', ${authorB.id}, true)`.execute(tx);
        await tx
          .insertInto('tema.topics')
          .values({
            submission_id: open.submissionId,
            original_language: 'en',
            language_source: 'detected',
            card_version_id: '01938a6e-7a1b-7c2d-8e3f-405162738495',
          })
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TT003' });
  });
});

describe('revisions and transitions', () => {
  it('refuses a revision change without its transition, at commit (TT008)', async () => {
    const topic = await registeredTopic(t, authorA, { companyId: world.coA });
    await expect(
      t.worker.transaction().execute((tx) =>
        tx
          .updateTable('tema.topics')
          .set({
            stage_id: world.stages.scored,
            assessment_mode: 'not_ai_assessed',
            assessment_reason: 'settings_off',
            revision: 2,
          })
          .where('id', '=', topic.topicId)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TT008' });
    const row = await t.owner
      .selectFrom('tema.topics')
      .select(['revision', 'assessment_mode'])
      .where('id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ revision: 1, assessment_mode: 'pending' });
  });

  it('refuses a change that is not the next revision, a fixed column, a return to pending, a delete', async () => {
    const topic = await registeredTopic(t, authorA, { companyId: world.coA });
    const id = topic.topicId;
    for (const change of [
      sql`update tema.topics set stage_id = ${world.stages.scored}::uuid where id = ${id}::uuid`,
      sql`update tema.topics set revision = 3 where id = ${id}::uuid`,
      sql`update tema.topics set public_id = 'T-2026-999999', revision = 2 where id = ${id}::uuid`,
      sql`update tema.topics set confidentiality = 2, revision = 2 where id = ${id}::uuid`,
      sql`delete from tema.topics where id = ${id}::uuid`,
    ]) {
      await expect(change.execute(t.owner)).rejects.toMatchObject({ code: 'TT006' });
    }
  });

  it('checks every transition against the state machine and the topic row', async () => {
    const topic = await registeredTopic(t, authorA, { companyId: world.coA });
    // The worker records assess and reassess only (the guard fires before its policy would), and no route.
    await expect(
      t.worker.transaction().execute(async (tx) => {
        await tx
          .updateTable('tema.topics')
          .set({ stage_id: world.stages.with_curator, revision: 2 })
          .where('id', '=', topic.topicId)
          .execute();
        await tx
          .insertInto('tema.stage_transitions')
          .values({ topic_id: topic.topicId, revision: 2, action: 'route', actor_role: 'system' })
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TT011' });
    // An assess that the row does not show (TT013), and one that leaves the assessment pending (TT014).
    await expect(
      t.worker.transaction().execute(async (tx) => {
        await tx.updateTable('tema.topics').set({ revision: 2 }).where('id', '=', topic.topicId).execute();
        await tx
          .insertInto('tema.stage_transitions')
          .values({ topic_id: topic.topicId, revision: 2, action: 'assess', actor_role: 'system' })
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TT013' });
    await expect(
      t.worker.transaction().execute(async (tx) => {
        await tx
          .updateTable('tema.topics')
          .set({ stage_id: world.stages.scored, revision: 2 })
          .where('id', '=', topic.topicId)
          .execute();
        await tx
          .insertInto('tema.stage_transitions')
          .values({ topic_id: topic.topicId, revision: 2, action: 'assess', actor_role: 'system' })
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TT014' });
    // A transition for a revision the topic is not at (TT012).
    await expect(
      t.worker
        .transaction()
        .execute((tx) =>
          tx
            .insertInto('tema.stage_transitions')
            .values({ topic_id: topic.topicId, revision: 5, action: 'reassess', actor_role: 'system' })
            .execute(),
        ),
    ).rejects.toMatchObject({ code: 'TT012' });
    // The owner bypasses row-level security, not the machine: a route by the author is not allowed (TT010).
    await expect(
      t.owner.transaction().execute(async (tx) => {
        await sql`select set_config('tema.actor_id', ${authorA.id}, true)`.execute(tx);
        await tx
          .updateTable('tema.topics')
          .set({ stage_id: world.stages.with_curator, revision: 2 })
          .where('id', '=', topic.topicId)
          .execute();
        await tx
          .insertInto('tema.stage_transitions')
          .values({
            topic_id: topic.topicId,
            revision: 2,
            action: 'route',
            actor_id: authorA.id,
            actor_role: 'author',
          })
          .execute();
      }),
    ).rejects.toMatchObject({ code: 'TT010' });
    // Transitions are insert-only.
    await expect(
      sql`update tema.stage_transitions set actor_role = 'system', actor_id = null where topic_id = ${topic.topicId}::uuid`.execute(
        t.owner,
      ),
    ).rejects.toThrow();
  });
});

describe('the worker: scoring.score in slice 1.3', () => {
  it('marks the topic "Not AI-assessed" (settings_off) as the system, once', async () => {
    const jobs = new OutboxJobQueue();
    const topic = await registeredTopic(
      t,
      authorA,
      { companyId: world.coA, proposedCompanyId: world.coA },
      jobs,
    );
    const outbox = await t.owner
      .selectFrom('tema.job_outbox')
      .select(['queue', 'payload'])
      .where(sql<boolean>`payload ->> 'topic_id' = ${topic.topicId}`)
      .execute();
    expect(outbox).toEqual([
      { queue: 'scoring.score', payload: { topic_id: topic.topicId, revision: 1, trigger: 'registration' } },
    ]);

    const payload = { topic_id: topic.topicId, revision: 1, trigger: 'registration' as const };
    const first = await runScoringScore(payload, workerCtx(t.worker));
    expect(first).toEqual({ status: 'assessed', topicId: topic.topicId, revision: 2, toStage: 'scored' });
    const row = await t.owner
      .selectFrom('tema.topics')
      .select(['stage_id', 'state', 'assessment_mode', 'assessment_reason', 'revision'])
      .where('id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      stage_id: world.stages.scored,
      state: 'active',
      assessment_mode: 'not_ai_assessed',
      assessment_reason: 'settings_off',
      revision: 2,
    });
    const assess = await t.owner
      .selectFrom('tema.stage_transitions')
      .selectAll()
      .where('topic_id', '=', topic.topicId)
      .where('revision', '=', 2)
      .executeTakeFirstOrThrow();
    expect(assess).toMatchObject({
      action: 'assess',
      from_stage_id: world.stages.new,
      to_stage_id: world.stages.scored,
      from_state: 'active',
      to_state: 'active',
      actor_id: null,
      actor_role: 'system',
    });
    const entries = await auditEntries(t, topic.topicId);
    expect(entries.map((e) => e.action)).toEqual(['topic.registered', 'topic.assessed']);
    expect(entries[1]).toEqual({
      company_id: world.coA,
      action: 'topic.assessed',
      actor_id: null,
      actor_role: 'system',
      subject_type: 'topic',
      subject_id: topic.topicId,
      before: { mode: 'pending', reason: null },
      after: {
        topic_id: topic.topicId,
        submission_id: topic.submissionId,
        mode: 'not_ai_assessed',
        reason: 'settings_off',
        score_id: null,
        to_stage: 'scored',
        revision: 2,
      },
    });

    // A redelivered job finds the topic past the revision and changes nothing.
    const again = await runScoringScore(payload, workerCtx(t.worker));
    expect(again).toEqual({ status: 'skipped', topicId: topic.topicId, why: 'revision_moved' });
    expect(
      await t.worker
        .transaction()
        .execute((tx) =>
          assessManual(tx, { topicId: topic.topicId, expectedRevision: 2, reason: 'settings_off' }),
        ),
    ).toEqual({ status: 'skipped', topicId: topic.topicId, why: 'not_pending' });
    expect((await auditEntries(t, topic.topicId)).length).toBe(2);
    // The audit index on after ->> 'topic_id' finds both entries.
    const { rows } = await sql<{ n: number }>`
      select count(*)::int as n from audit.entries where after ? 'topic_id' and after ->> 'topic_id' = ${topic.topicId}`.execute(
      t.owner,
    );
    expect(rows[0]?.n).toBe(2);
  });

  it('skips a topic it cannot find', async () => {
    expect(
      await runScoringScore(
        { topic_id: '01938a6e-7a1b-7c2d-8e3f-405162738495', revision: 1, trigger: 'registration' },
        workerCtx(t.worker),
      ),
    ).toMatchObject({ status: 'skipped', why: 'not_found' });
  });
});

describe('row-level security of topics', () => {
  it('shows the author their own, the protocol office its scope, a curator nothing before slice 1.4', async () => {
    const inA = await registeredTopic(t, authorA, { companyId: world.coA, proposedCompanyId: world.coA });
    const unrouted = await registeredTopic(t, authorA, { companyId: world.coA });
    const inB = await registeredTopic(t, authorB, { companyId: world.coB, proposedCompanyId: world.coB });
    const seen = async (who: Person) =>
      withActor(t.app, { userId: who.id }, async (tx) => {
        const topics = (await tx.selectFrom('tema.topics').select('id').execute()).map((r) => r.id);
        const versions = (await tx.selectFrom('tema.topic_card_versions').select('topic_id').execute()).map(
          (r) => r.topic_id,
        );
        const transitions = (await tx.selectFrom('tema.stage_transitions').select('topic_id').execute()).map(
          (r) => r.topic_id,
        );
        return { topics, versions, transitions };
      });
    const ofA = await seen(authorA);
    expect(ofA.topics).toEqual(expect.arrayContaining([inA.topicId, unrouted.topicId]));
    expect(ofA.topics).not.toContain(inB.topicId);
    expect(ofA.versions).not.toContain(inB.topicId);
    expect(ofA.transitions).not.toContain(inB.topicId);
    const ofB = await seen(authorB);
    expect(ofB.topics).toContain(inB.topicId);
    expect(ofB.topics).not.toContain(inA.topicId);
    // The holding's protocol office sees every C1 topic, the unrouted ones included.
    const ofHolding = await seen(world.office);
    expect(ofHolding.topics).toEqual(expect.arrayContaining([inA.topicId, unrouted.topicId, inB.topicId]));
    expect(ofHolding.versions).toEqual(expect.arrayContaining([inA.topicId, inB.topicId]));
    // Company A's protocol office sees A's topic only: not B's, not the holding's unassigned queue.
    const ofOfficeA = await seen(officeA);
    expect(ofOfficeA.topics).toContain(inA.topicId);
    expect(ofOfficeA.topics).not.toContain(inB.topicId);
    expect(ofOfficeA.topics).not.toContain(unrouted.topicId);
    // A curator of company A sees no topic, neither unrouted nor of its company.
    expect(await seen(curatorA)).toEqual({ topics: [], versions: [], transitions: [] });
    // Without an actor, nothing.
    expect(await t.app.selectFrom('tema.topics').select('id').execute()).toEqual([]);
  });

  it('keeps a C2 topic from a protocol office whose level is 1', async () => {
    const coC = (
      await t.owner
        .insertInto('tema.companies')
        .values({ code: 'co-c', name_i18n: { en: 'Company co-c' }, parent_id: world.holding })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    await addSettingsVersion(
      world,
      { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, acceptHigherLevelsManualOnly: true } },
      coC,
    );
    const two = await addAuthor(t, 'level-two', coC, { maxLevel: 2 });
    const c2 = await registeredTopic(t, two, { companyId: coC, proposedCompanyId: coC, confidentiality: 2 });
    expect(c2.confidentiality).toBe(2);
    const ofHolding = await withActor(t.app, { userId: world.office.id }, (tx) =>
      tx.selectFrom('tema.topics').select('id').where('id', '=', c2.topicId).execute(),
    );
    expect(ofHolding).toEqual([]);
    const ofAuthor = await withActor(t.app, { userId: two.id }, (tx) =>
      tx.selectFrom('tema.topics').select('id').where('id', '=', c2.topicId).execute(),
    );
    expect(ofAuthor).toHaveLength(1);
  });

  it('lets the worker read every topic and change only the assessment columns', async () => {
    const topic = await registeredTopic(t, authorB, { companyId: world.coB });
    const read = await t.worker
      .selectFrom('tema.topics')
      .select('id')
      .where('id', '=', topic.topicId)
      .execute();
    expect(read).toHaveLength(1);
    await expect(
      sql`update tema.topics set company_id = ${world.coA}::uuid, revision = 2 where id = ${topic.topicId}::uuid`.execute(
        t.worker,
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      t.worker
        .insertInto('tema.topics')
        .values({
          submission_id: topic.submissionId,
          original_language: 'en',
          language_source: 'detected',
          card_version_id: topic.cardVersionId,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('system stages', () => {
  it('keep their code and terminal flag and stay active; names and order stay editable', async () => {
    const change = (code: string, set: string) =>
      sql`update tema.stages set ${sql.raw(set)}, revision = revision + 1 where code = ${code}`.execute(
        t.owner,
      );
    await expect(change('new', 'active = false')).rejects.toMatchObject({ code: 'TT020' });
    await expect(change('closed', 'is_terminal = false')).rejects.toMatchObject({ code: 'TT020' });
    await expect(change('scored', `code = 'graded'`)).rejects.toMatchObject({ code: 'TT020' });
    // `system` is generated from the code: nobody writes it, not even the owner.
    await expect(change('new', 'system = false')).rejects.toMatchObject({ code: '428C9' });
    await change('scored', `name_i18n = '{"en": "Scored stage"}'::jsonb, sort_order = 25`);
    // A stage of the holding's own is not guarded.
    await change(OWN_STAGE_CODE, 'active = false');
    const rows = await t.owner.selectFrom('tema.stages').select(['code', 'system']).execute();
    expect(
      rows
        .filter((r) => r.system)
        .map((r) => r.code)
        .sort(),
    ).toHaveLength(9);
    expect(rows.find((r) => r.code === OWN_STAGE_CODE)?.system).toBe(false);
  });
});

describe('audit in the same transaction', () => {
  it('topic.registered: the registration fails with its entry and leaves nothing behind', async () => {
    const opens: OpenSubmission[] = [
      await openSubmission(t, authorA, { companyId: world.coA }),
      await openSubmission(t, authorA, { companyId: world.coA }),
    ];
    let i = 0;
    const topic = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.registered',
      rows: async (owner) => {
        const { rows } = await sql<{ n: number }>`
          select (select count(*) from tema.topics) + (select count(*) from tema.topic_card_versions)
               + (select count(*) from tema.stage_transitions) + (select count(*) from tema.content_texts)
               + (select count(*) from tema.job_outbox)
               + (select count(*) from tema.submissions where state = 'confirmed') as n`.execute(owner);
        return Number(rows[0]?.n);
      },
      act: () => confirm(t.app, authorA, opens[i++] as OpenSubmission, new OutboxJobQueue()),
    });
    expect(topic.publicId).toMatch(TOPIC_ID_RE);
  });

  it('topic.assessed: the worker’s assessment fails with its entry and leaves nothing behind', async () => {
    const topic = await registeredTopic(t, authorB, { companyId: world.coB });
    const result = await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.assessed',
      rows: async (owner) => {
        const { rows } = await sql<{ n: number }>`
          select (select count(*) from tema.stage_transitions)
               + (select count(*) from tema.topics where assessment_mode <> 'pending') as n`.execute(owner);
        return Number(rows[0]?.n);
      },
      act: () =>
        runScoringScore(
          { topic_id: topic.topicId, revision: 1, trigger: 'registration' },
          workerCtx(t.worker),
        ),
    });
    expect(result).toMatchObject({ status: 'assessed' });
  });

  it('leaves every chain verifiable', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
