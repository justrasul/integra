import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  actingRole,
  anyOf,
  assignedCurator,
  authorize,
  authorizeInAnyCompany,
  can,
  canInAnyCompany,
  escalatedOnly,
  ForbiddenError,
  inDepartmentScope,
  inLineScope,
  isSelfAction,
  levelAllowed,
  type Predicate,
  policyWith,
  RELATIONS,
  type RelationTable,
  type Resource,
  ROLE_ACTIONS,
  type RoleAction,
  returnedOnly,
  rolesFor,
  routedOnly,
  SELF_ACTIONS,
} from '../src/modules/access/policy';
import type { Actor, ActorRole } from '../src/modules/access/types';
import type { RoleCode } from '../src/platform/schema';

// The Stage 1 mechanism of the policy (docs/plans/stage-1.md §C.1; unit, runs here): resource
// attributes, relation predicates and self actions. Slice 1.3 put the first relations in force (the
// protocol office's level on topic.read and attachment.read); slice 1.4 the topic actions of §C.2, whose
// SQL twin tests/access-rls-parity.test.ts compares. The mechanism itself is also tested through
// policyWith() with a stand-in table that encodes the §C.2 rules for deciding on a topic. Every predicate fails closed: an attribute a rule needs and
// that was not looked up (undefined) gives "no". All IDs are fictional.

const H = '00000000-0000-7000-8000-000000000001';
const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const SCOPE: Record<string, string[]> = { [H]: [H, A, B], [A]: [A], [B]: [B] };
const LINE_1 = '00000000-0000-7000-8000-0000000000c1';
const LINE_2 = '00000000-0000-7000-8000-0000000000c2';
const DEPT_1 = '00000000-0000-7000-8000-0000000000d1';
const DEPT_2 = '00000000-0000-7000-8000-0000000000d2';
const ME = '00000000-0000-7000-8000-0000000000e1';
const SOMEONE_ELSE = '00000000-0000-7000-8000-0000000000e2';

function role(
  code: RoleCode,
  companyId: string,
  opts: { level?: number; line?: string | null; department?: string | null } = {},
): ActorRole {
  return {
    role: code,
    companyId,
    businessLineId: opts.line ?? null,
    departmentId: opts.department ?? null,
    maxConfidentiality: opts.level ?? 1,
    scopeCompanyIds: SCOPE[companyId] ?? [companyId],
  };
}

function actor(roles: ActorRole[], { twoFactorEnabled = true, userId = ME } = {}): Actor {
  return {
    userId,
    kind: 'employee',
    locale: 'en',
    twoFactorEnabled,
    roles,
    companyIds: [...new Set(roles.flatMap((r) => r.scopeCompanyIds))],
  };
}

function check(p: Predicate, r: ActorRole, resource: Resource, who: Actor = actor([r])): boolean {
  return p(who, r, resource);
}

