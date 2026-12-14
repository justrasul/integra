import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDsr,
  createDsr,
  getDsr,
  grantConsent,
  listDsrRegister,
  listOwnDsr,
  liveConsents,
  needsReacceptance,
  withdrawConsent,
} from '../src/modules/access';
import type { Actor } from '../src/modules/access/types';
import { DRAFT_SETTINGS_V1 } from '../src/modules/config';
import { type Db, sql, type Tx, withActor } from '../src/platform/db';
import type { ConsentPurpose } from '../src/platform/schema';
import { actorFor, addCompany, addPerson, type Grant, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';

// Consent v3 and the rights register (docs/plans/stage-1.md slice 1.2, §B.1; migrations 20261214100000 and
// 20261214110000; DB, runs here). Every bullet of "Tests — run here / DB" of the slice:
//   - a withdrawal only by the owner, only once, only by setting withdrawn_at;
//   - a consent row naming an older text version is refused;
//   - cross-border rows refused while the foreign path is off, accepted only granted and current when on;
//   - tema.live_consents: latest row wins, an older-version row does not count, a withdrawn row gives withdrawn;
//   - tema.consent_is_current: false without a personal-data consent, with a withdrawn one, another
//     person's, an older version (the submissions trigger that calls it lands in slice 1.3);
//   - DSR row-level security; a staff member without an author membership files on the chain of §B.1;
//   - a status change is forward-only;
//   - audit in the same transaction.
// All people, companies and values are fictional; the settings values set here are test values.

const OLD_VERSION = 'draft-2026-12-12.2';
/** The wording in force (ACCESS_DEFAULTS.consentTextVersion); the database must agree with it. */
const CURRENT_VERSION = 'draft-2026-12-14.4';

let t: TestDatabase;
let holding = '';
let coA = '';
let coB = '';

interface Person {
  id: string;
  actor: Actor;
}

async function person(label: string, grants: Grant[]): Promise<Person> {
  const id = await addPerson(t, label, grants, { secondFactor: true });
  return { id, actor: await actorFor(t, id, grants, `req-${label}`) };
}

let authorA: Person;
let authorB: Person;
let office: Person;
let auditorA: Person;
let curatorB: Person;
let twoStaff: Person;
let nobody: Person;
let approverId = '';

/** Arranges a consent at an older wording, as it was recorded before v3 (the guard is off for this insert only). */
async function oldConsent(userId: string, purpose: ConsentPurpose, granted: boolean): Promise<string> {
  return t.owner.transaction().execute(async (tx) => {
    await sql`alter table tema.consents disable trigger consents_guard`.execute(tx);
    const row = await tx
      .insertInto('tema.consents')
      .values({ user_id: userId, purpose, granted, text_version: OLD_VERSION, locale: 'en', channel: 'web' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`alter table tema.consents enable trigger consents_guard`.execute(tx);
    return row.id;
  });
}

async function live(db: Db, userId: string, actorId: string | null) {
  const read = (x: Db | Tx) =>
    sql<{
      personal_data: boolean;
      ai_processing: string;
      cross_border_transfer: boolean;
      text_version: string;
      accepted_version: string | null;
    }>`select * from tema.live_consents(${userId}::uuid)`.execute(x);
  const result = actorId ? await withActor(db, { userId: actorId }, read) : await read(db);
  return result.rows[0];
}

async function isCurrent(
  consentId: string,
  userId: string,
  actorId: string | null = userId,
): Promise<boolean> {
  const q = (x: Db | Tx) =>
    sql<{ ok: boolean }>`select tema.consent_is_current(${consentId}::uuid, ${userId}::uuid) as ok`.execute(
      x,
    );
  const result = actorId ? await withActor(t.app, { userId: actorId }, q) : await q(t.app);
  return result.rows[0]?.ok === true;
}

async function consentIds(userId: string, purpose: ConsentPurpose): Promise<string[]> {
  const rows = await t.owner
    .selectFrom('tema.consents')
    .select('id')
    .where('user_id', '=', userId)
    .where('purpose', '=', purpose)
    .orderBy('given_at')
    .orderBy('id')
    .execute();
  return rows.map((r) => r.id);
}

/** Runs `fn` as the owner, in one transaction, with the actor set (the trigger reads tema.actor_id()). */
async function asOwnerWithActor<T>(actorId: string | null, fn: (tx: Tx) => Promise<T>) {
  return t.owner.transaction().execute(async (tx) => {
    if (actorId) await sql`select set_config('tema.actor_id', ${actorId}, true)`.execute(tx);
    return fn(tx);
  });
}

async function addSettingsVersion(content: Record<string, unknown>): Promise<void> {
  const { rows } = await sql<{ id: string }>`
    insert into tema.config_versions (kind, company_id, version, content, created_by)
    values ('settings', null,
            (select coalesce(max(version), 0) + 1 from tema.config_versions where kind = 'settings' and company_id is null),
            ${JSON.stringify(content)}::jsonb, ${office.id}::uuid)
    returning id`.execute(t.owner);
  await sql`insert into tema.config_approvals (config_version_id, approved_by) values (${rows[0]?.id}::uuid, ${approverId}::uuid)`.execute(
    t.owner,
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  coA = await addCompany(t, 'co-a', holding);
  coB = await addCompany(t, 'co-b', holding);
  authorA = await person('author-a', [{ role: 'author', companyId: coA }]);
  authorB = await person('author-b', [{ role: 'author', companyId: coB }]);
  office = await person('office', [{ role: 'protocol_office', companyId: holding }]);
  auditorA = await person('auditor-a', [{ role: 'auditor', companyId: coA }]);
  curatorB = await person('curator-b', [{ role: 'curator', companyId: coB }]);
  twoStaff = await person('two-staff', [
    { role: 'curator', companyId: coB },
    { role: 'department_member', companyId: coA },
  ]);
  nobody = await person('nobody', []);
  approverId = await addPerson(t, 'approver', [{ role: 'top_executive', companyId: holding }]);
  for (const p of [authorA, authorB]) {
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
  }
});
afterAll(async () => {
  await t?.close();
});

describe('tema.consents_guard', () => {
  it('refuses a consent row naming an older text version, from the application and from the owner', async () => {
    const values = {
      user_id: authorA.id,
      purpose: 'personal_data' as const,
      granted: true,
      text_version: OLD_VERSION,
      locale: 'en',
      channel: 'web' as const,
    };
    await expect(
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx.insertInto('tema.consents').values(values).execute(),
      ),
    ).rejects.toMatchObject({ code: 'TC001' });
    await expect(t.owner.insertInto('tema.consents').values(values).execute()).rejects.toMatchObject({
      code: 'TC001',
    });
  });

  it('takes the database’s time for given_at and starts every row unwithdrawn', async () => {
    const row = await t.owner
      .insertInto('tema.consents')
      .values({
        user_id: nobody.id,
        purpose: 'ai_processing',
        granted: false,
        text_version: (
          await sql<{ v: string }>`select tema.current_consent_text_version() as v`.execute(t.owner)
        ).rows[0]?.v as string,
        locale: 'en',
        channel: 'web',
        given_at: '2020-01-01T00:00:00Z',
        withdrawn_at: '2020-01-02T00:00:00Z',
      })
      .returning(['given_at', 'withdrawn_at'])
      .executeTakeFirstOrThrow();
    expect(row.given_at.getTime()).toBeGreaterThan(Date.parse('2026-01-01'));
    expect(row.withdrawn_at).toBeNull();
  });

  it('refuses a cross-border row while the foreign path is off', async () => {
    await expect(
      grantConsent(t.app, authorA.actor, { crossBorderTransfer: true, locale: 'en' }),
    ).rejects.toMatchObject({ code: 'errors.consent.cross_border_unavailable' });
    await expect(
      withActor(t.app, { userId: authorA.id }, (tx) =>
        tx
          .insertInto('tema.consents')
          .values({
            user_id: authorA.id,
            purpose: 'cross_border_transfer',
            granted: true,
            text_version: CURRENT_VERSION,
            locale: 'en',
            channel: 'web',
          })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TC002' });
  });
});

describe('tema.consents_withdraw_only', () => {
  it('lets only the person withdraw, only once, and only by setting withdrawn_at', async () => {
    const p = await person('withdrawer', [{ role: 'author', companyId: coA }]);
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'ru' });
    const [pd] = await consentIds(p.id, 'personal_data');
    if (!pd) throw new Error('no consent');

    // Another person: row-level security hides the row, nothing changes.
    const other = await withActor(t.app, { userId: authorB.id }, (tx) =>
      tx
        .updateTable('tema.consents')
        .set({ withdrawn_at: new Date() })
        .where('id', '=', pd)
        .executeTakeFirst(),
    );
    expect(other.numUpdatedRows).toBe(0n);
    // Past row-level security (the owner): no actor, or another actor, is refused by the trigger.
    for (const actorId of [null, authorB.id]) {
      await expect(
        asOwnerWithActor(actorId, (tx) =>
          tx.updateTable('tema.consents').set({ withdrawn_at: new Date() }).where('id', '=', pd).execute(),
        ),
      ).rejects.toMatchObject({ code: 'TC005' });
    }
    // Any other column, even by the person: refused.
    await expect(
      asOwnerWithActor(p.id, (tx) =>
        tx.updateTable('tema.consents').set({ granted: false }).where('id', '=', pd).execute(),
      ),
    ).rejects.toMatchObject({ code: 'TC004' });
    await expect(
      asOwnerWithActor(p.id, (tx) =>
        tx
          .updateTable('tema.consents')
          .set({ withdrawn_at: new Date(), text_version: OLD_VERSION })
          .where('id', '=', pd)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TC004' });
    // The application role may change withdrawn_at only.
    await expect(
      withActor(t.app, { userId: p.id }, (tx) =>
        tx.updateTable('tema.consents').set({ granted: false }).where('id', '=', pd).execute(),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      asOwnerWithActor(p.id, (tx) => tx.deleteFrom('tema.consents').where('id', '=', pd).execute()),
    ).rejects.toMatchObject({
      code: 'TC004',
    });

    // The person withdraws: the database writes its own time, whatever the value sent.
    const done = await withActor(t.app, { userId: p.id }, async (tx) => {
      await tx
        .updateTable('tema.consents')
        .set({ withdrawn_at: '2000-01-01T00:00:00Z' })
        .where('id', '=', pd)
        .execute();
      const now = await sql<{ now: Date }>`select now() as now`.execute(tx);
      return { now: now.rows[0]?.now };
    });
    const row = await t.owner
      .selectFrom('tema.consents')
      .selectAll()
      .where('id', '=', pd)
      .executeTakeFirstOrThrow();
    expect(row.withdrawn_at?.getTime()).toBe(done.now?.getTime());
    // Only once: a second withdrawal, or clearing it, is refused.
    for (const value of [new Date(), null]) {
      await expect(
        withActor(t.app, { userId: p.id }, (tx) =>
          tx.updateTable('tema.consents').set({ withdrawn_at: value }).where('id', '=', pd).execute(),
        ),
      ).rejects.toMatchObject({ code: 'TC004' });
    }
  });

  it('has nothing to withdraw in a refused consent', async () => {
    const p = await person('refuser', [{ role: 'author', companyId: coA }]);
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    const [ai] = await consentIds(p.id, 'ai_processing');
    await expect(
      withActor(t.app, { userId: p.id }, (tx) =>
        tx
          .updateTable('tema.consents')
          .set({ withdrawn_at: new Date() })
          .where('id', '=', ai as string)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TC004' });
    await expect(withdrawConsent(t.app, p.actor, { purpose: 'ai_processing' })).rejects.toMatchObject({
      code: 'errors.consent.nothing_to_withdraw',
    });
  });
});

describe('tema.live_consents', () => {
  it('counts only the current version: an older wording reads as none and asks for re-acceptance', async () => {
    const p = await person('old-wording', [{ role: 'author', companyId: coA }]);
    await oldConsent(p.id, 'personal_data', true);
    await oldConsent(p.id, 'ai_processing', true);
    expect(await live(t.app, p.id, p.id)).toEqual({
      personal_data: false,
      ai_processing: 'none',
      cross_border_transfer: false,
      text_version: CURRENT_VERSION,
      accepted_version: OLD_VERSION,
    });
    const state = await liveConsents(t.app, p.actor);
    expect(needsReacceptance(state)).toBe(true);
    // The earlier AI choice is not carried over: re-acceptance needs both answers again.
    await expect(grantConsent(t.app, p.actor, { personalData: true, locale: 'en' })).rejects.toMatchObject({
      code: 'errors.consent.reacceptance_incomplete',
    });
    const after = await grantConsent(t.app, p.actor, {
      personalData: true,
      aiProcessing: false,
      locale: 'en',
    });
    expect(after).toMatchObject({
      personalData: true,
      aiProcessing: 'refused',
      acceptedVersion: CURRENT_VERSION,
    });
    expect(needsReacceptance(after)).toBe(false);
  });

  it('takes the latest row; a withdrawn row gives withdrawn; a withdrawn personal-data consent stops AI', async () => {
    const p = await person('latest', [{ role: 'author', companyId: coA }]);
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'kk' });
    expect((await live(t.app, p.id, p.id))?.ai_processing).toBe('refused');
    await grantConsent(t.app, p.actor, { aiProcessing: true, locale: 'kk' });
    expect((await live(t.app, p.id, p.id))?.ai_processing).toBe('granted');
    // Turning AI off withdraws the granted row; asking for "without AI" instead is refused.
    await expect(grantConsent(t.app, p.actor, { aiProcessing: false, locale: 'kk' })).rejects.toMatchObject({
      code: 'errors.consent.withdraw_instead',
    });
    await withdrawConsent(t.app, p.actor, { purpose: 'ai_processing' });
    expect((await live(t.app, p.id, p.id))?.ai_processing).toBe('withdrawn');
    await grantConsent(t.app, p.actor, { aiProcessing: true, locale: 'kk' });
    expect((await live(t.app, p.id, p.id))?.ai_processing).toBe('granted');
    // Withdrawing personal data: AI reads withdrawn too, and the person re-accepts before submitting.
    const result = await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    expect(result.live).toMatchObject({
      personalData: false,
      aiProcessing: 'withdrawn',
      crossBorderTransfer: false,
    });
    expect(needsReacceptance(result.live)).toBe(true);
  });

  it('is read by the person, by staff in scope and by the worker; nobody else', async () => {
    expect((await live(t.worker, authorA.id, null))?.personal_data).toBe(true);
    expect((await live(t.app, authorA.id, office.id))?.personal_data).toBe(true);
    await expect(live(t.app, authorA.id, null)).rejects.toMatchObject({ code: '42501' });
    await expect(live(t.app, authorA.id, authorB.id)).rejects.toMatchObject({ code: '42501' });
    await expect(live(t.auditor, authorA.id, null)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('tema.consent_is_current', () => {
  it('is true only for the person’s own given, unwithdrawn personal-data consent at the current version', async () => {
    const [current] = await consentIds(authorA.id, 'personal_data');
    const [aiRow] = await consentIds(authorA.id, 'ai_processing');
    if (!current || !aiRow) throw new Error('no consents');
    expect(await isCurrent(current, authorA.id)).toBe(true);
    // Without an actor it answers false (review of slice 1.2): the submissions trigger runs with the
    // author bound as the actor.
    expect(await isCurrent(current, authorA.id, null)).toBe(false);
    // Without a personal-data consent (an AI row instead, or nothing).
    expect(await isCurrent(aiRow, authorA.id)).toBe(false);
    expect(await isCurrent('00000000-0000-7000-8000-000000000000', authorA.id)).toBe(false);
    // Another person's consent, or an actor who is someone else.
    expect(await isCurrent(current, authorB.id, authorB.id)).toBe(false);
    expect(await isCurrent(current, authorA.id, authorB.id)).toBe(false);
    // An older version.
    const old = await person('old-version', [{ role: 'author', companyId: coA }]);
    const oldId = await oldConsent(old.id, 'personal_data', true);
    expect(await isCurrent(oldId, old.id)).toBe(false);
    // A withdrawn one.
    const w = await person('withdrawn', [{ role: 'author', companyId: coA }]);
    await grantConsent(t.app, w.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    const [wpd] = await consentIds(w.id, 'personal_data');
    await withdrawConsent(t.app, w.actor, { purpose: 'personal_data' });
    expect(await isCurrent(wpd as string, w.id)).toBe(false);
  });
});

describe('data-subject requests', () => {
  it('lands on the chain of §B.1: author membership, else earliest membership, else the holding', async () => {
    const a = await createDsr(t.app, authorA.actor, { kind: 'explanation' });
    expect(a).toMatchObject({
      companyId: coA,
      kind: 'explanation',
      status: 'open',
      dueAt: null,
      answeredAt: null,
    });
    // A staff member without an author membership can file.
    const c = await createDsr(t.app, curatorB.actor, { kind: 'access' });
    expect(c.companyId).toBe(coB);
    const two = await createDsr(t.app, twoStaff.actor, { kind: 'objection' });
    expect(two.companyId).toBe(coB);
    const n = await createDsr(t.app, nobody.actor, { kind: 'access' });
    expect(n.companyId).toBe(holding);
    const entries = await t.owner
      .selectFrom('audit.entries')
      .select(['company_id', 'action', 'actor_id', 'actor_role', 'subject_type', 'after'])
      .where('subject_id', 'in', [a.id, c.id, n.id])
      .orderBy('id')
      .execute();
    expect(entries).toEqual([
      {
        company_id: coA,
        action: 'dsr.received',
        actor_id: authorA.id,
        actor_role: null,
        subject_type: 'data_subject_request',
        after: { kind: 'explanation', status: 'open', due_at: null },
      },
      expect.objectContaining({ company_id: coB, action: 'dsr.received', actor_id: curatorB.id }),
      expect.objectContaining({ company_id: holding, action: 'dsr.received', actor_id: nobody.id }),
    ]);
    // The chain company is the database's: a caller cannot choose it.
    await expect(
      withActor(t.app, { userId: authorA.id }, (tx) =>
        sql`insert into tema.data_subject_requests (user_id, kind, company_id) values (${authorA.id}::uuid, 'access', ${coB}::uuid)`.execute(
          tx,
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('row-level security: an author never sees another author’s requests; staff read their scope', async () => {
    const a = await createDsr(t.app, authorA.actor, { kind: 'access' });
    const b = await createDsr(t.app, authorB.actor, { kind: 'access' });
    const ownB = await listOwnDsr(t.app, authorB.actor);
    expect(ownB.map((r) => r.id)).toContain(b.id);
    expect(ownB.map((r) => r.id)).not.toContain(a.id);
    const seen = await withActor(t.app, { userId: authorB.id }, (tx) =>
      tx.selectFrom('tema.data_subject_requests').select('id').where('id', '=', a.id).execute(),
    );
    expect(seen).toEqual([]);
    // Filing for someone else is refused.
    await expect(
      withActor(t.app, { userId: authorB.id }, (tx) =>
        tx
          .insertInto('tema.data_subject_requests')
          .values({ user_id: authorA.id, kind: 'access', consent_id: null })
          .execute(),
      ),
    ).rejects.toThrow();

    const reads = async () =>
      Number(
        (await sql<{ n: string }>`select count(*)::text as n from audit.read_events`.execute(t.owner)).rows[0]
          ?.n,
      );
    const before = await reads();
    const all = await listDsrRegister(t.app, office.actor, { companyId: holding });
    expect(all.map((r) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    const inA = await listDsrRegister(t.app, auditorA.actor, { companyId: coA });
    expect(inA.map((r) => r.id)).toContain(a.id);
    expect(inA.map((r) => r.id)).not.toContain(b.id);
    expect(await reads()).toBe(before + 2);
    const events = await t.owner
      .selectFrom('audit.read_events')
      .select(['subject_type', 'subject_id', 'scope', 'actor_role'])
      .orderBy('id', 'desc')
      .limit(2)
      .execute();
    expect(events).toEqual([
      { subject_type: 'dsr_register', subject_id: coA, scope: 'list:subtree', actor_role: 'auditor' },
      {
        subject_type: 'dsr_register',
        subject_id: holding,
        scope: 'list:subtree',
        actor_role: 'protocol_office',
      },
    ]);
    const one = await getDsr(t.app, office.actor, a.id);
    expect(one.id).toBe(a.id);
    const viewed = await t.owner
      .selectFrom('audit.read_events')
      .select(['subject_type', 'subject_id', 'scope'])
      .orderBy('id', 'desc')
      .executeTakeFirst();
    expect(viewed).toEqual({
      subject_type: 'data_subject_request',
      subject_id: a.id,
      scope: 'detail:subtree',
    });

    // A curator has no register; the auditor reads but does not answer (the update policy hides the row).
    await expect(listDsrRegister(t.app, curatorB.actor, { companyId: coB })).rejects.toMatchObject({
      code: 'errors.forbidden',
    });
    await expect(closeDsr(t.app, auditorA.actor, { id: a.id, outcome: 'answered' })).rejects.toMatchObject({
      code: 'errors.not_found',
    });
    const updated = await withActor(t.app, { userId: auditorA.id }, (tx) =>
      tx
        .updateTable('tema.data_subject_requests')
        .set({ status: 'answered' })
        .where('id', '=', a.id)
        .executeTakeFirst(),
    );
    expect(updated.numUpdatedRows).toBe(0n);
  });

  it('moves forward only: open → answered, once, by someone other than the requester', async () => {
    const a = await createDsr(t.app, authorA.actor, { kind: 'objection' });
    const answered = await closeDsr(t.app, office.actor, { id: a.id, outcome: 'answered' });
    expect(answered).toMatchObject({ status: 'answered', answeredBy: office.id });
    expect(answered.answeredAt).not.toBeNull();
    await expect(closeDsr(t.app, office.actor, { id: a.id, outcome: 'answered' })).rejects.toMatchObject({
      code: 'errors.dsr.already_closed',
    });
    for (const status of ['refused', 'open'] as const) {
      await expect(
        asOwnerWithActor(office.id, (tx) =>
          sql`update tema.data_subject_requests set status = ${status} where id = ${a.id}::uuid`.execute(tx),
        ),
      ).rejects.toMatchObject({ code: 'TD002' });
    }
    const b = await createDsr(t.app, authorB.actor, { kind: 'access' });
    await expect(
      asOwnerWithActor(office.id, (tx) =>
        sql`update tema.data_subject_requests set kind = 'explanation' where id = ${b.id}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TD002' });
    await expect(
      asOwnerWithActor(null, (tx) =>
        sql`update tema.data_subject_requests set status = 'answered' where id = ${b.id}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TD003' });
    await expect(
      asOwnerWithActor(office.id, (tx) =>
        sql`delete from tema.data_subject_requests where id = ${b.id}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TD002' });
    // No refusal before slice 1.3 (a refusal needs a reason the person sees): the service and the
    // database refuse it (tests/consent-v3-review.test.ts).
    await expect(closeDsr(t.app, office.actor, { id: b.id, outcome: 'refused' })).rejects.toMatchObject({
      code: 'errors.dsr.refusal_needs_reason',
    });
    expect((await closeDsr(t.app, office.actor, { id: b.id, outcome: 'answered' })).status).toBe('answered');
    // The protocol office does not answer its own request.
    const own = await createDsr(t.app, office.actor, { kind: 'access' });
    await expect(closeDsr(t.app, office.actor, { id: own.id, outcome: 'answered' })).rejects.toMatchObject({
      code: 'errors.dsr.own_request',
    });
    await expect(
      withActor(t.app, { userId: office.id }, (tx) =>
        tx
          .updateTable('tema.data_subject_requests')
          .set({ status: 'answered' })
          .where('id', '=', own.id)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TD003' });
  });

  it('enters a withdrawal request with the withdrawal, answered at once; never on its own', async () => {
    const p = await person('turns-ai-off', [{ role: 'author', companyId: coB }]);
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    const [aiRow] = await consentIds(p.id, 'ai_processing');
    const result = await withdrawConsent(t.app, p.actor, { purpose: 'ai_processing' });
    expect(result.consentIds).toEqual([aiRow]);
    const [request] = await listOwnDsr(t.app, p.actor);
    expect(request).toMatchObject({
      id: result.requestId,
      kind: 'withdrawal',
      status: 'answered',
      consentId: aiRow,
      answeredBy: null,
      dueAt: null,
      companyId: coB,
    });
    const actions = await t.owner
      .selectFrom('audit.entries')
      .select(['action', 'actor_id', 'actor_role', 'before', 'after'])
      .where('subject_id', 'in', [aiRow as string, result.requestId])
      .orderBy('id')
      .execute();
    expect(actions.map((e) => [e.action, e.actor_id, e.actor_role])).toEqual([
      ['consent.recorded', p.id, null],
      ['consent.withdrawn', p.id, null],
      ['dsr.received', p.id, null],
      ['dsr.answered', null, 'system'],
    ]);
    expect(actions[3]?.before).toEqual({ status: 'open' });
    // A withdrawal request that names no consent withdrawn in its transaction is refused.
    const [pd] = await consentIds(p.id, 'personal_data');
    await expect(
      withActor(t.app, { userId: p.id }, (tx) =>
        tx
          .insertInto('tema.data_subject_requests')
          .values({ user_id: p.id, kind: 'withdrawal', consent_id: pd as string })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: 'TD001' });
    await expect(
      withActor(t.app, { userId: p.id }, (tx) =>
        tx
          .insertInto('tema.data_subject_requests')
          .values({ user_id: p.id, kind: 'access', consent_id: pd as string })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('audit in the same transaction', () => {
  it('grantConsent: the rows and their consent.recorded entries commit together', async () => {
    const p = await person('same-tx-grant', [{ role: 'author', companyId: coA }]);
    await expectAuditSameTx({
      owner: t.owner,
      action: 'consent.recorded',
      actions: ['consent.recorded', 'consent.recorded'],
      rows: async (o) =>
        (await o.selectFrom('tema.consents').select('id').where('user_id', '=', p.id).execute()).length,
      act: () => grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' }),
    });
  });

  it('withdrawConsent: the withdrawal, the request and their three entries commit together', async () => {
    const p = await person('same-tx-withdraw', [{ role: 'author', companyId: coA }]);
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    const rows = async (o: Db) =>
      (
        await o
          .selectFrom('tema.consents')
          .select('id')
          .where('user_id', '=', p.id)
          .where('withdrawn_at', 'is not', null)
          .execute()
      ).length +
      (await o.selectFrom('tema.data_subject_requests').select('id').where('user_id', '=', p.id).execute())
        .length;
    await expectAuditSameTx({
      owner: t.owner,
      action: 'dsr.answered',
      actions: ['consent.withdrawn', 'dsr.received', 'dsr.answered'],
      rows,
      act: () => withdrawConsent(t.app, p.actor, { purpose: 'ai_processing' }),
    });
  });

  it('createDsr and closeDsr: each change commits with its entry', async () => {
    const count = async (o: Db, status?: 'answered') => {
      let q = o.selectFrom('tema.data_subject_requests').select('id').where('user_id', '=', authorA.id);
      if (status) q = q.where('status', '=', status);
      return (await q.execute()).length;
    };
    const filed = await expectAuditSameTx({
      owner: t.owner,
      action: 'dsr.received',
      rows: (o) => count(o),
      act: () => createDsr(t.app, authorA.actor, { kind: 'explanation' }),
    });
    await expectAuditSameTx({
      owner: t.owner,
      action: 'dsr.answered',
      rows: (o) => count(o, 'answered'),
      act: () => closeDsr(t.app, office.actor, { id: filed.id, outcome: 'answered' }),
    });
  });

  it('a register read whose read event cannot be written returns nothing', async () => {
    await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
      begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
    await sql`create trigger zz_tests_fail_read before insert on audit.read_events
      for each row execute function audit.tests_fail_read()`.execute(t.owner);
    try {
      await expect(listDsrRegister(t.app, office.actor, { companyId: holding })).rejects.toThrow();
    } finally {
      await sql`drop trigger zz_tests_fail_read on audit.read_events`.execute(t.owner);
      await sql`drop function audit.tests_fail_read()`.execute(t.owner);
    }
  });
});

describe('with test settings (values here are test values, not proposals)', () => {
  it('sets due_at from dataSubjectRequests.responseDays in calendar days once it is set', async () => {
    await addSettingsVersion({ ...DRAFT_SETTINGS_V1, dataSubjectRequests: { responseDays: 10 } });
    const r = await createDsr(t.app, authorB.actor, { kind: 'access' });
    expect(r.dueAt?.getTime()).toBe(r.receivedAt.getTime() + 10 * 24 * 60 * 60 * 1000);
    await addSettingsVersion({ ...DRAFT_SETTINGS_V1 });
    const n = await createDsr(t.app, authorB.actor, { kind: 'access' });
    expect(n.dueAt).toBeNull();
  });

  it('accepts a cross-border row only granted and at the current version while the foreign path is on', async () => {
    await addSettingsVersion({
      ...DRAFT_SETTINGS_V1,
      schemaVersion: 2,
      ai: { enabled: true, foreignPath: { enabled: true } },
      languages: {},
    });
    await sql`create or replace function tema.foreign_path_gate_open() returns boolean
      language sql stable parallel safe set search_path = pg_catalog as $$ select true $$`.execute(t.owner);
    try {
      const sw = await sql<{
        foreign_enabled: boolean;
      }>`select foreign_enabled from tema.ai_switches()`.execute(t.app);
      expect(sw.rows[0]?.foreign_enabled).toBe(true);
      const insert = (granted: boolean, version: string) =>
        withActor(t.app, { userId: authorA.id }, (tx) =>
          tx
            .insertInto('tema.consents')
            .values({
              user_id: authorA.id,
              purpose: 'cross_border_transfer',
              granted,
              text_version: version,
              locale: 'en',
              channel: 'web',
            })
            .execute(),
        );
      await expect(insert(false, CURRENT_VERSION)).rejects.toMatchObject({ code: 'TC003' });
      await expect(insert(true, OLD_VERSION)).rejects.toMatchObject({ code: 'TC001' });
      const state = await grantConsent(t.app, authorA.actor, { crossBorderTransfer: true, locale: 'en' });
      expect(state.crossBorderTransfer).toBe(true);
    } finally {
      await sql`create or replace function tema.foreign_path_gate_open() returns boolean
        language sql stable parallel safe set search_path = pg_catalog as $$ select false $$`.execute(
        t.owner,
      );
      await addSettingsVersion({ ...DRAFT_SETTINGS_V1 });
    }
    // With the path off again, the consent no longer matters to any route: ai_switches reads it off.
    const sw = await sql<{
      foreign_enabled: boolean;
    }>`select foreign_enabled from tema.ai_switches()`.execute(t.app);
    expect(sw.rows[0]?.foreign_enabled).toBe(false);
  });

  it('leaves every chain verifiable', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
