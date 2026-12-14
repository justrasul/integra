import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAFT_SETTINGS_V1, DRAFT_SETTINGS_V2 } from '../src/modules/config';
import { sql, withActor } from '../src/platform/db';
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
// a clarification segment naming the question, given once. All data is fictional; the limits set here
// are test values.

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
    // A second answer: the segment's position is taken; a new segment is refused by the question.
    await expect(answer(q.id)).rejects.toMatchObject({ code: '23505' });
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
