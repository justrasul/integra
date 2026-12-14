import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadActor } from '../src/modules/access/actor';
import type { Auth } from '../src/modules/access/auth';
import {
  accessCodeHint,
  accessCodeKey,
  CODE_ALPHABET,
  formatAccessCode,
  hashAccessCode,
  normalizeAccessCode,
} from '../src/modules/access/code-format';
import { issueAccessCode, listAccessCodes, revokeAccessCode } from '../src/modules/access/codes';
import { ForbiddenError } from '../src/modules/access/policy';
import {
  JoinValidationError,
  type RedeemAccessCodeInput,
  redeemAccessCode,
} from '../src/modules/access/redeem';
import { ACCESS_DEFAULTS } from '../src/modules/access/settings';
import type { Actor } from '../src/modules/access/types';
import { getOwnConsents } from '../src/modules/access/users';
import { sql, withActor } from '../src/platform/db';
import { ConflictError, DomainError } from '../src/platform/errors';
import {
  type AuthHarness,
  addMembership,
  cookieHeaders,
  entriesFor,
  expectChainsValid,
  startAuth,
} from './access-fixtures';
import { addCompany, addPerson } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Access codes end to end (ADR 0010): issue, list and revoke under the policy and row-level
// security; redemption through the authentication library and tema.consume_access_code; expiry,
// exhaustion, lock-out, the per-address rate limit and the compensation of a failed redemption.

let t: TestDatabase;
let h: AuthHarness;
let holding: string;
let companyA: string;
let subsidiaryA1: string;
let companyB: string;
let office: Actor;
let curator: Actor;
let otherCurator: Actor;
let curatorB: Actor;
let auditor: Actor;
let member: Actor;

const DAY_MS = 86_400_000;
let addressCounter = 0;
/** A fresh client address per call, so the rate limit only bites where a test means it to. */
const freshAddress = () => `192.0.2.${++addressCounter}`;

async function staff(
  label: string,
  role: Parameters<typeof addMembership>[2],
  companyId: string,
  level: number,
) {
  const id = await addPerson(t, label, []);
  await addMembership(t, id, role, companyId, level);
  const actor = await loadActor(t.app, id, `req-${label}`);
  if (!actor) throw new Error('actor not loaded');
  return actor;
}

function joinInput(
  code: string,
  email: string,
  extra: Partial<RedeemAccessCodeInput> = {},
): RedeemAccessCodeInput {
  return {
    code,
    displayName: 'Fictional supplier',
    email,
    password: 'a long enough passphrase',
    consents: { personalData: true, aiProcessing: false },
    clientAddress: freshAddress(),
    ...extra,
  };
}

async function errorOf(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
  throw new Error('expected a DomainError');
}

async function userByEmail(email: string) {
  return t.owner.selectFrom('tema.users').selectAll().where('email', '=', email).executeTakeFirst();
}

/** A code with the same last symbols (hint) as `code` but different leading symbols. */
function sameHintGuess(code: string, n: number): string {
  const symbols = normalizeAccessCode(code) ?? '';
  let lead = '';
  for (let i = 0; i < 5; i++) {
    const idx = CODE_ALPHABET.indexOf(symbols.charAt(i));
    lead += CODE_ALPHABET.charAt((idx + 1 + n + i) % CODE_ALPHABET.length);
  }
  return formatAccessCode(lead + symbols.slice(5));
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  companyA = await addCompany(t, 'company-a', holding);
  subsidiaryA1 = await addCompany(t, 'company-a1', companyA);
  companyB = await addCompany(t, 'company-b', holding);
  h = startAuth(t);
  office = await staff('office-a', 'protocol_office', companyA, 3);
  curator = await staff('curator-a', 'curator', companyA, 2);
  otherCurator = await staff('curator-a-2', 'curator', companyA, 1);
  curatorB = await staff('curator-b', 'curator', companyB, 3);
  auditor = await staff('auditor-a', 'auditor', companyA, 3);
  member = await staff('member-a', 'department_member', companyA, 1);
});

afterAll(async () => {
  await h.close();
  await t.close();
});

