import { isAPIError } from 'better-auth/api';
import { z } from 'zod';
import { isSupportedLocale } from '@/modules/i18n';
import { type Db, type Executor, sql } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { logger } from '@/platform/logger';
import type { Auth } from './auth';
import { errorSummary } from './auth-audit';
import { accessCodeHint, hashAccessCode, normalizeAccessCode } from './code-format';
import type { RateLimitStore } from './rate-limit';
import { ACCESS_DEFAULTS, ACCESS_LIMITS } from './settings';

// Joining by access code (ADR 0010), without being signed in:
//
//   1. per-address rate limit;
//   2. tema.check_access_code: status only, counts failed attempts (each one logged as
//      access_code.attempt_failed) and locks a code under attack (access_code.locked);
//   3. the authentication library creates the account (users + credential account, one transaction
//      of its own, as the tema_auth role);
//   4. tema.consume_access_code, one transaction as the application role: re-checks the code under
//      a row lock, raises its use count, records the redemption, makes the account an author of the
//      code's company with the issuer as sponsor, records both consents and logs every step;
//   5. sign-in (auth.signed_in is logged by the authentication plugin).
//
// Steps 3 and 4 run as different database roles, so they cannot share a transaction. If step 4
// fails, the account from step 3 is deleted again (compensation, below); the delete only matches an
// account that never joined (no sponsor), and memberships, consents and redemptions reference users
// without cascade, so a joined account can never be removed this way.

/**
 * The person's explicit choices on the join form. `aiProcessing` is null when they chose neither
 * "with AI" nor "without AI": a consent is recorded only for an explicit act (research 03, proof of
 * consent), so that is refused (errors.access.ai_choice_required), never read as a yes.
 */
export type ConsentChoices = { personalData: boolean; aiProcessing: boolean | null };

export interface RedeemAccessCodeInput {
  code: string;
  displayName: string;
  email: string;
  password: string;
  consents: ConsentChoices;
  /** UI language chosen on the join screen; default: the code's language, else English. */
  locale?: string | null;
  /** Client address for the rate limit; null when unknown (all unknown clients share one bucket). */
  clientAddress: string | null;
  /** Request headers (user agent and address are stored with the new session). */
  headers?: Headers;
  requestId?: string | null;
}

export interface RedeemAccessCodeResult {
  userId: string;
  companyId: string;
  membershipId: string;
  accessCodeId: string;
  /** Set-Cookie headers of the new session, for the response. */
  headers: Headers;
}

export interface RedeemDeps {
  auth: Auth;
  /** tema_auth role. */
  authDb: Executor;
  /** tema_app role, no actor. */
  appDb: Db;
  rateLimit: RateLimitStore;
}

const STATUS_ERRORS: Record<string, string> = {
  invalid: 'errors.access.code_invalid',
  expired: 'errors.access.code_expired',
  revoked: 'errors.access.code_revoked',
  exhausted: 'errors.access.code_used',
  locked: 'errors.access.code_locked',
};

const SQLSTATE_ERRORS: Record<string, string> = {
  TA001: 'errors.access.code_invalid',
  TA002: 'errors.access.code_expired',
  TA003: 'errors.access.code_revoked',
  TA004: 'errors.access.code_used',
  TA005: 'errors.access.code_locked',
  TA006: 'errors.access.email_unavailable',
  TA007: 'errors.access.consent_required',
  // tema.consents_guard: the build's consent version is not the one the database has as current.
  TC001: 'errors.consent.version_outdated',
};

const email = z.email().max(320);

function fieldError(field: string, code: string, values: Record<string, string | number> = {}): DomainError {
  return new DomainError(code, { field, ...values });
}

/** One problem of the account step, on the form control it belongs to. */
export interface JoinFieldIssue {
  path: string;
  code: string;
  values: Record<string, string | number>;
}

/**
 * Several problems of the account step at once (errors.validation), one issue per field, so the person
 * fixes them in one go. A single problem stays a DomainError with `values.field`. Only checks of the
 * input itself are reported this way: whether a code or an e-mail exists is checked afterwards and
 * never reported here.
 */
export class JoinValidationError extends DomainError {
  constructor(public readonly issues: JoinFieldIssue[]) {
    super('errors.validation');
    this.name = 'JoinValidationError';
  }
}

