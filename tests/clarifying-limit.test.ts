import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAFT_SETTINGS_V1, DRAFT_SETTINGS_V2 } from '../src/modules/config';
import { createSubmission, submitTypedText } from '../src/modules/intake';
import { readIntakeSettings } from '../src/modules/intake/levels';
import { sql, withActor } from '../src/platform/db';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import {
  addAuthor,
  addSettingsVersion,
  confirm,
  openSubmission,
  type Person,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// The clarifying-question limit (docs/plans/stage-1.md §B.1 "Intake", slice 1.3; trigger
// tema.clarifying_questions_limit, migration 20261214160000_intake.sql; DB, runs here). The trigger reads
// intake.maxClarifyingQuestions of the settings in force for the submission company through
// tema.setting(): no settings, a missing key and a stored v1 row all work, and a missing key means zero
// questions, never "no limit". The submission's row lock serialises concurrent questions. An answer is
// a clarification segment naming the question, given once. The intake module reads the same limit and
// asks exactly that many rule-chosen questions (src/modules/intake/levels.ts, clarify.ts). All data is
// fictional; the limits set here are test values.

let t: TestDatabase;
let world: TopicWorld;
let author: Person;
let authorB: Person;

beforeAll(async () => {
  t = await createTestDatabase();
  world = await topicWorld(t);
  author = await addAuthor(t, 'author-a', world.coA);
  authorB = await addAuthor(t, 'author-b', world.coB);
});
afterAll(async () => {
  await t?.close();
});

const FIELDS = ['ask', 'counterparty', 'timeline_text', 'author_brings', 'summary'] as const;

async function ask(who: Person, submissionId: string, field: string) {
  return withActor(t.app, { userId: who.id }, (tx) =>
    tx
      .insertInto('tema.clarifying_questions')
      .values({
        submission_id: submissionId,
        field,
        question_key: `intake.clarify.${field}`,
        chosen_by: 'rules',
      })
      .returning(['id', 'ordinal'])
      .executeTakeFirstOrThrow(),
  );
}

/** Asks questions in order until the database refuses one; returns how many it accepted. */
async function acceptedQuestions(who: Person, companyId: string): Promise<number> {
  const open = await openSubmission(t, who, { companyId });
  for (const [i, field] of FIELDS.entries()) {
    try {
      const q = await ask(who, open.submissionId, field);
      expect(q.ordinal).toBe(i + 1);
    } catch (error) {
      expect(error).toMatchObject({ code: 'TS010' });
      return i;
    }
  }
  return FIELDS.length;
}

describe('tema.clarifying_questions_limit', () => {
  it('allows no question while no settings exist (the safe default of the key)', async () => {
    expect(await acceptedQuestions(author, world.coA)).toBe(0);
  });

  it('takes the limit of the approved holding version in force', async () => {
    await addSettingsVersion(world, DRAFT_SETTINGS_V2);
    expect(DRAFT_SETTINGS_V2.intake.maxClarifyingQuestions).toBeGreaterThan(0);
    expect(await acceptedQuestions(author, world.coA)).toBe(DRAFT_SETTINGS_V2.intake.maxClarifyingQuestions);
  });

  it('takes a company-level version for that company only', async () => {
    await addSettingsVersion(
      world,
      { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, maxClarifyingQuestions: 1 } },
      world.coB,
    );
    expect(await acceptedQuestions(authorB, world.coB)).toBe(1);
    expect(await acceptedQuestions(author, world.coA)).toBe(DRAFT_SETTINGS_V2.intake.maxClarifyingQuestions);
  });

  it('works with a stored v1 settings row', async () => {
    await addSettingsVersion(world, { ...DRAFT_SETTINGS_V1, intake: { maxClarifyingQuestions: 2 } });
    expect(await acceptedQuestions(author, world.coA)).toBe(2);
    // A v1 row without the key: zero questions, not "no limit".
    const { intake: _dropped, ...v1WithoutIntake } = DRAFT_SETTINGS_V1;
    await addSettingsVersion(world, v1WithoutIntake);
    expect(await acceptedQuestions(author, world.coA)).toBe(0);
  });

  it('cannot be overtaken by concurrent questions', async () => {
    await addSettingsVersion(world, DRAFT_SETTINGS_V2);
    const limit = DRAFT_SETTINGS_V2.intake.maxClarifyingQuestions;
    const open = await openSubmission(t, author, { companyId: world.coA });
    for (const field of FIELDS.slice(0, limit - 1)) await ask(author, open.submissionId, field);
    const results = await Promise.allSettled(
      FIELDS.slice(limit - 1).map((field) => ask(author, open.submissionId, field)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'TS010' });
    }
    const count = await t.owner
      .selectFrom('tema.clarifying_questions')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('submission_id', '=', open.submissionId)
      .executeTakeFirstOrThrow();
    expect(Number(count.n)).toBe(limit);
  });

  it('refuses a question on a confirmed submission (TS007)', async () => {
    const open = await openSubmission(t, author, { companyId: world.coA });
    await confirm(t.app, author, open);
    await expect(ask(author, open.submissionId, 'ask')).rejects.toMatchObject({ code: 'TS007' });
  });
});

