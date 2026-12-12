import { createHash, randomBytes } from 'node:crypto';

// Access-code format (ADR 0010): TEMA-XXXX-XXXX, where the eight X are Crockford base32 symbols
// (digits and upper-case letters without I, L, O and U). Each symbol carries 5 bits from the
// operating system's CSPRNG, so a code carries 40 bits: 2^40 ≈ 1.1 × 10^12 equally likely codes.
// Guessing is further bounded by the per-address rate limit and the per-code lock-out.
//
// Only SHA-256 of the canonical form is stored, plus the last CODE_HINT_LENGTH symbols as a hint for
// lists. The plain code is returned once, at issue.

export const CODE_PREFIX = 'TEMA';
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_SYMBOLS = 8;
export const CODE_ENTROPY_BITS = CODE_SYMBOLS * 5;
export const CODE_HINT_LENGTH = 3;

/** A new random code in display form, for example `TEMA-7K3Q-M9XD`. */
export function generateAccessCode(): string {
  const bytes = randomBytes(CODE_SYMBOLS);
  let symbols = '';
  // 256 is a multiple of 32, so the low five bits of a uniform byte are uniform.
  for (const b of bytes) symbols += CODE_ALPHABET.charAt(b & 31);
  return formatAccessCode(symbols);
}

/** Display form of eight symbols. */
export function formatAccessCode(symbols: string): string {
  return `${CODE_PREFIX}-${symbols.slice(0, 4)}-${symbols.slice(4, 8)}`;
}

/**
 * The eight symbols of a code as typed by a person, or null if it cannot be a code. Accepts lower
 * case, spaces and dashes, with or without the TEMA prefix, and Crockford's look-alikes (I and L
 * read as 1, O as 0).
 */
export function normalizeAccessCode(input: string): string | null {
  if (typeof input !== 'string' || input.length > 64) return null;
  let s = input.toUpperCase().replace(/[\s\-_.]/g, '');
  if (s.length === CODE_PREFIX.length + CODE_SYMBOLS && s.startsWith(CODE_PREFIX)) {
    s = s.slice(CODE_PREFIX.length);
  }
  s = s.replace(/[IL]/g, '1').replace(/O/g, '0');
  if (s.length !== CODE_SYMBOLS) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** SHA-256 (lower-case hex) of the display form of the symbols. */
export function hashAccessCode(symbols: string): string {
  return createHash('sha256').update(formatAccessCode(symbols), 'utf8').digest('hex');
}

/** The last symbols, shown in lists ("Ends in …") and used to count failed attempts. */
export function accessCodeHint(symbols: string): string {
  return symbols.slice(-CODE_HINT_LENGTH);
}