function validate(input: RedeemAccessCodeInput) {
  const issues: JoinFieldIssue[] = [];
  const problem = (path: string, code: string, values: Record<string, string | number> = {}) => {
    issues.push({ path, code, values });
  };
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (displayName.length === 0) problem('displayName', 'errors.field.required');
  else if (displayName.length > ACCESS_LIMITS.displayNameMaxLength) {
    problem('displayName', 'errors.field.too_long', { max: ACCESS_LIMITS.displayNameMaxLength });
  }
  const address = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (address.length === 0) problem('email', 'errors.field.required');
  else if (!email.safeParse(address).success) problem('email', 'errors.field.invalid_email');
  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < ACCESS_DEFAULTS.passwordMinLength) {
    problem('password', 'errors.access.password_too_short', { min: ACCESS_DEFAULTS.passwordMinLength });
  } else if (password.length > ACCESS_DEFAULTS.passwordMaxLength) {
    problem('password', 'errors.field.too_long', { max: ACCESS_DEFAULTS.passwordMaxLength });
  }
  if (input.consents?.personalData !== true) problem('consents', 'errors.access.consent_required');
  if (typeof input.consents?.aiProcessing !== 'boolean') {
    problem('aiProcessing', 'errors.access.ai_choice_required');
  }
  const locale = input.locale ?? null;
  if (locale !== null && !isSupportedLocale(locale)) problem('locale', 'errors.field.invalid_format');
  const requestId = input.requestId ?? null;
  if (requestId !== null && !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId)) {
    problem('requestId', 'errors.field.invalid_format');
  }
  const [first] = issues;
  if (first && issues.length === 1) throw fieldError(first.path, first.code, first.values);
  if (issues.length > 1) throw new JoinValidationError(issues);
  return {
    displayName,
    email: address,
    password,
    locale,
    requestId,
    aiProcessing: input.consents.aiProcessing === true,
  };
}

/** Checks a code's status without redeeming it (the join form's first step). Counts failures. */
export async function checkAccessCode(
  deps: Pick<RedeemDeps, 'appDb' | 'rateLimit'>,
  input: { code: string; clientAddress: string | null; requestId?: string | null },
): Promise<'valid'> {
  await enforceRateLimit(deps.rateLimit, input.clientAddress);
  const symbols = normalizeAccessCode(input.code);
  if (!symbols) throw fieldError('code', 'errors.access.code_invalid');
  const status = await checkStatus(deps.appDb, symbols, input.requestId ?? null);
  if (status !== 'valid') throw fieldError('code', STATUS_ERRORS[status] ?? 'errors.access.code_invalid');
  return 'valid';
}

async function enforceRateLimit(store: RateLimitStore, clientAddress: string | null): Promise<void> {
  const rule = ACCESS_DEFAULTS.redeemRateLimit;
  const decision = await store.consume(`redeem|${clientAddress ?? 'unknown'}`, {
    window: rule.windowSeconds,
    max: rule.max,
  });
  if (!decision.allowed) throw new DomainError('errors.rate_limited');
}

async function checkStatus(appDb: Db, symbols: string, requestId: string | null): Promise<string> {
  const r = await sql<{ status: string }>`
    select tema.check_access_code(${hashAccessCode(symbols)}, ${accessCodeHint(symbols)},
      ${ACCESS_DEFAULTS.codeMaxFailedAttempts}::integer, ${ACCESS_DEFAULTS.codeLockSeconds}::integer,
      ${requestId}) as status`.execute(appDb);
  return r.rows[0]?.status ?? 'invalid';
}

/**
 * Creates an author account from an access code and signs it in. Throws DomainError with a key in
 * the errors catalog (and `field`) for anything the person can fix.
 */
