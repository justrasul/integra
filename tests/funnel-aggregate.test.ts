import { describe, expect, it } from 'vitest';
import {
  aggregateFunnel,
  type FunnelStageCounts,
  IN_RELEASE_STAGES,
  reachableStages,
} from '../src/modules/analytics';

// The funnel of the Today screen (docs/plans/stage-1.md slice 1.5; src/modules/analytics/funnel.ts), unit,
// runs here: which stages this release reaches (from the state machine), the conversion from each stage to
// the next reachable one, and the totals. Counts are fictional.

function row(stageCode: string, sortOrder: number, over: Partial<FunnelStageCounts> = {}): FunnelStageCounts {
  return {
    stageId: `id-${stageCode}`,
    stageCode,
    sortOrder,
    isTerminal: stageCode === 'closed',
    stageActive: true,
    active: 0,
    escalated: 0,
    returned: 0,
    rejected: 0,
    reached: 0,
    left: 0,
    medianSecondsInStage: null,
    ...over,
  };
}

describe('funnel: the stages of this release', () => {
  it('are the stages the state machine reaches from registration', () => {
    expect(reachableStages()).toEqual(['new', 'scored', 'with_curator', 'department_review']);
    expect(IN_RELEASE_STAGES).toEqual(reachableStages());
    expect(Object.isFrozen(IN_RELEASE_STAGES)).toBe(true);
  });
});

describe('funnel: aggregation', () => {
  const rows = [
    // Out of order on purpose: the funnel follows the stages' sort order.
    row('with_curator', 30, {
      active: 3,
      escalated: 2,
      returned: 1,
      rejected: 1,
      reached: 6,
      left: 1,
      medianSecondsInStage: 7200,
    }),
    row('new', 10, { active: 1, reached: 9, left: 8, medianSecondsInStage: 0 }),
    row('expert_review', 25, { reached: 0 }),
    row('scored', 20, { active: 2, reached: 8, left: 6, medianSecondsInStage: 3600 }),
    row('department_review', 40, { active: 1, reached: 1 }),
    row('decision', 50),
    row('closed', 90),
  ];
  const funnel = aggregateFunnel(rows);

  it('keeps the sort order and marks the stages this release cannot reach', () => {
    expect(funnel.stages.map((s) => [s.stageCode, s.inRelease])).toEqual([
      ['new', true],
      ['scored', true],
      ['expert_review', false],
      ['with_curator', true],
      ['department_review', true],
      ['decision', false],
      ['closed', false],
    ]);
  });

  it('converts each reachable stage to the next reachable one: reached(next) / reached(this)', () => {
    const byCode = Object.fromEntries(funnel.stages.map((s) => [s.stageCode, s]));
    expect(byCode.new).toMatchObject({ nextStageCode: 'scored', conversionToNext: 8 / 9 });
    // A stage outside the release between two reachable ones is skipped.
    expect(byCode.scored).toMatchObject({ nextStageCode: 'with_curator', conversionToNext: 6 / 8 });
    expect(byCode.with_curator).toMatchObject({
      nextStageCode: 'department_review',
      conversionToNext: 1 / 6,
    });
    // The last reachable stage and the stages outside the release convert to nothing.
    expect(byCode.department_review).toMatchObject({ nextStageCode: null, conversionToNext: null });
    expect(byCode.expert_review).toMatchObject({ nextStageCode: null, conversionToNext: null });
    expect(byCode.decision).toMatchObject({ nextStageCode: null, conversionToNext: null });
    // Medians pass through as seconds.
    expect(byCode.with_curator?.medianSecondsInStage).toBe(7200);
  });

  it('gives no conversion when no topic reached the stage', () => {
    const empty = aggregateFunnel([row('new', 10), row('scored', 20)]);
    expect(empty.stages[0]).toMatchObject({ conversionToNext: null });
  });

  it('totals the topics by state: each topic is in exactly one stage', () => {
    expect(funnel.totals).toEqual({ topics: 9, active: 7, escalated: 2, returned: 1, rejected: 1 });
  });
});