describe('issuing codes', () => {
  it('returns the plain code once and stores only its hash, the hint and the terms; logs access_code.issued', async () => {
    const before = Date.now();
    const issued = await issueAccessCode(t.app, office, { companyId: companyA, label: 'Fuel supplier' });
    expect(issued.code).toMatch(/^TEMA-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    const symbols = normalizeAccessCode(issued.code) ?? '';
    expect(issued.hint).toBe(symbols.slice(-3));

    const row = await t.owner
      .selectFrom('tema.access_codes')
      .selectAll()
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    // A keyed hash (HMAC with a key derived from the server secret), never a plain SHA-256: the
    // table alone does not let anyone search the unknown symbols offline (security-05).
    expect(row.code_hash).toBe(hashAccessCode(symbols));
    expect(row.code_hash).not.toBe(createHash('sha256').update(issued.code).digest('hex'));
    expect(hashAccessCode(symbols, accessCodeKey('another-secret-of-at-least-32-characters!'))).not.toBe(
      row.code_hash,
    );
    // Neither the application nor the read-only auditor can read the hash column (security-05).
    for (const role of ['tema_app', 'tema_auditor']) {
      const priv = await sql<{ hash: boolean; hint: boolean }>`
        select has_column_privilege(${role}, 'tema.access_codes', 'code_hash', 'SELECT') as hash,
               has_column_privilege(${role}, 'tema.access_codes', 'code_hint', 'SELECT') as hint`.execute(
        t.owner,
      );
      expect(priv.rows[0], role).toEqual({ hash: false, hint: true });
    }
    await expect(
      sql`select code_hash from tema.access_codes`.execute(t.auditor),
      'auditor reads code_hash',
    ).rejects.toMatchObject({ code: '42501' });
    expect(row).toMatchObject({
      kind: 'single',
      max_uses: 1,
      use_count: 0,
      max_confidentiality: 1,
      issued_by: office.userId,
    });
    expect(JSON.stringify(row)).not.toContain(symbols.slice(0, 5));
    // Validity from the effective settings (draft accessCodes.validForDays = 14).
    const days = (row.expires_at.getTime() - before) / DAY_MS;
    expect(days).toBeGreaterThan(13.99);
    expect(days).toBeLessThan(14.01);

    const entries = await entriesFor(t, issued.id);
    expect(entries).toEqual([
      expect.objectContaining({
        company_id: companyA,
        action: 'access_code.issued',
        actor_id: office.userId,
        actor_role: 'protocol_office',
        request_id: 'req-office-a',
      }),
    ]);
    expect(JSON.stringify(entries)).not.toContain(symbols.slice(0, 5));
    expect(JSON.stringify(entries)).not.toContain('Fuel supplier');
    await expectChainsValid(t);
  });

  it('accepts an explicit validity, a multi-use limit and a supported locale; refuses the rest', async () => {
    const multi = await issueAccessCode(t.app, curator, {
      companyId: subsidiaryA1,
      label: 'Partner event',
      kind: 'multi',
      maxUses: 3,
      validForDays: 2,
      locale: 'kk',
      maxConfidentiality: 2,
    });
    expect((multi.expiresAt.getTime() - Date.now()) / DAY_MS).toBeCloseTo(2, 2);
    for (const [input, field, code] of [
      [{ locale: 'xx' }, 'locale', 'errors.field.invalid_format'],
      [{ validForDays: 0 }, 'validForDays', 'errors.field.out_of_range'],
      [{ validForDays: 10_000 }, 'validForDays', 'errors.field.out_of_range'],
      [{ expiresAt: new Date(Date.now() - 1000) }, 'expiresAt', 'errors.field.out_of_range'],
      [{ kind: 'multi' as const }, 'maxUses', 'errors.field.required'],
      [{ maxUses: 2 }, 'maxUses', 'errors.field.out_of_range'],
      [{ label: '   ' }, 'label', 'errors.field.required'],
      [{ maxConfidentiality: 4 }, 'maxConfidentiality', 'errors.field.out_of_range'],
    ] as const) {
      const e = await errorOf(
        issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier', ...input }),
      );
      expect([e.code, e.values.field]).toEqual([code, field]);
    }
  });

  it('a curator of A cannot issue for B: the policy refuses, and row-level security refuses a direct insert', async () => {
    await expect(
      issueAccessCode(t.app, curator, { companyId: companyB, label: 'Supplier' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const direct = withActor(t.app, { userId: curator.userId }, (tx) =>
      tx
        .insertInto('tema.access_codes')
        .values({
          company_id: companyB,
          code_hash: 'b'.repeat(64),
          code_hint: 'BBB',
          label: 'Direct insert',
          kind: 'single',
          max_uses: 1,
          user_kind: 'external',
          max_confidentiality: 1,
          locale: null,
          issued_by: curator.userId,
          expires_at: new Date(Date.now() + DAY_MS),
          revoked_at: null,
          revoked_by: null,
          locked_until: null,
        })
        .execute(),
    );
    await expect(direct).rejects.toMatchObject({ code: '42501' });
    // A forged actor object does not help either: the database derives scope from the actor id.
    // (With an explicit validity the settings lookup is skipped and the insert policy refuses; without
    // it, reading company B's settings is already refused.)
    const forged: Actor = {
      ...curator,
      roles: curator.roles.map((r) => ({ ...r, scopeCompanyIds: [companyA, companyB] })),
    };
    await expect(
      issueAccessCode(t.app, forged, { companyId: companyB, label: 'Supplier', validForDays: 1 }),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      issueAccessCode(t.app, forged, { companyId: companyB, label: 'Supplier' }),
    ).rejects.toMatchObject({
      code: 'errors.forbidden',
    });
  });

  it('nobody issues above their own confidentiality level (policy and database)', async () => {
    const e = await errorOf(
      issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier', maxConfidentiality: 3 }),
    );
    expect(e.code).toBe('errors.access.level_too_high');
    const forged: Actor = { ...curator, roles: curator.roles.map((r) => ({ ...r, maxConfidentiality: 3 })) };
    await expect(
      issueAccessCode(t.app, forged, { companyId: companyA, label: 'Supplier', maxConfidentiality: 3 }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('department members and auditors may not issue', async () => {
    await expect(
      issueAccessCode(t.app, member, { companyId: companyA, label: 'Supplier' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      issueAccessCode(t.app, auditor, { companyId: companyA, label: 'Supplier' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('listing and revoking', () => {
  let mine: string;
  let theirs: string;

  beforeAll(async () => {
    mine = (await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Mine' })).id;
    theirs = (await issueAccessCode(t.app, otherCurator, { companyId: companyA, label: 'Theirs' })).id;
  });

  it('the protocol office and auditors see every code of their companies; curators only their own', async () => {
    const officeIds = (await listAccessCodes(t.app, office)).map((c) => c.id);
    expect(officeIds).toEqual(expect.arrayContaining([mine, theirs]));
    const auditorIds = (await listAccessCodes(t.app, auditor, { companyId: companyA })).map((c) => c.id);
    expect(auditorIds).toEqual(expect.arrayContaining([mine, theirs]));

    const curatorList = await listAccessCodes(t.app, curator);
    expect(curatorList.map((c) => c.id)).toContain(mine);
    expect(curatorList.map((c) => c.id)).not.toContain(theirs);
    expect(curatorList.every((c) => c.issuedBy === curator.userId)).toBe(true);
    expect(curatorList.find((c) => c.id === mine)).toMatchObject({
      status: 'active',
      label: 'Mine',
      useCount: 0,
    });
    // Asking for one company does not widen an owner-only role: still only the curator's own codes.
    const curatorInA = (await listAccessCodes(t.app, curator, { companyId: companyA })).map((c) => c.id);
    expect(curatorInA).toContain(mine);
    expect(curatorInA).not.toContain(theirs);

    expect(await listAccessCodes(t.app, curatorB)).toEqual([]);
    await expect(listAccessCodes(t.app, curatorB, { companyId: companyA })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(listAccessCodes(t.app, member)).rejects.toBeInstanceOf(ForbiddenError);

    // Row-level security gives a curator the same answer without the module's filter.
    const raw = await withActor(t.app, { userId: curator.userId }, (tx) =>
      tx.selectFrom('tema.access_codes').select('issued_by').execute(),
    );
    expect(raw.every((r) => r.issued_by === curator.userId)).toBe(true);
  });

  it('a curator cannot revoke another curator’s code (it is not even visible to them)', async () => {
    const e = await errorOf(revokeAccessCode(t.app, curator, theirs));
    expect(e.code).toBe('errors.not_found');
    await expect(revokeAccessCode(t.app, curatorB, mine)).rejects.toMatchObject({ code: 'errors.not_found' });
  });

  it('the issuing curator and the protocol office revoke; revocation is final and logged', async () => {
    await revokeAccessCode(t.app, curator, mine);
    await revokeAccessCode(t.app, office, theirs);
    await expect(revokeAccessCode(t.app, office, mine)).rejects.toBeInstanceOf(ConflictError);
    expect((await entriesFor(t, mine)).map((e) => [e.action, e.actor_role])).toEqual([
      ['access_code.issued', 'curator'],
      ['access_code.revoked', 'curator'],
    ]);
    expect((await entriesFor(t, theirs)).at(-1)).toMatchObject({
      action: 'access_code.revoked',
      actor_role: 'protocol_office',
    });
    const listed = await listAccessCodes(t.app, office, { companyId: companyA });
    expect(listed.find((c) => c.id === mine)?.status).toBe('revoked');
    // Terms and revocation cannot be changed or undone, even by the owner role.
    await expect(
      t.owner
        .updateTable('tema.access_codes')
        .set({ revoked_at: null, revoked_by: null })
        .where('id', '=', mine)
        .execute(),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      t.owner.deleteFrom('tema.access_codes').where('id', '=', mine).execute(),
    ).rejects.toMatchObject({ code: '42501' });
    await expectChainsValid(t);
  });
});

describe('redeeming a code', () => {
  it('creates the account, makes it an author with the issuer as sponsor, records consents, logs every step and signs in', async () => {
    const issued = await issueAccessCode(t.app, office, {
      companyId: companyA,
      label: 'Construction contractor',
      maxConfidentiality: 2,
      locale: 'ru',
    });
    const result = await h.service.redeemAccessCode(
      joinInput(issued.code.toLowerCase().replaceAll('-', ' '), 'Contractor@Example.test', {
        requestId: 'req-join-1',
      }),
    );
    expect(result).toMatchObject({ companyId: companyA, accessCodeId: issued.id });

    const user = await userByEmail('contractor@example.test');
    expect(user).toMatchObject({
      id: result.userId,
      kind: 'external',
      sponsor_id: office.userId,
      locale: 'ru',
      status: 'active',
    });
    expect(
      await t.owner.selectFrom('tema.memberships').selectAll().where('user_id', '=', result.userId).execute(),
    ).toEqual([
      expect.objectContaining({
        id: result.membershipId,
        role_code: 'author',
        company_id: companyA,
        max_confidentiality: 2,
        granted_by: office.userId,
        valid_to: null,
      }),
    ]);
    const consents = await t.owner
      .selectFrom('tema.consents')
      .select(['purpose', 'granted', 'text_version', 'locale', 'channel'])
      .where('user_id', '=', result.userId)
      .orderBy('purpose')
      .execute();
    expect(consents).toEqual([
      {
        purpose: 'ai_processing',
        granted: false,
        text_version: ACCESS_DEFAULTS.consentTextVersion,
        locale: 'ru',
        channel: 'web',
      },
      {
        purpose: 'personal_data',
        granted: true,
        text_version: ACCESS_DEFAULTS.consentTextVersion,
        locale: 'ru',
        channel: 'web',
      },
    ]);
    const code = await t.owner
      .selectFrom('tema.access_codes')
      .select('use_count')
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    expect(code.use_count).toBe(1);

    const chain = await t.owner
      .selectFrom('audit.entries')
      .select(['action', 'actor_id', 'actor_role', 'subject_type', 'request_id', 'after'])
      .where('company_id', '=', companyA)
      .where('request_id', '=', 'req-join-1')
      .orderBy('id')
      .execute();
    expect(chain.map((e) => e.action)).toEqual([
      'user.created',
      'access_code.redeemed',
      'membership.granted',
      'consent.recorded',
      'consent.recorded',
    ]);
    expect(chain.every((e) => e.actor_id === result.userId && e.actor_role === 'author')).toBe(true);
    expect(chain[0]?.after).toEqual({ kind: 'external', sponsor_id: office.userId, locale: 'ru' });
    expect(chain.slice(3).map((e) => e.after)).toEqual([
      expect.objectContaining({
        purpose: 'personal_data',
        granted: true,
        text_version: ACCESS_DEFAULTS.consentTextVersion,
      }),
      expect.objectContaining({ purpose: 'ai_processing', granted: false }),
    ]);
    const all = JSON.stringify(await entriesFor(t, result.userId));
    expect(all).not.toContain('example.test');
    expect(all).not.toContain('Fictional supplier');
    expect((await entriesFor(t, result.userId)).at(-1)).toMatchObject({
      action: 'auth.signed_in',
      company_id: holding,
    });
    await expectChainsValid(t);

    // Signed in as an author: no second factor needed; reads their own membership under RLS.
    const actor = await h.service.requireActor(cookieHeaders(result.headers));
    expect(actor).toMatchObject({
      userId: result.userId,
      kind: 'external',
      locale: 'ru',
      twoFactorEnabled: false,
    });
    expect(actor.roles.map((r) => [r.role, r.companyId])).toEqual([['author', companyA]]);
    const own = await withActor(t.app, { userId: result.userId }, (tx) =>
      tx.selectFrom('tema.memberships').select('id').execute(),
    );
    expect(own.map((m) => m.id)).toEqual([result.membershipId]);
    // The issuer sees the redemption; the author's own account is limited to themself.
    const people = await withActor(t.app, { userId: result.userId }, (tx) =>
      tx.selectFrom('tema.users').select('id').execute(),
    );
    expect(people.map((p) => p.id)).toEqual([result.userId]);
  });

  it('the person’s language choice wins over the code’s; AI consent may be given', async () => {
    const issued = await issueAccessCode(t.app, curator, {
      companyId: companyA,
      label: 'Supplier',
      locale: 'ru',
    });
    const r = await h.service.redeemAccessCode(
      joinInput(issued.code, 'kazakh.supplier@example.test', {
        locale: 'kk',
        consents: { personalData: true, aiProcessing: true },
      }),
    );
    expect((await userByEmail('kazakh.supplier@example.test'))?.locale).toBe('kk');
    const ai = await t.owner
      .selectFrom('tema.consents')
      .select(['granted', 'locale'])
      .where('user_id', '=', r.userId)
      .where('purpose', '=', 'ai_processing')
      .executeTakeFirstOrThrow();
    expect(ai).toEqual({ granted: true, locale: 'kk' });
  });

  it('a single-use code works once; a multi-use code until its limit', async () => {
    const single = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    await h.service.redeemAccessCode(joinInput(single.code, 'first.use@example.test'));
    const e = await errorOf(h.service.redeemAccessCode(joinInput(single.code, 'second.use@example.test')));
    expect([e.code, e.values.field]).toEqual(['errors.access.code_used', 'code']);
    expect(await userByEmail('second.use@example.test')).toBeUndefined();

    const multi = await issueAccessCode(t.app, office, {
      companyId: companyA,
      label: 'Event',
      kind: 'multi',
      maxUses: 2,
    });
    await h.service.redeemAccessCode(joinInput(multi.code, 'event.one@example.test'));
    await h.service.redeemAccessCode(joinInput(multi.code, 'event.two@example.test'));
    await expect(
      h.service.redeemAccessCode(joinInput(multi.code, 'event.three@example.test')),
    ).rejects.toMatchObject({
      code: 'errors.access.code_used',
    });
    const linked = await t.owner
      .selectFrom('tema.access_code_redemptions')
      .select('user_id')
      .where('access_code_id', '=', multi.id)
      .execute();
    expect(linked).toHaveLength(2);
    const listed = await listAccessCodes(t.app, office, { companyId: companyA });
    expect(listed.find((c) => c.id === multi.id)).toMatchObject({ status: 'used', useCount: 2, maxUses: 2 });
  });

  it('revoked and expired codes are refused with their own message', async () => {
    const revoked = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    await revokeAccessCode(t.app, curator, revoked.id);
    await expect(
      h.service.checkAccessCode({ code: revoked.code, clientAddress: freshAddress() }),
    ).rejects.toMatchObject({
      code: 'errors.access.code_revoked',
    });
    await expect(
      h.service.redeemAccessCode(joinInput(revoked.code, 'revoked@example.test')),
    ).rejects.toMatchObject({
      code: 'errors.access.code_revoked',
    });

    const expiring = await issueAccessCode(t.app, curator, {
      companyId: companyA,
      label: 'Supplier',
      expiresAt: new Date(Date.now() + 1500),
    });
    expect(await h.service.checkAccessCode({ code: expiring.code, clientAddress: freshAddress() })).toBe(
      'valid',
    );
    await new Promise((resolve) => setTimeout(resolve, 1700));
    await expect(
      h.service.redeemAccessCode(joinInput(expiring.code, 'expired@example.test')),
    ).rejects.toMatchObject({
      code: 'errors.access.code_expired',
    });
    expect(await userByEmail('expired@example.test')).toBeUndefined();
    const listed = await listAccessCodes(t.app, curator);
    expect(listed.find((c) => c.id === expiring.id)?.status).toBe('expired');
  });

  it('a code whose issuer lost the issuing role counts as revoked', async () => {
    const leaving = await staff('curator-leaving', 'curator', companyA, 1);
    const issued = await issueAccessCode(t.app, leaving, { companyId: companyA, label: 'Supplier' });
    await t.owner
      .updateTable('tema.memberships')
      .set({ valid_to: new Date() })
      .where('user_id', '=', leaving.userId)
      .execute();
    await expect(
      h.service.checkAccessCode({ code: issued.code, clientAddress: freshAddress() }),
    ).rejects.toMatchObject({
      code: 'errors.access.code_revoked',
    });
  });

  it('refuses what the person can fix: taken e-mail, missing consent, short password', async () => {
    const issued = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    for (const [input, field, code] of [
      [{ email: 'curator-a@example.test' }, 'email', 'errors.access.email_unavailable'],
      [
        { consents: { personalData: false, aiProcessing: true } },
        'consents',
        'errors.access.consent_required',
      ],
      [
        { consents: { personalData: true, aiProcessing: null } },
        'aiProcessing',
        'errors.access.ai_choice_required',
      ],
      [{ password: 'short' }, 'password', 'errors.access.password_too_short'],
      [{ displayName: ' ' }, 'displayName', 'errors.field.required'],
      [{ email: 'not-an-email' }, 'email', 'errors.field.invalid_email'],
      [{ locale: 'xx' }, 'locale', 'errors.field.invalid_format'],
    ] as const) {
      const e = await errorOf(
        h.service.redeemAccessCode(joinInput(issued.code, 'fixable@example.test', input)),
      );
      expect([e.code, e.values.field]).toEqual([code, field]);
    }
    const row = await t.owner
      .selectFrom('tema.access_codes')
      .select('use_count')
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    expect(row.use_count).toBe(0);
    expect(await userByEmail('fixable@example.test')).toBeUndefined();
  });

  it('reports every field the person can fix in one answer, and creates nothing', async () => {
    const issued = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    const e = await errorOf(
      h.service.redeemAccessCode(
        joinInput(issued.code, 'not-an-email', {
          displayName: ' ',
          password: 'short',
          consents: { personalData: false, aiProcessing: null },
        }),
      ),
    );
    expect(e).toBeInstanceOf(JoinValidationError);
    expect(e.code).toBe('errors.validation');
    expect((e as JoinValidationError).issues.map((i) => [i.path, i.code])).toEqual([
      ['displayName', 'errors.field.required'],
      ['email', 'errors.field.invalid_email'],
      ['password', 'errors.access.password_too_short'],
      ['consents', 'errors.access.consent_required'],
      ['aiProcessing', 'errors.access.ai_choice_required'],
    ]);
    const row = await t.owner
      .selectFrom('tema.access_codes')
      .select('use_count')
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    expect(row.use_count).toBe(0);
  });

  it('the start page reads the recorded choices: the person’s own, latest first', async () => {
    const issued = await issueAccessCode(t.app, office, { companyId: companyA, label: 'Supplier' });
    const joined = await h.service.redeemAccessCode(joinInput(issued.code, 'choices@example.test'));
    const author = await loadActor(t.app, joined.userId, 'req-choices');
    if (!author) throw new Error('actor not loaded');
    expect(await getOwnConsents(t.app, author)).toEqual({ personalData: true, aiProcessing: false });
    // Nobody else's record leaks in: the office member has no consents of their own.
    expect(await getOwnConsents(t.app, office)).toEqual({ personalData: null, aiProcessing: null });
    // A later withdrawal reads as not given.
    await t.owner
      .updateTable('tema.consents')
      .set({ withdrawn_at: new Date() })
      .where('user_id', '=', joined.userId)
      .where('purpose', '=', 'personal_data')
      .execute();
    expect((await getOwnConsents(t.app, author)).personalData).toBe(false);
  });

  it('an existing account cannot redeem a code directly (tema.consume_access_code refuses it)', async () => {
    const issued = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    const symbols = normalizeAccessCode(issued.code) ?? '';
    const call =
      sql`select * from tema.consume_access_code(${hashAccessCode(symbols)}, ${member.userId}::uuid,
      '{"personal_data": true, "ai_processing": false}'::jsonb, 'v1', null, 'web', 600, null)`.execute(t.app);
    await expect(call).rejects.toMatchObject({ code: 'TA006' });
    // And not with an actor bound to the transaction.
    const bound = withActor(t.app, { userId: curator.userId }, (tx) =>
      sql`select tema.check_access_code(${hashAccessCode(symbols)}, ${accessCodeHint(symbols)}, 5, 900)`.execute(
        tx,
      ),
    );
    await expect(bound).rejects.toMatchObject({ code: '42501' });
  });
});

describe('a failed redemption leaves nothing behind', () => {
  it('compensates when the code is revoked between the check and the redemption', async () => {
    const issued = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    // The library call succeeds, then the issuer revokes the code before consume_access_code runs.
    const auth = h.runtime.auth;
    const racing = {
      ...auth,
      api: {
        ...auth.api,
        signUpEmail: async (input: Parameters<typeof auth.api.signUpEmail>[0]) => {
          const created = await auth.api.signUpEmail(input);
          await revokeAccessCode(t.app, curator, issued.id);
          return created;
        },
      },
    } as unknown as Auth;
    const e = await errorOf(
      redeemAccessCode(
        { auth: racing, authDb: h.runtime.authDb, appDb: t.app, rateLimit: h.runtime.rateLimit },
        joinInput(issued.code, 'raced@example.test'),
      ),
    );
    expect([e.code, e.values.field]).toEqual(['errors.access.code_revoked', 'code']);
    expect(await userByEmail('raced@example.test')).toBeUndefined();
    const orphans = await sql<{ n: number }>`
      select count(*)::int as n from tema.auth_accounts a where not exists (select 1 from tema.users u where u.id = a.user_id)`.execute(
      t.owner,
    );
    expect(orphans.rows[0]?.n).toBe(0);
    const redemptions = await t.owner
      .selectFrom('tema.access_code_redemptions')
      .select('id')
      .where('access_code_id', '=', issued.id)
      .execute();
    expect(redemptions).toEqual([]);
    await expectChainsValid(t);
  });

  it('two people racing for one single-use code: exactly one joins, the other account is removed', async () => {
    const issued = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    const results = await Promise.allSettled([
      h.service.redeemAccessCode(joinInput(issued.code, 'racer.one@example.test')),
      h.service.redeemAccessCode(joinInput(issued.code, 'racer.two@example.test')),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({ code: 'errors.access.code_used' });
    const users = await t.owner
      .selectFrom('tema.users')
      .select('email')
      .where('email', 'in', ['racer.one@example.test', 'racer.two@example.test'])
      .execute();
    expect(users).toHaveLength(1);
    const code = await t.owner
      .selectFrom('tema.access_codes')
      .select('use_count')
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    expect(code.use_count).toBe(1);
    await expectChainsValid(t);
  });
});

describe('guessing codes', () => {
  it('locks a code after repeated wrong guesses with its hint, and then answers every such guess with locked', async () => {
    const issued = await issueAccessCode(t.app, office, { companyId: companyA, label: 'Target' });
    const max = ACCESS_DEFAULTS.codeMaxFailedAttempts;
    for (let i = 0; i < max; i++) {
      await expect(
        h.service.checkAccessCode({ code: sameHintGuess(issued.code, i), clientAddress: freshAddress() }),
      ).rejects.toMatchObject({
        code: 'errors.access.code_invalid',
      });
    }
    const row = await t.owner
      .selectFrom('tema.access_codes')
      .select(['locked_until', 'failed_attempts'])
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    expect(row.failed_attempts).toBe(0);
    expect(row.locked_until?.getTime()).toBeGreaterThan(
      Date.now() + (ACCESS_DEFAULTS.codeLockSeconds - 60) * 1000,
    );
    const afterLock = await entriesFor(t, issued.id);
    expect(afterLock.at(-1)).toMatchObject({
      action: 'access_code.locked',
      actor_id: null,
      actor_role: 'system',
      after: { failed_attempts: max, lock_seconds: ACCESS_DEFAULTS.codeLockSeconds },
    });
    // Every counted wrong guess before the lock is on the chain too, with the counter only.
    expect(
      afterLock
        .filter((e) => e.action === 'access_code.attempt_failed')
        .map((e) => [e.actor_id, e.actor_role, e.company_id, e.before, e.after]),
    ).toEqual(
      Array.from({ length: max - 1 }, (_, i) => [
        null,
        'system',
        companyA,
        { failed_attempts: i },
        { failed_attempts: i + 1 },
      ]),
    );

    // The right code and further guesses with the same hint get the same answer: no oracle.
    await expect(
      h.service.checkAccessCode({ code: issued.code, clientAddress: freshAddress() }),
    ).rejects.toMatchObject({
      code: 'errors.access.code_locked',
    });
    await expect(
      h.service.checkAccessCode({ code: sameHintGuess(issued.code, 20), clientAddress: freshAddress() }),
    ).rejects.toMatchObject({
      code: 'errors.access.code_locked',
    });
    await expect(
      h.service.redeemAccessCode(joinInput(issued.code, 'locked.out@example.test')),
    ).rejects.toMatchObject({
      code: 'errors.access.code_locked',
    });
    expect(await userByEmail('locked.out@example.test')).toBeUndefined();
    // Guesses during the lock do not count.
    const during = await t.owner
      .selectFrom('tema.access_codes')
      .select('failed_attempts')
      .where('id', '=', issued.id)
      .executeTakeFirstOrThrow();
    expect(during.failed_attempts).toBe(0);
    expect(await entriesFor(t, issued.id)).toHaveLength(afterLock.length);
    expect(
      (await listAccessCodes(t.app, office, { companyId: companyA })).find((c) => c.id === issued.id)?.status,
    ).toBe('locked');

    // When the lock runs out the code works again.
    await t.owner
      .updateTable('tema.access_codes')
      .set({ locked_until: new Date(Date.now() - 1000) })
      .where('id', '=', issued.id)
      .execute();
    await h.service.redeemAccessCode(joinInput(issued.code, 'after.lock@example.test'));
    expect((await userByEmail('after.lock@example.test'))?.sponsor_id).toBe(office.userId);
    await expectChainsValid(t);
  });

  it('limits attempts per client address; other addresses are not affected', async () => {
    const address = freshAddress();
    const max = ACCESS_DEFAULTS.redeemRateLimit.max;
    for (let i = 0; i < max; i++) {
      await expect(
        h.service.checkAccessCode({ code: 'not a code', clientAddress: address }),
      ).rejects.toMatchObject({
        code: 'errors.access.code_invalid',
      });
    }
    await expect(
      h.service.checkAccessCode({ code: 'not a code', clientAddress: address }),
    ).rejects.toMatchObject({
      code: 'errors.rate_limited',
    });
    const issued = await issueAccessCode(t.app, curator, { companyId: companyA, label: 'Supplier' });
    await expect(
      h.service.redeemAccessCode(joinInput(issued.code, 'limited@example.test', { clientAddress: address })),
    ).rejects.toMatchObject({
      code: 'errors.rate_limited',
    });
    expect(await h.service.checkAccessCode({ code: issued.code, clientAddress: freshAddress() })).toBe(
      'valid',
    );
  });

  it('the application role cannot touch the counters or write redemptions itself', async () => {
    const issued = await issueAccessCode(t.app, office, { companyId: companyA, label: 'Supplier' });
    const reset = withActor(t.app, { userId: office.userId }, (tx) =>
      tx
        .updateTable('tema.access_codes')
        .set({ use_count: 0, locked_until: null })
        .where('id', '=', issued.id)
        .execute(),
    );
    await expect(reset).rejects.toMatchObject({ code: '42501' });
    const fake = withActor(t.app, { userId: office.userId }, (tx) =>
      tx
        .insertInto('tema.access_code_redemptions')
        .values({ access_code_id: issued.id, company_id: companyA, user_id: member.userId })
        .execute(),
    );
    await expect(fake).rejects.toMatchObject({ code: '42501' });
  });
});
