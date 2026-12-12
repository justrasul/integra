// Reads the parts of an otpauth:// URI that a person types into an authenticator app by hand. The
// project has no QR-code library (DEPENDENCIES.md), so the setup screen shows the key as text.

export interface OtpAuthDetails {
  secret: string;
  issuer: string | null;
  account: string | null;
  digits: number;
  period: number;
  algorithm: string;
}

export function parseOtpAuthUri(uri: string): OtpAuthDetails | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== 'otpauth:') return null;
  const secret = url.searchParams.get('secret');
  if (!secret || !/^[A-Z2-7]+=*$/i.test(secret)) return null;
  // otpauth://totp/LABEL: the type is the host and the label ("issuer:account" or "account",
  // percent-encoded) the path. Without a host the type is the first path segment.
  let rawLabel = url.pathname.replace(/^\/+/, '');
  if (url.host === '') rawLabel = rawLabel.replace(/^[a-z]+\//i, '');
  let label = rawLabel;
  try {
    label = decodeURIComponent(rawLabel);
  } catch {
    // keep the raw label
  }
  const colon = label.indexOf(':');
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim() || null;
  const issuer = url.searchParams.get('issuer') ?? (colon >= 0 ? label.slice(0, colon).trim() || null : null);
  const digits = Number(url.searchParams.get('digits') ?? '6');
  const period = Number(url.searchParams.get('period') ?? '30');
  return {
    secret: secret.toUpperCase().replace(/=+$/, ''),
    issuer,
    account,
    digits: Number.isInteger(digits) && digits > 0 ? digits : 6,
    period: Number.isInteger(period) && period > 0 ? period : 30,
    algorithm: (url.searchParams.get('algorithm') ?? 'SHA1').toUpperCase(),
  };
}

/** The key in groups of four characters, easier to read and type. */
export function groupKey(secret: string, size = 4): string {
  return secret.match(new RegExp(`.{1,${size}}`, 'g'))?.join(' ') ?? secret;
}
