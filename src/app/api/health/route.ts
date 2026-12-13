import { db } from '@/platform/db';
import { checkHealth } from '@/platform/health';

// Readiness for the container run and orchestrators: 200 when the database answers and the newest
// migration of this build is applied, 503 otherwise. No sign-in, no body, no version string; why it is
// not ready is in the log (src/platform/health.ts). TEMA_SCHEMA_VERSION is fixed at build time by
// next.config.ts from db/migrations, so it cannot be set at run time.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const result = await checkHealth({ database: db, expectedVersion: process.env.TEMA_SCHEMA_VERSION });
  return new Response(null, {
    status: result.ok ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
