import { randomBytes } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDsr, createDsr, withdrawConsent } from '../src/modules/access';
import { DRAFT_SETTINGS_V2, rejectionReasonNames } from '../src/modules/config';
import { writeDsrResponse } from '../src/modules/content';
import {
  answerQuestion,
  confirmSubmission,
  createSubmission,
  editCard,
  getOwnSubmission,
  markReadyForConfirmation,
  splitTypedText,
  submitTypedText,
} from '../src/modules/intake';
import { registerTopic } from '../src/modules/pipeline';
import { systemClock } from '../src/platform/clock';
import { type Db, sql, type Tx, withActor } from '../src/platform/db';
import { InMemoryJobQueue } from '../src/platform/jobs';
import { MAX_SEGMENT_CHARS } from '../src/platform/text-segment';
import { runScoringScore } from '../src/worker/jobs/scoring-score';
import { verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import {
  addAuthor,
  addSettingsVersion,
  insertSubmission,
  type OpenSubmission,
  openSubmission,
  type Person,
  registeredTopic,
  SAMPLE_CARD,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// The review fixes of slice 1.3 in the database and the intake steps (docs/plans/stage-1.md slice 1.3,
// "Review fixes"; migrations 20261214200000 to 20261214230000; DB, runs here). Each case failed before
// its fix:
//   - consent: every intake step and the registration need the author's live personal-data consent at
//     the current wording, in the module and in the database (TS003, TT019);
//   - a refusal reason of a parent company is read by the requester;
//   - the submission state machine: confirmed only from awaiting_confirmation; a topic only for a
//     submission with text, in the confirmed draft's language, with card version 1 equal to the latest
//     draft (TS005, TT016, TT021, TT022);
//   - nothing is added to a topic's card after registration (TT018, TX007);
//   - the worker cannot set an AI assessment before scoring exists (TT023);
//   - one answer segment per clarifying question (TS011);
//   - a rights-request reply is committed only with its request closed, and the requester reads it only
//     then (TX008);
//   - every database is UTF-8, so a 100 000-character Cyrillic text fits the CHECK.
// All people, companies and texts are fictional; settings values are test values.

let t: TestDatabase;
let world: TopicWorld;
let author: Person;

const log = pino({ level: 'silent' });
const TEXT = 'Предлагаем общий железнодорожный тупик для двух фабрик. Экономия 15 млн тенге в год.';

/** The refusal's code (a DomainError code or a SQLSTATE), or a failure when the step succeeds. */
async function refusal(step: Promise<unknown>): Promise<string> {
  try {
    await step;
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  throw new Error('expected a refusal');
}

async function count(table: string, where = 'true'): Promise<number> {
  const { rows } = await sql<{ n: string }>`
    select count(*)::text as n from ${sql.raw(table)} where ${sql.raw(where)}`.execute(t.owner);
  return Number(rows[0]?.n ?? 0);
}

/** A transaction of tema_app bound to `p`, the way withActor binds it. */
function asAuthor<T>(p: Person, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withActor(t.app, { userId: p.id, requestId: p.actor.requestId }, fn);
}

/** Moves an open fixture submission to awaiting_confirmation the way the intake steps do. */
async function awaitConfirmation(p: Person, submissionId: string): Promise<void> {
  await asAuthor(p, async (tx) => {
    for (const state of ['processing', 'awaiting_confirmation'] as const) {
      await tx.updateTable('tema.submissions').set({ state }).where('id', '=', submissionId).execute();
    }
  });
}

beforeAll(async () => {
  t = await createTestDatabase();
  world = await topicWorld(t);
  await addSettingsVersion(world, DRAFT_SETTINGS_V2);
  author = await addAuthor(t, 'author-review', world.coA);
});
afterAll(async () => {
  await t?.close();
});

describe('consent at every intake step (review: the guard bypass)', () => {
  it('refuses adding the text after the personal-data consent is withdrawn', async () => {
    const p = await addAuthor(t, 'author-withdraws-early', world.coA);
    const s = await createSubmission(t.app, p.actor, { companyId: world.coA, inputLocale: 'ru' });
    await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    expect(await refusal(submitTypedText(t.app, p.actor, { submissionId: s.submissionId, text: TEXT }))).toBe(
      'errors.consent.personal_data_required',
    );
    expect(await count('tema.content_segments', `submission_id = '${s.submissionId}'`)).toBe(0);
  });

  it('refuses answering, editing, going on and confirming after the withdrawal', async () => {
    const p = await addAuthor(t, 'author-withdraws-late', world.coA);
    const s = await createSubmission(t.app, p.actor, { companyId: world.coA, inputLocale: 'ru' });
    await submitTypedText(t.app, p.actor, { submissionId: s.submissionId, text: TEXT });
    const own = await getOwnSubmission(t.app, p.actor, s.submissionId);
    const question = own.questions[0];
    if (!question || !own.card) throw new Error('expected a question and a card');
    await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    const required = 'errors.consent.personal_data_required';
    expect(
      await refusal(
        answerQuestion(t.app, p.actor, {
          submissionId: s.submissionId,
          questionId: question.questionId,
          text: 'A feasibility study.',
        }),
      ),
    ).toBe(required);
    expect(
      await refusal(
        editCard(t.app, p.actor, {
          submissionId: s.submissionId,
          expectedRevision: own.card.revision,
          fields: { ...own.card.fields, ask: 'A feasibility study.' },
        }),
      ),
    ).toBe(required);
    expect(await refusal(markReadyForConfirmation(t.app, p.actor, { submissionId: s.submissionId }))).toBe(
      required,
    );
    expect(await count('tema.card_drafts', `submission_id = '${s.submissionId}'`)).toBe(1);
  });

  it('refuses the confirmation from a stale tab: no topic, no scoring job', async () => {
    const p = await addAuthor(t, 'author-stale-tab', world.coA);
    const s = await createSubmission(t.app, p.actor, { companyId: world.coA, inputLocale: 'ru' });
    await submitTypedText(t.app, p.actor, { submissionId: s.submissionId, text: TEXT });
    await markReadyForConfirmation(t.app, p.actor, { submissionId: s.submissionId });
    await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    const jobs = new InMemoryJobQueue();
    expect(
      await refusal(
        confirmSubmission(t.app, p.actor, { submissionId: s.submissionId, expectedRevision: 1, jobs }),
      ),
    ).toBe('errors.consent.personal_data_required');
    expect(await count('tema.topics', `submission_id = '${s.submissionId}'`)).toBe(0);
    expect(await jobs.committed(t.owner)).toEqual([]);
  });

  it('refuses the same steps in the database, past the module (TS003)', async () => {
    const p = await addAuthor(t, 'author-raw-steps', world.coA);
    const open = await openSubmission(t, p, { companyId: world.coA });
    await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    expect(
      await refusal(
        asAuthor(p, (tx) =>
          tx
            .updateTable('tema.submissions')
            .set({ state: 'processing' })
            .where('id', '=', open.submissionId)
            .execute(),
        ),
      ),
    ).toBe('TS003');
    expect(
      await refusal(
        asAuthor(p, (tx) =>
          tx
            .insertInto('tema.content_segments')
            .values({
              submission_id: open.submissionId,
              source_kind: 'typed',
              source_id: null,
              ordinal: 2,
              locator: { kind: 'typed', paragraph: 2 },
              text: 'One more paragraph.',
            })
            .execute(),
        ),
      ),
    ).toBe('TS003');
    expect(
      await refusal(
        asAuthor(p, (tx) =>
          tx
            .insertInto('tema.card_drafts')
            .values({
              submission_id: open.submissionId,
              revision: 2,
              origin: 'author',
              fields: JSON.stringify(SAMPLE_CARD),
              field_sources: JSON.stringify({}),
              language: 'en',
              language_source: 'detected',
            })
            .execute(),
        ),
      ),
    ).toBe('TS003');
  });

  it('refuses the registration when the consent goes in the confirming transaction (TT019)', async () => {
    const p = await addAuthor(t, 'author-raw-register', world.coA);
    const open = await openSubmission(t, p, { companyId: world.coA });
    await awaitConfirmation(p, open.submissionId);
    const code = await refusal(
      asAuthor(p, async (tx) => {
        await tx
          .updateTable('tema.submissions')
          .set({ state: 'confirmed' })
          .where('id', '=', open.submissionId)
          .execute();
        await tx
          .updateTable('tema.consents')
          .set({ withdrawn_at: new Date() })
          .where('user_id', '=', p.id)
          .where('purpose', '=', 'personal_data')
          .execute();
        await registerTopic(tx, {
          submissionId: open.submissionId,
          cardDraftId: open.draftId,
          actor: { userId: p.id },
          jobs: new InMemoryJobQueue(),
        });
      }),
    );
    expect(code).toBe('errors.consent.personal_data_required');
    expect(await count('tema.topics', `submission_id = '${open.submissionId}'`)).toBe(0);
  });
});

describe('the requester reads the reason of a refusal (review: parent-company reason)', () => {
  it('shows a reason of the holding, the parent of the request’s company', async () => {
    const reason = await t.owner
      .insertInto('tema.rejection_reasons')
      .values({
        company_id: world.holding,
        code: 'holding_policy',
        name_i18n: { en: 'Holding policy' },
        visible_to_author: true,
        active: true,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const req = await createDsr(t.app, author.actor, { kind: 'explanation' });
    const refused = await closeDsr(
      t.app,
      world.office.actor,
      {
        id: req.id,
        outcome: 'refused',
        reasonId: reason.id,
        responseText: 'The proposal stays with the holding.',
        locale: 'en',
      },
      { writeResponse: writeDsrResponse },
    );
    expect(refused.status).toBe('refused');
    const names = await rejectionReasonNames(t.app, author.actor, [reason.id]);
    expect(names.get(reason.id)).toEqual({ en: 'Holding policy' });
  });
});

describe('the submission state machine and the registration (review: defence in depth)', () => {
  it('confirms only from awaiting_confirmation (TS005)', async () => {
    const open = await openSubmission(t, author, { companyId: world.coA });
    const confirmFrom = () =>
      asAuthor(author, (tx) =>
        tx
          .updateTable('tema.submissions')
          .set({ state: 'confirmed' })
          .where('id', '=', open.submissionId)
          .execute(),
      );
    expect(await refusal(confirmFrom())).toBe('TS005');
    await asAuthor(author, (tx) =>
      tx
        .updateTable('tema.submissions')
        .set({ state: 'processing' })
        .where('id', '=', open.submissionId)
        .execute(),
    );
    expect(await refusal(confirmFrom())).toBe('TS005');
  });

  async function confirmed(p: Person, open: OpenSubmission, fn: (tx: Tx) => Promise<unknown>) {
    await awaitConfirmation(p, open.submissionId);
    return asAuthor(p, async (tx) => {
      await tx
        .updateTable('tema.submissions')
        .set({ state: 'confirmed' })
        .where('id', '=', open.submissionId)
        .execute();
      return fn(tx);
    });
  }

  it('registers a topic only in the confirmed draft’s language (TT021)', async () => {
    const open = await openSubmission(t, author, { companyId: world.coA, language: 'en' });
    const code = await refusal(
      confirmed(author, open, (tx) =>
        tx
          .insertInto('tema.topics')
          .values({
            submission_id: open.submissionId,
            original_language: 'kk',
            language_source: 'author',
            card_version_id: crypto.randomUUID(),
          })
          .execute(),
      ),
    );
    expect(code).toBe('TT021');
  });

  it('registers a topic only for a submission with text (TT022)', async () => {
    const s = await insertSubmission(t, author, { companyId: world.coA });
    await awaitConfirmation(author, s.id);
    const code = await refusal(
      asAuthor(author, async (tx) => {
        await tx.updateTable('tema.submissions').set({ state: 'confirmed' }).where('id', '=', s.id).execute();
        await tx
          .insertInto('tema.topics')
          .values({
            submission_id: s.id,
            original_language: 'en',
            language_source: 'detected',
            card_version_id: crypto.randomUUID(),
          })
          .execute();
      }),
    );
    expect(code).toBe('TT022');
  });

  it('takes card version 1 from the latest draft, with its fields (TT016)', async () => {
    const open = await openSubmission(t, author, { companyId: world.coA });
    // A newer draft than the one the version names.
    await asAuthor(author, (tx) =>
      tx
        .insertInto('tema.card_drafts')
        .values({
          submission_id: open.submissionId,
          revision: 2,
          origin: 'author',
          fields: JSON.stringify({ ...SAMPLE_CARD, amount_minor: '500' }),
          field_sources: JSON.stringify({}),
          language: 'en',
          language_source: 'detected',
        })
        .execute(),
    );
    const insertVersion = (draftId: string, fields: object) =>
      confirmed(author, open, async (tx) => {
        const topic = await tx
          .insertInto('tema.topics')
          .values({
            submission_id: open.submissionId,
            original_language: 'en',
            language_source: 'detected',
            card_version_id: crypto.randomUUID(),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await tx
          .insertInto('tema.topic_card_versions')
          .values({ topic_id: topic.id, card_draft_id: draftId, fields: JSON.stringify(fields) })
          .execute();
      });
    expect(await refusal(insertVersion(open.draftId, { amount_minor: '1500000000', currency: 'KZT' }))).toBe(
      'TT016',
    );
  });

  it('refuses card version fields that differ from the latest draft (TT016)', async () => {
    const open = await openSubmission(t, author, { companyId: world.coA });
    const code = await refusal(
      confirmed(author, open, async (tx) => {
        const topic = await tx
          .insertInto('tema.topics')
          .values({
            submission_id: open.submissionId,
            original_language: 'en',
            language_source: 'detected',
            card_version_id: crypto.randomUUID(),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await tx
          .insertInto('tema.topic_card_versions')
          .values({
            topic_id: topic.id,
            card_draft_id: open.draftId,
            fields: JSON.stringify({ amount_minor: '999999', currency: 'USD' }),
          })
          .execute();
      }),
    );
    expect(code).toBe('TT016');
  });
});

describe('nothing is added to the card after registration (review: later card versions and texts)', () => {
  it('refuses a second card version and a card text in a later transaction (TT018, TX007)', async () => {
    const topic = await registeredTopic(t, author, { companyId: world.coA });
    const open = await t.owner
      .selectFrom('tema.topic_card_versions')
      .select(['card_draft_id'])
      .where('id', '=', topic.cardVersionId)
      .executeTakeFirstOrThrow();
    expect(
      await refusal(
        asAuthor(author, (tx) =>
          tx
            .insertInto('tema.topic_card_versions')
            .values({
              topic_id: topic.topicId,
              card_draft_id: open.card_draft_id,
              fields: JSON.stringify({ amount_minor: '1', currency: 'EUR' }),
            })
            .execute(),
        ),
      ),
    ).toBe('TT018');
    expect(
      await refusal(
        asAuthor(author, (tx) =>
          tx
            .insertInto('tema.content_texts')
            .values({
              owner_type: 'card',
              owner_id: topic.cardVersionId,
              field: 'timeline',
              locale: 'en',
              text: 'ADDED AFTER CONFIRMATION',
              engine: 'original',
              is_original: true,
            })
            .execute(),
        ),
      ),
    ).toBe('TX007');
    const texts = await t.owner
      .selectFrom('tema.content_texts')
      .select('field')
      .where('owner_id', '=', topic.cardVersionId)
      .execute();
    expect(texts.map((x) => x.field).sort()).toEqual(['ask', 'summary', 'title']);
  });
});

describe('the worker’s assessment (review: AI mode without a score)', () => {
  it('refuses assessment mode ai until scoring exists (TT023)', async () => {
    const topic = await registeredTopic(t, author, { companyId: world.coA });
    const code = await refusal(
      t.worker.transaction().execute(async (tx) => {
        await tx
          .updateTable('tema.topics')
          .set({
            assessment_mode: 'ai',
            assessment_reason: null,
            stage_id: world.stages.scored as string,
            revision: 2,
          })
          .where('id', '=', topic.topicId)
          .execute();
        await tx
          .insertInto('tema.stage_transitions')
          .values({ topic_id: topic.topicId, revision: 2, action: 'assess', actor_role: 'system' })
          .execute();
      }),
    );
    expect(code).toBe('TT023');
    const result = await runScoringScore(
      { topic_id: topic.topicId, revision: 1, trigger: 'registration' },
      {
        db: t.worker,
        jobs: new InMemoryJobQueue(),
        clock: systemClock,
        log,
        jobId: 'job-review',
        signal: new AbortController().signal,
      },
    );
    expect(result).toMatchObject({ status: 'assessed' });
  });
});

describe('the reason of "Not AI-assessed" (review: always settings_off)', () => {
  const score = (topicId: string) =>
    runScoringScore(
      { topic_id: topicId, revision: 1, trigger: 'registration' },
      {
        db: t.worker,
        jobs: new InMemoryJobQueue(),
        clock: systemClock,
        log,
        jobId: 'job-reason',
        signal: new AbortController().signal,
      },
    );
  const reasonOf = async (topicId: string) =>
    (
      await t.owner
        .selectFrom('tema.topics')
        .select('assessment_reason')
        .where('id', '=', topicId)
        .executeTakeFirstOrThrow()
    ).assessment_reason;

  it('records author_choice for an author who chose to go without AI', async () => {
    const p = await addAuthor(t, 'author-manual-reason', world.coA, { aiProcessing: false });
    const topic = await registeredTopic(t, p, { companyId: world.coA });
    expect(await score(topic.topicId)).toMatchObject({ status: 'assessed' });
    expect(await reasonOf(topic.topicId)).toBe('author_choice');
  });

  it('records consent_withdrawn when the AI consent is withdrawn after the confirmation', async () => {
    const p = await addAuthor(t, 'author-withdraws-ai', world.coA);
    const topic = await registeredTopic(t, p, { companyId: world.coA });
    await withdrawConsent(t.app, p.actor, { purpose: 'ai_processing' });
    expect(await score(topic.topicId)).toMatchObject({ status: 'assessed' });
    expect(await reasonOf(topic.topicId)).toBe('consent_withdrawn');
  });

  it('records settings_off while AI is switched off, for an author with AI', async () => {
    const topic = await registeredTopic(t, author, { companyId: world.coA });
    expect(await score(topic.topicId)).toMatchObject({ status: 'assessed' });
    expect(await reasonOf(topic.topicId)).toBe('settings_off');
  });
});

describe('clarification answers (review: unbounded answer segments)', () => {
  it('takes one answer segment per question, and none for an answered one (TS011)', async () => {
    const s = await createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'ru' });
    await submitTypedText(t.app, author.actor, { submissionId: s.submissionId, text: TEXT });
    const question = (await getOwnSubmission(t.app, author.actor, s.submissionId)).questions[0];
    if (!question) throw new Error('expected a question');
    const answerSegment = (ordinal: number) =>
      asAuthor(author, (tx) =>
        tx
          .insertInto('tema.content_segments')
          .values({
            submission_id: s.submissionId,
            source_kind: 'clarification',
            source_id: question.questionId,
            ordinal,
            locator: { kind: 'typed', paragraph: 1 },
            text: `Answer ${ordinal}.`,
          })
          .execute(),
      );
    await answerSegment(7);
    expect(await refusal(answerSegment(8))).toBe('TS011');
    const s2 = await createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'ru' });
    await submitTypedText(t.app, author.actor, { submissionId: s2.submissionId, text: TEXT });
    const q2 = (await getOwnSubmission(t.app, author.actor, s2.submissionId)).questions[0];
    if (!q2) throw new Error('expected a question');
    await answerQuestion(t.app, author.actor, {
      submissionId: s2.submissionId,
      questionId: q2.questionId,
      text: 'A feasibility study.',
    });
    expect(
      await refusal(
        asAuthor(author, (tx) =>
          tx
            .insertInto('tema.content_segments')
            .values({
              submission_id: s2.submissionId,
              source_kind: 'clarification',
              source_id: q2.questionId,
              ordinal: 2,
              locator: { kind: 'typed', paragraph: 1 },
              text: 'Another answer.',
            })
            .execute(),
        ),
      ),
    ).toMatch(/^TS0(07|11)$/);
  });
});

describe('the reply to a rights request (review: a draft reply read early)', () => {
  it('commits a reply only with its request closed, and hides it from the requester until then (TX008)', async () => {
    const req = await createDsr(t.app, author.actor, { kind: 'access' });
    const draftOnly = (office: Db) =>
      withActor(office, { userId: world.office.id }, (tx) =>
        writeDsrResponse(tx, { requestId: req.id, text: 'DRAFT REPLY NOT SENT', locale: 'en' }),
      );
    expect(await refusal(draftOnly(t.app))).toBe('TX008');
    expect(await count('tema.content_texts', `owner_id = '${req.id}'`)).toBe(0);
    // Inside the writing transaction, the requester's view does not include the open draft.
    const seen = await refusal(
      withActor(t.app, { userId: world.office.id }, async (tx) => {
        await writeDsrResponse(tx, { requestId: req.id, text: 'DRAFT REPLY NOT SENT', locale: 'en' });
        await sql`select set_config('tema.actor_id', ${author.id}, true)`.execute(tx);
        const { rows } = await sql<{ n: string }>`
          select count(*)::text as n from tema.content_texts
           where owner_type = 'dsr_response' and owner_id = ${req.id}::uuid`.execute(tx);
        throw Object.assign(new Error('seen'), { code: `seen:${rows[0]?.n}` });
      }),
    );
    expect(seen).toBe('seen:0');
  });
});

describe('encoding (review: SQL_ASCII databases)', () => {
  it('runs on UTF-8, and a 100 000-character Cyrillic text fits the module and the CHECK', async () => {
    const { rows } = await sql<{ enc: string }>`select current_setting('server_encoding') as enc`.execute(
      t.app,
    );
    expect(rows[0]?.enc).toBe('UTF8');
    const long = 'я'.repeat(MAX_SEGMENT_CHARS);
    expect(splitTypedText(long)).toHaveLength(1);
    const open = await openSubmission(t, author, { companyId: world.coA });
    await asAuthor(author, (tx) =>
      tx
        .insertInto('tema.content_segments')
        .values({
          submission_id: open.submissionId,
          source_kind: 'typed',
          source_id: null,
          ordinal: 2,
          locator: { kind: 'typed', paragraph: 2 },
          text: long,
        })
        .execute(),
    );
    const { rows: lengths } = await sql<{ n: number }>`
      select length(text) as n from tema.content_segments
       where submission_id = ${open.submissionId}::uuid and ordinal = 2`.execute(t.owner);
    expect(lengths[0]?.n).toBe(MAX_SEGMENT_CHARS);
  });
});

describe('the log', () => {
  it('leaves every chain verifiable', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});

describe('a new consent wording (review: outdated consent; runs last, it changes the wording in force)', () => {
  it('refuses the steps of an open submission until the author re-accepts', async () => {
    const p = await addAuthor(t, 'author-new-wording', world.coA);
    const s = await createSubmission(t.app, p.actor, { companyId: world.coA, inputLocale: 'ru' });
    await submitTypedText(t.app, p.actor, { submissionId: s.submissionId, text: TEXT });
    await markReadyForConfirmation(t.app, p.actor, { submissionId: s.submissionId });
    await sql`
      insert into tema.consent_text_versions (version, ordinal, sha256)
      values ('test-next-wording',
              (select max(ordinal) + 1 from tema.consent_text_versions),
              ${randomBytes(32).toString('hex')})`.execute(t.owner);
    expect(
      await refusal(
        confirmSubmission(t.app, p.actor, {
          submissionId: s.submissionId,
          expectedRevision: 1,
          jobs: new InMemoryJobQueue(),
        }),
      ),
    ).toBe('errors.consent.reacceptance_incomplete');
    expect(await count('tema.topics', `submission_id = '${s.submissionId}'`)).toBe(0);
  });
});
