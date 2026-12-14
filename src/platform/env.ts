import { z } from 'zod';
import {
  DEPLOYMENTS,
  type Deployment,
  FICTIONAL_DATA_DEPLOYMENTS,
  holdsFictionalDataOnly,
  resolveDeployment,
} from './deployment';

// Environment is validated once, at first use. Secrets come only from the environment.
// Two shapes: env() for the web application and the command-line tools, workerEnv() for the background
// worker, which gets only what it uses (security check SEC-F12: no session secret, no authentication
// role). The base part is common to both.
const pgUrl = z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL');

const base = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // What this installation is, independent of how it was built (src/platform/deployment.ts). Required:
  // there is no fallback to NODE_ENV, except that the test runner (NODE_ENV=test) is `test`.
  TEMA_DEPLOYMENT: z.enum(DEPLOYMENTS).optional(),
  DATABASE_APP_URL: pgUrl,
  TEMA_DEMO: z
    .enum(['0', '1'])
    .default('0')
    .transform((v) => v === '1'),
  AUDIT_WITNESS_DIR: z.string().default('.data/witness'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
};

const schema = z.object({
  ...base,
  DATABASE_AUTH_URL: pgUrl,
  DATABASE_OWNER_URL: pgUrl.optional(),
  DATABASE_AUDITOR_URL: pgUrl.optional(),
  DATABASE_ADMIN_URL: pgUrl.optional(),
  // The worker's pipeline role (docs/plans/stage-1.md §E.1) and the job queue's role (migration
  // 20261213160000). Not used by the web application; listed so that a malformed value is reported by
  // every process that sees it.
  DATABASE_WORKER_URL: pgUrl.optional(),
  DATABASE_QUEUE_URL: pgUrl.optional(),
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
  // Client address behind a reverse proxy (src/modules/access/auth.ts clientAddressConfig): the
  // proxies' addresses or CIDR ranges, comma-separated, and/or the one header the proxy sets or
  // overwrites with the client address. A production or staging web process needs one of them.
  AUTH_TRUSTED_PROXIES: z.string().optional(),
  AUTH_IP_HEADER: z.string().optional(),
  APP_BASE_URL: z.url().default('http://localhost:3000'),
  // The key Next.js encrypts server-action closures with. Without it the framework falls back to a key
  // generated at build time and stored inside the image (security check SEC-F11), so every deployment
  // that may hold real data must supply its own: 32 random bytes, base64 (`openssl rand -base64 32`).
  NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: z.string().optional(),
  // Optional co-brand pack: a directory holding cobrand.json and the parent brand's logo files
  // (src/platform/cobrand.ts, docs/OPERATIONS.md). Deployment data, never committed. Unset or empty:
  // no co-brand is shown and no logo is served.
  TEMA_COBRAND_DIR: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined)),
});

/** The login role named in a postgres:// URL. */
function roleOf(url: string): string {
  return decodeURIComponent(new URL(url).username);
}

const workerSchema = z
  .object({
    ...base,
    // The verifier's read-only connection (nightly audit.verify).
    DATABASE_AUDITOR_URL: pgUrl,
    // The pipeline handlers' role. Required: the worker never falls back to the application role.
    DATABASE_WORKER_URL: pgUrl,
    // The job queue's role (pg-boss and the outbox dispatcher). Required, for the same reason.
    DATABASE_QUEUE_URL: pgUrl,
  })
  .refine((e) => roleOf(e.DATABASE_WORKER_URL) !== roleOf(e.DATABASE_APP_URL), {
    path: ['DATABASE_WORKER_URL'],
    message: 'must name the worker role (tema_worker), not the application role',
  })
  .refine((e) => roleOf(e.DATABASE_QUEUE_URL) !== roleOf(e.DATABASE_APP_URL), {
    path: ['DATABASE_QUEUE_URL'],
    message: 'must name the queue role (tema_queue), not the application role',
  })
  .refine((e) => roleOf(e.DATABASE_QUEUE_URL) !== roleOf(e.DATABASE_WORKER_URL), {
    path: ['DATABASE_QUEUE_URL'],
    message: 'must name the queue role (tema_queue), not the worker role',
  });

export type Env = z.infer<typeof schema> & { TEMA_DEPLOYMENT: Deployment };

export type WorkerEnv = z.infer<typeof workerSchema> & { TEMA_DEPLOYMENT: Deployment };

let cached: Env | undefined;
let cachedWorker: WorkerEnv | undefined;

// --------------------------------------------------------------------------------------------------
// Secrets that are public (security check SEC-F06)
// --------------------------------------------------------------------------------------------------

/**
 * Passwords committed to this repository: the development placeholders of .env.example, the CI values of
 * .github/workflows/ci.yml and the cluster superuser's default. Anyone who can read the repository knows
 * them, so they are accepted only in development and test. tests/env.test.ts checks that every password
 * in those two files is covered.
 */
const PLACEHOLDER_PASSWORD =
  /^(?:(?:owner|app|auth|auditor|worker|queue)-(?:dev|ci)|postgres|password|changeme)$/i;

/** Session secrets committed to this repository (tests/access-fixtures.ts). */
const COMMITTED_SECRETS: readonly string[] = ['test-secret-for-access-tests-0123456789abcdef'];

