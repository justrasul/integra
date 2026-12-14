import { createHash } from 'node:crypto';
import { z } from 'zod';
import { authorize, authorizeInAnyCompany } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { appendAudit, canonicalize } from '@/modules/audit';
import { type Db, type Executor, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import {
  type CalendarDocument,
  calendarDocumentSchema,
  createWorkCalendar,
  type WorkCalendar,
} from '@/platform/work-calendar';
import { actingRole, actorContext, assertId, holdingId, isUniqueViolation } from './context';
import { getEffectiveSettings, NOTE_MAX_LENGTH } from './settings';
import { parseInput } from './validation';

// Work calendar versions (docs/plans/stage-1.md §B, §D "WorkCalendar"): config_versions rows of kind
// 'calendar', holding-wide only, proposed and approved exactly like settings versions (insert-only, a
// second person approves, the database refuses self-approval). The content is a calendar document
// (src/platform/work-calendar.ts): weekend days, days off and transferred working days. Every date in
// it is "draft — to be approved" until approved; the official Kazakhstan source is still to verify.
//
// Reading needs an actor: config_versions is readable by the application role only inside an actor's
// transaction (row-level security). A reader for jobs without an actor comes with the first slice that
// computes deadlines in a job.

const noteInput = z.string().trim().min(1).max(NOTE_MAX_LENGTH);

export interface CalendarVersion {
  id: string;
  version: number;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
  status: 'approved' | 'pending';
  approvedBy: string | null;
  approvedAt: Date | null;
  /** As stored; parse with calendarDocumentSchema before use. */
  content: Record<string, unknown>;
}

export interface EffectiveCalendar {
  versionId: string;
  version: number;
  /** `draft` until a calendar version has been approved: the first proposal applies as a draft. */
  status: 'approved' | 'draft';
  /** The settings time zone in which the dates are counted. */
  timeZone: string;
  content: CalendarDocument;
  calendar: WorkCalendar;
}

interface VersionRow {
  id: string;
  version: number;
  note: string | null;
  created_by: string | null;
  created_at: Date;
  content: Record<string, unknown>;
  approved_by: string | null;
  approved_at: Date | null;
}

function toVersion(r: VersionRow): CalendarVersion {
  return {
    id: r.id,
    version: r.version,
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
    select v.id, v.version, v.note, v.created_by, v.created_at, v.content, a.approved_by, a.approved_at
      from tema.config_versions v
      left join tema.config_approvals a on a.config_version_id = v.id
     where v.id = ${versionId} and v.kind = 'calendar' and v.company_id is null`.execute(tx);
  return r.rows[0];
}

/** Stores `content` as the next holding-wide calendar version and logs `config.proposed`. */
export async function proposeCalendar(
  db: Db,
  actor: Actor,
  content: unknown,
  note: string,
): Promise<CalendarVersion> {
  // Role gate before validation, as for settings (security check WEB-F09).
  authorizeInAnyCompany(actor, 'config.propose');
  const calendar = parseInput(calendarDocumentSchema, content);
  const text = parseInput(noteInput, note);
  return withActor(db, actorContext(actor), async (tx) => {
    const holding = await holdingId(tx);
    authorize(actor, 'config.propose', { companyId: holding });
    const inserted = await tx
      .insertInto('tema.config_versions')
      .values({
        kind: 'calendar',
        company_id: null,
        version: sql<number>`(select coalesce(max(version), 0) + 1 from tema.config_versions
                               where kind = 'calendar' and company_id is null)`,
        content: JSON.stringify(calendar),
        note: text,
        created_by: actor.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new ConflictError();
        throw error;
      });
    const row = await loadVersion(tx, inserted.id);
    if (!row) throw new Error(`calendar version ${inserted.id} is not readable after insert`);
    await appendAudit(tx, {
      companyId: holding,
      action: 'config.proposed',
      actor: { id: actor.userId, role: actingRole(actor, 'config.propose', holding) },
      subject: { type: 'config_version', id: row.id },
      after: {
        kind: 'calendar',
        version: row.version,
        company_id: null,
        content_sha256: createHash('sha256').update(canonicalize(calendar), 'utf8').digest('hex'),
      },
      requestId: actor.requestId ?? null,
    });
    return toVersion(row);
  });
}

/**
 * Approves a proposed calendar version and logs `config.approved`. Refused for its author
 * (errors.config.self_approval, also refused by the database), for a version already approved, for one
 * older than an approved version, and for content that no longer parses.
 */
export async function approveCalendar(db: Db, actor: Actor, versionId: string): Promise<CalendarVersion> {
  assertId(versionId);
  return withActor(db, actorContext(actor), async (tx) => {
    const version = await loadVersion(tx, versionId);
    if (!version) throw new DomainError('errors.not_found');
    const holding = await holdingId(tx);
    authorize(actor, 'config.approve', { companyId: holding });
    if (version.created_by === actor.userId) throw new DomainError('errors.config.self_approval');
    if (version.approved_by !== null) throw new DomainError('errors.config.already_approved');
    const newest = await sql<{ version: number | null }>`
      select max(v.version) as version
        from tema.config_versions v
        join tema.config_approvals a on a.config_version_id = v.id
       where v.kind = 'calendar' and v.company_id is null`.execute(tx);
    if ((newest.rows[0]?.version ?? 0) > version.version) throw new DomainError('errors.config.superseded');
    if (!calendarDocumentSchema.safeParse(version.content).success)
      throw new DomainError('errors.config.invalid');

    await tx
      .insertInto('tema.config_approvals')
      .values({ config_version_id: version.id, approved_by: actor.userId })
      .execute()
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new DomainError('errors.config.already_approved');
        throw error;
      });
    await appendAudit(tx, {
      companyId: holding,
      action: 'config.approved',
      actor: { id: actor.userId, role: actingRole(actor, 'config.approve', holding) },
      subject: { type: 'config_version', id: version.id },
      before: { version: version.version, approved: false },
      after: { kind: 'calendar', version: version.version, approved: true, company_id: null },
      requestId: actor.requestId ?? null,
    });
    const approved = await loadVersion(tx, version.id);
    if (!approved) throw new Error(`calendar version ${version.id} is not readable after approval`);
    return toVersion(approved);
  });
}

/** Calendar versions, newest first, with their approvals. */
export async function listCalendarVersions(db: Db, actor: Actor): Promise<CalendarVersion[]> {
  // The calendar is holding-wide and in force for every company: any config.read role reads it.
  authorizeInAnyCompany(actor, 'config.read');
  return withActor(db, actorContext(actor), async (tx) => {
    const r = await sql<VersionRow>`
      select v.id, v.version, v.note, v.created_by, v.created_at, v.content, a.approved_by, a.approved_at
        from tema.config_versions v
        left join tema.config_approvals a on a.config_version_id = v.id
       where v.kind = 'calendar' and v.company_id is null
       order by v.version desc`.execute(tx);
    return r.rows.map(toVersion);
  });
}

/**
 * The calendar in force for a person who may read the configuration (the settings screen): the same
 * answer as getEffectiveCalendar, in the person's own transaction.
 */
export async function readEffectiveCalendar(db: Db, actor: Actor): Promise<EffectiveCalendar | null> {
  authorizeInAnyCompany(actor, 'config.read');
  return withActor(db, actorContext(actor), (tx) => getEffectiveCalendar(tx));
}

/**
 * The calendar in force, read inside an actor's transaction (`tx` from withActor): the newest approved
 * version, else the first proposal as a draft, else null (no calendar stored: nothing to count deadlines
 * against yet). Built in the effective settings' time zone.
 */
export async function getEffectiveCalendar(tx: Executor): Promise<EffectiveCalendar | null> {
  const r = await sql<{ id: string; version: number; content: unknown; approved: boolean }>`
    (select v.id, v.version, v.content, true as approved
       from tema.config_versions v
       join tema.config_approvals a on a.config_version_id = v.id
      where v.kind = 'calendar' and v.company_id is null
      order by v.version desc
      limit 1)
    union all
    (select v.id, v.version, v.content, false
       from tema.config_versions v
      where v.kind = 'calendar' and v.company_id is null
      order by v.version
      limit 1)`.execute(tx);
  const row = r.rows.find((x) => x.approved) ?? r.rows[0];
  if (!row) return null;
  const content = calendarDocumentSchema.parse(row.content);
  const { timeZone } = (await getEffectiveSettings(tx)).content;
  return {
    versionId: row.id,
    version: row.version,
    status: row.approved ? 'approved' : 'draft',
    timeZone,
    content,
    calendar: createWorkCalendar({ timeZone, calendar: content }),
  };
}
