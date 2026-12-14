// Background worker (ARCHITECTURE §3, docs/OPERATIONS.md): runs the scheduled jobs through pg-boss and
// hands outbox jobs to it. Three database handles, one role each (docs/plans/stage-1.md §E.1 and its
// slice 1.1 amendment): DATABASE_QUEUE_URL (tema_queue) for pg-boss and the outbox dispatcher,
// DATABASE_APP_URL (tema_app) for the audit jobs, DATABASE_WORKER_URL (tema_worker) for the pipeline
// handlers. It reads only its own variables (workerEnv: no session secret, no authentication role).
//   pnpm worker              run until SIGTERM or SIGINT
//   pnpm worker --run-now    also run every job once right after start (checkpoint, then verify)
// Logs are JSON lines (pino). Exit code 0 after a clean stop, 1 when the worker cannot start or
// crashes, 2 on bad arguments.

import { parseArgs } from 'node:util';
import { createDb, type Db } from '@/platform/db';
import { loadDotEnv, workerEnv } from '@/platform/env';
import { logger } from '@/platform/logger';
import { StartupRefusedError } from '@/platform/startup-checks';
import { runStartupChecks } from '@/startup-facts';
import { type RunningWorker, startWorker } from './worker';

const USAGE = `usage: pnpm worker [--run-now]

  --run-now   run audit.checkpoint and then audit.verify once, right after start
`;

/** After a clean stop, anything still holding the event loop open gets this long. */
const EXIT_GRACE_MS = 5000;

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

  loadDotEnv();
  let log = logger.child({ component: 'worker' });

  // Signals are handled from the start: one that arrives while the worker is starting stops it as soon
  // as it is up. A second signal exits at once.
  const runNowAbort = new AbortController();
  let worker: RunningWorker | null = null;
  let signalled = false;
  let resolveStopped: (code: number) => void = () => undefined;
  const stopped = new Promise<number>((resolve) => {
    resolveStopped = resolve;
  });
  const beginStop = (running: RunningWorker) => {
    running.stop().then(
      () => {
        log.info('worker stopped');
        resolveStopped(0);
      },
      (err: unknown) => {
        log.error({ err }, 'worker did not stop cleanly');
        resolveStopped(1);
      },
    );
  };
  const onSignal = (signal: NodeJS.Signals) => {
    if (signalled) {
      log.warn({ signal }, 'second signal: exiting without waiting for running jobs');
      process.exit(1);
    }
    signalled = true;
    log.info({ signal }, 'worker stopping: no new jobs, waiting for running ones');
    runNowAbort.abort();
    if (worker) beginStop(worker);
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);

  try {
    const config = workerEnv();
    log = logger.child({ component: 'worker' }, { level: config.LOG_LEVEL });
    log.info({ deployment: config.TEMA_DEPLOYMENT, pid: process.pid }, 'worker starting');
    // Adapters and the pilot blockers (docs/plans/stage-1.md §D.2). The database is read only outside
    // development, test and demo, through a pool of one connection that is closed again here.
    let checkDb: Db | undefined;
    try {
      await runStartupChecks({
        process: 'worker',
        deployment: config.TEMA_DEPLOYMENT,
        log,
        db: () => {
          checkDb ??= createDb(config.DATABASE_APP_URL, { max: 1 });
          return checkDb;
        },
      });
    } finally {
      await checkDb?.destroy();
    }
    worker = await startWorker({
      appUrl: config.DATABASE_APP_URL,
      queueUrl: config.DATABASE_QUEUE_URL,
      workerUrl: config.DATABASE_WORKER_URL,
      auditorUrl: config.DATABASE_AUDITOR_URL,
      witnessDir: config.AUDIT_WITNESS_DIR,
      log,
    });
  } catch (err) {
    // A refusal of the start-up checks has already been logged as one fatal line.
    if (!(err instanceof StartupRefusedError)) log.fatal({ err }, 'worker could not start');
    return 1;
  }
  if (signalled) {
    beginStop(worker);
    return stopped;
  }

  if (args.values['run-now']) {
    worker
      .runNow({ signal: runNowAbort.signal })
      .then((results) => {
        const ok = results.every((r) => r.state === 'completed');
        const summary = results.map(({ name, jobId, state }) => ({ name, jobId, state }));
        if (ok) log.info({ results: summary }, 'run-now finished');
        else log.warn({ results: summary }, 'run-now finished, not every job completed');
      })
      .catch((err: unknown) => log.error({ err }, 'run-now failed'));
  }

  return stopped;
}

function parse() {
  return parseArgs({
    options: {
      'run-now': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });
}

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason, component: 'worker' }, 'unhandled promise rejection');
  process.exit(1);
});
// Anything else that escapes (for example an 'error' event nobody listens to) is logged before the
// process exits, so the restart that follows has a cause in the logs (review finding security-06).
process.on('uncaughtException', (err) => {
  logger.fatal({ err, component: 'worker' }, 'uncaught exception');
  process.exit(1);
});

const code = await main();
process.exitCode = code;
// Every pool is closed by now; this only guards against a handle that never closes.
setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref();
