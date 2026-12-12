import { createHmac } from 'node:crypto';
import { symmetricDecrypt } from 'better-auth/crypto';
import type { Auth, AuthRuntime } from '@/modules/access';
import { type Executor, sql } from '@/platform/db';

// One-time codes of the demo staff accounts, computed from the secret the authentication library
// stored, exactly as the library computes them (better-auth 1.7.29, plugins/two-factor/totp):
//   - the secret is a random string, encrypted with symmetricEncrypt under the context's secretConfig;
//   - decryptTOTPSecret: symmetricDecrypt, then a `base32:` prefix marks an imported Base32 secret;
//   - createOTP (@better-auth/utils/otp): a string secret is used as its UTF-8 bytes; HMAC-SHA-1,
//     RFC 4226 dynamic truncation, digits `totpOptions.digits || 6`, period `totpOptions.period || 30`.
// Only the demo module reads this table; nothing here is reachable outside demo mode (see index.ts).

export interface DemoTotp {
  /** The one-time code valid now. */
  code: string;
  digits: number;
  /** Seconds per code. */
  period: number;
  /** Seconds until the next code. */
  secondsLeft: number;
}

interface TotpParams {
  digits: number;
  period: number;
}

interface PluginWithOptions {
  id: string;
  options?: { totpOptions?: { digits?: number; period?: number } };
}

/** Digits and period as the two-factor plugin resolves them. */
export function totpParams(auth: Auth): TotpParams {
  const plugins = (auth.options.plugins ?? []) as readonly PluginWithOptions[];
  const totp = plugins.find((p) => p.id === 'two-factor')?.options?.totpOptions;
  return { digits: totp?.digits || 6, period: totp?.period || 30 };
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_PREFIX = 'base32:';

function base32Decode(text: string): Uint8Array {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/=+$/, '')) {
    const index = BASE32_ALPHABET.indexOf(ch);
    if (index < 0) throw new Error('stored TOTP secret is not valid Base32');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** The key bytes of a stored (encrypted) TOTP secret. */
async function secretKey(auth: Auth, encrypted: string): Promise<Uint8Array> {
  const context = await auth.$context;
  const secret = await symmetricDecrypt({ key: context.secretConfig, data: encrypted });
  if (secret.startsWith(BASE32_PREFIX)) return base32Decode(secret.slice(BASE32_PREFIX.length).toUpperCase());
  return new TextEncoder().encode(secret);
}

/** RFC 4226 HOTP with HMAC-SHA-1. */
export function hotp(key: Uint8Array, counter: number, digits: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(message).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export interface StoredTotp {
  email: string;
  twoFactorEnabled: boolean;
  /** null until the first code has been confirmed (the library's `verified` column). */
  verified: boolean | null;
  encryptedSecret: string;
}

/** The TOTP row of an active user, or null if there is none or more than one. Runs as tema_auth. */
export async function storedTotp(authDb: Executor, userId: string): Promise<StoredTotp | null> {
  const r = await sql<{
    email: string;
    two_factor_enabled: boolean;
    verified: boolean | null;
    secret: string;
  }>`
    select u.email, u.two_factor_enabled, f.verified, f.secret
      from tema.users u
      join tema.auth_two_factors f on f.user_id = u.id
     where u.id = ${userId}::uuid and u.status = 'active'`.execute(authDb);
  const row = r.rows[0];
  if (r.rows.length !== 1 || !row) return null;
  return {
    email: row.email,
    twoFactorEnabled: row.two_factor_enabled,
    verified: row.verified,
    encryptedSecret: row.secret,
  };
}

/** The code for a stored secret at `now` (milliseconds). No demo check: callers check. */
export async function totpFromStored(
  runtime: AuthRuntime,
  encryptedSecret: string,
  now: number,
): Promise<DemoTotp> {
  const { digits, period } = totpParams(runtime.auth);
  const key = await secretKey(runtime.auth, encryptedSecret);
  const step = period * 1000;
  const code = hotp(key, Math.floor(now / step), digits);
  const secondsLeft = Math.ceil((step - (now % step)) / 1000);
  return { code, digits, period, secondsLeft };
}
