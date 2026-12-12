import { createHash } from 'node:crypto';
import { z } from 'zod';
import { authorize } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { appendAudit, canonicalize } from '@/modules/audit';
import { registerDefaultLocaleSource } from '@/modules/i18n';
import { db as appDb, type Db, type Executor, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { actingRole, actorContext, assertId, holdingId, isUniqueViolation } from './context';
import { DRAFT_SETTINGS_V1, type Settings, settingsSchema } from './settings-schema';
import { parseInput } from './validation';

// Versioned settings (DATA_MODEL "ConfigVersion"): every change is a new insert-only version that takes
// effect only after a second person approves it. The database refuses self-approval as well.

/** Longest note on a proposal: a storage limit, not a business rule. */
export const NOTE_MAX_LENGTH = 2000;

const noteInput = z.string().trim().min(1).max(NOTE_MAX_LENGTH);

export interface EffectiveSettings {
  /** The config_versions row in force; null when nothing is stored yet and the built-in draft applies. */
  versionId: string | null;
  /** Version number within its scope; 0 for the built-in draft. */
  version: number;
  /** Company the version was made for; null = holding-wide. */
  companyId: string | null;
  /** `draft` until a version has been approved: every value is still "draft — to be approved". */
  status: 'approved' | 'draft';
  content: Settings;
}

export interface SettingsVersion {
  id: string;
  version: number;
  companyId: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
  status: 'approved' | 'pending';
  approvedBy: string | null;
  approvedAt: Date | null;
  /** As stored; parse with settingsSchema before use (older versions may predate the current shape). */
  content: Record<string, unknown>;
}

interface VersionRow {
  id: string;
  version: number;
  company_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: Date;
  content: Record<string, unknown>;
  approved_by: string | null;
  approved_at: Date | null;
}

function toVersion(r: VersionRow): SettingsVersion {
  return {
    id: r.id,
    version: r.version,
    companyId: r.company_id,
    note: r.note,
    createdBy: r.created_by,
    createdAt: r.created_at,
    status: r.approved_by === null ? 'pending' : 'approved',
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    content: r.content,
  };
}

async function loadVersion(tx: Tx, versionId: string): Promise<VersionRow | undefined> {
  const r = await sql<VersionRow>`
    select v.id, v.version, v.company_id, v.note, v.created_by, v.created_at, v.content,
           a.approved_by, a.approved_at
      from tema.config_versions v
      left join tema.config_approvals a on a.config_version_id = v.id
     where v.id = ${versionId} and v.kind = 'settings'`.execute(tx);
  return r.rows[0];
}

/**
 * The settings in force for a company (or the holding): the nearest approved company version on the
 * way up to the holding, else the latest approved holding-wide version, else the draft shipped with
 * the release. Works without an actor (jobs); inside an actor's transaction the company must be in scope.
 */
export async function getEffectiveSettings(
  db: Executor,
  opts: { companyId?: string } = {},
): Promise<EffectiveSettings> {
  if (opts.companyId !== undefined) assertId(opts.companyId);
  const r = await sql<{
    config_version_id: string;
    version: number;
    company_id: string | null;
    content: unknown;
    approved: boolean;
  }>`select * from tema.effective_settings(${opts.companyId ?? null}::uuid)`
    .execute(db)
    .catch((error: unknown) => {
      const code = (error as { code?: unknown }).code;
      if (code === '22023') throw new DomainError('errors.not_found');
      if (code === '42501') throw new DomainError('errors.forbidden');
      throw error;
    });
  const row = r.rows[0];
  if (!row) {
    return {
      versionId: null,
      version: 0,
      companyId: null,
      status: 'draft',
      content: structuredClone(DRAFT_SETTINGS_V1),
    };
  }
  return {
    versionId: row.config_version_id,
    version: row.version,
    companyId: row.company_id,
    status: row.approved ? 'approved' : 'draft',
    content: settingsSchema.parse(row.content),
  };
}

/**
 * Stores `content` as the next version for the holding (or one company and its subsidiaries) and logs
 * `config.proposed`. The note is kept with the version, never copied into the audit log.
 */
export async function proposeSettings(
  db: Db,
  actor: Actor,
  content: unknown,
  note: string,
  opts: { companyId?: string } = {},
): Promise<SettingsVersion> {
  const settings = parseInput(settingsSchema, content);
  const text = parseInput(noteInput, note);
  if (opts.companyId !== undefined) assertId(opts.companyId);
  return withActor(db, actorContext(actor), async (tx) => {
    const holding = await holdingId(tx);
    // The holding's own settings are the holding-wide ones.
    const companyId = opts.companyId === undefined || opts.companyId === holding ? null : opts.companyId;
    const authorisedFor = companyId ?? holding;
    authorize(actor, 'config.propose', { companyId: authorisedFor });
    const inserted = await tx
      .insertInto('tema.config_versions')
      .values({
        kind: 'settings',
        company_id: companyId,
        version: sql<number>`(select coalesce(max(version), 0) + 1 from tema.config_versions
                               where kind = 'settings' and company_id is not distinct from ${companyId}::uuid)`,
        content: JSON.stringify(settings),
        note: text,
        created_by: actor.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        // Someone proposed the same version number a moment earlier.
        if (isUniqueViolation(error)) throw new ConflictError();
        throw error;
      });
    const row = await loadVersion(tx, inserted.id);
    if (!row) throw new Error(`config version ${inserted.id} is not readable after insert`);
    await appendAudit(tx, {
      companyId: authorisedFor,
      action: 'config.proposed',
      actor: { id: actor.userId, role: actingRole(actor, 'config.propose', authorisedFor) },
      subject: { type: 'config_version', id: row.id },
      after: {
        kind: 'settings',
        version: row.version,
        company_id: companyId,
        content_sha256: createHash('sha256').update(canonicalize(settings), 'utf8').digest('hex'),
      },
      requestId: actor.requestId ?? null,
    });
    return toVersion(row);
  });
}

/**
 * Approves a proposed version and logs `config.approved`; it is in force from this moment. Refused for
 * the person who proposed it (errors.config.self_approval, also refused by the database), for a version
 * already approved, and for a version older than one already approved in the same scope.
 */
export async function approveSettings(db: Db, actor: Actor, versionId: string): Promise<SettingsVersion> {
  assertId(versionId);
  return withActor(db, actorContext(actor), async (tx) => {
    const version = await loadVersion(tx, versionId);
    if (!version) throw new DomainError('errors.not_found');
    const holding = await holdingId(tx);
    const authorisedFor = version.company_id ?? holding;
    authorize(actor, 'config.approve', { companyId: authorisedFor });
    if (version.created_by === actor.userId) throw new DomainError('errors.config.self_approval');
    if (version.approved_by !== null) throw new DomainError('errors.config.already_approved');

    const newest = await sql<{ version: number | null }>`
      select max(v.version) as version
        from tema.config_versions v
        join tema.config_approvals a on a.config_version_id = v.id
       where v.kind = 'settings' and v.company_id is not distinct from ${version.company_id}::uuid`.execute(
      tx,
    );
    const approvedUpTo = newest.rows[0]?.version ?? 0;
    if (approvedUpTo > version.version) throw new DomainError('errors.config.superseded');
    if (!settingsSchema.safeParse(version.content).success) throw new DomainError('errors.config.invalid');

    await tx
      .insertInto('tema.config_approvals')
      .values({ config_version_id: version.id, approved_by: actor.userId })
      .execute()
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new DomainError('errors.config.already_approved');
        throw error;
      });
    await appendAudit(tx, {
      companyId: authorisedFor,
      action: 'config.approved',
      actor: { id: actor.userId, role: actingRole(actor, 'config.approve', authorisedFor) },
      subject: { type: 'config_version', id: version.id },
      before: { version: version.version, approved: false },
      after: { version: version.version, approved: true, company_id: version.company_id },
      requestId: actor.requestId ?? null,
    });
    const approved = await loadVersion(tx, version.id);
    if (!approved) throw new Error(`config version ${version.id} is not readable after approval`);
    return toVersion(approved);
  });
}

