import { z } from 'zod';

// Environment is validated once, at first use. Secrets come only from the environment.
// Two shapes: env() for the web application and the command-line tools, workerEnv() for the background
// worker, which gets only what it uses (security check SEC-F12: no session secret, no authentication
// role). The base part is common to both.
const pgUrl = z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL');

const base = {
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // What this installation is, independent of how it was built. `production` holds real data and
  // refuses demo mode; `demo` is a showcase with fictional data only. Defaults to `production` when
  // NODE_ENV is production, so a forgotten variable fails safe.
  TEMA_DEPLOYMENT: z.enum(['development', 'test', 'demo', 'staging', 'production']).optional(),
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
  // The worker's pipeline role (docs/plans/stage-1.md §E.1). Not used by the web application; listed so
  // that a malformed value is reported by every process that sees it.
  DATABASE_WORKER_URL: pgUrl.optional(),
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
  // Client address behind a reverse proxy (src/modules/access/auth.ts clientAddressConfig): the
  // proxies' addresses or CIDR ranges, comma-separated, and/or the one header the proxy sets or
  // overwrites with the client address. A production or staging web process needs one of them.
  AUTH_TRUSTED_PROXIES: z.string().optional(),
  AUTH_IP_HEADER: z.string().optional(),
  APP_BASE_URL: z.url().default('http://localhost:3000'),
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
  })
  .refine((e) => roleOf(e.DATABASE_WORKER_URL) !== roleOf(e.DATABASE_APP_URL), {
    path: ['DATABASE_WORKER_URL'],
    message: 'must name the worker role (tema_worker), not the application role',
  });

export type Env = z.infer<typeof schema> & {
  TEMA_DEPLOYMENT: NonNullable<z.infer<typeof schema>['TEMA_DEPLOYMENT']>;
};

export type WorkerEnv = z.infer<typeof workerSchema> & {
  TEMA_DEPLOYMENT: NonNullable<z.infer<typeof workerSchema>['TEMA_DEPLOYMENT']>;
};

let cached: Env | undefined;
let cachedWorker: WorkerEnv | undefined;

function parseEnv<S extends z.ZodType<{ NODE_ENV: string; TEMA_DEPLOYMENT?: string; TEMA_DEMO: boolean }>>(
  shape: S,
): z.infer<S> & { TEMA_DEPLOYMENT: NonNullable<Env['TEMA_DEPLOYMENT']> } {
  const parsed = shape.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${fields}`);
  }
  const data = parsed.data as z.infer<S> & { TEMA_DEPLOYMENT?: Env['TEMA_DEPLOYMENT'] };
  const deployment = data.TEMA_DEPLOYMENT ?? (data.NODE_ENV === 'production' ? 'production' : data.NODE_ENV);
  if (deployment === 'production' && data.TEMA_DEMO) {
    throw new Error('TEMA_DEMO must not be enabled in a production deployment');
  }
  return { ...data, TEMA_DEPLOYMENT: deployment as NonNullable<Env['TEMA_DEPLOYMENT']> };
}

export function env(): Env {
  cached ??= parseEnv(schema);
  return cached;
}

/**
 * The background worker's environment: the application, auditor and worker role URLs and the common
 * settings. It needs neither AUTH_SECRET nor the authentication role, and does not read them.
 */
export function workerEnv(): WorkerEnv {
  cachedWorker ??= parseEnv(workerSchema);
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
