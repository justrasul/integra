import { createHash } from 'node:crypto';
import { z } from 'zod';
import { authorize, authorizeInAnyCompany } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { appendAudit, canonicalize } from '@/modules/audit';
import { registerDefaultLocaleSource } from '@/modules/i18n';
import { db as appDb, type Db, type Executor, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { actingRole, actorContext, assertId, holdingId, isUniqueViolation } from './context';
import { AI_TASK_CODES, type AiTaskCode, HOLDING_ONLY_SWITCHES } from './settings-keys';
import {
  DRAFT_SETTINGS_V2,
  type ReadableSettings,
  type Settings,
  type SettingsV2,
  settingsSchema,
  settingsV2Schema,
  upgradeSettings,
} from './settings-schema';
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
  /** The document as stored (schema version 1 or 2); never rewritten. */
  stored: Settings;
  /**
   * The stored document read as schema version 2 (upgradeSettings): a key a version 1 document lacks
   * reads as its safe default, and a key with no safe default is missing.
   */
  content: ReadableSettings;
}

/**
 * The AI switches in force (tema.ai_switches()): read only from the highest approved holding-wide
 * settings version, each already combined with `ai.enabled`. Everything is off while no holding-wide
 * version is approved; a company-level version never counts.
 */
export interface AiSwitches {
  /** The approved holding-wide version they come from; null when none is approved. */
  versionId: string | null;
  aiEnabled: boolean;
  foreignPathEnabled: boolean;
  evalsLiveEnabled: boolean;
  machineTranslationEnabled: boolean;
  tasks: Record<AiTaskCode, boolean>;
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
      stored: structuredClone(DRAFT_SETTINGS_V2),
      content: structuredClone(DRAFT_SETTINGS_V2),
    };
  }
  const stored = settingsSchema.parse(row.content);
  return {
    versionId: row.config_version_id,
    version: row.version,
    companyId: row.company_id,
    status: row.approved ? 'approved' : 'draft',
    stored,
    content: upgradeSettings(stored),
  };
}

/** The AI switches in force for the whole holding (see AiSwitches). Works with or without an actor. */
export async function getAiSwitches(db: Executor): Promise<AiSwitches> {
  const r = await sql<{
    config_version_id: string | null;
    ai_enabled: boolean;
    foreign_enabled: boolean;
    evals_live_enabled: boolean;
    machine_translation_enabled: boolean;
    tasks: Record<string, unknown>;
  }>`select * from tema.ai_switches()`.execute(db);
  const row = r.rows[0];
  if (!row) throw new Error('tema.ai_switches() returned no row');
  // Fail closed: a task the database does not report as exactly true is off.
  const tasks = Object.fromEntries(AI_TASK_CODES.map((code) => [code, row.tasks[code] === true])) as Record<
    AiTaskCode,
    boolean
  >;
  return {
    versionId: row.config_version_id,
    aiEnabled: row.ai_enabled === true,
    foreignPathEnabled: row.foreign_enabled === true,
    evalsLiveEnabled: row.evals_live_enabled === true,
    machineTranslationEnabled: row.machine_translation_enabled === true,
    tasks,
  };
}

/**
 * No model has passed a live evaluation: no report can be accepted before slice 1.7 adds
 * tema.eval_runs and the production gate (docs/plans/stage-1.md §G.5). Until a person accepts one, no
 * settings version that switches the foreign path on is stored or approved, so the screen's "the
 * foreign path cannot be switched on" holds in every deployment, not only in production.
 */
export function foreignPathLocked(): boolean {
  return true;
}

function switchAt(content: unknown, key: string): unknown {
  let node = content;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

/**
 * Rules a settings document must meet besides its shape: the foreign path stays off while it is
 * locked, and a company-level version cannot switch on a holding-only switch (the database refuses it
 * too: trigger tema.config_versions_holding_only).
 */
function assertSwitchRules(content: unknown, companyId: string | null): void {
  if (foreignPathLocked() && switchAt(content, 'ai.foreignPath.enabled') === true) {
    throw new DomainError('errors.config.foreign_path_locked');
  }
  if (companyId !== null && HOLDING_ONLY_SWITCHES.some((key) => switchAt(content, key) === true)) {
    throw new DomainError('errors.config.holding_only');
  }
}

/**
 * Stores `content` as the next version for the holding (or one company and its subsidiaries) and logs
 * `config.proposed`. The note is kept with the version, never copied into the audit log. A proposal is
 * always schema version 2: stored version 1 documents stay as they are, and no new one is written.
 */
export async function proposeSettings(
  db: Db,
  actor: Actor,
  content: unknown,
  note: string,
  opts: { companyId?: string } = {},
): Promise<SettingsVersion> {
  // Role gate before validation, so a person without the role learns nothing about the document's
  // fields from the error (security check WEB-F09); the company is checked again below.
  authorizeInAnyCompany(actor, 'config.propose');
  const settings: SettingsV2 = parseInput(settingsV2Schema, content);
  const text = parseInput(noteInput, note);
  if (opts.companyId !== undefined) assertId(opts.companyId);
  return withActor(db, actorContext(actor), async (tx) => {
    const holding = await holdingId(tx);
    // The holding's own settings are the holding-wide ones.
    const companyId = opts.companyId === undefined || opts.companyId === holding ? null : opts.companyId;
    const authorisedFor = companyId ?? holding;
    authorize(actor, 'config.propose', { companyId: authorisedFor });
    assertSwitchRules(settings, companyId);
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
    assertSwitchRules(version.content, version.company_id);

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
  // One company's versions need config.read in that company. The holding-wide versions are in force
  // for every company, so any config.read role reads them: said explicitly, not by leaving the
  // company out (review of slice 1.1).
  if (opts.companyId === undefined) authorizeInAnyCompany(actor, 'config.read');
  else authorize(actor, 'config.read', { companyId: opts.companyId });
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
