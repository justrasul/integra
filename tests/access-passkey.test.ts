import { createHash, createSign, generateKeyPairSync, type KeyObject, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../src/platform/db';
import {
  type AuthHarness,
  addMembership,
  BASE_URL,
  cookieHeaders,
  signUp,
  startAuth,
} from './access-fixtures';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Passkey sign-in requires user verification (review finding security-03). The WebAuthn assertion is
// built here with node:crypto from a fictional P-256 credential, so no authenticator is needed: the
// flags byte of the authenticator data says whether the person was verified (UV, 0x04) or only
// present (UP, 0x01).

let t: TestDatabase;
let h: AuthHarness;
let userId = '';
let privateKey: KeyObject;
const credentialId = randomBytes(16).toString('base64url');

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest();

/** COSE_Key (RFC 9053) of an EC2 P-256 ES256 public key, CBOR-encoded by hand. */
function cosePublicKey(key: KeyObject): Buffer {
  const jwk = key.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x ?? '', 'base64url');
  const y = Buffer.from(jwk.y ?? '', 'base64url');
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    x,
    Buffer.from([0x22, 0x58, 0x20]),
    y,
  ]);
}

async function signInWithPasskey(flags: number, counter: number) {
  const options = await h.runtime.auth.api.generatePasskeyAuthenticationOptions({
    headers: new Headers(),
    returnHeaders: true,
  });
  const challenge = (options.response as { challenge: string }).challenge;
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: 'webauthn.get', challenge, origin: BASE_URL, crossOrigin: false }),
  );
  const counterBytes = Buffer.alloc(4);
  counterBytes.writeUInt32BE(counter);
  const authenticatorData = Buffer.concat([
    sha256(new URL(BASE_URL).hostname),
    Buffer.from([flags]),
    counterBytes,
  ]);
  const signature = createSign('sha256')
    .update(Buffer.concat([authenticatorData, sha256(clientDataJSON)]))
    .sign(privateKey);
  return h.runtime.auth.api.verifyPasskeyAuthentication({
    body: {
      response: {
        id: credentialId,
        rawId: credentialId,
        type: 'public-key',
        response: {
          clientDataJSON: b64url(clientDataJSON),
          authenticatorData: b64url(authenticatorData),
          signature: b64url(signature),
        },
        clientExtensionResults: {},
      },
    },
    headers: cookieHeaders(options.headers),
  });
}

async function sessionsOf(id: string): Promise<number> {
  const r = await sql<{
    n: number;
  }>`select count(*)::int as n from tema.auth_sessions where user_id = ${id}`.execute(t.owner);
  return r.rows[0]?.n ?? 0;
}

beforeAll(async () => {
  t = await createTestDatabase();
  const holding = await addCompany(t, 'holding', null);
  const companyA = await addCompany(t, 'company-a', holding);
  h = startAuth(t);
  userId = await signUp(h, 'passkey.office@example.test');
  await addMembership(t, userId, 'protocol_office', companyA);
  await t.owner
    .updateTable('tema.users')
    .set({ two_factor_enabled: true })
    .where('id', '=', userId)
    .execute();
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  privateKey = pair.privateKey;
  // The row the library writes after a registration ceremony, written the same way (tema_auth).
  await sql`insert into tema.auth_passkeys (name, public_key, user_id, credential_id, counter, device_type, backed_up, transports)
            values ('Security key', ${cosePublicKey(pair.publicKey).toString('base64')}, ${userId}, ${credentialId},
                    0, 'singleDevice', false, 'usb')`.execute(t.auth);
});

afterAll(async () => {
  await h?.close();
  await t?.close();
});

describe('passkey sign-in', () => {
  it('asks the authenticator to verify the person', async () => {
    const options = await h.runtime.auth.api.generatePasskeyAuthenticationOptions({ headers: new Headers() });
    expect(options.userVerification).toBe('required');
  });

  it('refuses an assertion that proves presence only (UV flag not set) and opens no session', async () => {
    await expect(signInWithPasskey(0x01, 1)).rejects.toBeDefined();
    expect(await sessionsOf(userId)).toBe(0);
  });

  it('accepts an assertion with user verification and opens a session', async () => {
    const r = await signInWithPasskey(0x05, 2);
    expect(r).toMatchObject({ session: { userId } });
    expect(await sessionsOf(userId)).toBe(1);
  });
});
