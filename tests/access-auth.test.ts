import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AccessDeniedError, loadActor } from '../src/modules/access/actor';
import { HTTP_ENDPOINTS } from '../src/modules/access/auth';
import { issueAccessCode } from '../src/modules/access/codes';
import { authorize, ForbiddenError } from '../src/modules/access/policy';
import { registerSessionPreferences } from '../src/modules/access/service';
import { registerUserPreferencesSource } from '../src/modules/i18n';
import { sql, withActor } from '../src/platform/db';
import {
  type AuthHarness,
  addMembership,
  BASE_URL,
  cookieHeaders,
  enableTotp,
  entriesFor,
  expectChainsValid,
  PASSWORD,
  signIn,
  signUp,
  startAuth,
  totpCode,
} from './access-fixtures';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Authentication end to end against the test database: sign-up and sign-in through auth.api.*, the
// second factor (RFC 6238 codes computed here with node:crypto), the gate for staff without one,
// account-security events written by triggers, and the independent verifier after each change.

const nextHeaders = vi.hoisted(() => ({ current: new Headers() }));
vi.mock('next/headers', () => ({
  headers: async () => nextHeaders.current,
  cookies: async () => ({ get: () => undefined }),
}));

let t: TestDatabase;
let h: AuthHarness;
let holding: string;
let companyA: string;
let subsidiaryA1: string;
let companyB: string;

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  companyA = await addCompany(t, 'company-a', holding);
  subsidiaryA1 = await addCompany(t, 'company-a1', companyA);
  companyB = await addCompany(t, 'company-b', holding);
  h = startAuth(t);
});

afterAll(async () => {
  registerUserPreferencesSource(null);
  await h.close();
  await t.close();
});

// The authentication tables are not in the application's schema types (only tema_auth uses them).
async function sessionsOf(userId: string): Promise<number> {
  const r = await sql<{
    n: number;
  }>`select count(*)::int as n from tema.auth_sessions where user_id = ${userId}`.execute(t.owner);
  return r.rows[0]?.n ?? 0;
}

describe('password sign-in', () => {
  it('creates a powerless account; sign-in opens a session and logs auth.signed_in', async () => {
    const userId = await signUp(h, 'pat.author@example.test');
    const user = await t.owner
      .selectFrom('tema.users')
      .selectAll()
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    expect(user).toMatchObject({
      sponsor_id: null,
      two_factor_enabled: false,
      status: 'active',
      email: 'pat.author@example.test',
    });
    expect(
      await t.owner.selectFrom('tema.memberships').select('id').where('user_id', '=', userId).execute(),
    ).toEqual([]);

    const s = await signIn(h, 'pat.author@example.test');
    const session = await h.runtime.auth.api.getSession({ headers: s.headers });
    expect(session?.user.id).toBe(userId);

    const entries = await entriesFor(t, userId);
    expect(entries.map((e) => e.action)).toEqual(['auth.signed_in']);
    expect(entries[0]).toMatchObject({
      company_id: holding,
      actor_id: userId,
      actor_role: null,
      subject_type: 'user',
      after: { method: 'password', session_id: session?.session.id },
    });
    // No personal data in the entry.
    expect(JSON.stringify(entries)).not.toContain('example.test');
    await expectChainsValid(t);
  });

  it('logs a wrong password as auth.sign_in_failed without an actor; an unknown e-mail has no subject', async () => {
    const userId = await signUp(h, 'wrong.password@example.test');
    await expect(signIn(h, 'wrong.password@example.test', 'not the password at all')).rejects.toMatchObject({
      body: { code: 'INVALID_EMAIL_OR_PASSWORD' },
    });
    expect(await sessionsOf(userId)).toBe(0);
    const entries = await entriesFor(t, userId);
    expect(entries).toEqual([
      expect.objectContaining({
        action: 'auth.sign_in_failed',
        actor_id: null,
        actor_role: null,
        after: { method: 'password', reason: 'INVALID_EMAIL_OR_PASSWORD' },
      }),
    ]);

    const before = await t.owner
      .selectFrom('audit.entries')
      .select('id')
      .where('action', '=', 'auth.sign_in_failed')
      .execute();
    await expect(signIn(h, 'nobody@example.test')).rejects.toBeDefined();
    const after = await t.owner
      .selectFrom('audit.entries')
      .select(['subject_id', 'after'])
      .where('action', '=', 'auth.sign_in_failed')
      .orderBy('id')
      .execute();
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1)).toEqual({
      subject_id: null,
      after: { method: 'password', reason: 'INVALID_EMAIL_OR_PASSWORD' },
    });
    await expectChainsValid(t);
  });

  it('sign-out deletes the session and logs auth.signed_out', async () => {
    const userId = await signUp(h, 'sign.out@example.test');
    const s = await signIn(h, 'sign.out@example.test');
    const session = await h.runtime.auth.api.getSession({ headers: s.headers });
    const cleared = await h.service.signOut(s.headers);
    expect(cleared.getSetCookie().join(';')).toMatch(/Max-Age=0/i);
    expect(await sessionsOf(userId)).toBe(0);
    expect(await h.runtime.auth.api.getSession({ headers: s.headers })).toBeNull();
    const entries = await entriesFor(t, userId);
    // The database logs the deleted row with the delete; the plugin adds the reason afterwards.
    expect(entries.map((e) => e.action)).toEqual(['auth.signed_in', 'auth.session_ended', 'auth.signed_out']);
    expect(entries[1]).toMatchObject({
      actor_id: userId,
      actor_role: null,
      after: { expired: false, session_id: session?.session.id },
    });
    expect(entries[2]?.after).toEqual({ reason: 'signed_out', session_id: session?.session.id });
    await expectChainsValid(t);
  });

  it('a blocked person cannot sign in, and an open session no longer yields an actor', async () => {
    const userId = await signUp(h, 'blocked.person@example.test');
    await addMembership(t, userId, 'author', companyA);
    const open = await signIn(h, 'blocked.person@example.test');
    expect(await h.service.getSessionActor(open.headers)).not.toBeNull();

    await t.owner.updateTable('tema.users').set({ status: 'blocked' }).where('id', '=', userId).execute();
    await expect(signIn(h, 'blocked.person@example.test')).rejects.toMatchObject({
      body: { code: 'FAILED_TO_CREATE_SESSION' },
    });
    expect(await sessionsOf(userId)).toBe(1);
    expect(await h.service.getSessionActor(open.headers)).toBeNull();
    await expect(h.service.requireSignedIn(open.headers)).rejects.toMatchObject({
      reason: 'sign_in_required',
    });
  });
});

