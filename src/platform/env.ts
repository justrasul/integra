import { z } from 'zod';

// Environment is validated once, at first use. Secrets come only from the environment.
const pgUrl = z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // What this installation is, independent of how it was built. `production` holds real data and
  // refuses demo mode; `demo` is a showcase with fictional data only. Defaults to `production` when
  // NODE_ENV is production, so a forgotten variable fails safe.
  TEMA_DEPLOYMENT: z.enum(['development', 'test', 'demo', 'staging', 'production']).optional(),
  DATABASE_APP_URL: pgUrl,
  DATABASE_AUTH_URL: pgUrl,
  DATABASE_OWNER_URL: pgUrl.optional(),
  DATABASE_AUDITOR_URL: pgUrl.optional(),
  DATABASE_ADMIN_URL: pgUrl.optional(),
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
  // Client address behind a reverse proxy (src/modules/access/auth.ts clientAddressConfig): the
  // proxies' addresses or CIDR ranges, comma-separated, and/or the one header the proxy sets or
  // overwrites with the client address. A production or staging web process needs one of them.
  AUTH_TRUSTED_PROXIES: z.string().optional(),
  AUTH_IP_HEADER: z.string().optional(),
  APP_BASE_URL: z.url().default('http://localhost:3000'),
  TEMA_DEMO: z
    .enum(['0', '1'])
    .default('0')
    .transform((v) => v === '1'),
  AUDIT_WITNESS_DIR: z.string().default('.data/witness'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  // Optional co-brand pack: a directory holding cobrand.json and the parent brand's logo files
  // (src/platform/cobrand.ts, docs/OPERATIONS.md). Deployment data, never committed. Unset or empty:
  // no co-brand is shown and no logo is served.
  TEMA_COBRAND_DIR: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined)),
});

export type Env = z.infer<typeof schema> & {
  TEMA_DEPLOYMENT: NonNullable<z.infer<typeof schema>['TEMA_DEPLOYMENT']>;
};

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`Invalid environment: ${fields}`);
    }
    const deployment =
      parsed.data.TEMA_DEPLOYMENT ??
      (parsed.data.NODE_ENV === 'production' ? 'production' : parsed.data.NODE_ENV);
    if (deployment === 'production' && parsed.data.TEMA_DEMO) {
      throw new Error('TEMA_DEMO must not be enabled in a production deployment');
    }
    cached = { ...parsed.data, TEMA_DEPLOYMENT: deployment };
  }
  return cached;
}

/** For tests only: forget the cached environment after changing process.env. */
export function resetEnvForTests(): void {
  cached = undefined;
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
