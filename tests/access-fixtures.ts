import { createHmac } from 'node:crypto';
import type pg from 'pg';
import { expect } from 'vitest';
import { type AuthRuntime, createAuthPool, createAuthRuntime } from '../src/modules/access/auth';
import { type AuthService, createAuthService } from '../src/modules/access/service';
import type { RoleCode } from '../src/platform/schema';
import { verifyLog } from './config-fixtures';
import type { TestDatabase } from './helpers/test-db';

// Shared arrangements for the access tests (tests/access-*.test.ts). Fictional people and companies
// only. The authentication library runs against the test database as the tema_auth role.

export const SECRET = 'test-secret-for-access-tests-0123456789abcdef';
export const BASE_URL = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery staple';

export interface AuthHarness {
  runtime: AuthRuntime;
  service: AuthService;
  pool: pg.Pool;
  close(): Promise<void>;
}

export function startAuth(t: TestDatabase, opts: { rateLimit?: boolean } = {}): AuthHarness {
  const pool = createAuthPool(t.urls.auth);
  const runtime = createAuthRuntime({ pool, secret: SECRET, baseURL: BASE_URL, ...opts });
  return {
    runtime,
    service: createAuthService(runtime, t.app),
    pool,
    close: () => pool.end(),
  };
}

/** The Cookie request header for the Set-Cookie headers of a response (expired cookies dropped). */
export function cookieHeaders(setCookie: Headers, previous?: Headers): Headers {
  const jar = new Map<string, string>();
  for (const part of (previous?.get('cookie') ?? '').split('; ')) {
    const i = part.indexOf('=');
    if (i > 0) jar.set(part.slice(0, i), part.slice(i + 1));
  }
  for (const c of setCookie.getSetCookie()) {
    const [pair = ''] = c.split(';');
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i);
    const value = pair.slice(i + 1);
    if (value === '' || /max-age=0/i.test(c)) jar.delete(name);
    else jar.set(name, value);
  }
  return new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') });
}

function base32Decode(s: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error('not base32');
    value = ((value << 5) | idx) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238 TOTP (HMAC-SHA-1, 6 digits, 30 s) for the secret of an otpauth:// URI, via node:crypto. */
export function totpCode(uri: string, at = Date.now()): string {
  const secret = base32Decode(new URL(uri).searchParams.get('secret') ?? '');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', secret).update(counter).digest();
  const o = (h[h.length - 1] ?? 0) & 15;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, '0');
}

/** Creates an account through the authentication library (as redemption does). */
export async function signUp(h: AuthHarness, email: string, name = 'Fictional person'): Promise<string> {
  const r = await h.runtime.auth.api.signUpEmail({ body: { name, email, password: PASSWORD } });
  return r.user.id;
}

/** Signs in with e-mail and password; returns the request headers that carry the new cookies. */
export async function signIn(h: AuthHarness, email: string, password = PASSWORD) {
  const r = await h.runtime.auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  return { response: r.response as Record<string, unknown>, headers: cookieHeaders(r.headers) };
}

/** Gives an existing account a role (arranged as the owner, as the protocol office would). */
export async function addMembership(
  t: TestDatabase,
  userId: string,
  role: RoleCode,
  companyId: string,
  maxConfidentiality = 1,
): Promise<void> {
  await t.owner
    .insertInto('tema.memberships')
    .values({
      user_id: userId,
      role_code: role,
      company_id: companyId,
      business_line_id: null,
      department_id: null,
      max_confidentiality: maxConfidentiality,
      valid_to: null,
      granted_by: null,
    })
    .execute();
}

/** Turns on TOTP for the signed-in account; returns the new cookies and the otpauth URI. */
export async function enableTotp(h: AuthHarness, headers: Headers) {
  const enabled = await h.runtime.auth.api.enableTwoFactor({ body: { password: PASSWORD }, headers });
  if (!('totpURI' in enabled)) throw new Error('TOTP was not offered');
  const verified = await h.runtime.auth.api.verifyTOTP({
    body: { code: totpCode(enabled.totpURI) },
    headers,
    returnHeaders: true,
  });
  return {
    headers: cookieHeaders(verified.headers, headers),
    uri: enabled.totpURI,
    backupCodes: enabled.backupCodes,
  };
}

/** The independent verifier finds nothing wrong with any chain. */
export async function expectChainsValid(t: TestDatabase): Promise<void> {
  const report = await verifyLog(t);
  expect(report.problems).toEqual([]);
  expect(report.ok).toBe(true);
}

/** Audit entries of the decisions lane for a subject, oldest first. */
export async function entriesFor(t: TestDatabase, subjectId: string) {
  return t.owner
    .selectFrom('audit.entries')
    .select([
      'company_id',
      'action',
      'actor_id',
      'actor_role',
      'subject_type',
      'subject_id',
      'before',
      'after',
      'request_id',
    ])
    .where('subject_id', '=', subjectId)
    .orderBy('id')
    .execute();
}
