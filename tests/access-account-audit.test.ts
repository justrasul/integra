import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../src/platform/db';
import { withDatabase } from '../src/platform/dbadmin';
import {
  type AuthHarness,
  addMembership,
  enableTotp,
  entriesFor,
  expectChainsValid,
  PASSWORD,
  signIn,
  signUp,
  startAuth,
} from './access-fixtures';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';

// Account events that change state commit together with their audit entry (review findings
// audit-session-events-not-atomic and audit-2fa-backup-codes-passkey-rename-unaudited; migration
// 20261212170000_account_audit.sql). "Audit unavailable" is simulated by taking EXECUTE on
// tema.access_audit away from its owner, so every trigger that logs an account event fails.

let t: TestDatabase;
let h: AuthHarness;
let holding = '';
let companyA = '';

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: withDatabase(testUrls().admin, t.name) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const ACCESS_AUDIT = 'tema.access_audit(uuid, text, uuid, text, text, text, jsonb, jsonb, text)';
const auditDown = () => admin((c) => c.query(`revoke execute on function ${ACCESS_AUDIT} from tema_owner`));
const auditUp = () => admin((c) => c.query(`grant execute on function ${ACCESS_AUDIT} to tema_owner`));

async function sessionIds(userId: string): Promise<string[]> {
  const r = await sql<{ id: string }>`
    select id from tema.auth_sessions where user_id = ${userId} order by id`.execute(t.owner);
  return r.rows.map((row) => row.id);
}

async function endedSessions(userId: string): Promise<string[]> {
  const entries = await entriesFor(t, userId);
  return entries
    .filter((e) => e.action === 'auth.session_ended')
    .map((e) => (e.after as { session_id: string }).session_id)
    .sort();
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  companyA = await addCompany(t, 'company-a', holding);
  h = startAuth(t);
});

afterAll(async () => {
  await auditUp().catch(() => undefined);
  await h.close();
  await t.close();
});

describe('session end', () => {
  it('sign-out, revoking all sessions and revoking the others fail, and keep every session, while the log is unavailable', async () => {
    const userId = await signUp(h, 'session.end@example.test');
    const first = await signIn(h, 'session.end@example.test');
    const second = await signIn(h, 'session.end@example.test');
    const before = await sessionIds(userId);
    expect(before).toHaveLength(2);

    await auditDown();
    try {
      // The library swallows the failed delete and expires the cookie anyway; the session row, the
      // state that matters, stays until the log can record its end.
      await h.service.signOut(first.headers);
      expect(await sessionIds(userId)).toEqual(before);
      await expect(h.runtime.auth.api.revokeOtherSessions({ headers: first.headers })).rejects.toBeDefined();
      expect(await sessionIds(userId)).toEqual(before);
      await expect(h.runtime.auth.api.revokeSessions({ headers: second.headers })).rejects.toBeDefined();
      expect(await sessionIds(userId)).toEqual(before);
    } finally {
      await auditUp();
    }
    expect(await endedSessions(userId)).toEqual([]);

    // With the log back, each ended session has exactly one entry, written with the delete.
    await h.runtime.auth.api.revokeOtherSessions({ headers: first.headers });
    await h.service.signOut(first.headers);
    expect(await sessionIds(userId)).toEqual([]);
    expect(await endedSessions(userId)).toEqual(before);
    const ended = (await entriesFor(t, userId)).filter((e) => e.action === 'auth.session_ended');
    for (const e of ended) {
      expect(e).toMatchObject({
        company_id: holding,
        actor_id: userId,
        actor_role: null,
        subject_type: 'user',
      });
      expect(e.after).toMatchObject({ expired: false });
    }
    await expectChainsValid(t);
  });

  it('logs the clean-up of an expired session as a system event', async () => {
    const userId = await signUp(h, 'session.expired@example.test');
    await signIn(h, 'session.expired@example.test');
    const [id] = await sessionIds(userId);
    await sql`update tema.auth_sessions set expires_at = now() - interval '1 minute' where id = ${id}::uuid`.execute(
      t.owner,
    );
    await sql`delete from tema.auth_sessions where id = ${id}::uuid`.execute(t.auth);
    expect((await entriesFor(t, userId)).at(-1)).toMatchObject({
      action: 'auth.session_ended',
      actor_id: null,
      actor_role: 'system',
      after: { expired: true, session_id: id },
    });
    await expectChainsValid(t);
  });
});

