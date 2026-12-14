import { z } from 'zod';
import type { Actor } from '@/modules/access';
import { recordView } from '@/modules/audit';
import { getEffectiveSettings } from '@/modules/config';
import {
  isSystemStageCode,
  listStaffTopicsIn,
  type StaffTopicListRow,
  TOPIC_STATES,
} from '@/modules/pipeline';
import { type Db, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import type { AssessmentMode } from '@/platform/schema';
import { isIsoDate } from '@/platform/work-calendar';
import { membershipsIn, REGISTRY_ROLES } from './scope';

// The protocol office's registry (docs/plans/stage-1.md slice 1.5; §C.2 `registry.read`: protocol office,
// top executive, auditor, company scope). Every topic of the company and its subsidiaries that the
// actor's level allows, newest first, filtered by stage, state, company, business line, curator,
// registration date (local dates in the settings time zone), assessment mode and Tema-meter band, one
// page at a time (at most REGISTRY_PAGE_SIZE_MAX rows). Records registry.viewed (subject: the company;
// scope list:subtree) once per load, before any row is read; none per row. Codes, IDs and the author's
// own title; the author is never named.
//
// The band filter is ready for slice 1.7: no topic has a score before then, so a band filter matches no
// topic and every row's band is null (the screen shows "Not AI-assessed" from `assessmentMode`).

/** The most rows one registry page returns. */
export const REGISTRY_PAGE_SIZE_MAX = 50;

/** Tema-meter band codes (docs/plans/stage-1.md §B.1 `scores.band`; thresholds in settings temaMeter.bands). */
export const REGISTRY_BANDS = ['flying', 'workable', 'raw', 'not_ours'] as const;
export type RegistryBand = (typeof REGISTRY_BANDS)[number];

const ASSESSMENT_MODES = ['pending', 'ai', 'not_ai_assessed'] as const satisfies readonly AssessmentMode[];

const id = z.string().refine(isUuid);
const day = z.string().refine(isIsoDate);
const list = <T extends z.ZodType>(item: T) => z.array(item).max(64).optional();

export const registryQuerySchema = z
  .strictObject({
    /** The company of the registry membership the screen runs under. */
    companyId: id,
    stages: list(z.string().refine(isSystemStageCode)),
    states: list(z.enum(TOPIC_STATES)),
    /** Companies within the scope; others match nothing. */
    companyIds: list(id),
    businessLineIds: list(id),
    curatorIds: list(id),
    /** Registration date range, inclusive, YYYY-MM-DD. */
    createdFrom: day.optional(),
    createdTo: day.optional(),
    assessmentModes: list(z.enum(ASSESSMENT_MODES)),
    bands: list(z.enum(REGISTRY_BANDS)),
    /** 1-based. */
    page: z.int().min(1).max(100_000).default(1),
    pageSize: z.int().min(1).max(REGISTRY_PAGE_SIZE_MAX).default(REGISTRY_PAGE_SIZE_MAX),
  })
  .refine((q) => !q.createdFrom || !q.createdTo || q.createdFrom <= q.createdTo, { path: ['createdTo'] });

export type RegistryQuery = z.input<typeof registryQuerySchema>;

export interface RegistryRow extends StaffTopicListRow {
  /** The Tema-meter band; null until slice 1.7 stores scores. */
  band: RegistryBand | null;
}

export interface RegistryPage {
  /** The company whose scope the registry ran under. */
  companyId: string;
  rows: RegistryRow[];
  /** All matching topics. */
  total: number;
  page: number;
  pageSize: number;
  /** At least 1. */
  pageCount: number;
}

/**
 * One page of the registry (see the file comment). Errors: errors.validation (a malformed filter),
 * ForbiddenError('registry.read') (no protocol-office, top-executive or auditor membership in the
 * company, or none with a second factor).
 */
export async function listRegistry(db: Db, actor: Actor, input: RegistryQuery): Promise<RegistryPage> {
  const parsed = registryQuerySchema.safeParse(input);
  if (!parsed.success) throw new DomainError('errors.validation');
  const q = parsed.data;
  const roles = membershipsIn(actor, 'registry.read', REGISTRY_ROLES, q.companyId);
  const [first] = roles;
  if (!first) throw new Error('membershipsIn returned no role');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    await recordView(
      tx,
      'registry.viewed',
      { companyId: q.companyId, id: q.companyId, actorRole: first.role, requestId: actor.requestId },
      'subtree',
    );
    const empty = {
      companyId: q.companyId,
      rows: [],
      total: 0,
      page: q.page,
      pageSize: q.pageSize,
      pageCount: 1,
    };
    // No topic has a band before slice 1.7.
    if (q.bands && q.bands.length > 0) return empty;
    const { timeZone } = (await getEffectiveSettings(tx)).content;
    const { rows, total } = await listStaffTopicsIn(
      tx,
      {
        reach: roles.map((r) => ({
          companyIds: r.scopeCompanyIds,
          maxConfidentiality: r.maxConfidentiality,
        })),
        stages: q.stages,
        states: q.states,
        companyIds: q.companyIds,
        businessLineIds: q.businessLineIds,
        curatorIds: q.curatorIds,
        assessmentModes: q.assessmentModes,
        createdOn:
          q.createdFrom || q.createdTo ? { from: q.createdFrom, to: q.createdTo, timeZone } : undefined,
      },
      { limit: q.pageSize, offset: (q.page - 1) * q.pageSize },
    );
    return {
      companyId: q.companyId,
      rows: rows.map((r) => ({ ...r, band: null })),
      total,
      page: q.page,
      pageSize: q.pageSize,
      pageCount: Math.max(1, Math.ceil(total / q.pageSize)),
    };
  });
}