/**
 * Fewest distinct characters a session secret may have. A guard against a repeated-character filler,
 * not a measure of entropy: 32 random bytes in hex or base64 have far more.
 */
export const MIN_SECRET_DISTINCT_CHARS = 8;

const DATABASE_URL_NAMES = [
  'DATABASE_APP_URL',
  'DATABASE_AUTH_URL',
  'DATABASE_OWNER_URL',
  'DATABASE_AUDITOR_URL',
  'DATABASE_ADMIN_URL',
  'DATABASE_WORKER_URL',
  'DATABASE_QUEUE_URL',
] as const;

function passwordOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).password);
  } catch {
    return '';
  }
}

/**
 * Publicly known or weak secrets in this environment. Each message names the variable, never its
 * value. Checked outside development and test.
 */
function publicSecretProblems(data: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const name of DATABASE_URL_NAMES) {
    const url = data[name];
    if (typeof url !== 'string') continue;
    const password = passwordOf(url);
    if (password === '') problems.push(`${name}: the role has no password`);
    else if (PLACEHOLDER_PASSWORD.test(password)) {
      problems.push(`${name}: the password is a placeholder committed to the repository`);
    }
  }
  const secret = data.AUTH_SECRET;
  if (typeof secret === 'string') {
    if (COMMITTED_SECRETS.includes(secret)) {
      problems.push('AUTH_SECRET: the value is a test secret committed to the repository');
    } else if (new Set(secret).size < MIN_SECRET_DISTINCT_CHARS) {
      problems.push(
        `AUTH_SECRET: fewer than ${MIN_SECRET_DISTINCT_CHARS} distinct characters; generate it with openssl rand -base64 48`,
      );
    }
  }
  return problems;
}

/** True when the value is base64 of exactly 32 bytes. */
function isKeyOf32Bytes(value: string): boolean {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) return false;
  return Buffer.from(value, 'base64').length === 32;
}

function parseEnv<S extends z.ZodType<{ NODE_ENV: string; TEMA_DEPLOYMENT?: string; TEMA_DEMO: boolean }>>(
  shape: S,
  opts: { web: boolean },
): z.infer<S> & { TEMA_DEPLOYMENT: Deployment } {
  const parsed = shape.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${fields}`);
  }
  const data = parsed.data as z.infer<S> & { TEMA_DEPLOYMENT?: Deployment };
  const resolved = resolveDeployment({ NODE_ENV: data.NODE_ENV, TEMA_DEPLOYMENT: data.TEMA_DEPLOYMENT });
  if (resolved.problem !== undefined) throw new Error(`Invalid environment: ${resolved.problem}`);
  const deployment = resolved.deployment;

  // Demo mode shows the demo accounts' one-time codes on the sign-in page: fictional data only.
  if (data.TEMA_DEMO && !holdsFictionalDataOnly(deployment)) {
    throw new Error(
      `TEMA_DEMO must not be enabled in a ${deployment} deployment: demo mode is allowed only in ${FICTIONAL_DATA_DEPLOYMENTS.join(', ')}`,
    );
  }
  // A production build that calls itself a demo must also show it: demo mode puts the fictional-data
  // banner on every page. One mistyped variable must not switch a real installation to test doubles.
  if (deployment === 'demo' && data.NODE_ENV === 'production' && !data.TEMA_DEMO) {
    throw new Error(
      'TEMA_DEPLOYMENT=demo with NODE_ENV=production needs TEMA_DEMO=1: a demo built for production must run in demo mode',
    );
  }
  if (deployment !== 'development' && deployment !== 'test') {
    const problems = publicSecretProblems(data as Record<string, unknown>);
    if (problems.length > 0) throw new Error(`Invalid environment: ${problems.join('; ')}`);
  }
  if (opts.web && !holdsFictionalDataOnly(deployment)) {
    const key = (data as { NEXT_SERVER_ACTIONS_ENCRYPTION_KEY?: string }).NEXT_SERVER_ACTIONS_ENCRYPTION_KEY;
    if (!key || !isKeyOf32Bytes(key)) {
      throw new Error(
        `Invalid environment: NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: a ${deployment} deployment needs its own key, 32 random bytes in base64 (openssl rand -base64 32)`,
      );
    }
  }
  return { ...data, TEMA_DEPLOYMENT: deployment };
}

export function env(): Env {
  cached ??= parseEnv(schema, { web: true });
  return cached;
}

/**
 * The background worker's environment: the application, auditor, worker and queue role URLs and the
 * common settings. It needs neither AUTH_SECRET nor the authentication role, and does not read them.
 */
export function workerEnv(): WorkerEnv {
  cachedWorker ??= parseEnv(workerSchema, { web: false });
  return cachedWorker;
}

/** For tests only: forget the cached environment after changing process.env. */
export function resetEnvForTests(): void {
  cached = undefined;
  cachedWorker = undefined;
}

/** Loads .env.local (then .env) for command-line tools. Next.js loads these files itself. */
export function loadDotEnv(): void {
  for (const file of ['.env.local', '.env']) {
    try {
      process.loadEnvFile(file);
    } catch {
      // File is optional.
    }
  }
}