describe('staff and the second factor', () => {
  let staffId: string;
  let staffHeaders: Headers;
  let totpUri: string;
  let backupCodes: string[];

  beforeAll(async () => {
    staffId = await signUp(h, 'curator.a@example.test', 'Curator of A');
    await addMembership(t, staffId, 'curator', companyA, 2);
    staffHeaders = (await signIn(h, 'curator.a@example.test')).headers;
  });

  it('without a second factor, staff reach only the setup: requireActor and the policy refuse them', async () => {
    const actor = await h.service.requireSignedIn(staffHeaders);
    expect(actor).toMatchObject({ userId: staffId, twoFactorEnabled: false });
    await expect(h.service.requireActor(staffHeaders)).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(h.service.requireActor(staffHeaders)).rejects.toMatchObject({
      reason: 'two_factor_required',
      code: 'errors.auth.two_factor_required',
    });
    await expect(h.service.requireStaffWith2FA(staffHeaders)).rejects.toMatchObject({
      reason: 'two_factor_required',
    });

    expect(() => authorize(actor, 'access_code.issue', { companyId: companyA })).toThrow(ForbiddenError);
    await expect(
      issueAccessCode(t.app, actor, { companyId: companyA, label: 'Fuel supplier' }),
    ).rejects.toMatchObject({
      reason: 'two_factor_required',
    });
  });

  it('without a second factor, row-level security refuses staff rights too', async () => {
    const insert = withActor(t.app, { userId: staffId }, (tx) =>
      tx
        .insertInto('tema.access_codes')
        .values({
          company_id: companyA,
          code_hash: 'a'.repeat(64),
          code_hint: 'ABC',
          label: 'Direct insert',
          kind: 'single',
          max_uses: 1,
          user_kind: 'external',
          max_confidentiality: 1,
          locale: null,
          issued_by: staffId,
          expires_at: new Date(Date.now() + 86_400_000),
          revoked_at: null,
          revoked_by: null,
          locked_until: null,
        })
        .execute(),
    );
    await expect(insert).rejects.toMatchObject({ code: '42501' });
    const visible = await withActor(t.app, { userId: staffId }, (tx) =>
      tx.selectFrom('tema.access_codes').select('id').execute(),
    );
    expect(visible).toEqual([]);
  });

  it('turns on TOTP with an RFC 6238 code; the change is logged by the database in the same transaction', async () => {
    const enabled = await enableTotp(h, staffHeaders);
    staffHeaders = enabled.headers;
    totpUri = enabled.uri;
    backupCodes = enabled.backupCodes;
    expect(new URL(totpUri).protocol).toBe('otpauth:');

    const user = await t.owner
      .selectFrom('tema.users')
      .select('two_factor_enabled')
      .where('id', '=', staffId)
      .executeTakeFirstOrThrow();
    expect(user.two_factor_enabled).toBe(true);
    const entries = await entriesFor(t, staffId);
    // Setting up the factor during a session is not a sign-in; the library replaces the session.
    expect(entries.map((e) => e.action)).toEqual([
      'auth.signed_in',
      'auth.two_factor_enabled',
      'auth.session_ended',
    ]);
    expect(entries[1]).toMatchObject({
      company_id: holding,
      actor_id: staffId,
      actor_role: null,
      before: { two_factor_enabled: false },
      after: { two_factor_enabled: true },
    });
    await expectChainsValid(t);

    const actor = await h.service.requireStaffWith2FA(staffHeaders);
    expect(actor.twoFactorEnabled).toBe(true);
    const code = await issueAccessCode(t.app, actor, { companyId: companyA, label: 'Fuel supplier' });
    expect(code.code).toMatch(/^TEMA-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  });

  it('signs in with password and TOTP: the second step creates the session and logs method totp', async () => {
    const first = await h.runtime.auth.api.signInEmail({
      body: { email: 'curator.a@example.test', password: PASSWORD },
      returnHeaders: true,
    });
    expect(first.response).toMatchObject({ twoFactorRedirect: true });
    const pending = cookieHeaders(first.headers);
    expect(await h.runtime.auth.api.getSession({ headers: pending })).toBeNull();
    const sessionsBefore = await sessionsOf(staffId);

    // A wrong code fails and is logged against the account named by the pending sign-in.
    const wrong = totpCode(totpUri) === '000000' ? '111111' : '000000';
    await expect(
      h.runtime.auth.api.verifyTOTP({ body: { code: wrong }, headers: pending }),
    ).rejects.toBeDefined();
    const failed = (await entriesFor(t, staffId)).at(-1);
    expect(failed).toMatchObject({
      action: 'auth.sign_in_failed',
      actor_id: null,
      after: { method: 'totp' },
    });

    const second = await h.runtime.auth.api.verifyTOTP({
      body: { code: totpCode(totpUri) },
      headers: pending,
      returnHeaders: true,
    });
    const headers = cookieHeaders(second.headers, pending);
    const session = await h.runtime.auth.api.getSession({ headers });
    expect(session?.user.id).toBe(staffId);
    expect(await sessionsOf(staffId)).toBe(sessionsBefore + 1);
    expect((await entriesFor(t, staffId)).at(-1)).toMatchObject({
      action: 'auth.signed_in',
      actor_id: staffId,
      after: { method: 'totp', session_id: session?.session.id },
    });
    await expectChainsValid(t);
  });

  it('signs in with a backup code instead (method backup_code)', async () => {
    const first = await h.runtime.auth.api.signInEmail({
      body: { email: 'curator.a@example.test', password: PASSWORD },
      returnHeaders: true,
    });
    const pending = cookieHeaders(first.headers);
    await h.runtime.auth.api.verifyBackupCode({ body: { code: backupCodes[0] ?? '' }, headers: pending });
    expect((await entriesFor(t, staffId)).at(-1)).toMatchObject({
      action: 'auth.signed_in',
      after: { method: 'backup_code' },
    });
  });

  it('staff cannot switch the second factor off: a clean 403 first, the database as backstop', async () => {
    await expect(
      h.runtime.auth.api.disableTwoFactor({ body: { password: PASSWORD }, headers: staffHeaders }),
    ).rejects.toMatchObject({ statusCode: 403, body: { code: 'SECOND_FACTOR_REQUIRED' } });
    const user = await t.owner
      .selectFrom('tema.users')
      .select('two_factor_enabled')
      .where('id', '=', staffId)
      .executeTakeFirstOrThrow();
    expect(user.two_factor_enabled).toBe(true);
    await expect(
      t.auth.updateTable('tema.users').set({ two_factor_enabled: false }).where('id', '=', staffId).execute(),
    ).rejects.toMatchObject({ code: '42501' });
    expect((await entriesFor(t, staffId)).map((e) => e.action)).not.toContain('auth.two_factor_disabled');
  });

  it('an author may switch the second factor off; it is logged as auth.two_factor_disabled', async () => {
    const authorId = await signUp(h, 'author.twofactor@example.test');
    await addMembership(t, authorId, 'author', companyB);
    const s = await signIn(h, 'author.twofactor@example.test');
    const enabled = await enableTotp(h, s.headers);
    await h.runtime.auth.api.disableTwoFactor({ body: { password: PASSWORD }, headers: enabled.headers });
    const user = await t.owner
      .selectFrom('tema.users')
      .select('two_factor_enabled')
      .where('id', '=', authorId)
      .executeTakeFirstOrThrow();
    expect(user.two_factor_enabled).toBe(false);
    const entries = await entriesFor(t, authorId);
    expect(entries.map((e) => e.action)).toEqual([
      'auth.signed_in',
      'auth.two_factor_enabled',
      'auth.session_ended',
      'auth.two_factor_disabled',
      'auth.session_ended',
    ]);
    expect(entries[3]).toMatchObject({ actor_id: authorId, after: { two_factor_enabled: false } });
    await expectChainsValid(t);
  });
});

describe('account-security events', () => {
  let userId: string;
  let headers: Headers;

  beforeAll(async () => {
    userId = await signUp(h, 'security.events@example.test');
    await addMembership(t, userId, 'author', companyA);
    headers = (await signIn(h, 'security.events@example.test')).headers;
  });

  it('a password change is logged as auth.password_changed and the new password works', async () => {
    const newPassword = 'another long passphrase 42';
    await h.runtime.auth.api.changePassword({ body: { currentPassword: PASSWORD, newPassword }, headers });
    const account = (
      await sql<{ id: string }>`select id from tema.auth_accounts where user_id = ${userId}`.execute(t.owner)
    ).rows[0];
    expect((await entriesFor(t, userId)).at(-1)).toMatchObject({
      action: 'auth.password_changed',
      actor_id: userId,
      after: { account_id: account?.id },
    });
    await expectChainsValid(t);
    await expect(signIn(h, 'security.events@example.test', newPassword)).resolves.toBeDefined();
    await expect(signIn(h, 'security.events@example.test', PASSWORD)).rejects.toBeDefined();
  });

  it('adding and removing a passkey is logged as auth.passkey_added and auth.passkey_removed', async () => {
    // The library stores a registered passkey with one INSERT through the tema_auth role; the
    // WebAuthn ceremony itself needs an authenticator, so the row is written the same way here.
    const inserted = await sql<{ id: string }>`
      insert into tema.auth_passkeys (name, public_key, user_id, credential_id, counter, device_type, backed_up, transports)
      values ('Work laptop', 'cHVibGljLWtleQ', ${userId}, 'Y3JlZGVudGlhbC1pZA', 0, 'singleDevice', false, 'internal')
      returning id`.execute(t.auth);
    const passkey = { id: inserted.rows[0]?.id ?? '' };
    expect((await entriesFor(t, userId)).at(-1)).toMatchObject({
      action: 'auth.passkey_added',
      actor_id: userId,
      after: { passkey_id: passkey.id },
    });
    const listed = await h.runtime.auth.api.listPasskeys({ headers });
    expect(listed.map((p) => p.id)).toEqual([passkey.id]);

    await h.runtime.auth.api.deletePasskey({ body: { id: passkey.id }, headers });
    expect((await entriesFor(t, userId)).at(-1)).toMatchObject({
      action: 'auth.passkey_removed',
      actor_id: userId,
      after: { passkey_id: passkey.id },
    });
    // The passkey name is personal data: never in the log.
    expect(JSON.stringify(await entriesFor(t, userId))).not.toContain('Work laptop');
    await expectChainsValid(t);
  });
});

describe('HTTP endpoints', () => {
  const post = (path: string, body: unknown, ip: string) =>
    h.runtime.auth.handler(
      new Request(`${BASE_URL}/api/auth${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE_URL, 'x-forwarded-for': ip },
        body: JSON.stringify(body),
      }),
    );

  it('answers 404 for every endpoint outside the allowlist, sign-up included', async () => {
    expect(HTTP_ENDPOINTS.has('/sign-up/email')).toBe(false);
    const signUpResponse = await post(
      '/sign-up/email',
      { name: 'X', email: 'http.signup@example.test', password: PASSWORD },
      '198.51.100.1',
    );
    expect(signUpResponse.status).toBe(404);
    expect(
      await t.owner
        .selectFrom('tema.users')
        .select('id')
        .where('email', '=', 'http.signup@example.test')
        .execute(),
    ).toEqual([]);
    for (const path of [
      '/update-user',
      '/delete-user',
      '/two-factor/send-otp',
      '/passkey/generate-register-options/../../sign-up/email',
    ]) {
      expect((await post(path, {}, '198.51.100.1')).status).toBe(404);
    }
    const ok = await h.runtime.auth.handler(new Request(`${BASE_URL}/api/auth/ok`));
    expect(ok.status).toBe(200);
  });

  it('signs in over HTTP and rate-limits repeated attempts per client address (shared database store)', async () => {
    await signUp(h, 'http.user@example.test');
    const good = await post(
      '/sign-in/email',
      { email: 'http.user@example.test', password: PASSWORD },
      '198.51.100.2',
    );
    expect(good.status).toBe(200);
    expect(good.headers.getSetCookie().join(';')).toContain('tema.session_token=');

    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (
          await post(
            '/sign-in/email',
            { email: 'http.user@example.test', password: 'wrong password 1234' },
            '198.51.100.3',
          )
        ).status,
      );
    }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses[3]).toBe(429);
    // Another address is not affected; no raw address is stored.
    expect(
      (await post('/sign-in/email', { email: 'http.user@example.test', password: PASSWORD }, '198.51.100.4'))
        .status,
    ).toBe(200);
    const keys = (await sql<{ key: string }>`select key from tema.auth_rate_limits`.execute(t.owner)).rows;
    expect(keys.length).toBeGreaterThan(0);
    expect(JSON.stringify(keys)).not.toContain('198.51.100');
  });

  it('resolves the client address as the library does (single-value header only, no trusted proxy)', () => {
    expect(h.service.clientAddress(new Headers({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
    expect(h.service.clientAddress(new Headers({ 'x-forwarded-for': 'not-an-address' }))).not.toBe(
      'not-an-address',
    );
  });
});

describe('actors and preferences', () => {
  it('loadActor derives role scopes with subsidiaries; people read their own memberships under RLS', async () => {
    const userId = await signUp(h, 'mixed.roles@example.test');
    await addMembership(t, userId, 'author', companyB);
    await addMembership(t, userId, 'protocol_office', companyA, 3);
    await t.owner
      .updateTable('tema.users')
      .set({ two_factor_enabled: true })
      .where('id', '=', userId)
      .execute();

    const actor = await loadActor(t.app, userId, 'req-actor-1');
    expect(actor).toMatchObject({ userId, twoFactorEnabled: true, requestId: 'req-actor-1' });
    const office = actor?.roles.find((r) => r.role === 'protocol_office');
    expect([...(office?.scopeCompanyIds ?? [])].sort()).toEqual([companyA, subsidiaryA1].sort());
    expect(office?.maxConfidentiality).toBe(3);
    expect(actor?.roles.find((r) => r.role === 'author')?.scopeCompanyIds).toEqual([companyB]);
    expect([...(actor?.companyIds ?? [])].sort()).toEqual([companyA, subsidiaryA1, companyB].sort());

    // An author sees only their own memberships, not those of others in the company.
    const authorId = await signUp(h, 'plain.author@example.test');
    await addMembership(t, authorId, 'author', companyB);
    const own = await withActor(t.app, { userId: authorId }, (tx) =>
      tx.selectFrom('tema.memberships').select(['user_id', 'role_code']).execute(),
    );
    expect(own).toEqual([{ user_id: authorId, role_code: 'author' }]);
    expect(await loadActor(t.app, 'not-a-uuid')).toBeNull();
  });

  it('the application role cannot read authentication tables or password hashes', async () => {
    for (const table of [
      'auth_accounts',
      'auth_sessions',
      'auth_verifications',
      'auth_two_factors',
      'auth_passkeys',
      'auth_rate_limits',
    ]) {
      await expect(
        sql`select * from ${sql.table(`tema.${table}`)} limit 1`.execute(t.app),
        table,
      ).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(sql`select password from tema.auth_accounts limit 1`.execute(t.app)).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      sql`select password from tema.auth_accounts limit 1`.execute(t.auditor),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('gives i18n the signed-in person’s language through registerSessionPreferences', async () => {
    const userId = await signUp(h, 'kazakh.speaker@example.test');
    await t.owner
      .updateTable('tema.users')
      .set({ locale: 'kk', time_zone: 'Asia/Almaty' })
      .where('id', '=', userId)
      .execute();
    const s = await signIn(h, 'kazakh.speaker@example.test');
    expect(await h.service.getPreferences(s.headers)).toEqual({ locale: 'kk', timeZone: 'Asia/Almaty' });
    expect(await h.service.getPreferences(new Headers())).toBeNull();

    registerSessionPreferences(() => h.service);
    nextHeaders.current = s.headers;
    const { detectRequestLocale } = await import('../src/modules/i18n/request');
    expect(await detectRequestLocale()).toEqual({ locale: 'kk', timeZone: 'Asia/Almaty' });
    nextHeaders.current = new Headers();
    expect((await detectRequestLocale()).locale).toBe('en');
  });
});
