import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACCESS_DEFAULTS,
  closeDsr,
  createDsr,
  grantConsent,
  liveConsents,
  needsReacceptance,
  setUserLocale,
  withdrawConsent,
} from '../src/modules/access';
import type { Actor } from '../src/modules/access/types';
import { listEntries } from '../src/modules/audit';
import { DRAFT_SETTINGS_V1 } from '../src/modules/config';
import { type Db, sql, type Tx, withActor } from '../src/platform/db';
import type { ConsentPurpose } from '../src/platform/schema';
import { actorFor, addCompany, addPerson, type Grant, verifyLog } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Regression tests of the review of slice 1.2 (2026-12-14; docs/plans/stage-1.md, slice 1.2, "Done").
// Each case reproduced its defect before the fix (the failing output is in the slice's notes):
//   - withdrawing personal data left the AI and cross-border consents live, and a personal-data row
//     recorded alone brought the earlier AI choice (and the cross-border consent) back;
//   - the due date of a rights request came from an unapproved settings draft;
//   - "latest row wins" followed the transaction's start time, not the order of commits, and a
//     withdrawal running beside a re-acceptance missed the new rows;
//   - tema.consent_is_current disagreed with tema.live_consents, and answered without an actor;
//   - staff without the protocol-office or auditor role read a person's consent state, and the top
//     executive read consent and rights-request entries in the log;
//   - a request could be refused with no reason for the person (refusal waits for slice 1.3).
// All people and companies are fictional; the settings values are test values, not proposals.

const CURRENT = ACCESS_DEFAULTS.consentTextVersion;
const OLD_VERSION = 'draft-2026-12-12.2';

let t: TestDatabase;
let holding = '';
let coA = '';
let coB = '';
let office: Person;
let auditorA: Person;
let curatorA: Person;
let memberA: Person;
let topExec: Person;
let approverId = '';

interface Person {
  id: string;
  actor: Actor;
}

async function person(label: string, grants: Grant[]): Promise<Person> {
  const id = await addPerson(t, label, grants, { secondFactor: true });
  return { id, actor: await actorFor(t, id, grants, `req-${label}`) };
}

const author = (label: string, companyId = coA) => person(label, [{ role: 'author', companyId }]);

async function rowsOf(userId: string, purpose?: ConsentPurpose) {
  let q = t.owner
    .selectFrom('tema.consents')
    .select(['id', 'purpose', 'granted', 'withdrawn_at', 'given_at', 'text_version'])
    .where('user_id', '=', userId);
  if (purpose) q = q.where('purpose', '=', purpose);
  return q.orderBy('given_at').orderBy('id').execute();
}

/** One transaction as the owner with the actor bound (past row-level security, through the triggers). */
function asOwner<T>(actorId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return t.owner.transaction().execute(async (tx) => {
    if (actorId) await sql`select set_config('tema.actor_id', ${actorId}, true)`.execute(tx);
    return fn(tx);
  });
}

/** A consent row written directly, as another path than consent.ts would (a bot, a script). */
function rawInsert(tx: Tx, userId: string, purpose: ConsentPurpose, granted: boolean) {
  return tx
    .insertInto('tema.consents')
    .values({ user_id: userId, purpose, granted, text_version: CURRENT, locale: 'en', channel: 'web' })
    .returning('id')
    .executeTakeFirstOrThrow();
}

async function addSettingsVersion(content: Record<string, unknown>, approve: boolean): Promise<void> {
  const { rows } = await sql<{ id: string }>`
    insert into tema.config_versions (kind, company_id, version, content, created_by)
    values ('settings', null,
            (select coalesce(max(version), 0) + 1 from tema.config_versions where kind = 'settings' and company_id is null),
            ${JSON.stringify(content)}::jsonb, ${office.id}::uuid)
    returning id`.execute(t.owner);
  if (approve) {
    await sql`insert into tema.config_approvals (config_version_id, approved_by) values (${rows[0]?.id}::uuid, ${approverId}::uuid)`.execute(
      t.owner,
    );
  }
}