describe('answers', () => {
  it('are a clarification segment naming the question, given once', async () => {
    const open = await openSubmission(t, author, { companyId: world.coA });
    const q = await ask(author, open.submissionId, 'ask');
    const answer = (sourceId: string, ordinal = 1) =>
      withActor(t.app, { userId: author.id }, async (tx) => {
        const segment = await tx
          .insertInto('tema.content_segments')
          .values({
            submission_id: open.submissionId,
            source_kind: 'clarification',
            source_id: sourceId,
            ordinal,
            locator: { kind: 'typed', paragraph: 1 },
            text: 'A study of the loading schedule.',
            language: 'en',
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await tx
          .updateTable('tema.clarifying_questions')
          .set({ answer_segment_id: segment.id })
          .where('id', '=', q.id)
          .execute();
        return segment.id;
      });
    const segmentId = await answer(q.id);
    const row = await t.owner
      .selectFrom('tema.clarifying_questions')
      .select(['answer_segment_id', 'answered_at'])
      .where('id', '=', q.id)
      .executeTakeFirstOrThrow();
    expect(row.answer_segment_id).toBe(segmentId);
    expect(row.answered_at).not.toBeNull();
    // A second answer, at the same position or another: the question takes one answer segment
    // (TS011, migration 20261214210000; before it, the position's unique key refused the first case).
    await expect(answer(q.id)).rejects.toMatchObject({ code: 'TS011' });
    await expect(answer(q.id, 2)).rejects.toMatchObject({ code: 'TS011' });
    const other = await openSubmission(t, author, { companyId: world.coA });
    // A clarification naming a question of another submission is refused.
    await expect(
      withActor(t.app, { userId: author.id }, (tx) =>
        tx
          .insertInto('tema.content_segments')
          .values({
            submission_id: other.submissionId,
            source_kind: 'clarification',
            source_id: q.id,
            ordinal: 1,
            locator: { kind: 'typed', paragraph: 1 },
            text: 'Misplaced answer.',
            language: 'en',
          })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TS008' });
    // The question itself never changes again, not even as the owner.
    await expect(
      sql`update tema.clarifying_questions set question_key = 'intake.clarify.title' where id = ${q.id}::uuid`.execute(
        t.owner,
      ),
    ).rejects.toMatchObject({ code: 'TS011' });
    await expect(
      sql`delete from tema.clarifying_questions where id = ${q.id}::uuid`.execute(t.owner),
    ).rejects.toMatchObject({ code: 'TS011' });
  });
});

describe('the intake module asks no more than the trigger allows', () => {
  // The module reads the limit the way the trigger does (src/modules/intake/levels.ts), so the rule-chosen
  // questions never hit TS010. Company-level versions keep these cases apart from the holding's.
  const TEXT = 'We could share one rail siding between two plants and save a loading crew.';
  const cases: [string, Record<string, unknown>, number][] = [
    [
      'a v2 version with limit 1',
      { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, maxClarifyingQuestions: 1 } },
      1,
    ],
    ['a stored v1 row with limit 2', { ...DRAFT_SETTINGS_V1, intake: { maxClarifyingQuestions: 2 } }, 2],
    ['a stored v1 row without the key', (({ intake: _dropped, ...rest }) => rest)(DRAFT_SETTINGS_V1), 0],
  ];
  it.each(cases)('%s', async (label, content, limit) => {
    const companyId = await addCompany(t, `co-limit-${limit}`, world.holding);
    await addSettingsVersion(world, content, companyId);
    const who = await addAuthor(t, `author-limit-${label.length}`, companyId);
    expect(
      (await withActor(t.app, { userId: who.id }, (tx) => readIntakeSettings(tx, companyId)))
        .maxClarifyingQuestions,
    ).toBe(limit);
    expect(await acceptedQuestions(who, companyId)).toBe(limit);

    const created = await createSubmission(t.app, who.actor, { companyId, inputLocale: 'en' });
    const submitted = await submitTypedText(t.app, who.actor, {
      submissionId: created.submissionId,
      text: TEXT,
    });
    expect(submitted.questionCount).toBe(limit);
    expect(submitted.state).toBe(limit > 0 ? 'awaiting_clarification' : 'awaiting_confirmation');
  });
});
