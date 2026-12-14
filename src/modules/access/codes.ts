import { appendAudit } from '@/modules/audit';
import { getEffectiveSettings } from '@/modules/config';
import { isSupportedLocale } from '@/modules/i18n';
import { type Db, sql, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import { accessCodeHint, generateAccessCode, hashAccessCode, normalizeAccessCode } from './code-format';
import { actingRole, authorize, authorizeInAnyCompany, companyScope, maxLevelFor } from './policy';
import { ACCESS_LIMITS } from './settings';
import type { Actor } from './types';

// Issue, list and revoke access codes (ADR 0010). Every change is authorised by the policy module,
// checked again by row-level security, and logged in the same transaction.
//
// Validity comes from the effective settings of the code's company (settings.accessCodes.validForDays,
// draft until approved). settings.accessCodes.singleUse is read as "single-use by default" (ADR 0010
// §1); multi-use codes for events and partner organisations stay available on request (§4).

const DAY_MS = 24 * 60 * 60 * 1000;

export type AccessCodeKind = 'single' | 'multi';
export type AccessCodeUserKind = 'external' | 'employee';
export type AccessCodeStatus = 'active' | 'used' | 'expired' | 'revoked' | 'locked';

export interface IssueAccessCodeInput {
  companyId: string;
  /** Who the code is for, as a role ("fuel supplier"), never a person's name. */
  label: string;
  kind?: AccessCodeKind;
  /** Accounts the code may create: 1 for single-use; required for multi-use. */
  maxUses?: number;
  /** Default: now + validForDays. */
  expiresAt?: Date;
  /** Default: the effective setting accessCodes.validForDays of the company. */
  validForDays?: number;
  userKind?: AccessCodeUserKind;
  /** Confidentiality ceiling of the author's membership, 1–3, at most the issuer's own level. */
  maxConfidentiality?: number;
  /** Language preset for the author. */
  locale?: string | null;
}

export interface IssuedAccessCode {
  id: string;
  /** The plain code, TEMA-XXXX-XXXX. Returned only here; only its hash is stored. */
  code: string;
  hint: string;
  companyId: string;
  expiresAt: Date;
}

export interface AccessCodeSummary {
  id: string;
  companyId: string;
  hint: string;
  label: string;
  kind: AccessCodeKind;
  maxUses: number;
  useCount: number;
  userKind: AccessCodeUserKind;
  maxConfidentiality: number;
  locale: string | null;
  issuedBy: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lockedUntil: Date | null;
  createdAt: Date;
  status: AccessCodeStatus;
}

export interface ListAccessCodesOptions {
  companyId?: string;
  limit?: number;
  now?: Date;
}

function validationError(
  field: string,
  code: string,
  values: Record<string, string | number> = {},
): DomainError {
  return new DomainError(code, { field, ...values });
}

function normaliseIssueInput(input: IssueAccessCodeInput, now: Date) {
  if (!isUuid(input.companyId)) throw validationError('companyId', 'errors.field.invalid_format');
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (label.length === 0) throw validationError('label', 'errors.field.required');
  if (label.length > ACCESS_LIMITS.codeLabelMaxLength) {
    throw validationError('label', 'errors.field.too_long', { max: ACCESS_LIMITS.codeLabelMaxLength });
  }
  const kind: AccessCodeKind = input.kind ?? 'single';
  if (kind !== 'single' && kind !== 'multi') throw validationError('kind', 'errors.field.invalid_format');
  let maxUses = 1;
  if (kind === 'multi') {
    if (input.maxUses === undefined) throw validationError('maxUses', 'errors.field.required');
    if (!Number.isInteger(input.maxUses) || input.maxUses < 1 || input.maxUses > ACCESS_LIMITS.codeMaxUses) {
      throw validationError('maxUses', 'errors.field.out_of_range');
    }
    maxUses = input.maxUses;
  } else if (input.maxUses !== undefined && input.maxUses !== 1) {
    throw validationError('maxUses', 'errors.field.out_of_range');
  }
  // null: from the company's effective settings, read in the issuing transaction.
  let expiresAt: Date | null = null;
  if (input.expiresAt !== undefined) {
    expiresAt = input.expiresAt;
    if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime()) || expiresAt <= now) {
      throw validationError('expiresAt', 'errors.field.out_of_range');
    }
  } else if (input.validForDays !== undefined) {
    const days = input.validForDays;
    if (!Number.isInteger(days) || days < 1 || days > ACCESS_LIMITS.codeMaxValidForDays) {
      throw validationError('validForDays', 'errors.field.out_of_range');
    }
    expiresAt = new Date(now.getTime() + days * DAY_MS);
  }
  const userKind: AccessCodeUserKind = input.userKind ?? 'external';
  if (userKind !== 'external' && userKind !== 'employee') {
    throw validationError('userKind', 'errors.field.invalid_format');
  }
  const maxConfidentiality = input.maxConfidentiality ?? 1;
  if (!Number.isInteger(maxConfidentiality) || maxConfidentiality < 1 || maxConfidentiality > 3) {
    throw validationError('maxConfidentiality', 'errors.field.out_of_range');
  }
  const locale = input.locale ?? null;
  if (locale !== null && !isSupportedLocale(locale))
    throw validationError('locale', 'errors.field.invalid_format');
  return {
    companyId: input.companyId,
    label,
    kind,
    maxUses,
    expiresAt,
    userKind,
    maxConfidentiality,
    locale,
  };
}