describe('relation predicates', () => {
  const curator = role('curator', A, { level: 2, line: LINE_1 });

  it('levelAllowed: the record level is at most the role level; no level, no access', () => {
    expect(check(levelAllowed, curator, { confidentiality: 1 })).toBe(true);
    expect(check(levelAllowed, curator, { confidentiality: 2 })).toBe(true);
    expect(check(levelAllowed, curator, { confidentiality: 3 })).toBe(false);
    expect(check(levelAllowed, curator, {})).toBe(false);
    expect(check(levelAllowed, role('curator', A, { level: 3 }), { confidentiality: 3 })).toBe(true);
  });

  it('routedOnly and escalatedOnly: only an explicit true counts', () => {
    for (const [p, attr] of [
      [routedOnly, 'routed'],
      [escalatedOnly, 'escalated'],
    ] as const) {
      expect(check(p, curator, { [attr]: true })).toBe(true);
      expect(check(p, curator, { [attr]: false })).toBe(false);
      expect(check(p, curator, {})).toBe(false);
    }
  });

  it('returnedOnly: only the state code returned counts (slice 1.4, the author resubmitting)', () => {
    const author = role('author', A);
    expect(check(returnedOnly, author, { state: 'returned' })).toBe(true);
    for (const state of ['active', 'rejected', 'withdrawn', 'Returned', '', undefined])
      expect(check(returnedOnly, author, { state }), String(state)).toBe(false);
  });

  it('inLineScope: a role for every line covers any record whose line was looked up', () => {
    const everyLine = role('curator', A, { line: null });
    expect(check(inLineScope, everyLine, { businessLineId: LINE_1 })).toBe(true);
    expect(check(inLineScope, everyLine, { businessLineId: null })).toBe(true);
    expect(check(inLineScope, everyLine, {})).toBe(false);
    expect(check(inLineScope, curator, { businessLineId: LINE_1 })).toBe(true);
    expect(check(inLineScope, curator, { businessLineId: LINE_2 })).toBe(false);
    expect(check(inLineScope, curator, { businessLineId: null })).toBe(false);
    expect(check(inLineScope, curator, {})).toBe(false);
  });

  it('inDepartmentScope: the same department, and a role without one matches nothing', () => {
    const member = role('department_member', A, { department: DEPT_1 });
    expect(check(inDepartmentScope, member, { departmentId: DEPT_1 })).toBe(true);
    expect(check(inDepartmentScope, member, { departmentId: DEPT_2 })).toBe(false);
    expect(check(inDepartmentScope, member, { departmentId: null })).toBe(false);
    expect(check(inDepartmentScope, member, {})).toBe(false);
    const noDepartment = role('department_member', A, { department: null });
    expect(check(inDepartmentScope, noDepartment, { departmentId: null })).toBe(false);
    expect(check(inDepartmentScope, noDepartment, { departmentId: DEPT_1 })).toBe(false);
  });

  it('assignedCurator: only the curator the record names', () => {
    expect(check(assignedCurator, curator, { curatorId: ME })).toBe(true);
    expect(check(assignedCurator, curator, { curatorId: SOMEONE_ELSE })).toBe(false);
    expect(check(assignedCurator, curator, { curatorId: null })).toBe(false);
    expect(check(assignedCurator, curator, {})).toBe(false);
  });

  it('anyOf: at least one holds; with none listed, nothing is allowed', () => {
    const either = anyOf(assignedCurator, inLineScope);
    expect(check(either, curator, { curatorId: ME, businessLineId: LINE_2 })).toBe(true);
    expect(check(either, curator, { curatorId: SOMEONE_ELSE, businessLineId: LINE_1 })).toBe(true);
    expect(check(either, curator, { curatorId: SOMEONE_ELSE, businessLineId: LINE_2 })).toBe(false);
    expect(check(either, curator, {})).toBe(false);
    expect(check(anyOf(), curator, { curatorId: ME, businessLineId: LINE_1 })).toBe(false);
  });
});

// Stand-in for topic.decide (§C.2) on an existing action that curators and top executives hold:
// curator: routedOnly, and assignedCurator or inLineScope; top executive: escalatedOnly; both
// levelAllowed. Protocol office and auditor hold the action with no relation listed.
const ACTION: RoleAction = 'user.read';
const DECIDE_LIKE: RelationTable = {
  [ACTION]: {
    curator: [routedOnly, anyOf(assignedCurator, inLineScope), levelAllowed],
    top_executive: [escalatedOnly, levelAllowed],
  },
};
const policy = policyWith(DECIDE_LIKE);

/** A routed, escalated C1 record of company A on line 1, assigned to someone else. */
const RECORD: Resource = {
  companyId: A,
  confidentiality: 1,
  businessLineId: LINE_1,
  departmentId: DEPT_1,
  curatorId: SOMEONE_ELSE,
  routed: true,
  escalated: true,
};

