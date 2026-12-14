import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDsr, createDsr, getDsr } from '../src/modules/access';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import {
  readContentText,
  readOriginals,
  toTextSegment,
  writeDsrResponse,
  writeOriginal,
} from '../src/modules/content';
import { sql, withActor } from '../src/platform/db';
import { auditEntries, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import {
  addAuthor,
  addSettingsVersion,
  type Person,
  person,
  registeredTopic,
  SAMPLE_CARD,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// tema.content_texts and refusing a rights request (docs/plans/stage-1.md §B.1 "tema.content_texts" and
// "tema.data_subject_requests", §E.1, slice 1.3 "Notes from slice 1.2"; migration
// 20261214180000_content_texts.sql; DB, runs here):
//   - card originals: written at registration by the author in the topic's original language, read by
//     whoever reads the card version, never written by anyone else, insert-only;
//   - owner types and engines that need later slices are refused; one original per owner and field;
//   - the worker reads card texts and never a reply to a rights request;
//   - the second mint: an original of a card becomes a TextSegment, a reply never does;
//   - a refusal of a rights request needs a dictionary reason and a reply the person reads: closeDsr and
//     the database refuse it without either, and refuse a reason that is inactive, hidden from the
//     author or of another company; dsr.refused is appended in the same transaction (its first real
//     append, §F.0.1), and the chains verify.
// All people, companies and texts are fictional.

let t: TestDatabase;
let world: TopicWorld;
let authorA: Person;
let authorB: Person;
let curatorA: Person;
let reasonId = '';

const writeResponse = { writeResponse: writeDsrResponse };

async function addReason(
  code: string,
  {
    companyId = null,
    visible = true,
    active = true,
  }: { companyId?: string | null; visible?: boolean; active?: boolean } = {},
): Promise<string> {
  const row = await t.owner
    .insertInto('tema.rejection_reasons')
    .values({
      company_id: companyId,
      code,
      name_i18n: { en: `Reason ${code}` },
      visible_to_author: visible,
      active,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

beforeAll(async () => {
  t = await createTestDatabase();
  world = await topicWorld(t);
  await addSettingsVersion(world, DRAFT_SETTINGS_V2);
  authorA = await addAuthor(t, 'author-a', world.coA);
  authorB = await addAuthor(t, 'author-b', world.coB);
  curatorA = await person(t, 'curator-a', [{ role: 'curator', companyId: world.coA }]);
  reasonId = await addReason('outside_scope');
});
afterAll(async () => {
  await t?.close();
});

describe('card originals', () => {
  it('are written at registration, hashed, and read by whoever reads the card version', async () => {
    const topic = await registeredTopic(t, authorA, { companyId: world.coA, proposedCompanyId: world.coA });
    const owner = { ownerType: 'card' as const, ownerId: topic.cardVersionId };
    const own = await withActor(t.app, { userId: authorA.id }, (tx) => readOriginals(tx, owner));
    expect(own.map((x) => x.field)).toEqual(['ask', 'summary', 'title']);
    for (const text of own) {
      expect(text).toMatchObject({ locale: 'en', engine: 'original', isOriginal: true, isCanonical: false });
      expect(text.createdBy).toBe(authorA.id);
      expect(text.sourceSha256).toBe(createHash('sha256').update(text.text, 'utf8').digest('hex'));
    }
    expect(own.find((x) => x.field === 'title')?.text).toBe(SAMPLE_CARD.title);
    // The holding's protocol office reads the topic, so it reads the texts; others do not.
    expect(
      await withActor(t.app, { userId: world.office.id }, (tx) => readOriginals(tx, owner)),
    ).toHaveLength(3);
    expect(await withActor(t.app, { userId: authorB.id }, (tx) => readOriginals(tx, owner))).toEqual([]);
    expect(await withActor(t.app, { userId: curatorA.id }, (tx) => readOriginals(tx, owner))).toEqual([]);
    expect(await readOriginals(t.app, owner)).toEqual([]);
    // The worker reads card texts.
    expect(await readOriginals(t.worker, owner)).toHaveLength(3);
    // The second mint: a card original becomes the only text a model task may receive.
    const segment = toTextSegment(own[0] as (typeof own)[number]);
    expect(segment).toMatchObject({ kind: 'content_text', label: 'card.ask', text: SAMPLE_CARD.ask });
  });

  it('refuses another writer, another language, a later original, a field the card lacks', async () => {
    const topic = await registeredTopic(t, authorA, {
      companyId: world.coA,
      fields: { title: 'Only a title' },
    });
    const write = (who: Person, field: string, locale = 'en', text = 'More text.') =>
      withActor(t.app, { userId: who.id }, (tx) =>
        writeOriginal(tx, { ownerType: 'card', ownerId: topic.cardVersionId, field, locale, text }),
      );
    await expect(write(authorB, 'summary')).rejects.toMatchObject({ code: 'TX004' });
    await expect(write(world.office, 'summary')).rejects.toMatchObject({ code: 'TX004' });
    await expect(write(authorA, 'summary', 'ru')).rejects.toMatchObject({ code: 'TX005' });
    // After registration the card's texts are fixed: neither a second original of a field nor a field
    // the card did not have (TX007, migration 20261214220000; the review found both accepted).
    await expect(write(authorA, 'title')).rejects.toMatchObject({ code: 'TX007' });
    await expect(write(authorA, 'body')).rejects.toMatchObject({ code: 'TX003' });
    await expect(write(authorA, 'summary', 'en', '   ')).rejects.toMatchObject({
      code: 'errors.field.required',
    });
    await expect(write(authorA, 'summary', 'not a locale')).rejects.toMatchObject({
      code: 'errors.field.invalid_format',
    });
    await expect(write(authorA, 'summary')).rejects.toMatchObject({ code: 'TX007' });
    expect(
      await t.owner
        .selectFrom('tema.content_texts')
        .select('field')
        .where('owner_id', '=', topic.cardVersionId)
        .execute(),
    ).toEqual([{ field: 'title' }]);
  });

  it('refuse owner types and engines of later slices, and are insert-only', async () => {
    const topic = await registeredTopic(t, authorA, { companyId: world.coA });
    const insert = (values: Record<string, unknown>) =>
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .insertInto('tema.content_texts')
          .values({
            owner_type: 'card',
            owner_id: topic.cardVersionId,
            field: 'counterparty',
            locale: 'en',
            text: 'A neighbouring plant.',
            engine: 'original',
            is_original: true,
            ...values,
          } as never)
          .execute(),
      );
    await expect(insert({ owner_type: 'segment' })).rejects.toMatchObject({ code: 'TX001' });
    // Slice 1.4 opens decision comments and conflict notes (20261214231100_decisions.sql): an original of
    // the right field passes the guard but is refused at commit unless its decision or declaration names
    // it in the same transaction (TX011); a field the owner type does not have is refused at once.
    await expect(insert({ owner_type: 'decision', field: 'comment' })).rejects.toMatchObject({
      code: 'TX011',
    });
    await expect(insert({ owner_type: 'conflict_note', field: 'comment' })).rejects.toMatchObject({
      code: 'TX003',
    });
    await expect(insert({ engine: 'machine', is_original: false })).rejects.toMatchObject({ code: 'TX002' });
    // A human non-original is accepted only as the canonical English title or summary of a card (slice
    // 1.4, tests/routing-db.test.ts); any other is refused by the guard, the owner's included.
    await expect(insert({ engine: 'human', is_original: false })).rejects.toMatchObject({ code: 'TX002' });
    await expect(
      sql`insert into tema.content_texts (owner_type, owner_id, field, locale, text, source_sha256, engine, is_original)
          values ('card', ${topic.cardVersionId}::uuid, 'title', 'ru', 'Перевод', ${'a'.repeat(64)}, 'human', false)`.execute(
        t.owner,
      ),
    ).rejects.toMatchObject({ code: 'TX002' });
    // The worker may insert machine and sample rows only, and the guard refuses those until slice 1.6.
    await expect(
      t.worker
        .insertInto('tema.content_texts')
        .values({
          owner_type: 'card',
          owner_id: topic.cardVersionId,
          field: 'title',
          locale: 'ru',
          text: 'Перевод',
          source_sha256: 'a'.repeat(64),
          engine: 'machine',
          is_original: false,
        } as never)
        .execute(),
    ).rejects.toMatchObject({ code: 'TX002' });
    await expect(
      t.worker
        .insertInto('tema.content_texts')
        .values({
          owner_type: 'card',
          owner_id: topic.cardVersionId,
          field: 'counterparty',
          locale: 'en',
          text: 'Written by the worker',
          engine: 'original',
          is_original: true,
        } as never)
        .execute(),
    ).rejects.toThrow();
    const id = (
      await t.owner
        .selectFrom('tema.content_texts')
        .select('id')
        .where('owner_id', '=', topic.cardVersionId)
        .executeTakeFirstOrThrow()
    ).id;
    await expect(
      sql`update tema.content_texts set text = 'x' where id = ${id}::uuid`.execute(t.owner),
    ).rejects.toThrow();
    await expect(
      sql`delete from tema.content_texts where id = ${id}::uuid`.execute(t.owner),
    ).rejects.toThrow();
  });
});

describe('refusing a rights request', () => {
  it('needs a reason and a reply: closeDsr refuses without either, and so does the database', async () => {
    const req = await createDsr(t.app, authorA.actor, { kind: 'objection' });
    for (const input of [
      { id: req.id, outcome: 'refused' as const },
      { id: req.id, outcome: 'refused' as const, reasonId },
      { id: req.id, outcome: 'refused' as const, responseText: 'We keep the record.', locale: 'en' },
      { id: req.id, outcome: 'refused' as const, reasonId, responseText: '   ', locale: 'en' },
    ]) {
      await expect(closeDsr(t.app, world.office.actor, input, writeResponse)).rejects.toMatchObject({
        code: 'errors.dsr.refusal_needs_reason',
      });
    }
    // The database refuses a refusal without a reply, and one without a reason (CHECK
    // data_subject_requests_refusal_explained).
    const asOffice = (update: ReturnType<typeof sql>) =>
      t.owner.transaction().execute(async (tx) => {
        await sql`select set_config('tema.actor_id', ${world.office.id}, true)`.execute(tx);
        await update.execute(tx);
      });
    await expect(
      asOffice(
        sql`update tema.data_subject_requests set status = 'refused', refusal_reason_id = ${reasonId}::uuid where id = ${req.id}::uuid`,
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      asOffice(sql`update tema.data_subject_requests set status = 'refused' where id = ${req.id}::uuid`),
    ).rejects.toMatchObject({ code: '23514' });
    // A reason on an answered request is refused too.
    await expect(
      asOffice(
        sql`update tema.data_subject_requests set status = 'answered', refusal_reason_id = ${reasonId}::uuid where id = ${req.id}::uuid`,
      ),
    ).rejects.toMatchObject({ code: '23514' });
    expect((await getDsr(t.app, world.office.actor, req.id)).status).toBe('open');
  });

  it('never stores a reply under a pseudo-locale or another private-use region (slice 1.3 review)', async () => {
    const req = await createDsr(t.app, authorA.actor, { kind: 'objection' });
    for (const locale of ['en-XA', 'ar-XB', 'ru-QM', 'kk-ZZ']) {
      await expect(
        closeDsr(
          t.app,
          world.office.actor,
          { id: req.id, outcome: 'refused', reasonId, responseText: 'We keep the record.', locale },
          writeResponse,
        ),
      ).rejects.toMatchObject({ code: 'errors.field.invalid_format' });
    }
    expect((await getDsr(t.app, world.office.actor, req.id)).status).toBe('open');
  });

  it('refuses a reason that is inactive, hidden from the author or of another company (TD004)', async () => {
    const hidden = await addReason('internal_only', { visible: false });
    const inactive = await addReason('retired', { active: false });
    const ofB = await addReason('b_only', { companyId: world.coB });
    const ofA = await addReason('a_only', { companyId: world.coA });
    const req = await createDsr(t.app, authorA.actor, { kind: 'access' });
    for (const bad of [hidden, inactive, ofB]) {
      await expect(
        closeDsr(
          t.app,
          world.office.actor,
          { id: req.id, outcome: 'refused', reasonId: bad, responseText: 'No.', locale: 'en' },
          writeResponse,
        ),
      ).rejects.toMatchObject({ code: 'errors.dsr.reason_invalid' });
    }
    // Nothing of the failed refusals stayed: no reply, still open.
    expect((await getDsr(t.app, world.office.actor, req.id)).status).toBe('open');
    const replies = await t.owner
      .selectFrom('tema.content_texts')
      .select('id')
      .where('owner_type', '=', 'dsr_response')
      .where('owner_id', '=', req.id)
      .execute();
    expect(replies).toEqual([]);
    // A reason of the request's own company is accepted.
    const done = await closeDsr(
      t.app,
      world.office.actor,
      {
        id: req.id,
        outcome: 'refused',
        reasonId: ofA,
        responseText: 'Your record is already complete.',
        locale: 'en',
      },
      writeResponse,
    );
    expect(done).toMatchObject({ status: 'refused', refusalReasonId: ofA });
  });

  it('records the reason and the reply the person reads, with dsr.refused in the same transaction', async () => {
    const requests = [
      await createDsr(t.app, authorA.actor, { kind: 'explanation' }),
      await createDsr(t.app, authorA.actor, { kind: 'explanation' }),
    ];
    let i = 0;
    const refused = await expectAuditSameTx({
      owner: t.owner,
      action: 'dsr.refused',
      rows: async (owner) => {
        const { rows } = await sql<{ n: number }>`
          select (select count(*) from tema.content_texts where owner_type = 'dsr_response')
               + (select count(*) from tema.data_subject_requests where status = 'refused') as n`.execute(
          owner,
        );
        return Number(rows[0]?.n);
      },
      act: () =>
        closeDsr(
          t.app,
          world.office.actor,
          {
            id: (requests[i++] as { id: string }).id,
            outcome: 'refused',
            reasonId,
            responseText: 'The score is advice only; the decision was made by a person.',
            locale: 'en',
          },
          writeResponse,
        ),
    });
    expect(refused).toMatchObject({
      status: 'refused',
      refusalReasonId: reasonId,
      answeredBy: world.office.id,
    });
    expect(refused.responseTextId).not.toBeNull();
    // The requester reads the reply; the worker never does.
    const reply = await withActor(t.app, { userId: authorA.id }, (tx) =>
      readContentText(tx, refused.responseTextId as string),
    );
    expect(reply).toMatchObject({
      ownerType: 'dsr_response',
      ownerId: refused.id,
      field: 'body',
      createdBy: world.office.id,
    });
    expect(() => toTextSegment(reply as NonNullable<typeof reply>)).toThrow();
    expect(await readContentText(t.worker, refused.responseTextId as string)).toBeNull();
    expect(
      await withActor(t.app, { userId: authorB.id }, (tx) =>
        readContentText(tx, refused.responseTextId as string),
      ),
    ).toBeNull();
    // The entry carries codes, never the reply.
    const entries = await auditEntries(t, refused.id);
    expect(entries.map((e) => e.action)).toEqual(['dsr.received', 'dsr.refused']);
    expect(entries[1]).toMatchObject({
      actor_id: world.office.id,
      actor_role: 'protocol_office',
      before: { status: 'open' },
      after: { status: 'refused', kind: 'explanation' },
    });
    expect(JSON.stringify(entries[1])).not.toContain('advice only');
  });

  it('writes a reply only while the request is open, only by the protocol office, never by the requester', async () => {
    const req = await createDsr(t.app, authorA.actor, { kind: 'access' });
    const reply = (who: Person) =>
      withActor(t.app, { userId: who.id }, (tx) =>
        writeDsrResponse(tx, { requestId: req.id, text: 'Here is your data.', locale: 'en' }),
      );
    await expect(reply(authorA)).rejects.toMatchObject({ code: 'TX004' });
    await expect(reply(curatorA)).rejects.toMatchObject({ code: 'TX004' });
    const answered = await closeDsr(
      t.app,
      world.office.actor,
      { id: req.id, outcome: 'answered', responseText: 'Here is your data.', locale: 'en' },
      writeResponse,
    );
    expect(answered).toMatchObject({ status: 'answered', refusalReasonId: null });
    expect(answered.responseTextId).not.toBeNull();
    await expect(reply(world.office)).rejects.toMatchObject({ code: 'TX006' });
  });

  it('leaves every chain verifiable', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