/**
 * Issues a code for a company. Protocol office and curators of the company may issue, up to their
 * own confidentiality level. The plain code is in the result and nowhere else.
 */
export async function issueAccessCode(
  db: Db,
  actor: Actor,
  input: IssueAccessCodeInput,
  opts: { now?: Date } = {},
): Promise<IssuedAccessCode> {
  const now = opts.now ?? new Date();
  const v = normaliseIssueInput(input, now);
  authorize(actor, 'access_code.issue', { companyId: v.companyId });
  if (v.maxConfidentiality > maxLevelFor(actor, 'access_code.issue', v.companyId)) {
    throw validationError('maxConfidentiality', 'errors.access.level_too_high');
  }
  const role = actingRole(actor, 'access_code.issue', { companyId: v.companyId });

  const code = generateAccessCode();
  const symbols = normalizeAccessCode(code);
  if (!symbols) throw new Error('generated access code does not parse');
  const hint = accessCodeHint(symbols);

  return withActor(
    db,
    { userId: actor.userId, ...(actor.requestId ? { requestId: actor.requestId } : {}) },
    async (tx) => {
      let expiresAt = v.expiresAt;
      if (expiresAt === null) {
        const settings = await getEffectiveSettings(tx, { companyId: v.companyId });
        expiresAt = new Date(now.getTime() + settings.content.accessCodes.validForDays * DAY_MS);
      }
      const row = await tx
        .insertInto('tema.access_codes')
        .values({
          company_id: v.companyId,
          code_hash: hashAccessCode(symbols),
          code_hint: hint,
          label: v.label,
          kind: v.kind,
          max_uses: v.maxUses,
          user_kind: v.userKind,
          max_confidentiality: v.maxConfidentiality,
          locale: v.locale,
          issued_by: actor.userId,
          expires_at: expiresAt,
          revoked_at: null,
          revoked_by: null,
          locked_until: null,
        })
        .returning(['id', 'expires_at'])
        .executeTakeFirstOrThrow();
      await appendAudit(tx, {
        companyId: v.companyId,
        action: 'access_code.issued',
        actor: { id: actor.userId, role: role?.role ?? null },
        subject: { type: 'access_code', id: row.id },
        after: {
          kind: v.kind,
          max_uses: v.maxUses,
          user_kind: v.userKind,
          max_confidentiality: v.maxConfidentiality,
          locale: v.locale,
          expires_at: row.expires_at.toISOString(),
        },
        requestId: actor.requestId ?? null,
      });
      return { id: row.id, code, hint, companyId: v.companyId, expiresAt: row.expires_at };
    },
  );
}

function statusOf(
  r: {
    revoked_at: Date | null;
    expires_at: Date;
    use_count: number;
    max_uses: number;
    locked_until: Date | null;
  },
  now: Date,
): AccessCodeStatus {
  if (r.revoked_at) return 'revoked';
  if (r.use_count >= r.max_uses) return 'used';
  if (r.expires_at <= now) return 'expired';
  if (r.locked_until && r.locked_until > now) return 'locked';
  return 'active';
}

