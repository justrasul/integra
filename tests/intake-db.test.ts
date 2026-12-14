import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withdrawConsent } from '../src/modules/access';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import { sql, withActor } from '../src/platform/db';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import {
  addAuthor,
  addSettingsVersion,
  confirm,
  insertSubmission,
  latestPersonalDataConsent,
  openSubmission,
  type Person,
  person,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// Intake in the database (docs/plans/stage-1.md §B.1 "Intake", slice 1.3 "Tests"; migration
// 20261214160000_intake.sql; DB, runs here):
//   - tema.submissions_consent_guard: no consent, a withdrawn one, another person's, an older text
//     version: all refused (TS003);
//   - C3 cannot be inserted; C2 only while intake.acceptHigherLevelsManualOnly is on and up to the
//     author's own level; manual_only is derived, never sent;
//   - the submission company is one of the author's author memberships; the state moves forward only;
//   - row-level security of submissions, segments, drafts and questions: the author's own; the
//     protocol office reads metadata in its scope; other people nothing;
//   - the value checks tema.is_locator and tema.is_card_fields.
// All people, companies and texts are fictional; settings values are test values.

const OLD_VERSION = 'draft-2026-12-12.2';

let t: TestDatabase;
let world: TopicWorld;
let authorA: Person;
let authorB: Person;
let officeA: Person;
let curatorA: Person;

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

describe('tema.submissions_consent_guard', () => {
  it('accepts the author’s current personal-data consent', async () => {
    const row = await insertSubmission(t, authorA, { companyId: world.coA });
    expect(row).toMatchObject({ state: 'draft', company_id: world.coA, confidentiality: 1 });
  });

  it('refuses no consent: an unknown ID and a consent of another purpose', async () => {
    await expect(
      insertSubmission(t, authorA, {
        companyId: world.coA,
        consentId: '01938a6e-7a1b-7c2d-8e3f-405162738495',
      }),
    ).rejects.toMatchObject({ code: 'TS003' });
    const ai = await t.owner
      .selectFrom('tema.consents')
      .select('id')
      .where('user_id', '=', authorA.id)
      .where('purpose', '=', 'ai_processing')
      .executeTakeFirstOrThrow();
    await expect(
      insertSubmission(t, authorA, { companyId: world.coA, consentId: ai.id }),
    ).rejects.toMatchObject({ code: 'TS003' });
  });

  it('refuses a withdrawn consent', async () => {
    const p = await addAuthor(t, 'withdraws', world.coA);
    const consentId = await latestPersonalDataConsent(t, p.id);
    await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    await expect(insertSubmission(t, p, { companyId: world.coA, consentId })).rejects.toMatchObject({
      code: 'TS003',
    });
  });

  it('refuses another person’s consent', async () => {
    const theirs = await latestPersonalDataConsent(t, authorB.id);
    await expect(
      insertSubmission(t, authorA, { companyId: world.coA, consentId: theirs }),
    ).rejects.toMatchObject({
      code: 'TS003',
    });
  });

  it('refuses a consent at an older text version', async () => {
    const p = await person(t, 'old-wording', [{ role: 'author', companyId: world.coA }]);
    const old = await t.owner.transaction().execute(async (tx) => {
      await sql`alter table tema.consents disable trigger consents_guard`.execute(tx);
      const row = await tx
        .insertInto('tema.consents')
        .values({
          user_id: p.id,
          purpose: 'personal_data',
          granted: true,
          text_version: OLD_VERSION,
          locale: 'en',
          channel: 'web',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await sql`alter table tema.consents enable trigger consents_guard`.execute(tx);
      return row.id;
    });
    await expect(insertSubmission(t, p, { companyId: world.coA, consentId: old })).rejects.toMatchObject({
      code: 'TS003',
    });
  });
});

describe('the submission row', () => {
  it('is created by its author only (TS003, TS001), from one of their author companies (TS002)', async () => {
    const consentId = await latestPersonalDataConsent(t, authorA.id);
    const values = {
      author_id: authorA.id,
      company_id: world.coA,
      confidentiality: 1 as const,
      input_locale: 'en',
      ai_route: {},
      consent_personal_data_id: consentId,
    };
    // Triggers fire in name order: the consent guard comes first and already refuses, because the
    // consent is not the actor's.
    await expect(
      withActor(t.app, { userId: authorB.id }, (tx) =>
        tx.insertInto('tema.submissions').values(values).execute(),
      ),
    ).rejects.toMatchObject({ code: 'TS003' });
    // Behind it, the insert trigger refuses on its own.
    await expect(
      t.owner.transaction().execute(async (tx) => {
        await sql`select set_config('tema.actor_id', ${authorB.id}, true)`.execute(tx);
        await sql`alter table tema.submissions disable trigger submissions_consent_guard`.execute(tx);
        await tx.insertInto('tema.submissions').values(values).execute();
      }),
    ).rejects.toMatchObject({ code: 'TS001' });
    await expect(insertSubmission(t, authorA, { companyId: world.coB })).rejects.toMatchObject({
      code: 'TS002',
    });
  });

  it('derives manual_only from the live AI choice', async () => {
    expect((await insertSubmission(t, authorA, { companyId: world.coA })).manual_only).toBe(false);
    const noAi = await addAuthor(t, 'no-ai', world.coA, { aiProcessing: false });
    expect((await insertSubmission(t, noAi, { companyId: world.coA })).manual_only).toBe(true);
  });

  it('never holds C3: refused by the level guard and by the CHECK', async () => {
    const top = await addAuthor(t, 'level-three', world.coA, { maxLevel: 3 });
    await expect(
      insertSubmission(t, authorA, { companyId: world.coA, confidentiality: 3 as never }),
    ).rejects.toMatchObject({ code: 'TS004' });
    // An author whose own level is 3 passes the level guard and meets the CHECK.
    await expect(
      insertSubmission(t, top, { companyId: world.coA, confidentiality: 3 as never }),
    ).rejects.toMatchObject({ code: '23514' });
    // The owner, with both insert triggers off, meets the same CHECK.
    const consentId = await latestPersonalDataConsent(t, top.id);
    await expect(
      t.owner.transaction().execute(async (tx) => {
        await sql`alter table tema.submissions disable trigger submissions_insert`.execute(tx);
        await sql`alter table tema.submissions disable trigger submissions_consent_guard`.execute(tx);
        await sql`
          insert into tema.submissions (author_id, company_id, confidentiality, input_locale, ai_route,
                                        consent_personal_data_id)
          values (${top.id}::uuid, ${world.coA}::uuid, 3, 'en', '{}', ${consentId}::uuid)`.execute(tx);
      }),
    ).rejects.toMatchObject({ code: '23514' });
    // A card cannot carry C3 either.
    const open = await openSubmission(t, authorA, { companyId: world.coA });
    await expect(
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .insertInto('tema.card_drafts')
          .values({
            submission_id: open.submissionId,
            revision: 2,
            origin: 'author',
            fields: JSON.stringify({ confidentiality: 3 }),
          })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('accepts C2 only while the switch is on and up to the author’s own level, always manual-only', async () => {
    const coC = await addCompany(t, 'co-c', world.holding);
    const two = await addAuthor(t, 'level-two', coC, { maxLevel: 2 });
    const one = await addAuthor(t, 'level-one', coC);
    await expect(insertSubmission(t, two, { companyId: coC, confidentiality: 2 })).rejects.toMatchObject({
      code: 'TS004',
    });
    await addSettingsVersion(
      world,
      { ...DRAFT_SETTINGS_V2, intake: { ...DRAFT_SETTINGS_V2.intake, acceptHigherLevelsManualOnly: true } },
      coC,
    );
    await expect(insertSubmission(t, one, { companyId: coC, confidentiality: 2 })).rejects.toMatchObject({
      code: 'TS004',
    });
    const c2 = await insertSubmission(t, two, { companyId: coC, confidentiality: 2 });
    expect(c2).toMatchObject({ confidentiality: 2, manual_only: true });
    // tema.intake_choices offers C2 there, and only there.
    const choices = await withActor(t.app, { userId: two.id }, (tx) =>
      sql<{ company_id: string; submission_levels: number[] }>`select * from tema.intake_choices()`.execute(
        tx,
      ),
    );
    const levels = new Map(choices.rows.map((r) => [r.company_id, r.submission_levels]));
    expect(levels.get(coC)).toEqual([1, 2]);
    expect(levels.get(world.coA)).toEqual([]);
    const forOne = await withActor(t.app, { userId: one.id }, (tx) =>
      sql<{ company_id: string; submission_levels: number[] }>`select * from tema.intake_choices()`.execute(
        tx,
      ),
    );
    expect(forOne.rows.find((r) => r.company_id === coC)?.submission_levels).toEqual([1]);
  });

  it('moves forward only, and only the state and the proposed company change (TS005)', async () => {
    const s = await insertSubmission(t, authorA, { companyId: world.coA });
    const update = (values: Record<string, unknown>) =>
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx.updateTable('tema.submissions').set(values).where('id', '=', s.id).execute(),
      );
    await expect(update({ state: 'awaiting_confirmation' })).rejects.toMatchObject({ code: 'TS005' });
    await update({ state: 'processing' });
    await update({ state: 'awaiting_clarification' });
    await update({ proposed_company_id: world.coB });
    await expect(update({ state: 'processing' })).rejects.toMatchObject({ code: 'TS005' });
    await update({ state: 'abandoned' });
    await expect(update({ state: 'awaiting_confirmation' })).rejects.toMatchObject({ code: 'TS005' });
    await expect(
      sql`update tema.submissions set input_locale = 'ru' where id = ${s.id}::uuid`.execute(t.owner),
    ).rejects.toMatchObject({ code: 'TS005' });
    await expect(
      sql`delete from tema.submissions where id = ${s.id}::uuid`.execute(t.owner),
    ).rejects.toMatchObject({
      code: 'TS005',
    });
  });

  it('is confirmed by its author only, and never without its topic (TT017 at commit)', async () => {
    const open = await openSubmission(t, authorA, { companyId: world.coA });
    // Confirmed only from awaiting_confirmation (TS005, migration 20261214210000).
    await expect(
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .updateTable('tema.submissions')
          .set({ state: 'confirmed' })
          .where('id', '=', open.submissionId)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TS005' });
    await withActor(t.app, { userId: authorA.id }, async (tx) => {
      for (const state of ['processing', 'awaiting_confirmation'] as const) {
        await tx.updateTable('tema.submissions').set({ state }).where('id', '=', open.submissionId).execute();
      }
    });
    await expect(
      sql`update tema.submissions set state = 'confirmed' where id = ${open.submissionId}::uuid`.execute(
        t.owner,
      ),
    ).rejects.toMatchObject({ code: 'TS001' });
    await expect(
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .updateTable('tema.submissions')
          .set({ state: 'confirmed' })
          .where('id', '=', open.submissionId)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TT017' });
    const topic = await confirm(t.app, authorA, open);
    expect(topic.submissionId).toBe(open.submissionId);
  });
});

describe('segments, drafts and the value checks', () => {
  it('computes the text hash and refuses a locator that does not fit (CHECK)', async () => {
    const open = await openSubmission(t, authorA, { companyId: world.coA });
    const seg = await t.owner
      .selectFrom('tema.content_segments')
      .select(['text', 'text_sha256'])
      .where('id', '=', open.segmentId)
      .executeTakeFirstOrThrow();
    const { createHash } = await import('node:crypto');
    expect(seg.text_sha256).toBe(createHash('sha256').update(seg.text, 'utf8').digest('hex'));
    const insert = (locator: unknown, sourceKind = 'typed') =>
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .insertInto('tema.content_segments')
          .values({
            submission_id: open.submissionId,
            source_kind: sourceKind as 'typed',
            source_id: null,
            ordinal: 2,
            locator: locator as Record<string, unknown>,
            text: 'Second paragraph.',
            language: 'en',
          })
          .execute(),
      );
    for (const bad of [
      { kind: 'typed', paragraph: 0 },
      { kind: 'typed', paragraph: 1, extra: true },
      { kind: 'typed', paragraph: '1' },
      { kind: 'audio', startMs: 0, endMs: 10 },
      { kind: 'content_text', id: open.segmentId },
    ]) {
      await expect(insert(bad), JSON.stringify(bad)).rejects.toMatchObject({ code: '23514' });
    }
    await expect(insert({ kind: 'audio', startMs: 0, endMs: 10 }, 'transcript')).rejects.toThrow();
    await insert({ kind: 'typed', paragraph: 2 });
    // Insert-only.
    await expect(
      sql`update tema.content_segments set text = 'x' where id = ${open.segmentId}::uuid`.execute(t.owner),
    ).rejects.toThrow();
  });

  it('refuses card fields the schema does not know, and a draft that skips a revision', async () => {
    const open = await openSubmission(t, authorA, { companyId: world.coA });
    const draft = (revision: number, fields: unknown) =>
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .insertInto('tema.card_drafts')
          .values({
            submission_id: open.submissionId,
            revision,
            origin: 'author',
            fields: JSON.stringify(fields),
          })
          .returning(['id', 'created_by'])
          .executeTakeFirstOrThrow(),
      );
    for (const bad of [
      { title: '   ' },
      { amount_minor: 15 },
      { amount_minor: '-1' },
      { currency: 'kzt' },
      { timeline_date: '2027-02-30' },
      { proposed_company_id: 'not-a-uuid' },
      { score: 10 },
    ]) {
      await expect(draft(2, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: '23514' });
    }
    await expect(draft(3, { title: 'Skipped' })).rejects.toMatchObject({ code: 'TS009' });
    const ok = await draft(2, { title: 'Edited title', timeline_date: '2027-03-31', amount_minor: '0' });
    expect(ok.created_by).toBe(authorA.id);
    // Another person cannot add a draft to the author's submission.
    await expect(
      withActor(t.app, { userId: authorB.id }, (tx) =>
        tx
          .insertInto('tema.card_drafts')
          .values({ submission_id: open.submissionId, revision: 3, origin: 'author', fields: '{}' })
          .execute(),
      ),
    ).rejects.toThrow();
  });
});

describe('row-level security of intake', () => {
  it('shows the author their own rows, the protocol office metadata in scope, and nobody else anything', async () => {
    const a = await openSubmission(t, authorA, { companyId: world.coA });
    const b = await openSubmission(t, authorB, { companyId: world.coB });
    const visible = async (who: Person) =>
      withActor(t.app, { userId: who.id }, async (tx) => ({
        submissions: (await tx.selectFrom('tema.submissions').select('id').execute()).map((r) => r.id),
        segments: (await tx.selectFrom('tema.content_segments').select('id').execute()).map((r) => r.id),
        drafts: (await tx.selectFrom('tema.card_drafts').select('id').execute()).map((r) => r.id),
      }));
    const ofA = await visible(authorA);
    expect(ofA.submissions).toContain(a.submissionId);
    expect(ofA.submissions).not.toContain(b.submissionId);
    expect(ofA.segments).toContain(a.segmentId);
    expect(ofA.segments).not.toContain(b.segmentId);
    expect(ofA.drafts).not.toContain(b.draftId);
    // The protocol office of company A reads A's submission metadata, not B's, and no open text.
    const ofOffice = await visible(officeA);
    expect(ofOffice.submissions).toContain(a.submissionId);
    expect(ofOffice.submissions).not.toContain(b.submissionId);
    expect(ofOffice.segments).not.toContain(a.segmentId);
    expect(ofOffice.drafts).toEqual([]);
    // A curator of company A reads nothing of intake.
    expect(await visible(curatorA)).toEqual({ submissions: [], segments: [], drafts: [] });
    // Without an actor, nothing.
    expect(await t.app.selectFrom('tema.submissions').select('id').execute()).toEqual([]);
  });
});
