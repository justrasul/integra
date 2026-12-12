import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AuthRuntime,
  clientAddressConfig,
  createAuthPool,
  createAuthRuntime,
} from '../src/modules/access/auth';
import { ACCESS_DEFAULTS } from '../src/modules/access/settings';
import { BASE_URL, PASSWORD, SECRET } from './access-fixtures';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Client address and sign-in limits (review finding security-04): the trusted-proxy configuration
// comes from the environment and is required in production; behind a trusted proxy a spoofed
// X-Forwarded-For does not give a fresh bucket; and an account's password sign-in attempts are
// limited whatever address they come from.

describe('clientAddressConfig', () => {
  it('refuses a production or staging web process without a trusted proxy or a proxy header', () => {
    for (const deployment of ['production', 'staging']) {
      expect(() => clientAddressConfig({ TEMA_DEPLOYMENT: deployment })).toThrow(/AUTH_TRUSTED_PROXIES/);
      expect(() => clientAddressConfig({ TEMA_DEPLOYMENT: deployment, AUTH_TRUSTED_PROXIES: ' , ' })).toThrow(
        /AUTH_TRUSTED_PROXIES/,
      );
    }
    expect(clientAddressConfig({ TEMA_DEPLOYMENT: 'demo' })).toEqual({});
    expect(clientAddressConfig({ TEMA_DEPLOYMENT: 'development' })).toEqual({});
  });

  it('reads proxies and the header, and refuses malformed entries', () => {
    expect(
      clientAddressConfig({
        TEMA_DEPLOYMENT: 'production',
        AUTH_TRUSTED_PROXIES: '10.0.0.0/8, 192.0.2.7,fd00::/8',
      }),
    ).toEqual({ trustedProxies: ['10.0.0.0/8', '192.0.2.7', 'fd00::/8'] });
    expect(clientAddressConfig({ TEMA_DEPLOYMENT: 'production', AUTH_IP_HEADER: 'X-Real-IP' })).toEqual({
      ipAddressHeaders: ['x-real-ip'],
    });
    for (const bad of ['10.0.0.0/33', 'proxy.example', '10.0.0.1/8/1', '::1/129']) {
      expect(
        () => clientAddressConfig({ TEMA_DEPLOYMENT: 'production', AUTH_TRUSTED_PROXIES: bad }),
        bad,
      ).toThrow(/not an IP address/);
    }
    expect(() =>
      clientAddressConfig({ TEMA_DEPLOYMENT: 'production', AUTH_IP_HEADER: 'x-real-ip, x-other' }),
    ).toThrow(/AUTH_IP_HEADER/);
  });
});

describe('sign-in limits over HTTP', () => {
  let t: TestDatabase;
  let runtime: AuthRuntime;
  let pool: ReturnType<typeof createAuthPool>;

  const post = (body: unknown, forwardedFor: string) =>
    runtime.auth.handler(
      new Request(`${BASE_URL}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE_URL, 'x-forwarded-for': forwardedFor },
        body: JSON.stringify(body),
      }),
    );

  beforeAll(async () => {
    t = await createTestDatabase();
    await addCompany(t, 'holding', null);
    pool = createAuthPool(t.urls.auth);
    runtime = createAuthRuntime({ pool, secret: SECRET, baseURL: BASE_URL, trustedProxies: ['10.0.0.0/8'] });
    for (const email of ['proxied.user@example.test', 'sprayed.user@example.test']) {
      await runtime.auth.api.signUpEmail({ body: { name: 'Fictional person', email, password: PASSWORD } });
    }
  });

  afterAll(async () => {
    await pool?.end();
    await t?.close();
  });

  it('behind a trusted proxy, limits the real client however the forwarded header is spoofed', async () => {
    const statuses: number[] = [];
    for (let i = 1; i <= 5; i++) {
      // The client claims a new address each time; the proxy appends the real one, then an inner hop.
      const r = await post(
        { email: 'proxied.user@example.test', password: 'wrong password 1234' },
        `198.51.100.${i}, 203.0.113.7, 10.0.0.1`,
      );
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);
  });

  it('limits password attempts per account even when every attempt comes from a new address', async () => {
    const { max } = ACCESS_DEFAULTS.signInAccountRateLimit;
    const statuses: number[] = [];
    for (let i = 1; i <= max + 2; i++) {
      const r = await post(
        { email: 'Sprayed.User@example.test', password: 'wrong password 1234' },
        `192.0.2.${i}`,
      );
      statuses.push(r.status);
    }
    expect(statuses.slice(0, max)).toEqual(Array.from({ length: max }, () => 401));
    expect(statuses.slice(max)).toEqual([429, 429]);
    // The right password is refused too until the window ends: the limit is per account.
    expect(
      (await post({ email: 'sprayed.user@example.test', password: PASSWORD }, '192.0.2.200')).status,
    ).toBe(429);
  });
});