/** Opens the foreign path for `fn` (holding-wide approved settings and the slice 1.7 gate stubbed open). */
async function withForeignPath(fn: () => Promise<void>): Promise<void> {
  await addSettingsVersion(
    {
      ...DRAFT_SETTINGS_V1,
      schemaVersion: 2,
      ai: { enabled: true, foreignPath: { enabled: true } },
      languages: {},
    },
    true,
  );
  await sql`create or replace function tema.foreign_path_gate_open() returns boolean
    language sql stable parallel safe set search_path = pg_catalog as $$ select true $$`.execute(t.owner);
  try {
    await fn();
  } finally {
    await sql`create or replace function tema.foreign_path_gate_open() returns boolean
      language sql stable parallel safe set search_path = pg_catalog as $$ select false $$`.execute(t.owner);
    await addSettingsVersion({ ...DRAFT_SETTINGS_V1 }, true);
  }
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  coA = await addCompany(t, 'co-a', holding);
  coB = await addCompany(t, 'co-b', holding);
  office = await person('office', [{ role: 'protocol_office', companyId: holding }]);
  auditorA = await person('auditor-a', [{ role: 'auditor', companyId: coA }]);
  curatorA = await person('curator-a', [{ role: 'curator', companyId: coA }]);
  memberA = await person('member-a', [{ role: 'department_member', companyId: coA }]);
  topExec = await person('top', [{ role: 'top_executive', companyId: holding }]);
  approverId = await addPerson(t, 'approver', [{ role: 'top_executive', companyId: holding }]);
});
afterAll(async () => {
  await t?.close();
});

// First: no approved settings version exists yet in this database.
describe('the due date of a rights request', () => {
  it('comes from approved settings only: an unapproved draft with responseDays leaves it unset', async () => {
    await addSettingsVersion({ ...DRAFT_SETTINGS_V1, dataSubjectRequests: { responseDays: 10 } }, false);
    const effective = await sql<{ approved: boolean; days: unknown }>`
      select approved, tema.setting(content, 'dataSubjectRequests.responseDays') as days
        from tema.effective_settings(null)`.execute(t.owner);
    expect(effective.rows[0]).toEqual({ approved: false, days: 10 });
    const p = await author('due-draft');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    const r = await createDsr(t.app, p.actor, { kind: 'access' });
    expect(r.dueAt).toBeNull();
  });
});

