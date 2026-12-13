import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// The newest migration in db/migrations, fixed into the build: GET /api/health answers 200 only when
// the database has applied it (src/platform/health.ts). Read when the build starts; the runtime image
// has no migration files, and no run-time variable can change the value. The file-name rule is the
// one of newestMigrationVersion() there; tests/health.test.ts checks that both agree.
const schemaVersion = readdirSync(path.resolve('db/migrations'))
  .filter((f) => /^\d{14}_[a-z0-9_]+\.sql$/.test(f))
  .map((f) => f.slice(0, 14))
  .sort()
  .at(-1);
if (!schemaVersion) throw new Error('next.config.ts: no migration found in db/migrations');

// Conditions from docs/DEPENDENCIES.md §2: standalone output, no image optimisation, no caching of
// user- or tenant-specific data, authorisation in the data layer (never only in proxy).
const config: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  images: { unoptimized: true },
  reactStrictMode: true,
  typedRoutes: false,
  serverExternalPackages: ['pg', 'pg-boss', 'pino'],
  env: { TEMA_SCHEMA_VERSION: schemaVersion },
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
