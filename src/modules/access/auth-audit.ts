import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { deleteSessionCookie } from 'better-auth/cookies';
import { appendAudit } from '@/modules/audit';
import { type Executor, sql } from '@/platform/db';
import { isUuid } from '@/platform/ids';
import { logger } from '@/platform/logger';

// Audit of sign-in and sign-out (ADR 0007), as a plugin of the authentication library.
//
// Where the library lets us, entries commit with the change: second factor on/off, backup codes,
// passkeys and password changes, and every deleted session (auth.session_ended) are logged by
// database triggers (db/migrations/20261212120000_access.sql, 20261212170000_account_audit.sql).
// The library writes sessions with single statements outside any transaction and gives hooks only
// its model adapter, never a connection or transaction, so this plugin adds what a trigger cannot
// see (method, reason, request id):
//
// - auth.signed_in is written right after the session exists, before the response leaves. If the
//   entry cannot be written, the session is deleted, its cookie expired and the request fails:
//   nobody is signed in without a log entry. A crash between the two statements can still leave a
//   session without an entry (it expires with the session lifetime).
// - auth.sign_in_failed is best effort: if it cannot be written the failure is logged and the
//   original error is returned.
// - auth.signed_out adds the reason (sign-out or revocation) and request id after the session row
//   and its auth.session_ended entry have committed together. Best effort: a failure is logged.

/** Paths that end in a new session when they succeed without an existing one, and the method. */
const SIGN_IN_METHODS: Readonly<Record<string, string>> = {
  '/sign-in/email': 'password',
  '/two-factor/verify-totp': 'totp',
  '/two-factor/verify-backup-code': 'backup_code',
  '/passkey/verify-authentication': 'passkey',
};

/** Paths whose session deletions are a person ending sessions, and the reason recorded. */
const SESSION_END_REASONS: Readonly<Record<string, string>> = {
  '/sign-out': 'signed_out',
  '/revoke-session': 'revoked',
  '/revoke-sessions': 'revoked',
  '/revoke-other-sessions': 'revoked',
};

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

export interface AuthAuditDeps {
  /** Runs as the authentication role (it may call audit.append and read users). */
  authDb: Executor;
}

export function requestIdFrom(headers: Headers | undefined | null): string | null {
  const v = headers?.get('x-request-id') ?? null;
  return v !== null && REQUEST_ID.test(v) ? v : null;
}

/** The holding (root company): account events go on its chain. Cached once found. */
export function holdingIdLoader(authDb: Executor): () => Promise<string> {
  let cached: string | null = null;
  return async () => {
    if (cached) return cached;
    const r = await sql<{ id: string | null }>`select tema.holding_id() as id`.execute(authDb);
    const id = r.rows[0]?.id ?? null;
    if (!id) throw new Error('no holding company: account events cannot be logged');
    cached = id;
    return id;
  };
}

/** Plugin that writes auth.signed_in and auth.sign_in_failed. Place it after two-factor and passkey. */
export function authAuditPlugin(deps: AuthAuditDeps): BetterAuthPlugin {
  const holdingId = holdingIdLoader(deps.authDb);
  return {
    id: 'tema-auth-audit',
    hooks: {
      after: [
        {
          matcher: (ctx) => typeof ctx.path === 'string' && Object.hasOwn(SIGN_IN_METHODS, ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            const method = SIGN_IN_METHODS[ctx.path] ?? 'unknown';
            // A request that carried a session (setting up the second factor) is not a sign-in.
            if (ctx.context.session) return;
            const returned: unknown = ctx.context.returned;
            const requestId = requestIdFrom(ctx.headers);
            const created = ctx.context.newSession;

            if (created && !isAPIError(returned)) {
              const userId = created.user.id;
              try {
                await appendAudit(deps.authDb, {
                  companyId: await holdingId(),
                  action: 'auth.signed_in',
                  actor: { id: userId, role: null },
                  subject: { type: 'user', id: userId },
                  after: { method, session_id: created.session.id },
                  requestId,
                });
              } catch (error) {
                logger.error(
                  { err: errorSummary(error), path: ctx.path },
                  'sign-in could not be logged; refusing it',
                );
                await ctx.context.internalAdapter.deleteSession(created.session.token).catch(() => undefined);
                ctx.context.setNewSession(null);
                deleteSessionCookie(ctx);
                throw new APIError('INTERNAL_SERVER_ERROR', {
                  message: 'The sign-in could not be recorded.',
                  code: 'AUDIT_UNAVAILABLE',
                });
              }
              return;
            }

            if (isAPIError(returned)) {
              const raw = (returned.body as { code?: unknown } | undefined)?.code;
              const reason =
                typeof raw === 'string' && ERROR_CODE.test(raw) ? raw : `HTTP_${returned.statusCode}`;
              try {
                const userId = await failedSignInSubject(ctx, deps.authDb);
                await appendAudit(deps.authDb, {
                  companyId: await holdingId(),
                  action: 'auth.sign_in_failed',
                  actor: { id: null, role: null },
                  subject: { type: 'user', id: userId },
                  after: { method, reason },
                  requestId,
                });
              } catch (error) {
                logger.error(
                  { err: errorSummary(error), path: ctx.path },
                  'failed sign-in could not be logged',
                );
              }
            }
          }),
        },
      ],
    },
  };
}

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/** Best effort: whose sign-in failed, if the request names an existing account. */
async function failedSignInSubject(ctx: HookContext, authDb: Executor): Promise<string | null> {
  if (ctx.path === '/sign-in/email') {
    const email = (ctx.body as { email?: unknown } | undefined)?.email;
    if (typeof email !== 'string' || email.length > 320) return null;
    const r = await sql<{
      id: string;
    }>`select id from tema.users where email = ${email.trim().toLowerCase()}`.execute(authDb);
    return r.rows[0]?.id ?? null;
  }
  if (ctx.path === '/two-factor/verify-totp' || ctx.path === '/two-factor/verify-backup-code') {
    const cookie = ctx.context.createAuthCookie('two_factor');
    const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
    if (!identifier) return null;
    const v = await ctx.context.internalAdapter.findVerificationValue(identifier);
    return v && isUuid(v.value) ? v.value : null;
  }
  return null;
}

/** Writes auth.signed_out for a deleted session when a person ended it. Never throws. */
export function sessionEndAuditor(deps: AuthAuditDeps) {
  const holdingId = holdingIdLoader(deps.authDb);
  return async (
    session: { id: string; userId: string },
    context: { path?: string; headers?: Headers } | null,
  ): Promise<void> => {
    const path = context?.path;
    if (!path || !Object.hasOwn(SESSION_END_REASONS, path)) return;
    try {
      await appendAudit(deps.authDb, {
        companyId: await holdingId(),
        action: 'auth.signed_out',
        actor: { id: session.userId, role: null },
        subject: { type: 'user', id: session.userId },
        after: { reason: SESSION_END_REASONS[path] ?? 'revoked', session_id: session.id },
        requestId: requestIdFrom(context?.headers),
      });
    } catch (error) {
      logger.error({ err: errorSummary(error), path }, 'sign-out could not be logged');
    }
  };
}

/** Name and message of an error, without stacks or attached request data. */
export function errorSummary(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: 'unknown', message: String(error) };
}