describe('withdrawing personal data', () => {
  it('withdraws the live AI consent with it, each row logged, one withdrawal request', async () => {
    const p = await author('cascade');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    const [pd] = await rowsOf(p.id, 'personal_data');
    const [ai] = await rowsOf(p.id, 'ai_processing');
    const result = await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    expect([...result.consentIds].sort()).toEqual([pd?.id, ai?.id].sort());
    expect(result.live).toMatchObject({ personalData: false, aiProcessing: 'withdrawn' });
    for (const row of await rowsOf(p.id)) expect(row.withdrawn_at).not.toBeNull();
    const entries = await t.owner
      .selectFrom('audit.entries')
      .select(['action', 'subject_id'])
      .where('action', '=', 'consent.withdrawn')
      .where('subject_id', 'in', [pd?.id as string, ai?.id as string])
      .execute();
    expect(entries).toHaveLength(2);
    const requests = await t.owner
      .selectFrom('tema.data_subject_requests')
      .select(['kind', 'consent_id'])
      .where('user_id', '=', p.id)
      .execute();
    expect(requests).toEqual([{ kind: 'withdrawal', consent_id: pd?.id }]);
  });

  it('a personal-data row recorded alone afterwards does not bring the earlier AI choice back', async () => {
    const p = await author('revive');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    // Another path than consent.ts: only the personal-data row is withdrawn, the AI row stays given.
    await withActor(t.app, { userId: p.id }, (tx) =>
      tx
        .updateTable('tema.consents')
        .set({ withdrawn_at: sql<Date>`now()` })
        .where('user_id', '=', p.id)
        .where('purpose', '=', 'personal_data')
        .execute(),
    );
    expect(await liveConsents(t.app, p.actor)).toMatchObject({
      personalData: false,
      aiProcessing: 'withdrawn',
    });
    await withActor(t.app, { userId: p.id }, (tx) => rawInsert(tx, p.id, 'personal_data', true));
    const live = await liveConsents(t.app, p.actor);
    expect(live).toMatchObject({ personalData: true, aiProcessing: 'none', crossBorderTransfer: false });
    expect(needsReacceptance(live)).toBe(true);
    // The person chooses again (the re-acceptance screen sends both); the new choice counts.
    const after = await grantConsent(t.app, p.actor, {
      personalData: true,
      aiProcessing: false,
      locale: 'en',
    });
    expect(after.aiProcessing).toBe('refused');
  });

  it('a cross-border consent given before the personal-data consent in force does not count', async () => {
    await withForeignPath(async () => {
      const p = await author('abroad');
      await grantConsent(t.app, p.actor, {
        personalData: true,
        aiProcessing: true,
        crossBorderTransfer: true,
        locale: 'en',
      });
      expect((await liveConsents(t.app, p.actor)).crossBorderTransfer).toBe(true);
      // Withdrawal through consent.ts withdraws the cross-border row as well.
      const result = await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
      expect(result.consentIds).toHaveLength(3);
      // Re-acceptance without the tick: no cross-border consent is live.
      const again = await grantConsent(t.app, p.actor, {
        personalData: true,
        aiProcessing: false,
        locale: 'en',
      });
      expect(again).toMatchObject({
        personalData: true,
        aiProcessing: 'refused',
        crossBorderTransfer: false,
      });

      // The database rule alone (a path that withdrew the personal-data row only).
      const q = await author('abroad-raw');
      await grantConsent(t.app, q.actor, {
        personalData: true,
        aiProcessing: true,
        crossBorderTransfer: true,
        locale: 'en',
      });
      await withActor(t.app, { userId: q.id }, async (tx) => {
        await tx
          .updateTable('tema.consents')
          .set({ withdrawn_at: sql<Date>`now()` })
          .where('user_id', '=', q.id)
          .where('purpose', '=', 'personal_data')
          .execute();
      });
      await withActor(t.app, { userId: q.id }, async (tx) => {
        await rawInsert(tx, q.id, 'personal_data', true);
        await rawInsert(tx, q.id, 'ai_processing', false);
      });
      expect(await liveConsents(t.app, q.actor)).toMatchObject({
        personalData: true,
        aiProcessing: 'refused',
        crossBorderTransfer: false,
      });
    });
  });
});

