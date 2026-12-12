import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Conditions from docs/DEPENDENCIES.md §2: standalone output, no image optimisation, no caching of
// user- or tenant-specific data, authorisation in the data layer (never only in proxy).
const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  images: { unoptimized: true },
  reactStrictMode: true,
  typedRoutes: false,
  serverExternalPackages: ['pg', 'pg-boss', 'pino'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
  },
};

export default createNextIntlPlugin('./src/modules/i18n/request.ts')(config);
