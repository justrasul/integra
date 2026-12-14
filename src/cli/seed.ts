// Seeds the fictional demo holding (ROADMAP Stage 0; src/modules/demo/seed.ts).
//   pnpm db:seed     after `pnpm db:bootstrap && pnpm db:migrate`; `pnpm db:reset` runs all three
// Refused (exit 2) when NODE_ENV or TEMA_DEPLOYMENT is production, or TEMA_DEMO is not 1.
// Safe to run again: an already seeded database is left alone (exit 0). Exit 1 when the seed fails
// or the audit chains do not verify afterwards.
// Reads .env.local (then .env). Uses DATABASE_OWNER_URL, DATABASE_APP_URL, DATABASE_AUTH_URL,
// DATABASE_AUDITOR_URL, DATABASE_WORKER_URL, AUTH_SECRET, APP_BASE_URL, AUDIT_WITNESS_DIR and TEMA_DEMO_PASSWORD (optional).

import {
  formatSeedSummary,
  SeedRefusedError,
  SeedStateError,
  seedDemo,
  seedRefusal,
} from '../modules/demo/seed';
import { env, loadDotEnv } from '../platform/env';

async function main(): Promise<number> {
  loadDotEnv();
  const refusal = seedRefusal(process.env);
  if (refusal) {
    process.stderr.write(`seed refused: ${refusal}\n`);
    return 2;
  }
  let settings: ReturnType<typeof env>;
  try {
    settings = env();
  } catch (error) {
    process.stderr.write(`seed refused: ${(error as Error).message}\n`);
    return 2;
  }
  const owner = process.env.DATABASE_OWNER_URL;
  const auditor = process.env.DATABASE_AUDITOR_URL;
  const worker = process.env.DATABASE_WORKER_URL;
  if (!owner || !auditor || !worker) {
    process.stderr.write(
      'seed refused: DATABASE_OWNER_URL, DATABASE_AUDITOR_URL and DATABASE_WORKER_URL must be set (see .env.example)\n',
    );
    return 2;
  }

  try {
    const summary = await seedDemo({
      urls: { owner, app: settings.DATABASE_APP_URL, auth: settings.DATABASE_AUTH_URL, auditor, worker },
      secret: settings.AUTH_SECRET,
      baseURL: settings.APP_BASE_URL,
      witnessDir: settings.AUDIT_WITNESS_DIR,
      log: (line) => process.stdout.write(`seed: ${line}\n`),
    });
    process.stdout.write(`${formatSeedSummary(summary)}\n`);
    if (!summary.verification.ok) {
      process.stderr.write('seed failed: the audit chains do not verify (pnpm audit:verify for details)\n');
      return 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof SeedRefusedError) {
      process.stderr.write(`seed refused: ${error.message}\n`);
      return 2;
    }
    if (error instanceof SeedStateError) {
      process.stderr.write(`seed stopped: ${error.message}\n`);
      return 1;
    }
    process.stderr.write(`seed failed: ${(error as Error).stack ?? String(error)}\n`);
    return 1;
  }
}

process.exitCode = await main();