describe('grants with relations', () => {
  const curator = actor([role('curator', A, { level: 2, line: LINE_1 })]);
  const topExec = actor([role('top_executive', H, { level: 3 })]);

  it('allows when the matrix role, the company scope and every listed predicate agree', () => {
    expect(policy.can(curator, ACTION, RECORD)).toBe(true);
    expect(policy.can(topExec, ACTION, RECORD)).toBe(true);
    expect(policy.actingRole(curator, ACTION, RECORD)?.role).toBe('curator');
  });

  it.each([
    ['not routed', { routed: false }],
    ['routing not looked up', { routed: undefined }],
    ['another line and not assigned', { businessLineId: LINE_2 }],
    ['line not looked up and not assigned', { businessLineId: undefined }],
    ['level above the role', { confidentiality: 3 as const }],
    ['level not looked up', { confidentiality: undefined }],
    ['company outside the scope', { companyId: B }],
    ['company not looked up (null)', { companyId: null }],
  ])('refuses the curator: %s', (_label, change) => {
    const resource = { ...RECORD, ...change } as Resource;
    expect(policy.can(curator, ACTION, resource)).toBe(false);
    expect(policy.actingRole(curator, ACTION, resource)).toBeNull();
  });

  it('lets the assigned curator decide outside their line', () => {
    expect(policy.can(curator, ACTION, { ...RECORD, businessLineId: LINE_2, curatorId: ME })).toBe(true);
  });

  it('refuses the top executive on a record that is not escalated or above their level', () => {
    expect(policy.can(topExec, ACTION, { ...RECORD, escalated: false })).toBe(false);
    expect(policy.can(topExec, ACTION, { ...RECORD, escalated: undefined })).toBe(false);
    const levelOne = actor([role('top_executive', H, { level: 1 })]);
    expect(policy.can(levelOne, ACTION, { ...RECORD, confidentiality: 2 })).toBe(false);
  });

  it('leaves roles with no relation listed to the matrix alone', () => {
    const office = actor([role('protocol_office', A)]);
    expect(policy.can(office, ACTION, { companyId: A })).toBe(true);
    expect(policy.can(office, ACTION, { companyId: B })).toBe(false);
  });

  it('still needs a second factor for staff roles', () => {
    const without2fa = actor([role('curator', A, { level: 2, line: LINE_1 })], { twoFactorEnabled: false });
    expect(policy.can(without2fa, ACTION, RECORD)).toBe(false);
  });

  it('acts under the role whose relations hold when a person holds several', () => {
    // A curator on line 2 and a top executive: only the top executive role passes on this record.
    const both = actor([role('curator', A, { line: LINE_2 }), role('top_executive', H, { level: 3 })]);
    expect(policy.actingRole(both, ACTION, RECORD)?.role).toBe('top_executive');
    expect(policy.actingRole(both, ACTION, { ...RECORD, escalated: false })).toBeNull();
  });

  it('names only roles the matrix grants, in the stand-in table and in the table in force', () => {
    for (const table of [DECIDE_LIKE, RELATIONS]) {
      for (const [action, byRole] of Object.entries(table) as [RoleAction, Record<string, unknown>][]) {
        for (const code of Object.keys(byRole)) expect(rolesFor(action)).toContain(code);
      }
    }
  });

  it('has the relations of slices 1.3 and 1.4 in force (§C.2), and other actions answer by the matrix alone', () => {
    expect(Object.keys(RELATIONS).sort()).toEqual(
      [
        'attachment.read',
        'topic.decide',
        'topic.declare_conflict',
        'topic.escalate',
        'topic.mark_meeting',
        'topic.read',
        'topic.read_author_identity',
        'topic.read_log',
        'topic.read_parties_for_conflict',
        'topic.resubmit',
        'topic.route',
        'topic.write_canonical',
      ].sort(),
    );
    // The protocol office: its level on every topic action it holds (route and canonical text included,
    // a dated deviation of slice 1.4: fail closed).
    const office = actor([role('protocol_office', H, { level: 1 })]);
    for (const action of [
      'topic.read',
      'attachment.read',
      'topic.read_author_identity',
      'topic.read_log',
      'topic.route',
      'topic.write_canonical',
    ] as const) {
      expect(can(office, action, { companyId: A, confidentiality: 1 }), action).toBe(true);
      expect(can(office, action, { companyId: A, confidentiality: 2 }), action).toBe(false);
      expect(can(office, action, { companyId: A }), action).toBe(false);
    }
    // The curator decides as the stand-in table says, and reads what they may decide on.
    const curator = actor([role('curator', A, { level: 2, line: LINE_1 })]);
    for (const action of [
      'topic.read',
      'topic.decide',
      'topic.declare_conflict',
      'topic.read_parties_for_conflict',
      'topic.escalate',
      // Slice 1.5: the curator marks a meeting on a topic they read as curator.
      'topic.mark_meeting',
    ] as const) {
      expect(can(curator, action, RECORD), action).toBe(true);
      expect(can(curator, action, { ...RECORD, routed: false }), action).toBe(false);
      expect(can(curator, action, { ...RECORD, businessLineId: LINE_2 }), action).toBe(false);
      expect(can(curator, action, { ...RECORD, businessLineId: LINE_2, curatorId: ME }), action).toBe(true);
      expect(can(curator, action, { ...RECORD, confidentiality: 3 }), action).toBe(false);
    }
    for (const action of ['topic.route', 'topic.read_log', 'topic.read_author_identity'] as const)
      expect(can(curator, action, RECORD), action).toBe(false);
    // The top executive reads any topic up to its level and decides only an escalated one; never escalates.
    const topExec = actor([role('top_executive', H, { level: 2 })]);
    expect(can(topExec, 'topic.read', { ...RECORD, escalated: false })).toBe(true);
    expect(can(topExec, 'topic.read_log', { ...RECORD, escalated: false })).toBe(true);
    for (const action of [
      'topic.decide',
      'topic.declare_conflict',
      'topic.read_parties_for_conflict',
    ] as const) {
      expect(can(topExec, action, RECORD), action).toBe(true);
      expect(can(topExec, action, { ...RECORD, escalated: false }), action).toBe(false);
      expect(can(topExec, action, { ...RECORD, confidentiality: 3 }), action).toBe(false);
    }
    expect(can(topExec, 'topic.escalate', RECORD)).toBe(false);
    // Slice 1.5: the top executive marks a meeting on any topic up to its level, escalated or not.
    expect(can(topExec, 'topic.mark_meeting', { ...RECORD, escalated: false })).toBe(true);
    expect(can(topExec, 'topic.mark_meeting', { ...RECORD, confidentiality: 3 })).toBe(false);
    for (const code of ['protocol_office', 'department_member', 'auditor'] as const) {
      expect(can(actor([role(code, H, { level: 3 })]), 'topic.mark_meeting', RECORD), code).toBe(false);
    }
    // The department member reads routed topics of their line and department, and decides nothing.
    const member = actor([role('department_member', A, { level: 2, line: LINE_1, department: DEPT_1 })]);
    expect(can(member, 'topic.read', RECORD)).toBe(true);
    expect(can(member, 'topic.read', { ...RECORD, departmentId: DEPT_2 })).toBe(false);
    expect(can(member, 'topic.read', { ...RECORD, routed: false })).toBe(false);
    expect(can(member, 'topic.read', { ...RECORD, businessLineId: LINE_2 })).toBe(false);
    expect(can(member, 'topic.decide', RECORD)).toBe(false);
    // The auditor reads, sees the author and the log, and decides nothing; the finance confirmer reads no topic.
    const auditor = actor([role('auditor', H, { level: 3 })]);
    for (const action of ['topic.read', 'topic.read_author_identity', 'topic.read_log'] as const)
      expect(can(auditor, action, RECORD), action).toBe(true);
    expect(can(auditor, 'topic.decide', RECORD)).toBe(false);
    expect(can(actor([role('finance_confirmer', H, { level: 3 })]), 'topic.read', RECORD)).toBe(false);
    // The author: their own topic only; resubmits only while it is returned; never decides.
    const author = actor([role('author', A)], { twoFactorEnabled: false });
    const own = { companyId: A, ownerId: ME };
    expect(can(author, 'topic.resubmit', { ...own, state: 'returned' })).toBe(true);
    for (const state of ['active', 'rejected', undefined])
      expect(can(author, 'topic.resubmit', { ...own, state }), String(state)).toBe(false);
    expect(can(author, 'topic.resubmit', { ...own, ownerId: SOMEONE_ELSE, state: 'returned' })).toBe(false);
    expect(can(author, 'topic.write_canonical', own)).toBe(true);
    expect(can(author, 'topic.write_canonical', { ...own, ownerId: SOMEONE_ELSE })).toBe(false);
    expect(can(author, 'topic.decide', { ...RECORD, ownerId: ME })).toBe(false);
    // Actions without relations still answer by the matrix alone.
    const curatorElsewhere = actor([role('curator', A, { line: LINE_2 })]);
    expect(can(curatorElsewhere, ACTION, { ...RECORD, routed: false, escalated: false })).toBe(true);
  });
});

