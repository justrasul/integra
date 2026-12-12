import { isIP } from 'node:net';
import { passkey } from '@better-auth/passkey';
import { type BetterAuthPlugin, betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getIP, getSessionFromCtx } from 'better-auth/api';
import { nextCookies } from 'better-auth/next-js';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { Kysely, PostgresDialect } from 'kysely';
import type pg from 'pg';
import { createPool, type Db, sql } from '@/platform/db';
import { env } from '@/platform/env';
import { uuidv7 } from '@/platform/ids';
import { logger } from '@/platform/logger';
import type { Database } from '@/platform/schema';
import { authAuditPlugin, errorSummary, sessionEndAuditor } from './auth-audit';
import { createDbRateLimitStore, type RateLimitStore } from './rate-limit';
import { ACCESS_DEFAULTS } from './settings';

// Authentication (ADR 0006, DEPENDENCIES §7) with Better Auth 1.7.29. Options were checked against
// the library's source in node_modules (types/init-options.d.mts and the plugin sources):
//
// - Database: a pg pool of the tema_auth role whose search_path is `tema`; models map to the
//   snake_case foundation tables. Ids are UUIDv7 generated here. The schema check stays on.
// - E-mail and password only for sign-in; nobody signs up over HTTP (accounts are created by
//   redeeming an access code, see redeem.ts, which calls the library on the server).
// - Plugins: two-factor (TOTP and backup codes; staff must use it) and passkey. Only the endpoints
//   listed in HTTP_ENDPOINTS answer over HTTP; everything else is 404.
// - Sessions live in the database; the cookie cache stays off so revocation takes effect at once.
// - Rate limits on, in PostgreSQL (rate-limit.ts). Telemetry off, and refused if switched on by
//   environment variable.
// - Cookies: prefix `tema`, Secure in production or behind https.

export const AUTH_BASE_PATH = '/api/auth';
export const APP_NAME = 'TEMA';

/** Endpoints reachable over HTTP. Server code calls the rest through `auth.api` only. */
export const HTTP_ENDPOINTS: ReadonlySet<string> = new Set([
  '/ok',
  '/get-session',
  '/sign-in/email',
  '/sign-out',
  '/list-sessions',
  '/revoke-session',
  '/revoke-sessions',
  '/revoke-other-sessions',
  '/change-password',
  '/two-factor/enable',
  '/two-factor/disable',
  '/two-factor/get-totp-uri',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/two-factor/generate-backup-codes',
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/passkey/list-user-passkeys',
  '/passkey/delete-passkey',
  '/passkey/update-passkey',
]);

export interface CreateAuthOptions {
  /** Pool of the tema_auth role with search_path `tema` (see createAuthPool). */
  pool: pg.Pool;
  /** Signing and encryption secret, at least 32 characters. */
  secret: string;
  /** Public origin of the application, for example https://tema.example.kz. */
  baseURL: string;
  /** Production deployment: forces Secure cookies. */
  production?: boolean;
  /** Rate limiting of HTTP requests (default on). */
  rateLimit?: boolean;
  /**
   * Reverse proxies in front of the application (IP addresses or CIDR ranges). With them the client
   * address is the right-most untrusted hop of X-Forwarded-For; without them only a single-value
   * header is trusted and anything else shares one rate-limit bucket (the library's rule).
   */
  trustedProxies?: string[];
  /** Headers carrying the client address, in order (default: x-forwarded-for). */
  ipAddressHeaders?: string[];
}

/** A pg pool for the authentication role, with the search path the library's queries need. */
export function createAuthPool(url: string, max = 5): pg.Pool {
  return createPool(url, { searchPath: 'tema', max });
}

function refuseTelemetryFromEnvironment(): void {
  const v = process.env.BETTER_AUTH_TELEMETRY;
  if (v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false') {
    throw new Error('BETTER_AUTH_TELEMETRY must not be enabled: authentication telemetry is off by policy');
  }
}

/**
 * Limits password sign-in attempts per account over HTTP (server calls skip it), independent of the
 * client address: the per-address limit alone can be dodged by a client that may set its own
 * forwarded address (review finding security-04). Keys go through the HMAC of the store.
 */
function signInAccountLimit(store: RateLimitStore): BetterAuthPlugin {
  const rule = ACCESS_DEFAULTS.signInAccountRateLimit;
  return {
    id: 'tema-sign-in-account-limit',
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/sign-in/email',
          handler: createAuthMiddleware(async (ctx) => {
            if (!ctx.request) return;
            const email = (ctx.body as { email?: unknown } | undefined)?.email;
            if (typeof email !== 'string' || email.length > 320) return;
            const decision = await store.consume(`sign-in-account|${email.trim().toLowerCase()}`, {
              window: rule.windowSeconds,
              max: rule.max,
            });
            if (!decision.allowed) {
              throw new APIError('TOO_MANY_REQUESTS', {
                message: 'Too many sign-in attempts for this account. Try again later.',
                code: 'TOO_MANY_SIGN_IN_ATTEMPTS',
              });
            }
          }),
        },
      ],
    },
  };
}

