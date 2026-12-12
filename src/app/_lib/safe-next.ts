// Where to go after signing in. Only same-site paths are accepted, so a crafted link cannot send a
// person to another site after they entered their password (open redirect).

export const DEFAULT_AFTER_SIGN_IN = '/home';

export function safeNextPath(raw: unknown, fallback: string = DEFAULT_AFTER_SIGN_IN): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return fallback;
  // One leading slash, not two ("//host" is another site), no backslash (browsers read it as "/").
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback;
  // No control characters or whitespace; they can split or disguise a URL.
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f) return fallback;
  }
  try {
    const base = 'http://tema.invalid';
    const url = new URL(raw, base);
    if (url.origin !== base) return fallback;
    // Sending someone back to the sign-in or join form after signing in would loop.
    if (url.pathname === '/sign-in' || url.pathname === '/join') return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
