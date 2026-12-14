import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadActor, withdrawConsent } from '../src/modules/access';
import type { Actor } from '../src/modules/access/types';
import { DRAFT_SETTINGS_V1, DRAFT_SETTINGS_V2 } from '../src/modules/config';
import {
  answerQuestion,
  confirmSubmission,
  createSubmission,
  editCard,
  getIntakeOptions,
  getOwnSubmission,
  listOwnOpenSubmissions,
  markReadyForConfirmation,
  submitTypedText,
} from '../src/modules/intake';
import { AI_TASKS } from '../src/modules/llm';
import { getOwnTopic, listOwnTopics } from '../src/modules/pipeline';
import { systemClock } from '../src/platform/clock';
import { type Db, sql } from '../src/platform/db';
import { InMemoryJobQueue, OutboxJobQueue } from '../src/platform/jobs';
import type { I18nName } from '../src/platform/schema';
import { runScoringScore } from '../src/worker/jobs/scoring-score';
import { verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import { addAuthor, addSettingsVersion, type Person, type TopicWorld, topicWorld } from './topic-fixtures';

// The intake module end to end in the database (docs/plans/stage-1.md slice 1.3; src/modules/intake):
//   - the demo path: a Russian text naming a company, an amount and a date becomes a rules draft with
//     sources, one rule-chosen question, an answer, a confirmation and a topic; the scoring job then
//     records "Not AI-assessed";
//   - the audit sequence on the submission company's chain, role author, and a verified log;
//   - levels (C1 default, C2 only with the switch and then manual-only, C3 refused, never above the
//     author's own level), consent, the AI-route snapshot, the content locales of a stored v1 row;
//   - the author's edits (revision conflict, language, level fixed, sources kept or dropped) and the
//     wrong states;
//   - every intake action writes its audit entry in the same transaction (tests/support/audit-same-tx.ts).
// All people, companies and texts are fictional; settings values are test values.

let t: TestDatabase;
let world: TopicWorld;
/** A company with Russian and Kazakh dictionary names, for the rule prefill. */
let alpha: string;
/** Company-level settings: C2 accepted manual-only. */
let coC2: string;
/** Company-level settings: no clarifying questions. */
let coNoQuestions: string;
/** Company-level settings: a stored version 1 document (no languages.contentLocales). */
let coV1: string;
let author: Person;

const log = pino({ level: 'silent' });

const DEMO_TEXT = [
  'Предлагаем Альфа-Руде построить общий железнодорожный тупик для двух фабрик. Это сократит простой вагонов.',
  '',
  'Экономия 15 млн тенге в год, запуск до марта 2027.',
].join('\n');
const DEMO_TITLE = 'Предлагаем Альфа-Руде построить общий железнодорожный тупик для двух фабрик.';
const DEMO_ANSWER = 'Нужно решение о технико-экономическом обосновании.';
const PLAIN_TEXT = 'We could share one rail siding between two plants and save a loading crew.';

async function addCompanyNamed(code: string, names: I18nName): Promise<string> {
  const row = await t.owner
    .insertInto('tema.companies')
    .values({ code, name_i18n: names, parent_id: world.holding })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** The refusal's catalog code (DomainError.code), or a failure when the step succeeds. */
async function refusal(step: Promise<unknown>): Promise<string> {
  try {
    await step;
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  throw new Error('expected a refusal');
}

async function actorAt(p: Person): Promise<Actor> {
  const actor = await loadActor(t.app, p.id, p.actor.requestId);
  if (!actor) throw new Error('no actor');
  return actor;
}

async function newSubmission(p: Person, companyId: string): Promise<string> {
  const created = await createSubmission(t.app, p.actor, { companyId, inputLocale: 'ru' });
  return created.submissionId;
}

async function chainOf(actorId: string, companyId: string, afterId = '0') {
  return t.auditor
    .selectFrom('audit.entries')
    .select(['action', 'actor_role', 'company_id', 'subject_type', 'subject_id', 'before', 'after'])
    .where('actor_id', '=', actorId)
    .where('company_id', '=', companyId)
    .where('id', '>', afterId)
    .orderBy('id')
    .execute();
}

async function lastAuditId(): Promise<string> {
  const { rows } = await sql<{ id: string }>`
    select coalesce(max(id), 0)::text as id from audit.entries`.execute(t.owner);
  return rows[0]?.id ?? '0';
}

async function count(owner: Db, table: string, where = 'true'): Promise<number> {
  const { rows } = await sql<{ n: string }>`
    select count(*)::text as n from ${sql.raw(table)} where ${sql.raw(where)}`.execute(owner);
  return Number(rows[0]?.n ?? 0);
}

beforeAll(async () => {
  t = await createTestDatabase();
  world = await topicWorld(t);
  alpha = await addCompanyNamed('alpha', { en: 'Alpha Ore', ru: 'Альфа-Руда', kk: 'Альфа-Кен' });
  coC2 = await addCompanyNamed('co-c2', { en: 'Company C2' });
  coNoQuestions = await addCompanyNamed('co-noq', { en: 'Company without questions' });
  coV1 = await addCompanyNamed('co-v1', { en: 'Company on version 1' });
  await addSettingsVersion(world, DRAFT_SETTINGS_V2);
  await addSettingsVersion(
    world,
    { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, acceptHigherLevelsManualOnly: true } },
    coC2,
  );
  await addSettingsVersion(
    world,
    { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, maxClarifyingQuestions: 0 } },
    coNoQuestions,
  );
  await addSettingsVersion(world, DRAFT_SETTINGS_V1, coV1);
  author = await addAuthor(t, 'author-a', world.coA);
});
afterAll(async () => {
  await t?.close();
});

describe('the demo path: typed text to topic', () => {
  it('drafts the card by rules, asks one question, takes the answer and registers the topic', async () => {
    const mark = await lastAuditId();
    const created = await createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'ru' });
    expect(created).toMatchObject({
      companyId: world.coA,
      confidentiality: 1,
      manualOnly: false,
      state: 'draft',
    });

    const submitted = await submitTypedText(t.app, author.actor, {
      submissionId: created.submissionId,
      text: DEMO_TEXT,
    });
    expect(submitted).toMatchObject({
      segmentCount: 2,
      revision: 1,
      language: 'ru',
      questionCount: 1,
      state: 'awaiting_clarification',
    });

    const own = await getOwnSubmission(t.app, author.actor, created.submissionId);
    expect(own.state).toBe('awaiting_clarification');
    expect(own.proposedCompanyId).toBe(alpha);
    expect(own.contentLocales).toEqual(DRAFT_SETTINGS_V2.languages.contentLocales);
    expect(own.card).toMatchObject({
      revision: 1,
      origin: 'rules',
      language: 'ru',
      languageSource: 'detected',
    });
    expect(own.card?.fields).toMatchObject({
      title: DEMO_TITLE,
      amount_minor: '1500000000',
      currency: 'KZT',
      timeline_date: '2027-03-31',
      timeline_text: 'до марта 2027',
      proposed_company_id: alpha,
      confidentiality: 1,
    });
    expect(own.card?.fields.ask ?? null).toBeNull();
    expect(own.questions).toEqual([
      {
        questionId: expect.any(String),
        ordinal: 1,
        field: 'ask',
        questionKey: 'intake.clarify.ask',
        answered: false,
      },
    ]);

    // Every source of a prefilled field is a segment of this submission, at the paragraph it came from.
    const segments = await t.owner
      .selectFrom('tema.content_segments')
      .select(['id', 'ordinal', 'source_kind', 'locator', 'language'])
      .where('submission_id', '=', created.submissionId)
      .orderBy('ordinal')
      .execute();
    expect(segments.map((s) => [s.ordinal, s.source_kind, s.locator, s.language])).toEqual([
      [1, 'typed', { kind: 'typed', paragraph: 1 }, 'ru'],
      [2, 'typed', { kind: 'typed', paragraph: 2 }, 'ru'],
    ]);
    const [first, second] = segments.map((s) => s.id);
    expect(own.card?.fieldSources).toMatchObject({
      title: [first],
      amount_minor: [second],
      currency: [second],
      timeline_date: [second],
      timeline_text: [second],
      proposed_company_id: [first],
    });

    const question = own.questions[0];
    if (!question) throw new Error('no question');
    const answered = await answerQuestion(t.app, author.actor, {
      submissionId: created.submissionId,
      questionId: question.questionId,
      text: DEMO_ANSWER,
    });
    expect(answered).toMatchObject({ revision: 2, state: 'awaiting_confirmation' });
    const after = await getOwnSubmission(t.app, author.actor, created.submissionId);
    expect(after.card?.fields.ask).toBe(DEMO_ANSWER);
    expect(after.card?.fieldSources.ask).toEqual([answered.segmentId]);
    expect(after.questions[0]?.answered).toBe(true);

    const jobs = new OutboxJobQueue();
    const topic = await confirmSubmission(t.app, author.actor, {
      submissionId: created.submissionId,
      expectedRevision: 2,
      jobs,
    });
    expect(topic).toMatchObject({
      submissionId: created.submissionId,
      authorCompanyId: world.coA,
      companyId: alpha,
      confidentiality: 1,
      originalLanguage: 'ru',
      languageSource: 'detected',
      stage: 'new',
      revision: 1,
    });
    expect((await getOwnSubmission(t.app, author.actor, created.submissionId)).topicId).toBe(topic.topicId);

    const page = await getOwnTopic(t.app, author.actor, topic.topicId);
    expect(page).toMatchObject({ stage: 'new', state: 'active', assessmentMode: 'pending' });
    expect(page.texts).toMatchObject({ title: DEMO_TITLE, ask: DEMO_ANSWER, timeline: 'до марта 2027' });
    expect(page.card).toMatchObject({
      amount_minor: '1500000000',
      currency: 'KZT',
      timeline_date: '2027-03-31',
    });

    // The scoring job of slice 1.3 records "Not AI-assessed": no model is called.
    const result = await runScoringScore(
      { topic_id: topic.topicId, revision: 1, trigger: 'registration' },
      {
        db: t.worker,
        jobs: new InMemoryJobQueue(),
        clock: systemClock,
        log,
        jobId: 'job-intake-flow',
        signal: new AbortController().signal,
      },
    );
    expect(result).toMatchObject({ status: 'assessed', topicId: topic.topicId });
    const assessed = await getOwnTopic(t.app, author.actor, topic.topicId);
    expect(assessed).toMatchObject({ assessmentMode: 'not_ai_assessed', assessmentReason: 'settings_off' });
    expect((await listOwnTopics(t.app, author.actor)).map((r) => [r.topicId, r.title])).toContainEqual([
      topic.topicId,
      DEMO_TITLE,
    ]);

    // The author's steps, in order, on the submission company's chain as `author`.
    const entries = await chainOf(author.id, world.coA, mark);
    expect(entries.map((e) => e.action)).toEqual([
      'submission.created',
      'submission.text_added',
      'submission.processing_started',
      'card.drafted',
      'clarification.asked',
      'submission.clarification_requested',
      'clarification.answered',
      'card.drafted',
      'submission.ready_for_confirmation',
      'topic.registered',
    ]);
    expect(new Set(entries.map((e) => e.actor_role))).toEqual(new Set(['author']));
    expect(
      entries
        .filter((e) => e.action !== 'topic.registered')
        .every((e) => e.subject_id === created.submissionId),
    ).toBe(true);

    // No typed text in any audit body.
    const bodies = JSON.stringify(entries);
    for (const words of ['Альфа', 'тупик', 'обосновании', 'марта']) expect(bodies).not.toContain(words);

    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('lists the open submissions and the intake options', async () => {
    const id = await newSubmission(author, world.coA);
    const open = await listOwnOpenSubmissions(t.app, author.actor);
    expect(open.map((s) => s.submissionId)).toContain(id);
    const options = await getIntakeOptions(t.app, author.actor);
    expect(options.levels).toEqual([{ companyId: world.coA, offered: [1] }]);
    expect(options.contentLocales).toEqual([
      { companyId: world.coA, locales: DRAFT_SETTINGS_V2.languages.contentLocales },
    ]);
    const alphaChoice = options.companies.find((c) => c.companyId === alpha);
    expect(alphaChoice?.nameI18n).toEqual({ en: 'Alpha Ore', ru: 'Альфа-Руда', kk: 'Альфа-Кен' });
  });
});

describe('levels, consent and the AI route', () => {
  it('uses C1 by default and refuses C3, C2 while the switch is off, and unknown levels', async () => {
    const c1 = await createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'en' });
    expect(c1.confidentiality).toBe(1);
    expect(
      await refusal(
        createSubmission(t.app, author.actor, {
          companyId: world.coA,
          inputLocale: 'en',
          confidentiality: 3,
        }),
      ),
    ).toBe('errors.intake.level_c3');
    expect(
      await refusal(
        createSubmission(t.app, author.actor, {
          companyId: world.coA,
          inputLocale: 'en',
          confidentiality: 2,
        }),
      ),
    ).toBe('errors.intake.level_not_accepted');
    expect(
      await refusal(
        createSubmission(t.app, author.actor, {
          companyId: world.coA,
          inputLocale: 'en',
          confidentiality: '1',
        }),
      ),
    ).toBe('errors.field.invalid_format');
    expect(
      await refusal(
        createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'not a tag' }),
      ),
    ).toBe('errors.field.invalid_format');
    expect(
      await refusal(createSubmission(t.app, author.actor, { companyId: world.coB, inputLocale: 'en' })),
    ).toBe('errors.forbidden');
  });

  it('accepts C2 only where the switch is on, as manual-only, and never above the author’s level', async () => {
    const senior = await addAuthor(t, 'author-c2', coC2, { maxLevel: 2 });
    const seniorActor = await actorAt(senior);
    const options = await getIntakeOptions(t.app, seniorActor);
    expect(options.levels).toEqual([{ companyId: coC2, offered: [1, 2] }]);
    const c2 = await createSubmission(t.app, seniorActor, {
      companyId: coC2,
      inputLocale: 'en',
      confidentiality: 2,
    });
    expect(c2).toMatchObject({ confidentiality: 2, manualOnly: true });

    const junior = await addAuthor(t, 'author-c2-junior', coC2, { maxLevel: 1 });
    const juniorActor = await actorAt(junior);
    expect((await getIntakeOptions(t.app, juniorActor)).levels).toEqual([{ companyId: coC2, offered: [1] }]);
    expect(
      await refusal(
        createSubmission(t.app, juniorActor, { companyId: coC2, inputLocale: 'en', confidentiality: 2 }),
      ),
    ).toBe('errors.intake.level_above_own');
  });

  it('checks the consent again in the action', async () => {
    const leaving = await addAuthor(t, 'author-leaving', world.coA);
    await withdrawConsent(t.app, leaving.actor, { purpose: 'personal_data' });
    expect(
      await refusal(createSubmission(t.app, leaving.actor, { companyId: world.coA, inputLocale: 'en' })),
    ).toBe('errors.consent.personal_data_required');
  });

  it('records the AI route as evidence: every task off, with its reason', async () => {
    const withAi = await createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'en' });
    const noAi = await addAuthor(t, 'author-no-ai', world.coA, { aiProcessing: false });
    const manual = await createSubmission(t.app, noAi.actor, { companyId: world.coA, inputLocale: 'en' });
    expect(manual.manualOnly).toBe(true);
    const routes = await t.owner
      .selectFrom('tema.submissions')
      .select(['id', 'ai_route'])
      .where('id', 'in', [withAi.submissionId, manual.submissionId])
      .execute();
    const routeOf = new Map(
      routes.map((r) => [r.id, r.ai_route as { settings_version_id: string; tasks: object }]),
    );
    const holdingVersion = await t.owner
      .selectFrom('tema.config_versions')
      .select('id')
      .where('kind', '=', 'settings')
      .where('company_id', 'is', null)
      .executeTakeFirstOrThrow();
    expect(routeOf.get(withAi.submissionId)).toEqual({
      settings_version_id: holdingVersion.id,
      tasks: Object.fromEntries(AI_TASKS.map((task) => [task, { kind: 'off', reason: 'settings_off' }])),
    });
    expect(routeOf.get(manual.submissionId)?.tasks).toEqual(
      Object.fromEntries(AI_TASKS.map((task) => [task, { kind: 'off', reason: 'manual_only' }])),
    );
  });
});

