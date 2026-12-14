import { manifestFor } from '@/app/_lib/manifest';
import { isSupportedLocale } from '@/modules/i18n';

// The web app manifest of one locale (slice 1.3). The root layout links the manifest of the request's
// locale. Next.js's metadata file (app/manifest.ts) is a single route at the root of `app`, so it holds
// one language unless it reads the request; a route per locale does not depend on that
// (docs/research/12-stage-1-spikes.md, "Slice 1.3").

export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) return new Response(null, { status: 404 });
  return new Response(JSON.stringify(manifestFor(locale)), {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
}