describe('one person’s consent changes are serialised', () => {
  it('the change committed last wins, whichever transaction started first', async () => {
    const p = await author('order');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // T1 starts first and records "without AI" only after T2, which started later, granted AI and committed.
    const t1 = asOwner(p.id, async (tx) => {
      await sql`select now()`.execute(tx);
      await gate;
      await rawInsert(tx, p.id, 'ai_processing', false);
    });
    await new Promise((r) => setTimeout(r, 50));
    await asOwner(p.id, (tx) => rawInsert(tx, p.id, 'ai_processing', true));
    release();
    await t1;
    expect((await liveConsents(t.app, p.actor)).aiProcessing).toBe('refused');
  });

  it('a withdrawal waits for an open re-acceptance and withdraws what it recorded', async () => {
    const p = await author('race');
    // Consents at an earlier wording: the person re-accepts in T1 while withdrawing in T2.
    await asOwner(null, async (tx) => {
      await sql`alter table tema.consents disable trigger consents_guard`.execute(tx);
      await tx
        .insertInto('tema.consents')
        .values({
          user_id: p.id,
          purpose: 'personal_data',
          granted: true,
          text_version: OLD_VERSION,
          locale: 'en',
          channel: 'web',
        })
        .execute();
      await sql`alter table tema.consents enable trigger consents_guard`.execute(tx);
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let inserted!: () => void;
    const recorded = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    const t1 = asOwner(p.id, async (tx) => {
      await rawInsert(tx, p.id, 'personal_data', true);
      await rawInsert(tx, p.id, 'ai_processing', true);
      inserted();
      await gate;
    });
    await recorded;
    let settled = false;
    const t2 = withdrawConsent(t.app, p.actor, { purpose: 'personal_data' }).finally(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).toBe(false);
    release();
    await t1;
    const result = await t2;
    expect(result.consentIds).toHaveLength(3);
    const live = await liveConsents(t.app, p.actor);
    expect(live).toMatchObject({ personalData: false, aiProcessing: 'withdrawn' });
    for (const row of await rowsOf(p.id)) expect(row.withdrawn_at).not.toBeNull();
  });

  it('a withdrawal that began before the re-acceptance recorded its rows still withdraws them', async () => {
    const p = await author('early');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    await withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => {
      locked = resolve;
    });
    // T1 (the re-acceptance) holds the person's lock; T2 (the withdrawal) begins and waits; only then
    // does T1 record its rows. T2's transaction began before those rows were given.
    const t1 = asOwner(p.id, async (tx) => {
      await sql`select tema.lock_consents(${p.id}::uuid)`.execute(tx);
      locked();
      await gate;
      await rawInsert(tx, p.id, 'personal_data', true);
      await rawInsert(tx, p.id, 'ai_processing', true);
    });
    await holding;
    const t2 = withdrawConsent(t.app, p.actor, { purpose: 'personal_data' });
    await new Promise((r) => setTimeout(r, 100));
    release();
    await t1;
    const result = await t2;
    expect(result.consentIds).toHaveLength(2);
    expect(result.live).toMatchObject({ personalData: false, aiProcessing: 'withdrawn' });
    for (const row of await rowsOf(p.id)) {
      if (!row.granted) continue;
      expect(row.withdrawn_at).not.toBeNull();
      expect((row.withdrawn_at as Date).getTime()).toBeGreaterThanOrEqual(row.given_at.getTime());
    }
  });
});

describe('tema.consent_is_current agrees with tema.live_consents', () => {
  const isCurrent = async (x: Db | Tx, consentId: string, userId: string) =>
    (
      await sql<{
        ok: boolean;
      }>`select tema.consent_is_current(${consentId}::uuid, ${userId}::uuid) as ok`.execute(x)
    ).rows[0]?.ok;

  it('a second live personal-data row at the same wording is refused', async () => {
    const p = await author('twice');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    await expect(
      withActor(t.app, { userId: p.id }, (tx) => rawInsert(tx, p.id, 'personal_data', true)),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('an older row is not current when a newer personal-data row exists', async () => {
    const p = await author('older');
    // Past the unique index (dropped inside this transaction only): two rows, the newer one withdrawn.
    const verdict = await asOwner(p.id, async (tx) => {
      await sql`drop index if exists tema.consents_one_live_per_wording`.execute(tx);
      const older = await rawInsert(tx, p.id, 'personal_data', true);
      const newer = await rawInsert(tx, p.id, 'personal_data', true);
      await tx
        .updateTable('tema.consents')
        .set({ withdrawn_at: new Date() })
        .where('id', '=', newer.id)
        .execute();
      const live = await sql<{
        personal_data: boolean;
      }>`select personal_data from tema.live_consents(${p.id}::uuid)`.execute(tx);
      const current = await isCurrent(tx, older.id, p.id);
      throw Object.assign(new Error('rollback'), { verdict: { live: live.rows[0]?.personal_data, current } });
    }).catch((e: { verdict?: unknown }) => e.verdict ?? e);
    expect(verdict).toEqual({ live: false, current: false });
  });

  it('answers false without an actor', async () => {
    const p = await author('no-actor');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    const [pd] = await rowsOf(p.id, 'personal_data');
    expect(await withActor(t.app, { userId: p.id }, (tx) => isCurrent(tx, pd?.id as string, p.id))).toBe(
      true,
    );
    expect(await isCurrent(t.app, pd?.id as string, p.id)).toBe(false);
  });
});

describe('who reads a person’s consent state and the rights entries of the log', () => {
  it('the person, the protocol office and the auditor; no other staff role', async () => {
    const p = await author('scope');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    const read = (actorId: string) =>
      withActor(t.app, { userId: actorId }, (tx) =>
        sql<{ personal_data: boolean }>`select personal_data from tema.live_consents(${p.id}::uuid)`.execute(
          tx,
        ),
      );
    const rows = (actorId: string) =>
      withActor(t.app, { userId: actorId }, (tx) =>
        tx.selectFrom('tema.consents').select('id').where('user_id', '=', p.id).execute(),
      );
    for (const reader of [p.id, office.id, auditorA.id]) {
      expect((await read(reader)).rows[0]?.personal_data).toBe(true);
      expect((await rows(reader)).length).toBe(2);
    }
    for (const outsider of [curatorA.id, memberA.id, topExec.id]) {
      await expect(read(outsider)).rejects.toMatchObject({ code: '42501' });
      expect(await rows(outsider)).toEqual([]);
    }
    await expect(liveConsents(t.app, curatorA.actor, p.id)).rejects.toMatchObject({ code: '42501' });
  });

  it('the top executive sees no consent or rights-request entry; the protocol office does', async () => {
    const p = await author('log');
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: true, locale: 'en' });
    // An entry of another kind on the same chain, which the top executive still reads.
    await setUserLocale(t.app, p.actor, 'ru');
    await createDsr(t.app, p.actor, { kind: 'objection' });
    const count = (actorId: string) =>
      withActor(t.app, { userId: actorId }, async (tx) =>
        Number(
          (
            await sql<{ n: string }>`select count(*)::text as n from audit.entries
              where subject_type in ('consent', 'data_subject_request')`.execute(tx)
          ).rows[0]?.n,
        ),
      );
    expect(await count(office.id)).toBeGreaterThan(0);
    expect(await count(topExec.id)).toBe(0);
    const shown = await listEntries(t.app, topExec.actor, { limit: 200 });
    expect(shown.length).toBeGreaterThan(0);
    expect(
      shown.filter((e) => e.subjectType === 'consent' || e.subjectType === 'data_subject_request'),
    ).toEqual([]);
    const officeShown = await listEntries(t.app, office.actor, { limit: 200 });
    expect(officeShown.some((e) => e.subjectType === 'data_subject_request')).toBe(true);
  });
});

describe('a refusal needs a reason the person can see', () => {
  it('is not offered until slice 1.3 adds the reason and the response text', async () => {
    const p = await author('refuse', coB);
    await grantConsent(t.app, p.actor, { personalData: true, aiProcessing: false, locale: 'en' });
    const r = await createDsr(t.app, p.actor, { kind: 'explanation' });
    await expect(closeDsr(t.app, office.actor, { id: r.id, outcome: 'refused' })).rejects.toMatchObject({
      code: 'errors.dsr.refusal_needs_reason',
    });
    await expect(
      withActor(t.app, { userId: office.id }, (tx) =>
        tx
          .updateTable('tema.data_subject_requests')
          .set({ status: 'refused' })
          .where('id', '=', r.id)
          .execute(),
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const answered = await closeDsr(t.app, office.actor, { id: r.id, outcome: 'answered' });
    expect(answered.status).toBe('answered');
  });
});

describe('the log', () => {
  it('leaves every chain verifiable', async () => {
    const report = await verifyLog(t);
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