export async function redeemAccessCode(
  deps: RedeemDeps,
  input: RedeemAccessCodeInput,
): Promise<RedeemAccessCodeResult> {
  const v = validate(input);
  await enforceRateLimit(deps.rateLimit, input.clientAddress);
  const symbols = normalizeAccessCode(input.code);
  if (!symbols) throw fieldError('code', 'errors.access.code_invalid');
  const status = await checkStatus(deps.appDb, symbols, v.requestId);
  if (status !== 'valid') throw fieldError('code', STATUS_ERRORS[status] ?? 'errors.access.code_invalid');

  const taken = await sql<{ n: number }>`select 1 as n from tema.users where email = ${v.email}`.execute(
    deps.authDb,
  );
  if (taken.rows.length > 0) throw fieldError('email', 'errors.access.email_unavailable');

  let userId: string;
  try {
    const created = await deps.auth.api.signUpEmail({
      body: { name: v.displayName, email: v.email, password: v.password },
      ...(input.headers ? { headers: input.headers } : {}),
    });
    userId = created.user.id;
  } catch (error) {
    if (isAPIError(error)) {
      const code = (error.body as { code?: unknown } | undefined)?.code;
      if (code === 'USER_ALREADY_EXISTS' || code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL') {
        throw fieldError('email', 'errors.access.email_unavailable');
      }
      if (code === 'PASSWORD_TOO_SHORT') {
        throw fieldError('password', 'errors.access.password_too_short', {
          min: ACCESS_DEFAULTS.passwordMinLength,
        });
      }
      if (code === 'PASSWORD_TOO_LONG') {
        throw fieldError('password', 'errors.field.too_long', { max: ACCESS_DEFAULTS.passwordMaxLength });
      }
      if (code === 'INVALID_EMAIL') throw fieldError('email', 'errors.field.invalid_email');
    }
    throw error;
  }

  // With autoSignIn off, the library answers a taken e-mail with a made-up user instead of an
  // error (anti-enumeration). Make sure the account really is the one just created.
  const own = await sql<{ id: string }>`
    select id from tema.users where id = ${userId} and email = ${v.email} and sponsor_id is null`.execute(
    deps.authDb,
  );
  if (own.rows.length === 0) throw fieldError('email', 'errors.access.email_unavailable');

  let joined: { membership_id: string; company_id: string; access_code_id: string };
  try {
    const r = await sql<{ membership_id: string; company_id: string; access_code_id: string }>`
      select membership_id, company_id, access_code_id
        from tema.consume_access_code(
          ${hashAccessCode(symbols)}, ${userId}::uuid,
          ${JSON.stringify({ personal_data: true, ai_processing: v.aiProcessing })}::jsonb,
          ${ACCESS_DEFAULTS.consentTextVersion}, ${v.locale}, 'web',
          ${ACCESS_LIMITS.newAccountMaxAgeSeconds}::integer, ${v.requestId})`.execute(deps.appDb);
    const row = r.rows[0];
    if (!row) throw new Error('consume_access_code returned no row');
    joined = row;
  } catch (error) {
    await deleteUnjoinedAccount(deps.authDb, userId);
    const sqlState = (error as { code?: unknown }).code;
    const key = typeof sqlState === 'string' ? SQLSTATE_ERRORS[sqlState] : undefined;
    if (key) throw fieldError(key === 'errors.access.email_unavailable' ? 'email' : 'code', key);
    throw error;
  }

  const signedIn = await deps.auth.api.signInEmail({
    body: { email: v.email, password: v.password },
    ...(input.headers ? { headers: input.headers } : {}),
    returnHeaders: true,
  });

  return {
    userId,
    companyId: joined.company_id,
    membershipId: joined.membership_id,
    accessCodeId: joined.access_code_id,
    headers: signedIn.headers,
  };
}

/**
 * Compensation for a failed redemption: removes the account the library just created (its
 * credential account and any sessions cascade). Matches only an account without a sponsor; a
 * joined account also has memberships that block the delete.
 */
async function deleteUnjoinedAccount(authDb: Executor, userId: string): Promise<void> {
  try {
    // As the authentication role, the only role that creates and removes accounts. The user row goes
    // with its auth_accounts row (the credential) and any auth_sessions rows: ON DELETE CASCADE.
    const r = await sql`delete from tema.users where id = ${userId}::uuid and sponsor_id is null`.execute(
      authDb,
    );
    if (Number(r.numAffectedRows ?? 0) !== 1) {
      logger.error({ userId }, 'the account of a failed redemption was not removed (already joined or gone)');
    }
  } catch (error) {
    logger.error({ err: errorSummary(error), userId }, 'could not remove the account of a failed redemption');
  }
}