/** Settings versions of the holding (or of one company), newest first, with their approvals. */
export async function listSettingsVersions(
  db: Db,
  actor: Actor,
  opts: { companyId?: string } = {},
): Promise<SettingsVersion[]> {
  if (opts.companyId !== undefined) assertId(opts.companyId);
  authorize(actor, 'config.read', opts.companyId === undefined ? undefined : { companyId: opts.companyId });
  return withActor(db, actorContext(actor), async (tx) => {
    const holding = await holdingId(tx);
    const companyId = opts.companyId === undefined || opts.companyId === holding ? null : opts.companyId;
    const r = await sql<VersionRow>`
      select v.id, v.version, v.company_id, v.note, v.created_by, v.created_at, v.content,
             a.approved_by, a.approved_at
        from tema.config_versions v
        left join tema.config_approvals a on a.config_version_id = v.id
       where v.kind = 'settings' and v.company_id is not distinct from ${companyId}::uuid
       order by v.version desc`.execute(tx);
    return r.rows.map(toVersion);
  });
}

/**
 * Start-up (instrumentation): the request locale falls back to the effective settings' defaultLocale
 * when neither the person nor their browser names a locale we have. Asked only then, so most
 * requests never read the settings for it.
 */
export function registerSettingsDefaultLocale(): void {
  registerDefaultLocaleSource(async () => (await getEffectiveSettings(appDb())).content.defaultLocale);
}