/**
 * Codes the actor may see, newest first: all codes of companies where they are protocol office or
 * auditor, and their own codes where they are a curator.
 */
export async function listAccessCodes(
  db: Db,
  actor: Actor,
  opts: ListAccessCodesOptions = {},
): Promise<AccessCodeSummary[]> {
  if (opts.companyId !== undefined) {
    if (!isUuid(opts.companyId)) throw validationError('companyId', 'errors.field.invalid_format');
    // The weakest form of the right in that company: listing at least one's own codes of it. A
    // curator (owner-only) passes it; whose codes are shown is decided by the filter below.
    authorize(actor, 'access_code.list', { companyId: opts.companyId, ownerId: actor.userId });
  } else {
    authorizeInAnyCompany(actor, 'access_code.list');
  }
  const scopeIds = companyScope(actor, 'access_code.list');
  const only = (ids: string[]) => (opts.companyId ? ids.filter((id) => id === opts.companyId) : ids);
  const all = only(scopeIds.all);
  const ownOnly = only(scopeIds.ownOnly);
  if (all.length === 0 && ownOnly.length === 0) return [];
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 50)), ACCESS_LIMITS.listMaxLimit);
  const now = opts.now ?? new Date();

  const rows = await withActor(db, { userId: actor.userId }, (tx) =>
    tx
      .selectFrom('tema.access_codes')
      .select([
        'id',
        'company_id',
        'code_hint',
        'label',
        'kind',
        'max_uses',
        'use_count',
        'user_kind',
        'max_confidentiality',
        'locale',
        'issued_by',
        'expires_at',
        'revoked_at',
        'locked_until',
        'created_at',
      ])
      .where((eb) => {
        const parts = [];
        if (all.length > 0) parts.push(eb('company_id', 'in', all));
        if (ownOnly.length > 0) {
          parts.push(eb.and([eb('company_id', 'in', ownOnly), eb('issued_by', '=', actor.userId)]));
        }
        return eb.or(parts);
      })
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(limit)
      .execute(),
  );
  return rows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    hint: r.code_hint,
    label: r.label,
    kind: r.kind,
    maxUses: r.max_uses,
    useCount: r.use_count,
    userKind: r.user_kind,
    maxConfidentiality: r.max_confidentiality,
    locale: r.locale,
    issuedBy: r.issued_by,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    lockedUntil: r.locked_until,
    createdAt: r.created_at,
    status: statusOf(r, now),
  }));
}

/** Revokes a code. Protocol office of the company, or the curator who issued it. Final. */
export async function revokeAccessCode(db: Db, actor: Actor, accessCodeId: string): Promise<void> {
  if (!isUuid(accessCodeId)) throw new DomainError('errors.not_found');
  await withActor(db, { userId: actor.userId }, async (tx) => {
    const code = await tx
      .selectFrom('tema.access_codes')
      .select(['id', 'company_id', 'issued_by', 'revoked_at'])
      .where('id', '=', accessCodeId)
      .forUpdate()
      .executeTakeFirst();
    if (!code) throw new DomainError('errors.not_found');
    const resource = { companyId: code.company_id, ownerId: code.issued_by };
    authorize(actor, 'access_code.revoke', resource);
    if (code.revoked_at) throw new ConflictError('errors.access.code_already_revoked');
    const role = actingRole(actor, 'access_code.revoke', resource);
    const updated = await tx
      .updateTable('tema.access_codes')
      .set({ revoked_at: sql<Date>`now()`, revoked_by: actor.userId })
      .where('id', '=', code.id)
      .where('revoked_at', 'is', null)
      .returning(['revoked_at'])
      .executeTakeFirst();
    if (!updated?.revoked_at) throw new ConflictError('errors.access.code_already_revoked');
    await appendAudit(tx, {
      companyId: code.company_id,
      action: 'access_code.revoked',
      actor: { id: actor.userId, role: role?.role ?? null },
      subject: { type: 'access_code', id: code.id },
      before: { revoked_at: null },
      after: { revoked_at: updated.revoked_at.toISOString() },
      requestId: actor.requestId ?? null,
    });
  });
}
