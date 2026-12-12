import { createHmac } from 'node:crypto';
import type { TotpKey } from './state';

// The test's own authenticator app: RFC 6238 TOTP over RFC 4226 HOTP with HMAC-SHA-1, written from
// the RFCs and independent of the application code. prepare.ts checks once that it agrees with the
// demo helper (currentTotp), so a mismatch fails the preparation, not a sign-in.

export function hotp(key: Buffer, counter: number, digits: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(message).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** The code an authenticator app shows at `now` (milliseconds). */
export function totp(key: TotpKey, now: number = Date.now()): string {
  return hotp(Buffer.from(key.keyHex, 'hex'), Math.floor(now / (key.period * 1000)), key.digits);
}

/** Codes of the previous, current and next step: what a server with a ±1 step window accepts. */
export function totpWindow(key: TotpKey, now: number = Date.now()): string[] {
  const step = key.period * 1000;
  return [now - step, now, now + step].map((t) => totp(key, t));
}
