import { describe, expect, it } from 'vitest';
import {
  ROLE_ACTIONS as ACTIONS,
  type RoleAction as Action,
  actingRole,
  authorize,
  authorizeInAnyCompany,
  can,
  canInAnyCompany,
  companyScope,
  effectiveRoles,
  ForbiddenError,
  maxLevelFor,
  rolesFor,
  scope,
} from '../src/modules/access/policy';
import type { Actor, ActorRole } from '../src/modules/access/types';
import { DomainError } from '../src/platform/errors';
import type { RoleCode } from '../src/platform/schema';

// Table-driven tests of the single decision point (ADR 0006). The expected table is written out
// here on purpose: a change to the policy matrix must be made twice, in the module and in this table.
//
// Fictional tree: holding H with companies A and B; A1 is a subsidiary of A. A role's scope is its
// company and every descendant, as loadActor derives it.

const H = '00000000-0000-7000-8000-000000000001';
const A = '00000000-0000-7000-8000-00000000000a';
const A1 = '00000000-0000-7000-8000-0000000000a1';
const B = '00000000-0000-7000-8000-00000000000b';
const SCOPE: Record<string, string[]> = { [H]: [H, A, A1, B], [A]: [A, A1], [A1]: [A1], [B]: [B] };

const ME = '00000000-0000-7000-8000-0000000000e1';
const DEPT = '00000000-0000-7000-8000-0000000000d1';
const SOMEONE_ELSE = '00000000-0000-7000-8000-0000000000e2';

const ROLES: readonly RoleCode[] = [
  'author',
  'top_executive',
  'curator',
  'department_member',
  'protocol_office',
  'auditor',
  'finance_confirmer',
];

/** Expected: which roles may perform each action (inside the role's scope). */
const EXPECTED: Record<Action, readonly RoleCode[]> = {
  'dictionary.read': [
    'top_executive',
    'curator',
    'department_member',
    'protocol_office',
    'auditor',
    'finance_confirmer',
  ],
  'dictionary.write': ['protocol_office'],
  'company.write': ['protocol_office'],
  'config.read': [
    'top_executive',
    'curator',
    'department_member',
    'protocol_office',
    'auditor',
    'finance_confirmer',
  ],
  'config.propose': ['protocol_office'],
  'config.approve': ['top_executive', 'protocol_office'],
  'access_code.issue': ['curator', 'protocol_office'],
  'access_code.list': ['curator', 'protocol_office', 'auditor'],
  'access_code.revoke': ['curator', 'protocol_office'],
  'audit.read': ['top_executive', 'protocol_office', 'auditor'],
  'audit.verify': ['top_executive', 'protocol_office', 'auditor'],
  'user.read': ['top_executive', 'curator', 'protocol_office', 'auditor'],
  'membership.grant': ['protocol_office'],
  'membership.end': ['protocol_office'],
  'dsr.read': ['protocol_office', 'auditor'],
  'dsr.handle': ['protocol_office'],
  'submission.create': ['author'],
  'submission.read': ['author'],
  'submission.edit': ['author'],
  'submission.confirm': ['author'],
  // Slice 1.4 (§C.2): every staff role but the finance confirmer reads topics; the decision lane.
  'topic.read': ['author', 'top_executive', 'curator', 'department_member', 'protocol_office', 'auditor'],
  'attachment.read': [
    'author',
    'top_executive',
    'curator',
    'department_member',
    'protocol_office',
    'auditor',
  ],
  'topic.read_author_identity': ['protocol_office', 'auditor'],
  'topic.read_parties_for_conflict': ['top_executive', 'curator'],
  'topic.read_log': ['top_executive', 'protocol_office', 'auditor'],
  'topic.route': ['protocol_office'],
  'topic.write_canonical': ['author', 'protocol_office'],
  'topic.declare_conflict': ['top_executive', 'curator'],
  'topic.decide': ['top_executive', 'curator'],
  'topic.escalate': ['curator'],
  'topic.resubmit': ['author'],
  // Slice 1.5 (§C.2): meeting marks, the Today screen and the registry.
  'topic.mark_meeting': ['top_executive', 'curator'],
  'dashboard.read': ['top_executive', 'protocol_office'],
  'registry.read': ['top_executive', 'protocol_office', 'auditor'],
};

/**
 * The attributes of a record on which every relation of §C.2 holds for the roles of this table: level
 * C1, routed and escalated, on the role's line (every line) and the department member's department,
 * assigned to someone else, returned for rework. Relations themselves are tested in
 * tests/access-policy-stage1.test.ts; this table tests the matrix, the scope and the owner-only rules.
 */
