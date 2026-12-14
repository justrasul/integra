import type { TopicState, TransitionAction } from '@/platform/schema';

// The topic state machine (docs/plans/stage-1.md §B.2), a pure reducer. The same table is encoded in SQL
// as tema.topic_transition_allowed, tema.topic_transition_to_state and tema.topic_transition_escalated_after
// (migration 20261214170000_topics.sql), which the database applies to every tema.stage_transitions row;
// tests/pipeline-state-parity.test.ts runs both encodings over every combination. Change both together.
//
// A position is a stage code (the main line), a state overlay (active, returned, rejected) and an
// escalation overlay. A transition returns the next position or null when the action is not allowed
// from there for that role. A score is advice: assess and reassess never route, accept or reject.

/** The stage codes the state machine names; the database marks them `tema.stages.system`. */
export const SYSTEM_STAGE_CODES = [
  'new',
  'scored',
  'with_curator',
  'department_review',
  'decision',
  'in_progress',
  'deal',
  'money_received',
  'closed',
] as const;
export type SystemStageCode = (typeof SYSTEM_STAGE_CODES)[number];

export const TOPIC_STATES = ['active', 'returned', 'rejected'] as const satisfies readonly TopicState[];

export const TRANSITION_ACTIONS = [
  'register',
  'assess',
  'reassess',
  'route',
  'reroute',
  'take',
  'rework',
  'reject',
  'escalate',
  'resubmit',
  'resubmit_reroute',
] as const satisfies readonly TransitionAction[];

/** Who may make a transition: a role code, or the system (the worker). */
export const TRANSITION_ROLES = [
  'author',
  'system',
  'protocol_office',
  'curator',
  'top_executive',
  'department_member',
  'auditor',
  'finance_confirmer',
] as const;
export type TransitionRole = (typeof TRANSITION_ROLES)[number];

export interface TopicPosition {
  stage: SystemStageCode;
  state: TopicState;
  escalated: boolean;
}

export function isSystemStageCode(code: unknown): code is SystemStageCode {
  return typeof code === 'string' && (SYSTEM_STAGE_CODES as readonly string[]).includes(code);
}

function isTopicState(state: unknown): state is TopicState {
  return typeof state === 'string' && (TOPIC_STATES as readonly string[]).includes(state);
}

/**
 * The stage after `action` from (stage, state, escalated) by `role`, or null when not allowed. For
 * `register` the from-position is (null, null, false). Mirrors tema.topic_transition_allowed exactly,
 * including its answers for unknown codes and nulls.
 */
export function transitionTarget(
  action: string,
  stage: string | null,
  state: string | null,
  escalated: boolean | null,
  role: string,
): SystemStageCode | null {
  if (action === 'register') {
    return stage === null && state === null && escalated === false && role === 'author' ? 'new' : null;
  }
  if (stage === null || state === null || escalated === null) return null;
  if (!isSystemStageCode(stage) || !isTopicState(state)) return null;
  const active = state === 'active';
  const deciding = stage === 'with_curator' || stage === 'department_review';
  switch (action) {
    case 'assess':
      return stage === 'new' && active && !escalated && role === 'system' ? 'scored' : null;
    case 'reassess':
      return active && role === 'system' ? stage : null;
    case 'route':
      return stage === 'scored' && active && !escalated && role === 'protocol_office' ? 'with_curator' : null;
    case 'reroute':
      return stage === 'with_curator' && active && !escalated && role === 'protocol_office'
        ? 'with_curator'
        : null;
    case 'take':
      return active &&
        ((stage === 'with_curator' && !escalated && role === 'curator') ||
          (deciding && escalated && role === 'top_executive'))
        ? 'department_review'
        : null;
    case 'rework':
    case 'reject':
      return active &&
        deciding &&
        ((!escalated && role === 'curator') || (escalated && role === 'top_executive'))
        ? stage
        : null;
    case 'escalate':
      return active && deciding && !escalated && role === 'curator' ? stage : null;
    case 'resubmit':
      return state === 'returned' && !escalated && role === 'author' ? stage : null;
    case 'resubmit_reroute':
      return state === 'returned' && !escalated && role === 'author' ? 'scored' : null;
    default:
      return null;
  }
}

/** The state after a transition: rework returns, reject rejects, everything else leaves it active. */
export function transitionToState(action: string): TopicState {
  if (action === 'rework') return 'returned';
  if (action === 'reject') return 'rejected';
  return 'active';
}

/** Whether an escalation is open after a transition (escalate opens; a decision resolves). */
export function escalatedAfter(action: string, escalated: boolean | null): boolean {
  if (action === 'escalate') return true;
  if (action === 'register' || action === 'take' || action === 'rework' || action === 'reject') return false;
  return escalated ?? false;
}

/**
 * The reducer: the position after `action` by `role` from `from` (null before registration), or null
 * when the transition is not allowed.
 */
export function applyTransition(
  from: TopicPosition | null,
  action: TransitionAction,
  role: TransitionRole,
): TopicPosition | null {
  const stage = transitionTarget(
    action,
    from?.stage ?? null,
    from?.state ?? null,
    from ? from.escalated : false,
    role,
  );
  if (stage === null) return null;
  return {
    stage,
    state: transitionToState(action),
    escalated: escalatedAfter(action, from?.escalated ?? false),
  };
}
