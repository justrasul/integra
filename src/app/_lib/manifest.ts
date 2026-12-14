import type { MetadataRoute } from 'next';
import { dir, getLocaleInfo, t } from '@/modules/i18n';

// The web app manifest of one locale (slice 1.3), served by src/app/manifest/[locale]/route.ts: name,
// short name and description from that locale's catalog (pwa.*), its language and direction. No user
// data: the same answer for everyone.

/** Brand colours of the shell (the root layout's theme colour and the canvas). */
const THEME_COLOR = '#0a214f';
const BACKGROUND_COLOR = '#ffffff';

/** The manifest of a supported locale. */
export function manifestFor(locale: string): MetadataRoute.Manifest {
  const info = getLocaleInfo(locale);
  return {
    name: t(locale, 'pwa.name'),
    short_name: t(locale, 'pwa.shortName'),
    description: t(locale, 'pwa.description'),
    lang: info.tag,
    dir: dir(locale),
    id: '/',
    start_url: '/home',
    scope: '/',
    display: 'standalone',
    background_color: BACKGROUND_COLOR,
    theme_color: THEME_COLOR,
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  };
}

/** The manifest URL of a locale, as the root layout links it. */
export function manifestPath(locale: string): string {
  return `/manifest/${encodeURIComponent(locale)}`;
}