const ATTRS = {
  confidentiality: 1,
  routed: true,
  escalated: true,
  businessLineId: null,
  departmentId: DEPT,
  curatorId: SOMEONE_ELSE,
  state: 'returned',
} as const;

/** Curators act only on records they created, authors only on their own proposals, for these actions. */
const OWNER_ONLY: Partial<Record<Action, readonly RoleCode[]>> = {
  'access_code.list': ['curator'],
  'access_code.revoke': ['curator'],
  'submission.create': ['author'],
  'submission.read': ['author'],
  'submission.edit': ['author'],
  'submission.confirm': ['author'],
  'topic.read': ['author'],
  'attachment.read': ['author'],
  'topic.write_canonical': ['author'],
  'topic.resubmit': ['author'],
};

function role(code: RoleCode, companyId: string, level = 1): ActorRole {
  return {
    role: code,
    companyId,
    businessLineId: null,
    // A department member belongs to a department (inDepartmentScope matches no role without one).
    departmentId: code === 'department_member' ? DEPT : null,
    maxConfidentiality: level,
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

const cases = ACTIONS.flatMap((action) =>
  ROLES.map((r) => ({ action, role: r, allowed: EXPECTED[action].includes(r) })),
);

describe('policy matrix', () => {
  it('has an expected row for every action, and the module agrees with it', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...ACTIONS].sort());
    for (const action of ACTIONS) expect([...rolesFor(action)].sort()).toEqual([...EXPECTED[action]].sort());
  });

  it.each(cases)('$role in A: $action on a record of A → $allowed', ({ action, role: code, allowed }) => {
    const who = actor([role(code, A)]);
    // Owner-only roles act on their own records.
    expect(can(who, action, { companyId: A, ownerId: ME, ...ATTRS })).toBe(allowed);
    if (allowed) expect(() => authorize(who, action, { companyId: A, ownerId: ME, ...ATTRS })).not.toThrow();
    else
      expect(() => authorize(who, action, { companyId: A, ownerId: ME, ...ATTRS })).toThrow(ForbiddenError);
  });

  it.each(cases)(
    '$role in A: $action reaches the subsidiary A1 → $allowed',
    ({ action, role: code, allowed }) => {
      expect(can(actor([role(code, A)]), action, { companyId: A1, ownerId: ME, ...ATTRS })).toBe(allowed);
    },
  );

  it.each(cases)('$role in A: $action never reaches company B or the holding', ({ action, role: code }) => {
    const who = actor([role(code, A)]);
    expect(can(who, action, { companyId: B, ownerId: ME, ...ATTRS })).toBe(false);
    expect(can(who, action, { companyId: H, ownerId: ME, ...ATTRS })).toBe(false);
  });

  it.each(cases)(
    '$role in the holding: $action reaches every company → $allowed',
    ({ action, role: code, allowed }) => {
      const who = actor([role(code, H)]);
      for (const c of [H, A, A1, B])
        expect(can(who, action, { companyId: c, ownerId: ME, ...ATTRS })).toBe(allowed);
    },
  );

  it.each(cases)(
    '$role in A1 (subsidiary): $action does not reach the parent A',
    ({ action, role: code }) => {
      expect(can(actor([role(code, A1)]), action, { companyId: A, ownerId: ME, ...ATTRS })).toBe(false);
    },
  );

  it('an actor without roles may do nothing', () => {
    for (const action of ACTIONS) {
      expect(can(actor([]), action, {})).toBe(false);
      expect(can(actor([]), action, { companyId: A })).toBe(false);
      expect(canInAnyCompany(actor([]), action)).toBe(false);
    }
  });

  it('authors hold no permission of the matrix on a record that is not their own', () => {
    for (const twoFactorEnabled of [true, false]) {
      for (const action of ACTIONS) {
        const who = actor([role('author', A)], { twoFactorEnabled });
        expect(can(who, action, { companyId: A })).toBe(false);
        expect(can(who, action, { companyId: A, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(false);
      }
    }
  });

  it('authors act on their own submissions and topics without a second factor (slice 1.3)', () => {
    const authorActions = ACTIONS.filter((action) => EXPECTED[action].includes('author'));
    expect(authorActions.sort()).toEqual(
      [
        'attachment.read',
        'submission.confirm',
        'submission.create',
        'submission.edit',
        'submission.read',
        'topic.read',
        // Slice 1.4: the canonical English text of their own topic, and resubmission once returned.
        'topic.resubmit',
        'topic.write_canonical',
      ].sort(),
    );
    for (const action of authorActions) {
      const who = actor([role('author', A)], { twoFactorEnabled: false });
      expect(can(who, action, { companyId: A, ownerId: ME, state: 'returned' })).toBe(true);
      expect(can(who, action, { companyId: B, ownerId: ME, state: 'returned' })).toBe(false);
    }
  });
});

describe('owner-only rules', () => {
  const ownerOnlyCases = ACTIONS.flatMap((action) =>
    EXPECTED[action].map((r) => ({ action, role: r, ownerOnly: OWNER_ONLY[action]?.includes(r) ?? false })),
  );

  it.each(ownerOnlyCases)(
    '$role: $action on someone else’s record of A → allowed unless owner-only ($ownerOnly)',
    ({ action, role: code, ownerOnly }) => {
      const who = actor([role(code, A)]);
      expect(can(who, action, { companyId: A, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(!ownerOnly);
      expect(can(who, action, { companyId: A, ownerId: ME, ...ATTRS })).toBe(true);
    },
  );

  it('a curator revokes only codes they issued; the protocol office revokes any code of its company', () => {
    const curator = actor([role('curator', A)]);
    const office = actor([role('protocol_office', A)]);
    expect(can(curator, 'access_code.revoke', { companyId: A, ownerId: ME, ...ATTRS })).toBe(true);
    expect(can(curator, 'access_code.revoke', { companyId: A, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(false);
    expect(can(office, 'access_code.revoke', { companyId: A, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(true);
    expect(can(office, 'access_code.revoke', { companyId: B, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(false);
  });

  it('issuing is not owner-only: a curator issues for their own company and its subsidiaries only', () => {
    const curator = actor([role('curator', A)]);
    expect(can(curator, 'access_code.issue', { companyId: A })).toBe(true);
    expect(can(curator, 'access_code.issue', { companyId: A1 })).toBe(true);
    expect(can(curator, 'access_code.issue', { companyId: B })).toBe(false);
  });

  it('a role in one company does not lend its rights to another company (no combining)', () => {
    // Author in B and curator in A: may issue in A, not in B.
    const who = actor([role('author', B), role('curator', A)]);
    expect(can(who, 'access_code.issue', { companyId: A })).toBe(true);
    expect(can(who, 'access_code.issue', { companyId: B })).toBe(false);
    // Curator in A and auditor in B: lists everything in B, only own codes in A.
    const mixed = actor([role('curator', A), role('auditor', B)]);
    expect(can(mixed, 'access_code.list', { companyId: B, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(true);
    expect(can(mixed, 'access_code.list', { companyId: A, ownerId: SOMEONE_ELSE, ...ATTRS })).toBe(false);
    expect(can(mixed, 'access_code.revoke', { companyId: B, ownerId: ME, ...ATTRS })).toBe(false);
  });
});

describe('staff without a second factor', () => {
  // Authors need no second factor (ADR 0006): their rows are in the policy matrix tests above.
  const staffCases = ACTIONS.flatMap((action) =>
    EXPECTED[action].filter((r) => r !== 'author').map((r) => ({ action, role: r })),
  );

  it.each(staffCases)(
    '$role without a second factor: $action is refused with two_factor_required',
    ({ action, role: code }) => {
      const who = actor([role(code, A)], { twoFactorEnabled: false });
      expect(can(who, action, { companyId: A, ownerId: ME, ...ATTRS })).toBe(false);
      let caught: unknown;
      try {
        authorize(who, action, { companyId: A, ownerId: ME, ...ATTRS });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(ForbiddenError);
      expect(caught).toBeInstanceOf(DomainError);
      expect((caught as ForbiddenError).reason).toBe('two_factor_required');
      expect((caught as ForbiddenError).code).toBe('errors.auth.two_factor_required');
      expect((caught as ForbiddenError).action).toBe(action);
    },
  );

  it('effectiveRoles keeps only author roles until the second factor is on', () => {
    const roles = [role('author', B), role('curator', A), role('protocol_office', A1)];
    expect(effectiveRoles(actor(roles, { twoFactorEnabled: false })).map((r) => r.role)).toEqual(['author']);
    expect(effectiveRoles(actor(roles)).map((r) => r.role)).toEqual(['author', 'curator', 'protocol_office']);
  });

  it('scopes, levels and acting roles ignore staff roles without a second factor', () => {
    const who = actor([role('protocol_office', A, 3)], { twoFactorEnabled: false });
    expect(scope(who, 'access_code.list')).toEqual({ kind: 'none' });
    expect(companyScope(who, 'access_code.list')).toEqual({ all: [], ownOnly: [] });
    expect(maxLevelFor(who, 'membership.grant', A)).toBe(0);
    expect(actingRole(who, 'membership.grant', { companyId: A })).toBeNull();
  });
});

describe('ForbiddenError', () => {
  it('is a DomainError with the forbidden message key and names only the action', () => {
    const who = actor([role('department_member', A)]);
    let caught: unknown;
    try {
      authorize(who, 'membership.grant', { companyId: A });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ForbiddenError);
    expect(caught).toBeInstanceOf(DomainError);
    const e = caught as ForbiddenError;
    expect(e.code).toBe('errors.forbidden');
    expect(e.reason).toBe('not_permitted');
    expect(e.message).toBe('forbidden: membership.grant');
    expect(e.message).not.toContain(A);
  });

  it('outside the role’s scope is not_permitted even without a second factor', () => {
    const who = actor([role('protocol_office', A)], { twoFactorEnabled: false });
    expect(() => authorize(who, 'membership.grant', { companyId: B })).toThrow(
      expect.objectContaining({ reason: 'not_permitted', code: 'errors.forbidden' }),
    );
  });
});

describe('acting role, levels and list scopes', () => {
  it('actingRole prefers a role without the owner-only restriction, then the highest level', () => {
    const who = actor([role('curator', A, 3), role('protocol_office', A, 1)]);
    expect(actingRole(who, 'access_code.revoke', { companyId: A, ownerId: ME, ...ATTRS })?.role).toBe(
      'protocol_office',
    );
    expect(actingRole(who, 'access_code.issue', { companyId: A })?.role).toBe('curator');
    expect(
      actingRole(who, 'access_code.revoke', { companyId: A, ownerId: SOMEONE_ELSE, ...ATTRS })?.role,
    ).toBe('protocol_office');
    expect(
      actingRole(actor([role('curator', A)]), 'access_code.revoke', {
        companyId: A,
        ownerId: SOMEONE_ELSE,
        confidentiality: 1,
      }),
    ).toBeNull();
    expect(actingRole(who, 'access_code.issue', { companyId: B })).toBeNull();
  });

  it('maxLevelFor counts only roles that allow the action and cover the company', () => {
    const who = actor([role('curator', A, 2), role('protocol_office', B, 3), role('auditor', A, 3)]);
    expect(maxLevelFor(who, 'access_code.issue', A)).toBe(2);
    expect(maxLevelFor(who, 'access_code.issue', A1)).toBe(2);
    expect(maxLevelFor(who, 'access_code.issue', B)).toBe(3);
    expect(maxLevelFor(who, 'membership.grant', A)).toBe(0);
    expect(maxLevelFor(who, 'access_code.list', A)).toBe(3);
    expect(maxLevelFor(who, 'access_code.issue', H)).toBe(0);
  });

  it('scope lists the companies of roles that allow the action; ownerOnly only if every role is owner-only', () => {
    expect(scope(actor([role('curator', A)]), 'access_code.list')).toEqual({
      kind: 'companies',
      companyIds: [A, A1],
      ownerOnly: true,
    });
    const mixed = scope(actor([role('curator', A), role('auditor', B)]), 'access_code.list');
    expect(mixed).toMatchObject({ kind: 'companies', ownerOnly: false });
    expect(mixed.kind === 'companies' ? [...mixed.companyIds].sort() : []).toEqual([A, A1, B].sort());
    expect(scope(actor([role('department_member', A)]), 'access_code.list')).toEqual({ kind: 'none' });
  });

  it('companyScope splits companies into all records and own records only', () => {
    const r = companyScope(
      actor([role('curator', A), role('auditor', B), role('protocol_office', A1)]),
      'access_code.list',
    );
    expect([...r.all].sort()).toEqual([A1, B].sort());
    expect(r.ownOnly).toEqual([A]);
    expect(companyScope(actor([role('curator', A)]), 'access_code.issue')).toEqual({
      all: [A, A1],
      ownOnly: [],
    });
  });

  it('a record without its company fails closed; the any-company check is explicit', () => {
    const office = actor([role('protocol_office', A)]);
    // Leaving the company out is never "any company" (review of slice 1.1): undefined and null fail.
    expect(can(office, 'dictionary.write', {})).toBe(false);
    expect(can(office, 'dictionary.write', { companyId: undefined })).toBe(false);
    expect(can(office, 'dictionary.write', { companyId: null })).toBe(false);
    expect(can(actor([role('protocol_office', H)]), 'dictionary.write', { companyId: null })).toBe(false);
    // Holding-wide records are passed with the holding's id.
    expect(can(actor([role('protocol_office', H)]), 'dictionary.write', { companyId: H })).toBe(true);
    // Before a record is known, the caller asks for the upper bound by name.
    expect(canInAnyCompany(office, 'dictionary.write')).toBe(true);
    expect(canInAnyCompany(actor([role('curator', A)]), 'dictionary.write')).toBe(false);
    expect(() => authorizeInAnyCompany(office, 'dictionary.write')).not.toThrow();
    expect(() => authorizeInAnyCompany(actor([role('curator', A)]), 'dictionary.write')).toThrow(
      ForbiddenError,
    );
  });
});
