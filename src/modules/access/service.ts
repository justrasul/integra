import { registerUserPreferencesSource, type UserPreferences } from '@/modules/i18n';
import { type Db, db, withActor } from '@/platform/db';
import {
  getSessionActor,
  loadActor,
  requireActor,
  requireSignedIn,
  requireStaffWith2FA,
  type SessionDeps,
} from './actor';
import { type AuthRuntime, clientAddressFrom, getAuthRuntime } from './auth';
import {
  checkAccessCode,
  type RedeemAccessCodeInput,
  type RedeemAccessCodeResult,
  redeemAccessCode,
} from './redeem';
import type { Actor } from './types';

// The application's authentication port (DEPENDENCIES §7 condition 4): route handlers, server
// actions and pages use this, never the authentication library directly.

export interface AuthService {
  /** Serves the library's HTTP endpoints under /api/auth (only the allow-listed ones answer). */
  handle(request: Request): Promise<Response>;
  /** The signed-in actor, or null. */
  getSessionActor(headers: Headers): Promise<Actor | null>;
  /** Signed in; a staff member without a second factor passes (second-factor setup only). */
  requireSignedIn(headers: Headers): Promise<Actor>;
  /** Signed in, and staff have a second factor. */
  requireActor(headers: Headers): Promise<Actor>;
  /** Staff with a second factor. */
  requireStaffWith2FA(headers: Headers): Promise<Actor>;
  /** Actor for a known user id (jobs acting on behalf of a person). */
  loadActor(userId: string, requestId?: string): Promise<Actor | null>;
  /** The signed-in person's language and time zone, for i18n. */
  getPreferences(headers: Headers): Promise<UserPreferences | null>;
  /** The client address for redemption's rate limit, resolved as the library's own limiter does. */
  clientAddress(headers: Headers): string | null;
  /** First step of the join form: is the code usable? Throws DomainError if not. */
  checkAccessCode(input: {
    code: string;
    clientAddress: string | null;
    requestId?: string | null;
  }): Promise<'valid'>;
  /** Join with an access code: creates the account, makes it an author, signs it in. */
  redeemAccessCode(input: RedeemAccessCodeInput): Promise<RedeemAccessCodeResult>;
  /** Ends the session of the request; returns the Set-Cookie headers that clear it. */
  signOut(headers: Headers): Promise<Headers>;
}

export function createAuthService(runtime: AuthRuntime, appDb: Db): AuthService {
  const deps: SessionDeps = { auth: runtime.auth, db: appDb };
  return {
    handle: (request) => runtime.auth.handler(request),
    getSessionActor: (headers) => getSessionActor(headers, deps),
    requireSignedIn: (headers) => requireSignedIn(headers, deps),
    requireActor: (headers) => requireActor(headers, deps),
    requireStaffWith2FA: (headers) => requireStaffWith2FA(headers, deps),
    loadActor: (userId, requestId) => loadActor(appDb, userId, requestId),
    async getPreferences(headers) {
      // Read-only: no session refresh (Server Components cannot set cookies).
      const session = await runtime.auth.api.getSession({ headers, query: { disableRefresh: true } });
      if (!session) return null;
      const userId = session.user.id;
      const row = await withActor(appDb, { userId }, (tx) =>
        tx
          .selectFrom('tema.users')
          .select(['locale', 'time_zone'])
          .where('id', '=', userId)
          .executeTakeFirst(),
      );
      return row ? { locale: row.locale, timeZone: row.time_zone } : null;
    },
    clientAddress: (headers) => clientAddressFrom(runtime.auth, headers),
    checkAccessCode: (input) => checkAccessCode({ appDb, rateLimit: runtime.rateLimit }, input),
    redeemAccessCode: (input) =>
      redeemAccessCode(
        { auth: runtime.auth, authDb: runtime.authDb, appDb, rateLimit: runtime.rateLimit },
        input,
      ),
    async signOut(headers) {
      const r = await runtime.auth.api.signOut({ headers, returnHeaders: true });
      return r.headers;
    },
  };
}

let service: AuthService | undefined;

/** The process-wide service, from the environment. */
export function getAuthService(): AuthService {
  service ??= createAuthService(getAuthRuntime(), db());
  return service;
}

/**
 * Tells the i18n module how to find the signed-in person's language and time zone. Call once at
 * start-up of the web server (Next.js instrumentation `register`). The service is resolved on first
 * use, so registering does not touch the environment or the database.
 */
export function registerSessionPreferences(service: () => AuthService = getAuthService): void {
  registerUserPreferencesSource(async () => {
    const { headers } = await import('next/headers');
    return service().getPreferences(new Headers(await headers()));
  });
}