describe('self actions', () => {
  const nobody = actor([]);
  const staffWithout2fa = actor([role('protocol_office', H)], { twoFactorEnabled: false });
  const author = actor([role('author', A)]);

  it('are actions of their own, outside the role matrix', () => {
    expect([...SELF_ACTIONS].sort()).toEqual(['consent.grant', 'consent.withdraw', 'dsr.create']);
    for (const action of SELF_ACTIONS) {
      expect(isSelfAction(action)).toBe(true);
      expect(ACTIONS).toContain(action);
      expect(ROLE_ACTIONS as readonly string[]).not.toContain(action);
    }
    for (const action of ROLE_ACTIONS) expect(isSelfAction(action)).toBe(false);
  });

  it.each(SELF_ACTIONS)('%s: anyone signed in, on their own record only', (action) => {
    for (const who of [nobody, staffWithout2fa, author]) {
      expect(can(who, action, { ownerId: ME })).toBe(true);
      // No company scope is needed, whatever the record's company.
      expect(can(who, action, { ownerId: ME, companyId: B })).toBe(true);
      expect(can(who, action, { ownerId: SOMEONE_ELSE })).toBe(false);
      expect(can(who, action, { ownerId: null })).toBe(false);
      expect(can(who, action, {})).toBe(false);
      expect(actingRole(who, action, { ownerId: ME })).toBeNull();
    }
  });

  it.each(SELF_ACTIONS)('%s: no role reaches another person’s record', (action) => {
    const office = actor([role('protocol_office', H, { level: 3 })]);
    expect(can(office, action, { ownerId: SOMEONE_ELSE, companyId: A })).toBe(false);
    let error: unknown;
    try {
      authorize(staffWithout2fa, action, { ownerId: SOMEONE_ELSE });
    } catch (e) {
      error = e;
    }
    // A second factor would not help, so the message never asks for one.
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('not_permitted');
    expect(() => authorize(author, action, { ownerId: ME })).not.toThrow();
  });
});