function isAddressOrCidr(entry: string): boolean {
  const [address = '', prefix, ...rest] = entry.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

/**
 * How the client address is found, from the environment (review finding security-04). Without a
 * trusted proxy or a proxy-set header, any client can choose its own X-Forwarded-For and so its own
 * rate-limit bucket; a production or staging web process therefore refuses to start without one.
 * The proxy must overwrite (not append to) the header it names, and the application must not be
 * reachable except through it (docs/OPERATIONS.md).
 */
export function clientAddressConfig(e: {
  TEMA_DEPLOYMENT: string;
  AUTH_TRUSTED_PROXIES?: string | undefined;
  AUTH_IP_HEADER?: string | undefined;
}): Pick<CreateAuthOptions, 'trustedProxies' | 'ipAddressHeaders'> {
  const proxies = (e.AUTH_TRUSTED_PROXIES ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const invalid = proxies.filter((p) => !isAddressOrCidr(p));
  if (invalid.length > 0) {
    throw new Error(
      `AUTH_TRUSTED_PROXIES has entries that are not an IP address or CIDR range: ${invalid.join(', ')}`,
    );
  }
  const header = e.AUTH_IP_HEADER?.trim().toLowerCase() ?? '';
  if (header !== '' && !/^[a-z0-9-]{1,64}$/.test(header)) {
    throw new Error('AUTH_IP_HEADER must be one HTTP header name');
  }
  if (
    (e.TEMA_DEPLOYMENT === 'production' || e.TEMA_DEPLOYMENT === 'staging') &&
    proxies.length === 0 &&
    header === ''
  ) {
    throw new Error(
      'AUTH_TRUSTED_PROXIES or AUTH_IP_HEADER must be set in a production or staging deployment (docs/OPERATIONS.md)',
    );
  }
  return {
    ...(proxies.length > 0 ? { trustedProxies: proxies } : {}),
    ...(header !== '' ? { ipAddressHeaders: [header] } : {}),
  };
}

/** Answers 404 for every library endpoint not in HTTP_ENDPOINTS (HTTP only; server calls skip it). */
function httpAllowlist(basePath: string): BetterAuthPlugin {
  return {
    id: 'tema-http-allowlist',
    async onRequest(request) {
      let path = new URL(request.url).pathname;
      if (path.startsWith(basePath)) path = path.slice(basePath.length);
      path = path.replace(/\/+$/, '') || '/';
      if (!HTTP_ENDPOINTS.has(path)) return { response: new Response('Not Found', { status: 404 }) };
      return undefined;
    },
  };
}

/**
 * Refuses to switch off the second factor of anyone who holds a staff role (ADR 0006: staff must
 * use one). The database refuses it too (tema.users_guard); this answers with a clean 403 first.
 */
function staffKeepSecondFactor(authDb: Db): BetterAuthPlugin {
  return {
    id: 'tema-staff-second-factor',
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/two-factor/disable',
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx, { disableRefresh: true, disableCookieCache: true });
            if (!session) return; // the endpoint answers 401 itself
            const r = await sql<{
              staff: boolean;
            }>`select tema.user_holds_staff_role(${session.user.id}::uuid) as staff`.execute(authDb);
            if (r.rows[0]?.staff !== false) {
              throw new APIError('FORBIDDEN', {
                message: 'Staff keep their second factor.',
                code: 'SECOND_FACTOR_REQUIRED',
              });
            }
          }),
        },
      ],
    },
  };
}

