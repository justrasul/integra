import { HealthMonitor, healthDb } from '@/platform/health';

// Readiness for the container run and orchestrators: 200 when the database answers and the newest
// migration of this build is applied, 503 otherwise. No sign-in, no body, no version string; why it is
// not ready is in the log (src/platform/health.ts). TEMA_SCHEMA_VERSION is fixed at build time by
// next.config.ts from db/migrations, so it cannot be set at run time. The check uses its own pool of one
// connection, not the application's, and probes within one second share one answer.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const monitor = new HealthMonitor();

export async function GET(): Promise<Response> {
  const result = await monitor.check({
    database: healthDb,
    expectedVersion: process.env.TEMA_SCHEMA_VERSION,
  });
  return new Response(null, {
    status: result.ok ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