// Review of slice 1.1: a role action decided without the record's company, or an owner-only role
// without the record's owner, must fail closed. Before the fix, can(curator, 'access_code.revoke', {})
// and can(curator, 'user.read', {}) were true (evidence in docs/research/12-stage-1-spikes.md).
describe('attributes that were not looked up fail closed', () => {
  const holdingOffice = actor([role('protocol_office', H, { level: 3 })]);
  const curator = actor([role('curator', A, { level: 2, line: LINE_1 })]);

  it.each(ROLE_ACTIONS)('%s: no role allows it on a record whose company is undefined or null', (action) => {
    for (const code of rolesFor(action)) {
      // A role in the holding reaches every company, so only the missing company can refuse.
      const who = actor([role(code, H, { level: 3 })]);
      for (const companyId of [undefined, null]) {
        const resource: Resource = { companyId, ownerId: ME };
        expect(can(who, action, resource)).toBe(false);
        expect(actingRole(who, action, resource)).toBeNull();
        expect(policy.can(who, action, resource)).toBe(false);
        expect(() => authorize(who, action, resource)).toThrow(ForbiddenError);
      }
      // With every attribute looked up and every relation holding, the same role is allowed.
      const full = actor([role(code, H, { level: 3, department: DEPT_1 })]);
      expect(can(full, action, { ...RECORD, ownerId: ME, state: 'returned' }), `${code} ${action}`).toBe(
        true,
      );
    }
  });

  it('an owner-only role needs the owner looked up and equal to the actor', () => {
    for (const action of ['access_code.list', 'access_code.revoke'] as const) {
      expect(can(curator, action, { companyId: A, ownerId: ME })).toBe(true);
      for (const ownerId of [undefined, null, SOMEONE_ELSE, '']) {
        expect(can(curator, action, { companyId: A, ownerId })).toBe(false);
        expect(actingRole(curator, action, { companyId: A, ownerId })).toBeNull();
      }
      // A role without the owner-only rule does not need the owner.
      expect(can(holdingOffice, action, { companyId: A })).toBe(true);
    }
  });

  it('the upper bound before a record is known is asked for by name, and only by role actions', () => {
    expect(canInAnyCompany(curator, 'access_code.revoke')).toBe(true);
    expect(canInAnyCompany(curator, 'config.propose')).toBe(false);
    expect(canInAnyCompany(actor([role('author', A)]), 'dictionary.read')).toBe(false);
    // Staff without a second factor: refused, with the message that asks for one.
    const without2fa = actor([role('protocol_office', H)], { twoFactorEnabled: false });
    expect(canInAnyCompany(without2fa, 'config.propose')).toBe(false);
    let error: unknown;
    try {
      authorizeInAnyCompany(without2fa, 'config.propose');
    } catch (e) {
      error = e;
    }
    expect((error as ForbiddenError).reason).toBe('two_factor_required');
    // A role whose scope is empty (its company closed) reaches no company.
    const emptyScope = actor([{ ...role('protocol_office', A), scopeCompanyIds: [] }]);
    expect(canInAnyCompany(emptyScope, 'config.propose')).toBe(false);
  });

  it('the matrix, the owner-only rules and the relations cannot be changed at run time', () => {
    expect(Object.isFrozen(RELATIONS)).toBe(true);
    expect(() => {
      (RELATIONS as Record<string, unknown>)['user.read'] = { curator: [] };
    }).toThrow(TypeError);
    expect(Object.keys(RELATIONS)).toContain('topic.decide');
    const officeRules = RELATIONS['topic.read']?.protocol_office as Predicate[];
    expect(() => officeRules.push(() => true)).toThrow(TypeError);
    expect(() => (rolesFor('dictionary.write') as RoleCode[]).push('author')).toThrow(TypeError);
    expect(rolesFor('dictionary.write')).toEqual(['protocol_office']);
    // A table given to policyWith is frozen to its last array too.
    const curatorRules = DECIDE_LIKE[ACTION]?.curator as Predicate[];
    expect(Object.isFrozen(DECIDE_LIKE)).toBe(true);
    expect(() => curatorRules.push(() => true)).toThrow(TypeError);
    expect(() => {
      (DECIDE_LIKE[ACTION] as Record<string, unknown>).department_member = [];
    }).toThrow(TypeError);
  });
});