function buildAuth(opts: CreateAuthOptions, authDb: Db, rateLimit: RateLimitStore) {
  if (opts.secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters');
  refuseTelemetryFromEnvironment();
  const base = new URL(opts.baseURL);
  const secure = opts.production === true || base.protocol === 'https:';
  const endSession = sessionEndAuditor({ authDb });

  return betterAuth({
    appName: APP_NAME,
    baseURL: base.origin,
    basePath: AUTH_BASE_PATH,
    secret: opts.secret,
    database: opts.pool,
    telemetry: { enabled: false },
    trustedOrigins: [base.origin],
    logger: {
      level: 'warn',
      log(level, message) {
        // Arguments are dropped: they may carry request data. The message is the library's own.
        logger[level === 'debug' ? 'debug' : level]({ component: 'auth' }, message);
      },
    },
    emailAndPassword: {
      enabled: true,
      // Sign-up stays possible for server calls (redeem.ts); HTTP sign-up is closed by the allowlist.
      disableSignUp: false,
      autoSignIn: false,
      requireEmailVerification: false,
      minPasswordLength: ACCESS_DEFAULTS.passwordMinLength,
      maxPasswordLength: ACCESS_DEFAULTS.passwordMaxLength,
    },
    user: {
      modelName: 'users',
      fields: {
        name: 'display_name',
        emailVerified: 'email_verified',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      changeEmail: { enabled: false },
      deleteUser: { enabled: false },
    },
    session: {
      modelName: 'auth_sessions',
      fields: {
        expiresAt: 'expires_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        userId: 'user_id',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      expiresIn: ACCESS_DEFAULTS.sessionExpiresInSeconds,
      updateAge: ACCESS_DEFAULTS.sessionUpdateAgeSeconds,
      freshAge: ACCESS_DEFAULTS.sessionFreshAgeSeconds,
      cookieCache: { enabled: false },
    },
    account: {
      modelName: 'auth_accounts',
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      accountLinking: { enabled: false },
    },
    verification: {
      modelName: 'auth_verifications',
      fields: {
        expiresAt: 'expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    rateLimit: {
      enabled: opts.rateLimit ?? true,
      customStorage: rateLimit,
    },
    advanced: {
      cookiePrefix: 'tema',
      useSecureCookies: secure,
      database: { generateId: () => uuidv7() },
      ipAddress: {
        ...(opts.trustedProxies ? { trustedProxies: opts.trustedProxies } : {}),
        ...(opts.ipAddressHeaders ? { ipAddressHeaders: opts.ipAddressHeaders } : {}),
      },
    },
    databaseHooks: {
      session: {
        create: {
          // Blocked and anonymised people get no session, whatever the method.
          async before(session) {
            const u = await authDb
              .selectFrom('tema.users')
              .select('status')
              .where('id', '=', session.userId)
              .executeTakeFirst();
            if (u?.status !== 'active') return false;
            return undefined;
          },
        },
        delete: {
          async after(session, context) {
            await endSession(session, context ? { path: context.path, headers: context.headers } : null);
          },
        },
      },
    },
    onAPIError: {
      onError(error) {
        logger.error({ err: errorSummary(error), component: 'auth' }, 'authentication error');
      },
    },
    plugins: [
      twoFactor({
        issuer: APP_NAME,
        schema: {
          user: { fields: { twoFactorEnabled: 'two_factor_enabled' } },
          twoFactor: {
            modelName: 'auth_two_factors',
            fields: {
              backupCodes: 'backup_codes',
              userId: 'user_id',
              failedVerificationCount: 'failed_verification_count',
              lockedUntil: 'locked_until',
            },
          },
        },
      }),
      passkey({
        rpID: base.hostname,
        rpName: APP_NAME,
        origin: base.origin,
        // A passkey must prove the person, not only the device (PIN or biometrics): with user
        // verification required, a passkey sign-in counts as two factors (ADR 0006), and an
        // assertion without the UV flag is refused at registration and at sign-in (security-03).
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        schema: {
          passkey: {
            modelName: 'auth_passkeys',
            fields: {
              publicKey: 'public_key',
              userId: 'user_id',
              credentialID: 'credential_id',
              deviceType: 'device_type',
              backedUp: 'backed_up',
              createdAt: 'created_at',
            },
          },
        },
      }),
      httpAllowlist(AUTH_BASE_PATH),
      ...(opts.rateLimit === false ? [] : [signInAccountLimit(rateLimit)]),
      staffKeepSecondFactor(authDb),
      authAuditPlugin({ authDb }),
      // Must stay last: copies Set-Cookie into Next.js server actions (no-op elsewhere).
      nextCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof buildAuth>;

/** Everything the access module needs from the authentication side. */
export interface AuthRuntime {
  auth: Auth;
  /** Kysely on the same pool: the tema_auth role (users and auth_* tables, audit.append). */
  authDb: Db;
  /** The rate-limit store shared with redemption. */
  rateLimit: RateLimitStore;
}

export function createAuthRuntime(opts: CreateAuthOptions): AuthRuntime {
  const authDb: Db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: opts.pool }) });
  const rateLimit = createDbRateLimitStore(authDb, opts.secret);
  return { auth: buildAuth(opts, authDb, rateLimit), authDb, rateLimit };
}

/** The authentication library instance for a pool, secret and base URL. */
export function createAuth(opts: CreateAuthOptions): Auth {
  return createAuthRuntime(opts).auth;
}

// One runtime per process, from the environment.
let runtime: AuthRuntime | undefined;

export function getAuthRuntime(): AuthRuntime {
  if (!runtime) {
    const e = env();
    runtime = createAuthRuntime({
      pool: createAuthPool(e.DATABASE_AUTH_URL),
      secret: e.AUTH_SECRET,
      baseURL: e.APP_BASE_URL,
      production: e.TEMA_DEPLOYMENT === 'production',
      ...clientAddressConfig(e),
    });
  }
  return runtime;
}

export function getAuth(): Auth {
  return getAuthRuntime().auth;
}

/**
 * The client address of a request as the library's own rate limiter resolves it (same headers and
 * trusted proxies), or null when no trustworthy address is known. For redemption's rate limit.
 */
export function clientAddressFrom(auth: Auth, headers: Headers): string | null {
  return getIP(headers, auth.options);
}
