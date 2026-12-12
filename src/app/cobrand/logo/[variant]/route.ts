import { type CoBrand, coBrand, isLogoVariant } from '@/platform/cobrand';

// The parent brand's logo for the "Powered by" lockup (src/platform/cobrand.ts). Only the two
// variants exist (on-light, on-dark); anything else is 404. The bytes come from memory, so nothing
// in the URL reaches the file system. Public on purpose: the lockup is on the sign-in page, before
// any session exists, and there is no proxy in front of the routes (src/app/_lib/session.ts).
//
// Caching: the page asks for /cobrand/logo/<variant>?v=<hash>. When ?v matches the file's hash the
// response is immutable for a year; any other request is revalidated with the strong ETag.
//
// SVG is served, not refused: a vector logo stays sharp on every screen and the loader has already
// refused active content. On top of that, every logo response carries a Content-Security-Policy
// that allows no script, no connection and no plug-in and sandboxes the document, so opening an SVG
// URL directly cannot run anything in the app's origin. (Inside <img> an SVG never runs scripts.)

export const dynamic = 'force-dynamic';

const LOGO_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'public, no-cache';

function notFound(): Response {
  return new Response(null, {
    status: 404,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === '*') return true;
  return header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .includes(etag);
}

function logoResponse(brand: CoBrand | null, variant: string, request: Request): Response {
  if (!brand || !isLogoVariant(variant)) return notFound();
  const logo = brand.logos[variant];
  if (!logo) return notFound();

  const etag = `"${logo.hash}"`;
  const versioned = new URL(request.url).searchParams.get('v') === logo.hash;
  const headers: Record<string, string> = {
    ETag: etag,
    'Cache-Control': versioned ? IMMUTABLE : REVALIDATE,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': LOGO_CSP,
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (etagMatches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(new Uint8Array(logo.bytes), {
    status: 200,
    headers: {
      ...headers,
      'Content-Type': logo.contentType,
      'Content-Length': String(logo.bytes.length),
    },
  });
}

export async function GET(request: Request, context: { params: Promise<{ variant: string }> }) {
  const { variant } = await context.params;
  return logoResponse(coBrand(), variant, request);
}