describe('backup codes and passkey names', () => {
  it('regenerating backup codes is logged with the change and fails without the log; codes never reach it', async () => {
    const userId = await signUp(h, 'backup.codes@example.test');
    await addMembership(t, userId, 'author', companyA);
    const s = await signIn(h, 'backup.codes@example.test');
    const enabled = await enableTotp(h, s.headers);
    const stored = async () =>
      (
        await sql<{ backup_codes: string }>`
          select backup_codes from tema.auth_two_factors where user_id = ${userId}`.execute(t.owner)
      ).rows[0]?.backup_codes;
    const original = await stored();

    await auditDown();
    try {
      await expect(
        h.runtime.auth.api.generateBackupCodes({ body: { password: PASSWORD }, headers: enabled.headers }),
      ).rejects.toBeDefined();
    } finally {
      await auditUp();
    }
    expect(await stored()).toBe(original);

    const regenerated = await h.runtime.auth.api.generateBackupCodes({
      body: { password: PASSWORD },
      headers: enabled.headers,
    });
    expect(await stored()).not.toBe(original);
    const entries = await entriesFor(t, userId);
    const twoFactor = (
      await sql<{ id: string }>`select id from tema.auth_two_factors where user_id = ${userId}`.execute(
        t.owner,
      )
    ).rows[0];
    expect(entries.filter((e) => e.action === 'auth.backup_codes_changed')).toEqual([
      expect.objectContaining({
        actor_id: userId,
        actor_role: null,
        after: { two_factor_id: twoFactor?.id },
      }),
    ]);
    const logged = JSON.stringify(entries);
    for (const code of [...regenerated.backupCodes, ...(enabled.backupCodes ?? [])]) {
      expect(logged).not.toContain(code);
    }
    await expectChainsValid(t);
  });

  it('renaming a passkey is logged with the passkey id only', async () => {
    const userId = await signUp(h, 'passkey.rename@example.test');
    const s = await signIn(h, 'passkey.rename@example.test');
    const inserted = await sql<{ id: string }>`
      insert into tema.auth_passkeys (name, public_key, user_id, credential_id, counter, device_type, backed_up, transports)
      values ('Old laptop', 'cHVibGljLWtleQ', ${userId}, 'cmVuYW1lLWNyZWRlbnRpYWw', 0, 'singleDevice', false, 'internal')
      returning id`.execute(t.auth);
    const passkeyId = inserted.rows[0]?.id ?? '';

    await auditDown();
    try {
      await expect(
        h.runtime.auth.api.updatePasskey({
          body: { id: passkeyId, name: 'Renamed laptop' },
          headers: s.headers,
        }),
      ).rejects.toBeDefined();
    } finally {
      await auditUp();
    }

    await h.runtime.auth.api.updatePasskey({
      body: { id: passkeyId, name: 'New laptop' },
      headers: s.headers,
    });
    const entries = await entriesFor(t, userId);
    expect(entries.filter((e) => e.action === 'auth.passkey_renamed')).toEqual([
      expect.objectContaining({ actor_id: userId, after: { passkey_id: passkeyId } }),
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/laptop/);
    // A sign-in with the passkey only moves its counter: not an account change, not logged.
    await sql`update tema.auth_passkeys set counter = counter + 1 where id = ${passkeyId}::uuid`.execute(
      t.auth,
    );
    expect((await entriesFor(t, userId)).filter((e) => e.action === 'auth.passkey_renamed')).toHaveLength(1);
    await expectChainsValid(t);
  });
});
