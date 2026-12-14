import { getEffectiveCalendar, getEffectiveSettings } from '@/modules/config';
import { cardTitlesIn } from '@/modules/pipeline';
import { sql, type Tx } from '@/platform/db';
import type { AssessmentMode, ConfidentialityLevel, TopicState } from '@/platform/schema';
import { createWorkCalendar, type DurationUnit, type WorkCalendar } from '@/platform/work-calendar';

// "Overdue" on the Today screen (docs/plans/stage-1.md slice 1.5; docs/PRODUCT.md §9 stage table). For
// every open topic of the scope (state active or returned, a stage that is not terminal),
// tema.dashboard_overdue returns the facts; classifyOverdue applies the rules with the work calendar
// (working days, days off and transferred working days, in the settings time zone):
//
// - `stage_sla`: an active topic past the SLA of its stage. The duration is the stage's row of the `sla`
//   dictionary in force for the topic's company (the nearest company on the way up, else holding-wide),
//   counted from the last transition that changed the topic's stage or state. SLA rows have no approval
//   step yet, so every SLA rule is shown as a draft.
// - `escalation_response`: an open escalation past its due time: the due time stored when it was raised,
//   else (no calendar then) the raise time plus `deadlines.escalationResponse`.
// - `rework`: a returned topic the author has not resubmitted within `deadlines.authorRework`, counted
//   from the return.
// - `no_update`: an open topic with no transition and no meeting mark for `deadlines.stuckWithoutUpdate`
//   (docs/PRODUCT.md: "no update for 30 calendar days = stuck"; applied to every open topic, not only to
//   the later "in progress" stage, which Stage 1 does not reach; plan note of 2026-12-14).
//
// A topic is overdue when now is past a due time; it is listed once, with every rule it breaks. The
// durations are configuration, never constants here. Without a stored work calendar a working-day rule
// cannot be applied: it is skipped and the result says so (`calendarMissing`); minutes and calendar days
// need only the time zone. Codes, IDs, times and the author's own title; nothing ranks a person.

export const OVERDUE_REASONS = ['stage_sla', 'escalation_response', 'rework', 'no_update'] as const;
export type OverdueReason = (typeof OVERDUE_REASONS)[number];

export interface Duration {
  value: number;
  unit: DurationUnit;
}

export type DeadlineKey = 'authorRework' | 'escalationResponse' | 'stuckWithoutUpdate';

/** Where a due time comes from, with the configured value and whether it is approved. */
export type OverdueRule =
  | { source: 'sla'; slaId: string; value: number; unit: DurationUnit; status: 'draft' }
  | { source: 'deadline'; key: DeadlineKey; value: number; unit: DurationUnit; status: 'approved' | 'draft' }
  /** The due time stored on the escalation when it was raised. */
  | { source: 'escalation' };

export interface OverdueBreach {
  reason: OverdueReason;
  dueAt: Date;
  rule: OverdueRule;
}

/** The facts of one open topic (tema.dashboard_overdue). */
export interface OverdueFacts {
  state: TopicState;
  escalation: { raisedAt: Date; dueAt: Date | null } | null;
  /** The last transition that changed the stage or the state. */
  clockStartedAt: Date | null;
  /** The newest transition or meeting mark. */
  lastActivityAt: Date | null;
  /** The stage's SLA entry in force for the topic's company, or null. */
  sla: { id: string; value: number; unit: DurationUnit } | null;
}

export interface OverdueRules {
  /** The settings time zone (the calendar's when one is stored). */
  timeZone: string;
  /** The stored work calendar, or null: working-day rules are then skipped. */
  calendar: WorkCalendar | null;
  deadlines: Record<DeadlineKey, Duration | null>;
  /** Whether the deadlines come from an approved settings version. */
  deadlinesStatus: 'approved' | 'draft';
}

export interface OverdueClassification {
  breaches: OverdueBreach[];
  /** A working-day rule applied to the topic but could not be computed: no work calendar is stored. */
  calendarMissing: boolean;
}

/** Minutes and calendar days need only the time zone: a calendar without days off serves them. */
function timeOnly(timeZone: string): WorkCalendar {
  return createWorkCalendar({
    timeZone,
    calendar: {
      schemaVersion: 1,
      weekendDays: [],
      daysOff: [],
      workingDays: [],
      source: { kind: 'fictional' },
    },
  });
}

/** Pure: which rules the topic breaks at `now` (see the file comment). Breaches by due time, oldest first. */
export function classifyOverdue(facts: OverdueFacts, rules: OverdueRules, now: Date): OverdueClassification {
  const plain = timeOnly(rules.calendar?.timeZone ?? rules.timeZone);
  let calendarMissing = false;
  const breaches: OverdueBreach[] = [];
  const dueAfter = (from: Date | null, d: Duration): Date | null => {
    if (!from) return null;
    if (d.unit === 'working_days') {
      if (!rules.calendar) {
        calendarMissing = true;
        return null;
      }
      return rules.calendar.add(from, d);
    }
    return plain.add(from, d);
  };
  const check = (reason: OverdueReason, dueAt: Date | null, rule: OverdueRule) => {
    if (dueAt && now.getTime() > dueAt.getTime()) breaches.push({ reason, dueAt, rule });
  };
  const deadline = (key: DeadlineKey): OverdueRule | null => {
    const d = rules.deadlines[key];
    return d
      ? { source: 'deadline', key, value: d.value, unit: d.unit, status: rules.deadlinesStatus }
      : null;
  };
  const open = facts.state === 'active' || facts.state === 'returned';
  if (!open) return { breaches, calendarMissing };

  if (facts.state === 'active' && facts.sla) {
    const { id, value, unit } = facts.sla;
    check('stage_sla', dueAfter(facts.clockStartedAt, { value, unit }), {
      source: 'sla',
      slaId: id,
      value,
      unit,
      status: 'draft',
    });
  }
  if (facts.escalation) {
    if (facts.escalation.dueAt) {
      check('escalation_response', facts.escalation.dueAt, { source: 'escalation' });
    } else {
      const rule = deadline('escalationResponse');
      const d = rules.deadlines.escalationResponse;
      if (rule && d) check('escalation_response', dueAfter(facts.escalation.raisedAt, d), rule);
    }
  }
  if (facts.state === 'returned') {
    const rule = deadline('authorRework');
    const d = rules.deadlines.authorRework;
    if (rule && d) check('rework', dueAfter(facts.clockStartedAt, d), rule);
  }
  {
    const rule = deadline('stuckWithoutUpdate');
    const d = rules.deadlines.stuckWithoutUpdate;
    if (rule && d) check('no_update', dueAfter(facts.lastActivityAt, d), rule);
  }
  breaches.sort(
    (a, b) =>
      a.dueAt.getTime() - b.dueAt.getTime() ||
      OVERDUE_REASONS.indexOf(a.reason) - OVERDUE_REASONS.indexOf(b.reason),
  );
  return { breaches, calendarMissing };
}

