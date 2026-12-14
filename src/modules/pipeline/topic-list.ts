import { sql, type Tx } from '@/platform/db';
import type { AssessmentMode, AssessmentReason, ConfidentialityLevel, TopicState } from '@/platform/schema';
import { cardTitlesIn } from './decision-queue';

// A filtered, paged list of topics for staff list views of other modules (slice 1.5: the protocol
// office's registry in analytics/registry.ts). The pipeline owns tema.topics, so the query lives here;
// the caller authorises, writes its read event and passes the reach of the roles it acts in. Row-level
// security of the actor's transaction stays the backstop. Codes, IDs and the author's own title only;
// the author is never named (no author ID in the row).

/** Where the actor may list: one entry per acting role, OR-ed; a topic matches an entry when its company
 * is one of `companyIds` and its level is not above `maxConfidentiality`. */
export interface TopicReach {
  companyIds: readonly string[];
  maxConfidentiality: number;
}

export interface TopicListFilter {
  /** Required; an empty list matches nothing. */
  reach: readonly TopicReach[];
  stages?: readonly string[];
  states?: readonly TopicState[];
  companyIds?: readonly string[];
  businessLineIds?: readonly string[];
  curatorIds?: readonly string[];
  assessmentModes?: readonly AssessmentMode[];
  /** Registration day range, local dates (YYYY-MM-DD, inclusive) in `timeZone`. */
  createdOn?: { from?: string; to?: string; timeZone: string };
}

export interface StaffTopicListRow {
  topicId: string;
  publicId: string;
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  /** The assigned curator (a staff user ID), or null before routing. */
  curatorId: string | null;
  confidentiality: ConfidentialityLevel;
  /** Stage code (a system stage). */
  stage: string;
  state: TopicState;
  /** An escalation is open (the overlay of the state machine). */
  escalated: boolean;
  assessmentMode: AssessmentMode;
  assessmentReason: AssessmentReason | null;
  originalLanguage: string;
  /** The card title in the original language (the author's words), or null. */
  title: string | null;
  revision: number;
  routedAt: Date | null;
  createdAt: Date;
}

function filtered(tx: Tx, f: TopicListFilter) {
  let q = tx.selectFrom('tema.topics as t').innerJoin('tema.stages as s', 's.id', 't.stage_id');
  q = q.where((eb) =>
    eb.or(
      f.reach
        .filter((r) => r.companyIds.length > 0)
        .map((r) =>
          eb.and([
            eb('t.company_id', 'in', [...r.companyIds]),
            eb('t.confidentiality', '<=', r.maxConfidentiality as ConfidentialityLevel),
          ]),
        ),
    ),
  );
  if (f.stages?.length) q = q.where('s.code', 'in', [...f.stages]);
  if (f.states?.length) q = q.where('t.state', 'in', [...f.states]);
  if (f.companyIds?.length) q = q.where('t.company_id', 'in', [...f.companyIds]);
  if (f.businessLineIds?.length) q = q.where('t.business_line_id', 'in', [...f.businessLineIds]);
  if (f.curatorIds?.length) q = q.where('t.curator_id', 'in', [...f.curatorIds]);
  if (f.assessmentModes?.length) q = q.where('t.assessment_mode', 'in', [...f.assessmentModes]);
  const on = f.createdOn;
  if (on?.from)
    q = q.where(sql<boolean>`(t.created_at at time zone ${on.timeZone})::date >= ${on.from}::date`);
  if (on?.to) q = q.where(sql<boolean>`(t.created_at at time zone ${on.timeZone})::date <= ${on.to}::date`);
  return q;
}

/**
 * One page of the topics that match the filter, newest first (registration time, then ID), and the
 * number of all matching topics. In the actor's transaction; the caller has written the read event.
 */
export async function listStaffTopicsIn(
  tx: Tx,
  filter: TopicListFilter,
  page: { limit: number; offset: number },
): Promise<{ rows: StaffTopicListRow[]; total: number }> {
  if (filter.reach.every((r) => r.companyIds.length === 0)) return { rows: [], total: 0 };
  const count = await filtered(tx, filter)
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .executeTakeFirstOrThrow();
  const rows = await filtered(tx, filter)
    .select([
      't.id',
      't.public_id',
      't.company_id',
      't.business_line_id',
      't.department_id',
      't.curator_id',
      't.confidentiality',
      's.code as stage',
      't.state',
      't.open_escalation_id',
      't.assessment_mode',
      't.assessment_reason',
      't.original_language',
      't.card_version_id',
      't.revision',
      't.routed_at',
      't.created_at',
    ])
    .orderBy('t.created_at', 'desc')
    .orderBy('t.id', 'desc')
    .limit(page.limit)
    .offset(page.offset)
    .execute();
  const titleOf = await cardTitlesIn(
    tx,
    rows.map((r) => r.card_version_id),
  );
  return {
    total: Number(count.n),
    rows: rows.map((r) => ({
      topicId: r.id,
      publicId: r.public_id,
      companyId: r.company_id,
      businessLineId: r.business_line_id,
      departmentId: r.department_id,
      curatorId: r.curator_id,
      confidentiality: r.confidentiality,
      stage: r.stage,
      state: r.state,
      escalated: r.open_escalation_id !== null,
      assessmentMode: r.assessment_mode,
      assessmentReason: r.assessment_reason,
      originalLanguage: r.original_language,
      title: titleOf.get(r.card_version_id) ?? null,
      revision: r.revision,
      routedAt: r.routed_at,
      createdAt: r.created_at,
    })),
  };
}
