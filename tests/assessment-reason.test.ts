import { describe, expect, it } from 'vitest';
import type { AiConsentState, AiRoute } from '../src/modules/llm';
import { assessmentReasonFor } from '../src/worker/jobs/scoring-score';

// The reason of "Not AI-assessed" in slice 1.3 (docs/plans/stage-1.md slice 1.3, review fix 3): derived
// from the live values, first match wins; it was always `settings_off` before the fix. Pure, no database;
// the database cases (manual-only author, AI withdrawn after confirmation) are in
// tests/topic-core-review-db.test.ts.

const OFF = (reason: Extract<AiRoute, { kind: 'off' }>['reason']): AiRoute => ({ kind: 'off', reason });
const base = {
  aiProcessing: 'granted' as AiConsentState,
  level: 1 as const,
  submissionManualOnly: false,
  route: OFF('settings_off'),
};

describe('assessmentReasonFor', () => {
  it('names the author choice before anything else', () => {
    expect(assessmentReasonFor({ ...base, aiProcessing: 'withdrawn' })).toBe('consent_withdrawn');
    expect(assessmentReasonFor({ ...base, aiProcessing: 'refused' })).toBe('author_choice');
    expect(assessmentReasonFor({ ...base, aiProcessing: 'none' })).toBe('no_ai_consent');
    expect(assessmentReasonFor({ ...base, aiProcessing: 'withdrawn', level: 2 })).toBe('consent_withdrawn');
  });

  it('keeps the manual-only choice made at submission at level 1', () => {
    expect(assessmentReasonFor({ ...base, submissionManualOnly: true })).toBe('author_choice');
    expect(assessmentReasonFor({ ...base, submissionManualOnly: true, level: 2, route: OFF('level') })).toBe(
      'level',
    );
  });

  it('maps the route of the scoring task', () => {
    expect(assessmentReasonFor({ ...base, route: OFF('settings_off') })).toBe('settings_off');
    expect(assessmentReasonFor({ ...base, route: OFF('task_off') })).toBe('settings_off');
    expect(assessmentReasonFor({ ...base, level: 2, route: OFF('level') })).toBe('level');
  });

  it('falls back to ai_unavailable when a model would run but none exists', () => {
    expect(assessmentReasonFor({ ...base, route: OFF('no_provider') })).toBe('ai_unavailable');
    expect(assessmentReasonFor({ ...base, route: OFF('eval_gate') })).toBe('ai_unavailable');
    expect(assessmentReasonFor({ ...base, route: { kind: 'self_hosted' } })).toBe('ai_unavailable');
  });
});
