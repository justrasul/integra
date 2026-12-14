import {
  SYSTEM_STAGE_CODES,
  type SystemStageCode,
  TOPIC_STATES,
  TRANSITION_ACTIONS,
  TRANSITION_ROLES,
  transitionTarget,
} from '@/modules/pipeline';
import { sql, type Tx } from '@/platform/db';

// The funnel of the Today screen (docs/plans/stage-1.md slice 1.5; docs/PRODUCT.md DB-1;
// mobile-dashboard-ux: horizontal bars by stage with count, conversion to the next stage and median time in
// stage). tema.dashboard_funnel counts in the database, scoped and level-checked; aggregateFunnel adds
// what follows from the counts alone: which stages this release reaches, the conversion from each stage
// to the next reachable one, and the totals. Counts of topics only: nothing here names, ranks or compares
// a person.

/** One row of tema.dashboard_funnel: counts and seconds, no labels. */
export interface FunnelStageCounts {
  stageId: string;
  stageCode: string;
  sortOrder: number;
  isTerminal: boolean;
  /** The stage is active in the stage dictionary. */
  stageActive: boolean;
  /** Topics in the stage now, by state; `escalated` is part of `active`. */
  active: number;
  escalated: number;
  returned: number;
  rejected: number;
  /** Topics that ever entered the stage. */
  reached: number;
  /** Stays in the stage that have ended (the topic moved to another stage). */
  left: number;
  /** Median length of the ended stays, in seconds (calendar time); null when none has ended. */
  medianSecondsInStage: number | null;
}

export interface FunnelStage extends FunnelStageCounts {
  /**
   * The stage can be reached in this release (the state machine leads to it). A stage that cannot is
   * shown as "Not in this release" (`dashboard.stage.later`), never as an empty bar.
   */
  inRelease: boolean;
  /** The next reachable stage in sort order, or null for the last one. */
  nextStageCode: string | null;
  /** reached(next) / reached(this) in [0, 1]; null when there is no next stage or none reached this one. */
  conversionToNext: number | null;
}

export interface Funnel {
  stages: FunnelStage[];
  totals: {
    /** Every topic of the scope (each is in exactly one stage). */
    topics: number;
    active: number;
    escalated: number;
    returned: number;
    rejected: number;
  };
}

/**
 * The stages the state machine can reach from registration, over every action, state, escalation and
 * role (in Stage 1: new, scored, with_curator, department_review). Later stages have no transition into
 * them until their slice adds one, so this list grows with the state machine, not by hand.
 */
export function reachableStages(): SystemStageCode[] {
  const reached = new Set<SystemStageCode>();
  const start = transitionTarget('register', null, null, false, 'author');
  const todo: SystemStageCode[] = start ? [start] : [];
  while (todo.length > 0) {
    const stage = todo.pop() as SystemStageCode;
    if (reached.has(stage)) continue;
    reached.add(stage);
    for (const action of TRANSITION_ACTIONS) {
      for (const state of TOPIC_STATES) {
        for (const escalated of [false, true]) {
          for (const role of TRANSITION_ROLES) {
            const next = transitionTarget(action, stage, state, escalated, role);
            if (next && !reached.has(next)) todo.push(next);
          }
        }
      }
    }
  }
  return SYSTEM_STAGE_CODES.filter((code) => reached.has(code));
}

/** The stages this release reaches (see reachableStages). */
export const IN_RELEASE_STAGES: readonly SystemStageCode[] = Object.freeze(reachableStages());

/** Pure: the funnel from the database's counts (see the file comment). Keeps the rows' order. */
export function aggregateFunnel(
  rows: readonly FunnelStageCounts[],
  inRelease: readonly string[] = IN_RELEASE_STAGES,
): Funnel {
  const ordered = [...rows].sort((a, b) => a.sortOrder - b.sortOrder || (a.stageCode < b.stageCode ? -1 : 1));
  const reachable = ordered.filter((r) => inRelease.includes(r.stageCode));
  const stages = ordered.map((row): FunnelStage => {
    const at = reachable.indexOf(row);
    const next = at >= 0 ? (reachable[at + 1] ?? null) : null;
    return {
      ...row,
      inRelease: at >= 0,
      nextStageCode: next?.stageCode ?? null,
      conversionToNext: next && row.reached > 0 ? next.reached / row.reached : null,
    };
  });
  const sum = (pick: (r: FunnelStageCounts) => number) => ordered.reduce((n, r) => n + pick(r), 0);
  return {
    stages,
    totals: {
      topics: sum((r) => r.active + r.returned + r.rejected),
      active: sum((r) => r.active),
      escalated: sum((r) => r.escalated),
      returned: sum((r) => r.returned),
      rejected: sum((r) => r.rejected),
    },
  };
}

/** tema.dashboard_funnel(company) in the actor's transaction. TL004 when out of scope (the caller maps it). */
export async function readFunnelCountsIn(tx: Tx, companyId: string): Promise<FunnelStageCounts[]> {
  const { rows } = await sql<{
    stage_id: string;
    stage_code: string;
    sort_order: number;
    is_terminal: boolean;
    stage_active: boolean;
    active_count: number;
    escalated_count: number;
    returned_count: number;
    rejected_count: number;
    reached_count: number;
    left_count: number;
    median_seconds_in_stage: string | null;
  }>`select * from tema.dashboard_funnel(${companyId}::uuid)`.execute(tx);
  return rows.map((r) => ({
    stageId: r.stage_id,
    stageCode: r.stage_code,
    sortOrder: r.sort_order,
    isTerminal: r.is_terminal,
    stageActive: r.stage_active,
    active: r.active_count,
    escalated: r.escalated_count,
    returned: r.returned_count,
    rejected: r.rejected_count,
    reached: r.reached_count,
    left: r.left_count,
    medianSecondsInStage: r.median_seconds_in_stage === null ? null : Number(r.median_seconds_in_stage),
  }));
}