describe('clarifying questions, edits and states', () => {
  it('asks no question when the limit is 0 and goes straight to confirmation', async () => {
    const p = await addAuthor(t, 'author-noq', coNoQuestions);
    const id = await newSubmission(p, coNoQuestions);
    const submitted = await submitTypedText(t.app, p.actor, { submissionId: id, text: PLAIN_TEXT });
    expect(submitted).toMatchObject({ questionCount: 0, state: 'awaiting_confirmation', language: 'en' });
    const entries = (await chainOf(p.id, coNoQuestions)).filter((e) => e.action !== 'consent.recorded');
    expect(entries.map((e) => e.action)).toEqual([
      'submission.created',
      'submission.text_added',
      'submission.processing_started',
      'card.drafted',
      'submission.ready_for_confirmation',
    ]);
    expect(entries.at(-1)?.before).toEqual({ state: 'processing' });
  });

  it('asks the critical fields in rule order up to the limit', async () => {
    const id = await newSubmission(author, world.coA);
    const submitted = await submitTypedText(t.app, author.actor, { submissionId: id, text: PLAIN_TEXT });
    expect(submitted.questionCount).toBe(DRAFT_SETTINGS_V2.intake.maxClarifyingQuestions);
    const own = await getOwnSubmission(t.app, author.actor, id);
    expect(own.questions.map((q) => [q.ordinal, q.field, q.questionKey])).toEqual([
      [1, 'ask', 'intake.clarify.ask'],
      [2, 'amount_minor', 'intake.clarify.amount_minor'],
      [3, 'timeline_date', 'intake.clarify.timeline_date'],
    ]);

    // An answer the rules cannot read changes no field; answering twice is refused; skipping goes on.
    const amountQ = own.questions[1];
    if (!amountQ) throw new Error('no question');
    const unread = await answerQuestion(t.app, author.actor, {
      submissionId: id,
      questionId: amountQ.questionId,
      text: 'not sure yet',
    });
    expect(unread).toMatchObject({ revision: 1, state: 'awaiting_clarification' });
    expect(
      await refusal(
        answerQuestion(t.app, author.actor, {
          submissionId: id,
          questionId: amountQ.questionId,
          text: '5 млн тенге',
        }),
      ),
    ).toBe('errors.intake.already_answered');
    expect(
      await refusal(
        answerQuestion(t.app, author.actor, {
          submissionId: id,
          questionId: '01890000-0000-7000-8000-000000000999',
          text: 'x',
        }),
      ),
    ).toBe('errors.not_found');
    expect(await markReadyForConfirmation(t.app, author.actor, { submissionId: id })).toEqual({
      state: 'awaiting_confirmation',
    });
    // Idempotent once there.
    const mark = await lastAuditId();
    await markReadyForConfirmation(t.app, author.actor, { submissionId: id });
    expect(await chainOf(author.id, world.coA, mark)).toEqual([]);
    const third = own.questions[2];
    if (!third) throw new Error('no question');
    expect(
      await refusal(
        answerQuestion(t.app, author.actor, {
          submissionId: id,
          questionId: third.questionId,
          text: 'May 2027',
        }),
      ),
    ).toBe('errors.intake.wrong_state');
  });

  it('keeps the sources of unchanged fields, marks the author’s language and refuses bad edits', async () => {
    const id = await newSubmission(author, world.coA);
    await submitTypedText(t.app, author.actor, { submissionId: id, text: DEMO_TEXT });
    const before = await getOwnSubmission(t.app, author.actor, id);
    const fields = { ...before.card?.fields, title: 'Один тупик на две фабрики' };

    expect(
      await refusal(editCard(t.app, author.actor, { submissionId: id, expectedRevision: 7, fields })),
    ).toBe('errors.conflict.stale_revision');
    expect(
      await refusal(
        editCard(t.app, author.actor, { submissionId: id, expectedRevision: 1, fields: { colour: 'red' } }),
      ),
    ).toBe('errors.validation');
    expect(
      await refusal(
        editCard(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 1,
          fields: { ...fields, confidentiality: 2 },
        }),
      ),
    ).toBe('errors.intake.level_fixed');
    expect(
      await refusal(
        editCard(t.app, author.actor, { submissionId: id, expectedRevision: 1, fields, language: 'de' }),
      ),
    ).toBe('errors.intake.language_not_offered');

    const unchangedLanguage = await editCard(t.app, author.actor, {
      submissionId: id,
      expectedRevision: 1,
      fields,
    });
    expect(unchangedLanguage).toMatchObject({ revision: 2, language: 'ru', languageSource: 'detected' });
    const edited = await getOwnSubmission(t.app, author.actor, id);
    expect(edited.card?.origin).toBe('author');
    expect(edited.card?.fieldSources.title).toBeUndefined();
    expect(edited.card?.fieldSources.amount_minor).toEqual(before.card?.fieldSources.amount_minor);
    expect(edited.card?.fields.confidentiality).toBe(1);

    const kazakh = await editCard(t.app, author.actor, {
      submissionId: id,
      expectedRevision: 2,
      fields,
      language: 'kk',
    });
    expect(kazakh).toMatchObject({ revision: 3, language: 'kk', languageSource: 'author' });

    // The author's edit is audited with the revisions, never with the text.
    const entries = await chainOf(author.id, world.coA);
    const editEntries = entries.filter((e) => e.action === 'card.edited' && e.subject_id === id);
    expect(editEntries).toHaveLength(2);
    expect(JSON.stringify(editEntries)).not.toContain('тупик');
  });

  it('refuses steps out of order', async () => {
    const id = await newSubmission(author, world.coA);
    expect(
      await refusal(editCard(t.app, author.actor, { submissionId: id, expectedRevision: 1, fields: {} })),
    ).toBe('errors.intake.wrong_state');
    expect(await refusal(markReadyForConfirmation(t.app, author.actor, { submissionId: id }))).toBe(
      'errors.intake.wrong_state',
    );
    expect(
      await refusal(
        confirmSubmission(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 1,
          jobs: new InMemoryJobQueue(),
        }),
      ),
    ).toBe('errors.intake.wrong_state');
    expect(await refusal(submitTypedText(t.app, author.actor, { submissionId: id, text: '   ' }))).toBe(
      'errors.field.required',
    );
    await submitTypedText(t.app, author.actor, { submissionId: id, text: PLAIN_TEXT });
    expect(await refusal(submitTypedText(t.app, author.actor, { submissionId: id, text: PLAIN_TEXT }))).toBe(
      'errors.intake.wrong_state',
    );
    await markReadyForConfirmation(t.app, author.actor, { submissionId: id });
    expect(
      await refusal(
        confirmSubmission(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 2,
          jobs: new InMemoryJobQueue(),
        }),
      ),
    ).toBe('errors.conflict.stale_revision');
    await confirmSubmission(t.app, author.actor, {
      submissionId: id,
      expectedRevision: 1,
      jobs: new InMemoryJobQueue(),
    });
    expect(
      await refusal(
        confirmSubmission(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 1,
          jobs: new InMemoryJobQueue(),
        }),
      ),
    ).toBe('errors.intake.wrong_state');
    expect(
      await refusal(editCard(t.app, author.actor, { submissionId: id, expectedRevision: 1, fields: {} })),
    ).toBe('errors.intake.wrong_state');
  });

  it('hides another person’s submission', async () => {
    const id = await newSubmission(author, world.coA);
    const other = await addAuthor(t, 'author-other', world.coA);
    expect(await refusal(getOwnSubmission(t.app, other.actor, id))).toBe('errors.not_found');
    expect(await refusal(submitTypedText(t.app, other.actor, { submissionId: id, text: PLAIN_TEXT }))).toBe(
      'errors.not_found',
    );
  });

  it('needs a language of the original before confirming: a stored v1 row offers none', async () => {
    const p = await addAuthor(t, 'author-v1', coV1);
    const id = await newSubmission(p, coV1);
    const submitted = await submitTypedText(t.app, p.actor, { submissionId: id, text: PLAIN_TEXT });
    expect(submitted.language).toBeNull();
    const own = await getOwnSubmission(t.app, p.actor, id);
    expect(own.contentLocales).toEqual([]);
    expect(own.card).toMatchObject({ language: null, languageSource: null });
    await markReadyForConfirmation(t.app, p.actor, { submissionId: id });
    expect(
      await refusal(
        editCard(t.app, p.actor, {
          submissionId: id,
          expectedRevision: own.card?.revision ?? 1,
          fields: {},
          language: 'en',
        }),
      ),
    ).toBe('errors.intake.language_not_offered');
    const refused = await confirmSubmission(t.app, p.actor, {
      submissionId: id,
      expectedRevision: own.card?.revision ?? 1,
      jobs: new InMemoryJobQueue(),
    }).catch((e: { code?: string; values?: object }) => e);
    expect(refused).toMatchObject({ code: 'errors.field.required', values: { field: 'language' } });
  });
});

