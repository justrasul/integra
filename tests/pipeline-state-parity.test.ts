import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyTransition,
  escalatedAfter,
  SYSTEM_STAGE_CODES,
  TOPIC_STATES,
  TRANSITION_ACTIONS,
  TRANSITION_ROLES,
  transitionTarget,
  transitionToState,
} from '../src/modules/pipeline';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The state machine of docs/plans/stage-1.md §B.2 is encoded twice: tema.topic_transition_allowed and
// its two helpers (migration 20261214170000_topics.sql) and src/modules/pipeline/state-machine.ts. This
// test enumerates every (action × stage × state × escalated × role) combination, with an unknown code
// and null in every position, and asserts both encodings agree (DB, runs here). It also checks the
// reducer on the paths the plan names.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.close();
});

const ACTIONS: string[] = [...TRANSITION_ACTIONS, 'frobnicate'];
const STAGES: Array<string | null> = [...SYSTEM_STAGE_CODES, 'expert_review', null];
const STATES: Array<string | null> = [...TOPIC_STATES, 'paused', null];
const ESCALATED: Array<boolean | null> = [false, true, null];
const ROLES: string[] = [...TRANSITION_ROLES, 'other'];

describe('tema.topic_transition_allowed and transitionTarget', () => {
  it('agree on every combination', async () => {
    const { rows } = await sql<{
      action: string;
      stage: string | null;
      state: string | null;
      escalated: boolean | null;
      role: string;
      target: string | null;
    }>`
      select a.v as action, s.v as stage, st.v as state, e.v as escalated, r.v as role,
             tema.topic_transition_allowed(a.v, s.v, st.v, e.v, r.v) as target
        from unnest(${ACTIONS}::text[]) a(v)
        cross join unnest(${STAGES}::text[]) s(v)
        cross join unnest(${STATES}::text[]) st(v)
        cross join unnest(${ESCALATED}::boolean[]) e(v)
        cross join unnest(${ROLES}::text[]) r(v)`.execute(t.owner);
    const expected = ACTIONS.length * STAGES.length * STATES.length * ESCALATED.length * ROLES.length;
    expect(rows).toHaveLength(expected);
    const mismatches = rows.filter(
      (r) => transitionTarget(r.action, r.stage, r.state, r.escalated, r.role) !== r.target,
    );
    expect(mismatches.slice(0, 5)).toEqual([]);
    // Not vacuous: a fair share of the combinations is allowed, and every action except the unknown one.
    const allowed = rows.filter((r) => r.target !== null);
    expect(allowed.length).toBeGreaterThan(50);
    expect(new Set(allowed.map((r) => r.action))).toEqual(new Set(TRANSITION_ACTIONS));
  });

  it('agree on the state after a transition and on the escalation after it', async () => {
    const { rows } = await sql<{
      action: string;
      escalated: boolean | null;
      to_state: string;
      escalated_after: boolean;
    }>`
      select a.v as action, e.v as escalated,
             tema.topic_transition_to_state(a.v) as to_state,
             tema.topic_transition_escalated_after(a.v, e.v) as escalated_after
        from unnest(${ACTIONS}::text[]) a(v)
        cross join unnest(${ESCALATED}::boolean[]) e(v)`.execute(t.owner);
    expect(rows).toHaveLength(ACTIONS.length * ESCALATED.length);
    for (const r of rows) {
      expect(transitionToState(r.action), r.action).toBe(r.to_state);
      expect(escalatedAfter(r.action, r.escalated), `${r.action}/${r.escalated}`).toBe(r.escalated_after);
    }
  });
});

describe('applyTransition (the reducer)', () => {
  it('walks registration, assessment, routing and a curator decision', () => {
    const registered = applyTransition(null, 'register', 'author');
    expect(registered).toEqual({ stage: 'new', state: 'active', escalated: false });
    const scored = applyTransition(registered, 'assess', 'system');
    expect(scored).toEqual({ stage: 'scored', state: 'active', escalated: false });
    const routed = applyTransition(scored, 'route', 'protocol_office');
    expect(routed).toEqual({ stage: 'with_curator', state: 'active', escalated: false });
    const escalated = applyTransition(routed, 'escalate', 'curator');
    expect(escalated).toEqual({ stage: 'with_curator', state: 'active', escalated: true });
    // The curator no longer decides an escalated topic; the top executive does.
    expect(applyTransition(escalated, 'take', 'curator')).toBeNull();
    const taken = applyTransition(escalated, 'take', 'top_executive');
    expect(taken).toEqual({ stage: 'department_review', state: 'active', escalated: false });
    const returned = applyTransition(taken, 'rework', 'curator');
    expect(returned).toEqual({ stage: 'department_review', state: 'returned', escalated: false });
    expect(applyTransition(returned, 'resubmit_reroute', 'author')).toEqual({
      stage: 'scored',
      state: 'active',
      escalated: false,
    });
  });

  it('refuses what the machine does not allow', () => {
    expect(applyTransition(null, 'assess', 'system')).toBeNull();
    expect(applyTransition(null, 'register', 'protocol_office')).toBeNull();
    const registered = applyTransition(null, 'register', 'author');
    expect(applyTransition(registered, 'route', 'protocol_office')).toBeNull();
    expect(applyTransition(registered, 'assess', 'author')).toBeNull();
    const rejected = { stage: 'with_curator', state: 'rejected', escalated: false } as const;
    expect(applyTransition(rejected, 'reassess', 'system')).toBeNull();
    expect(applyTransition(rejected, 'resubmit', 'author')).toBeNull();
  });
});
