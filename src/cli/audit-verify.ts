// Independent audit log verifier (ADR 0007 §5, docs/audit/VERIFY.md).
//   pnpm audit:verify [--url <postgres-url>] [--witness-dir <dir>] [--company <uuid>]... [--json]
// Connects with --url or DATABASE_AUDITOR_URL (read-only role). Exit code 0 only when everything
// verifies; 1 when a problem is found; 2 when the check could not run.
// Imports nothing from the application: Node built-ins, pg and ./audit-verifier only.

import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { formatReport, verifyAll } from './audit-verifier';

const USAGE = `usage: audit-verify [--url <postgres-url>] [--witness-dir <dir>] [--company <uuid>]... [--json]

  --url          connection URL; default DATABASE_AUDITOR_URL (also read from .env.local or .env)
  --witness-dir  directory of witness files to compare with the anchors
  --company      verify only this company's chain and read batches (repeatable)
  --json         print the full report as JSON
`;

async function main(): Promise<number> {
  let args: ReturnType<typeof parse>;
  try {
    args = parse();
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (args.values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!args.values.url) {
    for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file);
  }
  const url = args.values.url ?? process.env.DATABASE_AUDITOR_URL;
  if (!url) {
    process.stderr.write(`no database: pass --url or set DATABASE_AUDITOR_URL\n${USAGE}`);
    return 2;
  }

  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    const report = await verifyAll(client, {
      witnessDir: args.values['witness-dir'],
      companyIds: args.values.company,
    });
    process.stdout.write(`${args.values.json ? JSON.stringify(report, null, 2) : formatReport(report)}\n`);
    return report.ok ? 0 : 1;
  } catch (error) {
    process.stderr.write(`verification could not run: ${(error as Error).message}\n`);
    return 2;
  } finally {
    await client.end().catch(() => undefined);
  }
}

function parse() {
  return parseArgs({
    options: {
      url: { type: 'string' },
      'witness-dir': { type: 'string' },
      company: { type: 'string', multiple: true },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });
}

process.exitCode = await main();