export interface OverdueTopic {
  topicId: string;
  publicId: string;
  companyId: string;
  businessLineId: string | null;
  /** Stage code (a system stage). */
  stage: string;
  state: TopicState;
  confidentiality: ConfidentialityLevel;
  assessmentMode: AssessmentMode;
  /** The card title in the original language (the author's words), or null. */
  title: string | null;
  /** At least one; the oldest due time first. */
  breaches: OverdueBreach[];
}

export interface OverdueList {
  /** Most overdue first (the oldest due time), then the topic ID. */
  topics: OverdueTopic[];
  /** Some working-day rule was skipped because no work calendar is stored. */
  calendarMissing: boolean;
  /** The work calendar's status, or null when none is stored. */
  calendarStatus: 'approved' | 'draft' | null;
}

interface FactsRow {
  topic_id: string;
  public_id: string;
  company_id: string;
  business_line_id: string | null;
  card_version_id: string;
  stage_code: string;
  state: TopicState;
  confidentiality: ConfidentialityLevel;
  assessment_mode: AssessmentMode;
  escalation_id: string | null;
  escalation_raised_at: Date | null;
  escalation_due_at: Date | null;
  clock_started_at: Date | null;
  last_activity_at: Date | null;
  sla_id: string | null;
  sla_value: number | null;
  sla_unit: DurationUnit | null;
}

/**
 * The overdue list of the company's subtree (tema.dashboard_overdue, scoped and level-checked), in the
 * actor's transaction; topics outside `companyIds` are left out. The deadlines are read per company
 * (the settings in force for it). TL004 when out of scope (the caller maps it).
 */
export async function readOverdueIn(
  tx: Tx,
  companyId: string,
  companyIds: readonly string[],
  now: Date,
): Promise<OverdueList> {
  const { rows } = await sql<FactsRow>`select * from tema.dashboard_overdue(${companyId}::uuid)`.execute(tx);
  const stored = await getEffectiveCalendar(tx);
  const rulesOf = new Map<string, OverdueRules>();
  const rulesFor = async (company: string): Promise<OverdueRules> => {
    const cached = rulesOf.get(company);
    if (cached) return cached;
    const settings = await getEffectiveSettings(tx, { companyId: company });
    const d = settings.content.deadlines;
    const rules: OverdueRules = {
      timeZone: settings.content.timeZone,
      calendar: stored?.calendar ?? null,
      deadlines: {
        authorRework: d?.authorRework ?? null,
        escalationResponse: d?.escalationResponse ?? null,
        stuckWithoutUpdate: d?.stuckWithoutUpdate ?? null,
      },
      deadlinesStatus: settings.status,
    };
    rulesOf.set(company, rules);
    return rules;
  };
  let calendarMissing = false;
  const found: { row: FactsRow; breaches: OverdueBreach[] }[] = [];
  for (const row of rows) {
    if (!companyIds.includes(row.company_id)) continue;
    const result = classifyOverdue(
      {
        state: row.state,
        escalation:
          row.escalation_id && row.escalation_raised_at
            ? { raisedAt: row.escalation_raised_at, dueAt: row.escalation_due_at }
            : null,
        clockStartedAt: row.clock_started_at,
        lastActivityAt: row.last_activity_at,
        sla:
          row.sla_id && row.sla_value !== null && row.sla_unit
            ? { id: row.sla_id, value: row.sla_value, unit: row.sla_unit }
            : null,
      },
      await rulesFor(row.company_id),
      now,
    );
    calendarMissing ||= result.calendarMissing;
    if (result.breaches.length > 0) found.push({ row, breaches: result.breaches });
  }
  found.sort(
    (a, b) =>
      (a.breaches[0]?.dueAt.getTime() ?? 0) - (b.breaches[0]?.dueAt.getTime() ?? 0) ||
      (a.row.public_id < b.row.public_id ? -1 : 1),
  );
  const titleOf = await cardTitlesIn(
    tx,
    found.map((f) => f.row.card_version_id),
  );
  return {
    topics: found.map(({ row, breaches }) => ({
      topicId: row.topic_id,
      publicId: row.public_id,
      companyId: row.company_id,
      businessLineId: row.business_line_id,
      stage: row.stage_code,
      state: row.state,
      confidentiality: row.confidentiality,
      assessmentMode: row.assessment_mode,
      title: titleOf.get(row.card_version_id) ?? null,
      breaches,
    })),
    calendarMissing,
    calendarStatus: stored?.status ?? null,
  };
}