describe('audit in the same transaction for every intake action', () => {
  const textRows = async (owner: Db) =>
    (await count(owner, 'tema.content_segments')) +
    (await count(owner, 'tema.card_drafts')) +
    (await count(owner, 'tema.clarifying_questions')) +
    (await count(owner, 'tema.submissions', "state <> 'draft'"));

  it('submission.created', async () => {
    await expectAuditSameTx({
      owner: t.owner,
      action: 'submission.created',
      rows: (owner) => count(owner, 'tema.submissions'),
      act: () => createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'en' }),
    });
  });

  const textActions = [
    'submission.text_added',
    'submission.processing_started',
    'card.drafted',
    'clarification.asked',
    'submission.clarification_requested',
  ] as const;
  for (const action of textActions) {
    it(`${action} (adding the text)`, async () => {
      const id = await newSubmission(author, world.coA);
      await expectAuditSameTx({
        owner: t.owner,
        action,
        actions: [...textActions],
        rows: textRows,
        act: () => submitTypedText(t.app, author.actor, { submissionId: id, text: DEMO_TEXT }),
      });
    });
  }

  it('submission.ready_for_confirmation (no questions asked)', async () => {
    const p = await addAuthor(t, 'author-noq-tx', coNoQuestions);
    const id = await newSubmission(p, coNoQuestions);
    await expectAuditSameTx({
      owner: t.owner,
      action: 'submission.ready_for_confirmation',
      actions: [
        'submission.text_added',
        'submission.processing_started',
        'card.drafted',
        'submission.ready_for_confirmation',
      ],
      rows: textRows,
      act: () => submitTypedText(t.app, p.actor, { submissionId: id, text: PLAIN_TEXT }),
    });
  });

  it('clarification.answered', async () => {
    const id = await newSubmission(author, world.coA);
    await submitTypedText(t.app, author.actor, { submissionId: id, text: DEMO_TEXT });
    const question = (await getOwnSubmission(t.app, author.actor, id)).questions[0];
    if (!question) throw new Error('no question');
    await expectAuditSameTx({
      owner: t.owner,
      action: 'clarification.answered',
      actions: ['clarification.answered', 'card.drafted', 'submission.ready_for_confirmation'],
      rows: textRows,
      act: () =>
        answerQuestion(t.app, author.actor, {
          submissionId: id,
          questionId: question.questionId,
          text: DEMO_ANSWER,
        }),
    });
  });

  it('submission.ready_for_confirmation (the author goes on)', async () => {
    const id = await newSubmission(author, world.coA);
    await submitTypedText(t.app, author.actor, { submissionId: id, text: DEMO_TEXT });
    await expectAuditSameTx({
      owner: t.owner,
      action: 'submission.ready_for_confirmation',
      rows: (owner) => count(owner, 'tema.submissions', "state = 'awaiting_confirmation'"),
      act: () => markReadyForConfirmation(t.app, author.actor, { submissionId: id }),
    });
  });

  it('card.edited', async () => {
    const id = await newSubmission(author, world.coA);
    await submitTypedText(t.app, author.actor, { submissionId: id, text: DEMO_TEXT });
    const own = await getOwnSubmission(t.app, author.actor, id);
    await expectAuditSameTx({
      owner: t.owner,
      action: 'card.edited',
      rows: (owner) => count(owner, 'tema.card_drafts'),
      act: () =>
        editCard(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 1,
          fields: { ...own.card?.fields, ask: 'A feasibility study.' },
        }),
    });
  });

  it('topic.registered (confirmation)', async () => {
    const id = await newSubmission(author, world.coA);
    await submitTypedText(t.app, author.actor, { submissionId: id, text: DEMO_TEXT });
    await markReadyForConfirmation(t.app, author.actor, { submissionId: id });
    await expectAuditSameTx({
      owner: t.owner,
      action: 'topic.registered',
      rows: async (owner) =>
        (await count(owner, 'tema.topics')) + (await count(owner, 'tema.submissions', "state = 'confirmed'")),
      act: () =>
        confirmSubmission(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 1,
          jobs: new InMemoryJobQueue(),
        }),
    });
  });
});
