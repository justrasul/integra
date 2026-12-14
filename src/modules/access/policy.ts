import { DomainError } from '@/platform/errors';
import type { RoleCode } from '@/platform/schema';
import type { Actor, ActorRole } from './types';

// The one place where "who may do what" is decided (ADR 0006). Row-level security in the database
// is the backstop for company isolation; this module is the primary check and must be called by
// every server action and service before acting. Keep the matrix in step with the policies in
// db/migrations and with the table-driven tests (tests/access-policy.test.ts).
//
// Staff roles count only while the person has a second factor (ADR 0006: staff must use one); the
// database applies the same rule in tema.actor_role_company_ids. Authors need none.
//
// Every decision fails closed. A role action needs the record's company as a string inside the role's
// scope: an undefined company (not looked up) is refused like null. An owner-only role needs the
// record's owner as a string equal to the actor. Checks that have no record yet (navigation, a role
// gate before validation, the upper bound of a list filter) say so explicitly with canInAnyCompany()
// or authorizeInAnyCompany(), never by leaving the company out (review of slice 1.1).
//
// Stage 1 (docs/plans/stage-1.md §C.1) adds three things on top of the role matrix:
//   1. resource attributes (confidentiality level, curator, business line, department, routed,
//      escalated); an attribute a rule needs that is undefined fails closed, as the company does;
//   2. relation predicates per action and role (RELATIONS): grants() needs the matrix role, the company
//      scope, the owner-only rule and every predicate listed for the action and that role;
//   3. self actions (SELF_ACTIONS) that any signed-in person may take on their own record only.
// The mechanism landed before any action used it; the slices that add topic actions fill RELATIONS,
// each with its SQL twin (slice 1.3: the topic policies; slice 1.4: tema.actor_topic_grants, which the
// topic policy, tema.topic_rights and the topic-moving functions use).

/** Actions decided by the role matrix. */
export const ROLE_ACTIONS = [
  'dictionary.read',
  'dictionary.write',
  'company.write',
  'config.read',
  'config.propose',
  'config.approve',
  'access_code.issue',
  'access_code.list',
  'access_code.revoke',
  'audit.read',
  'audit.verify',
  'user.read',
  'membership.grant',
  'membership.end',
  'dsr.read',
  'dsr.handle',
  'submission.create',
  'submission.read',
  'submission.edit',
  'submission.confirm',
  'topic.read',
  'attachment.read',
  'topic.read_author_identity',
  'topic.read_parties_for_conflict',
  'topic.read_log',
  'topic.route',
  'topic.write_canonical',
  'topic.declare_conflict',
  'topic.decide',
  'topic.escalate',
  'topic.resubmit',
  'topic.mark_meeting',
  'dashboard.read',
  'registry.read',
] as const;

export type RoleAction = (typeof ROLE_ACTIONS)[number];

/**
 * Actions any signed-in person may take on their own record, whatever roles they hold (§C.1 item 3):
 * allowed only when resource.ownerId is the actor. They need no company scope and no second factor.
 */
export const SELF_ACTIONS = ['consent.grant', 'consent.withdraw', 'dsr.create'] as const;

export type SelfAction = (typeof SELF_ACTIONS)[number];

export const ACTIONS = [...ROLE_ACTIONS, ...SELF_ACTIONS] as const;

export type Action = RoleAction | SelfAction;

export function isSelfAction(action: Action): action is SelfAction {
  return (SELF_ACTIONS as readonly string[]).includes(action);
}

const MATRIX: Readonly<Record<RoleAction, readonly RoleCode[]>> = deepFreeze({
  'dictionary.read': [
    'protocol_office',
    'auditor',
    'top_executive',
    'curator',
    'department_member',
    'finance_confirmer',
  ],
  'dictionary.write': ['protocol_office'],
  'company.write': ['protocol_office'],
  'config.read': [
    'protocol_office',
    'auditor',
    'top_executive',
    'curator',
    'department_member',
    'finance_confirmer',
  ],
  'config.propose': ['protocol_office'],
  'config.approve': ['top_executive', 'protocol_office'],
  'access_code.issue': ['protocol_office', 'curator'],
  'access_code.list': ['protocol_office', 'curator', 'auditor'],
  'access_code.revoke': ['protocol_office', 'curator'],
  'audit.read': ['auditor', 'protocol_office', 'top_executive'],
  'audit.verify': ['auditor', 'protocol_office', 'top_executive'],
  'user.read': ['protocol_office', 'auditor', 'top_executive', 'curator'],
  'membership.grant': ['protocol_office'],
  'membership.end': ['protocol_office'],
  // The register of data-subject requests (§C.2; slice 1.2): read by the protocol office and the
  // auditor, answered or refused by the protocol office, in their company scope. RLS twin:
  // data_subject_requests_app_read and _app_update (20261214110000_data_subject_requests.sql).
  'dsr.read': ['protocol_office', 'auditor'],
  'dsr.handle': ['protocol_office'],
  // Intake and topics (§C.2; slice 1.3). The author acts on their own submission and topic only
  // (OWNER_ONLY_FOR), in the company of their author membership; authors need no second factor. In this
  // slice only the protocol office reads topics and their sources besides the author, at most at its
  // level (RELATIONS); the other staff rows of §C.2 arrive with routing in slice 1.4. RLS twins:
  // submissions_app_*, topics_app_read, content_segments_app_author_read and _app_topic_read
  // (20261214160000_intake.sql, 20261214170000_topics.sql).
  'submission.create': ['author'],
  'submission.read': ['author'],
  'submission.edit': ['author'],
  'submission.confirm': ['author'],
  // Slice 1.4 (§C.2, §B.4): every staff role but the finance confirmer reads a topic, with the relations
  // below. RLS twin: topics_app_read through tema.topic_visible_to_actor, and tema.actor_topic_grants for
  // every other action (20261214231100_decisions.sql); tests/access-rls-parity.test.ts compares the two.
  'topic.read': ['author', 'protocol_office', 'top_executive', 'auditor', 'curator', 'department_member'],
  'attachment.read': [
    'author',
    'protocol_office',
    'top_executive',
    'auditor',
    'curator',
    'department_member',
  ],
  // Who the author is (users row, display name): the protocol office and the auditor, a logged read.
  'topic.read_author_identity': ['protocol_office', 'auditor'],
  // The parties at the conflict step (tema.conflict_parties): exactly the topics the actor may decide on.
  'topic.read_parties_for_conflict': ['curator', 'top_executive'],
  // Actor IDs in the topic log extract (audit.topic_extract); everyone else sees role codes only.
  'topic.read_log': ['auditor', 'protocol_office', 'top_executive'],
  'topic.route': ['protocol_office'],
  // The human canonical English title and summary: the protocol office, or the author on their own topic.
  'topic.write_canonical': ['protocol_office', 'author'],
  'topic.declare_conflict': ['curator', 'top_executive'],
  'topic.decide': ['curator', 'top_executive'],
  'topic.escalate': ['curator'],
  'topic.resubmit': ['author'],
  // Slice 1.5 (§C.2): "meeting held" on the topics the curator or the top executive reads (RELATIONS;
  // SQL twin tema.actor_topic_grants, 20261214232000_meeting_marks.sql). The Today screen and the
  // registry are company-scoped lists (tema.dashboard_*, 20261214232100_dashboard_functions.sql; the
  // registry through topics_app_read): no relation, the level is applied per topic in the query.
  'topic.mark_meeting': ['curator', 'top_executive'],
  'dashboard.read': ['top_executive', 'protocol_office'],
  'registry.read': ['protocol_office', 'top_executive', 'auditor'],
});

/** Actions where a role may act only on records it owns (resource.ownerId): a curator's codes, an author's proposals. */
const OWNER_ONLY_FOR: Readonly<Partial<Record<RoleAction, readonly RoleCode[]>>> = deepFreeze({
  'access_code.revoke': ['curator'],
  'access_code.list': ['curator'],
  'submission.create': ['author'],
  'submission.read': ['author'],
  'submission.edit': ['author'],
  'submission.confirm': ['author'],
  'topic.read': ['author'],
  'attachment.read': ['author'],
  'topic.write_canonical': ['author'],
  'topic.resubmit': ['author'],
});

export interface Resource {
  /**
   * Company the record belongs to; for holding-wide records, the holding's id. Every role action
   * needs it: undefined (not looked up) and null both fail closed, as nobody's scope contains them.
   * Self actions do not use it.
   */
  companyId?: string | null;
  /**
   * Creator or owner of the record. Owner-only rules and self actions need it: undefined and null
   * both fail closed.
   */
  ownerId?: string | null;
  /** Confidentiality level of the record (C1 to C3), compared with the role's maxConfidentiality. */
  confidentiality?: 1 | 2 | 3;
  /** Curator the record is assigned to; null when none is. */
  curatorId?: string | null;
  /** Business line of the record; null when it has none. */
  businessLineId?: string | null;
  /** Department of the record; null when it has none. */
  departmentId?: string | null;
  /** The record has been routed to a company, line or curator. */
  routed?: boolean;
  /** The record is escalated to the top executive. */
  escalated?: boolean;
  /** The topic's state code (tema.topics.state: active, returned, rejected, ...); slice 1.4. */
  state?: string;
}

/**
 * A relation rule: a pure function of the actor, the role being tried and the resource. Each one
 * fails closed: an attribute it needs that is undefined (not looked up) gives false.
 */
export type Predicate = (actor: Actor, role: ActorRole, resource: Resource) => boolean;

/** The record's level is at most the role's level. */
export const levelAllowed: Predicate = (_actor, role, resource) =>
  resource.confidentiality !== undefined && resource.confidentiality <= role.maxConfidentiality;

/** The record has been routed (curator, department member). */
export const routedOnly: Predicate = (_actor, _role, resource) => resource.routed === true;

/** The role covers every line (businessLineId null) or exactly the record's line. */
export const inLineScope: Predicate = (_actor, role, resource) =>
  resource.businessLineId !== undefined &&
  (role.businessLineId === null ||
    (resource.businessLineId !== null && resource.businessLineId === role.businessLineId));

/** The role's department is the record's department; a role without a department matches none. */
export const inDepartmentScope: Predicate = (_actor, role, resource) =>
  role.departmentId !== null &&
  resource.departmentId !== undefined &&
  resource.departmentId !== null &&
  resource.departmentId === role.departmentId;

/** The actor is the record's assigned curator. */
export const assignedCurator: Predicate = (actor, _role, resource) =>
  typeof resource.curatorId === 'string' && resource.curatorId === actor.userId;

/** The record is escalated (the top executive deciding). */
export const escalatedOnly: Predicate = (_actor, _role, resource) => resource.escalated === true;

/** The topic is returned for rework (the author resubmitting); only that state code counts. */
export const returnedOnly: Predicate = (_actor, _role, resource) => resource.state === 'returned';

/** At least one of the predicates holds (for example a curator's `assignedCurator` or `inLineScope`). */
export function anyOf(...predicates: readonly Predicate[]): Predicate {
  return (actor, role, resource) => predicates.some((p) => p(actor, role, resource));
}

/** Relation predicates per action and role. Every predicate listed must hold. */
export type RelationTable = Readonly<
  Partial<Record<RoleAction, Readonly<Partial<Record<RoleCode, readonly Predicate[]>>>>>
>;

/** Freezes an object and everything it holds, so a table of rules cannot be changed at run time. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
  }
  return value;
}

/**
 * The relations in force. Each slice that adds a topic action lists its predicates here (§C.2), with
 * the SQL twin in its RLS policies and a row in tests/access-policy-stage1.test.ts. Frozen to the last
 * array: no code can add, drop or swap a rule after start (review of slice 1.1).
 * - Slice 1.3: the protocol office reads a topic and its sources only up to its level.
 * - Slice 1.4 (§C.2, §B.4): the other staff readers, routing, the canonical text, the conflict step,
 *   decisions, escalation, the log extract and resubmission. SQL twin: tema.actor_topic_grants
 *   (20261214231100_decisions.sql), the membership's level against the topic's at the topic's company
 *   or an ancestor. Two dated deviations from the §C.2 table (plan, slice 1.4 notes of 2026-12-14): a
 *   curator also reads the topics they are the assigned curator of (reading covers deciding), and
 *   topic.route and topic.write_canonical need levelAllowed (fail closed).
 * - Slice 1.5 (§C.2): topic.mark_meeting, for a curator the curator's read rule, for the top executive
 *   the level (SQL twin: the same function, 20261214232000_meeting_marks.sql).
 */
const CURATOR_ON_TOPIC: readonly Predicate[] = [
  levelAllowed,
  routedOnly,
  anyOf(assignedCurator, inLineScope),
];
const TOP_EXECUTIVE_ON_ESCALATED: readonly Predicate[] = [levelAllowed, escalatedOnly];
const STAFF_READ = {
  protocol_office: [levelAllowed],
  top_executive: [levelAllowed],
  auditor: [levelAllowed],
  curator: CURATOR_ON_TOPIC,
  department_member: [levelAllowed, routedOnly, inLineScope, inDepartmentScope],
};
export const RELATIONS: RelationTable = deepFreeze({
  'topic.read': STAFF_READ,
  'attachment.read': STAFF_READ,
  'topic.read_author_identity': { protocol_office: [levelAllowed], auditor: [levelAllowed] },
  'topic.read_log': {
    auditor: [levelAllowed],
    protocol_office: [levelAllowed],
    top_executive: [levelAllowed],
  },
  'topic.route': { protocol_office: [levelAllowed] },
  'topic.write_canonical': { protocol_office: [levelAllowed] },
  'topic.decide': { curator: CURATOR_ON_TOPIC, top_executive: TOP_EXECUTIVE_ON_ESCALATED },
  'topic.declare_conflict': { curator: CURATOR_ON_TOPIC, top_executive: TOP_EXECUTIVE_ON_ESCALATED },
  'topic.read_parties_for_conflict': { curator: CURATOR_ON_TOPIC, top_executive: TOP_EXECUTIVE_ON_ESCALATED },
  'topic.escalate': { curator: CURATOR_ON_TOPIC },
  'topic.resubmit': { author: [returnedOnly] },
  'topic.mark_meeting': { curator: CURATOR_ON_TOPIC, top_executive: [levelAllowed] },
});

export function rolesFor(action: RoleAction): readonly RoleCode[] {
  return MATRIX[action];
}

/** Roles that count for decisions: every role with a second factor, otherwise the author role only. */
export function effectiveRoles(actor: Pick<Actor, 'roles' | 'twoFactorEnabled'>): ActorRole[] {
  return actor.twoFactorEnabled ? actor.roles : actor.roles.filter((r) => r.role === 'author');
}

function isOwnerOnly(action: RoleAction, role: RoleCode): boolean {
  return OWNER_ONLY_FOR[action]?.includes(role) ?? false;
}

function grants(
  actor: Actor,
  r: ActorRole,
  action: RoleAction,
  resource: Resource,
  relations: RelationTable,
): boolean {
  if (!MATRIX[action].includes(r.role)) return false;
  // The company must have been looked up: undefined and null are refused, never read as "any".
  if (typeof resource.companyId !== 'string' || !r.scopeCompanyIds.includes(resource.companyId)) return false;
  // An owner-only role needs the owner looked up and equal to the actor.
  if (isOwnerOnly(action, r.role) && !isOwnRecord(actor, resource)) return false;
  const predicates = relations[action]?.[r.role] ?? [];
  return predicates.every((p) => p(actor, r, resource));
}

/** The record's owner was looked up and is the actor. */
function isOwnRecord(actor: Actor, resource: Resource): boolean {
  return typeof resource.ownerId === 'string' && resource.ownerId === actor.userId;
}

/** A self action: only on the actor's own record, whatever roles they hold. */
function selfAllowed(actor: Actor, resource: Resource): boolean {
  return isOwnRecord(actor, resource);
}

function decide(actor: Actor, action: Action, resource: Resource, relations: RelationTable): boolean {
  if (isSelfAction(action)) return selfAllowed(actor, resource);
  return effectiveRoles(actor).some((r) => grants(actor, r, action, resource, relations));
}

function pickActingRole(
  actor: Actor,
  action: Action,
  resource: Resource,
  relations: RelationTable,
): ActorRole | null {
  // A self action is taken as the person, not under a role; slice 1.2 records it on the chain §B.1 names.
  if (isSelfAction(action)) return null;
  const candidates = effectiveRoles(actor).filter((r) => grants(actor, r, action, resource, relations));
  candidates.sort(
    (a, b) =>
      Number(isOwnerOnly(action, a.role)) - Number(isOwnerOnly(action, b.role)) ||
      b.maxConfidentiality - a.maxConfidentiality,
  );
  return candidates[0] ?? null;
}

/**
 * Single decision: may the actor perform the action on this record? The record is required: a role
 * action needs its company, an owner-only role and a self action need its owner.
 */
export function can(actor: Actor, action: Action, resource: Resource): boolean {
  return decide(actor, action, resource, RELATIONS);
}

/**
 * The role under which the actor performs the action (for the audit entry): a role without the
 * owner-only restriction first, then the role with the highest confidentiality level. Null if none,
 * and for a self action, which no role performs.
 */
export function actingRole(actor: Actor, action: Action, resource: Resource): ActorRole | null {
  return pickActingRole(actor, action, resource, RELATIONS);
}

/**
 * Upper bound, before any record is known: the actor holds, with a second factor where needed, a role
 * that allows the action in at least one company. For navigation, a role gate before input is
 * validated (WEB-F09), and the first check of a list that is then filtered with companyScope(). It is
 * never the decision on a record: owner-only rules and relation predicates need the record, so the
 * caller decides each record with can() or authorize(), or filters by companyScope().
 */
export function canInAnyCompany(actor: Actor, action: RoleAction): boolean {
  return effectiveRoles(actor).some((r) => MATRIX[action].includes(r.role) && r.scopeCompanyIds.length > 0);
}

/**
 * The same decision over another relation table: for the tests of the mechanism while RELATIONS is
 * still empty. Application code uses can() and authorize(), which always apply RELATIONS.
 */
export function policyWith(relations: RelationTable): {
  can: (actor: Actor, action: Action, resource: Resource) => boolean;
  actingRole: (actor: Actor, action: Action, resource: Resource) => ActorRole | null;
} {
  const frozen = deepFreeze(relations);
  return {
    can: (actor, action, resource) => decide(actor, action, resource, frozen),
    actingRole: (actor, action, resource) => pickActingRole(actor, action, resource, frozen),
  };
}

/**
 * Highest confidentiality level the actor holds for the action in a company, through roles that
 * allow the action and cover the company; 0 if none. Nobody grants or issues above their own level.
 */
export function maxLevelFor(actor: Actor, action: RoleAction, companyId: string): number {
  let level = 0;
  for (const r of effectiveRoles(actor)) {
    if (MATRIX[action].includes(r.role) && r.scopeCompanyIds.includes(companyId)) {
      level = Math.max(level, r.maxConfidentiality);
    }
  }
  return level;
}

export type Scope = { kind: 'none' } | { kind: 'companies'; companyIds: string[]; ownerOnly: boolean };

/**
 * List filter: which companies' records the actor may see or act on for this action. `ownerOnly` is
 * true only when every role that allows the action is owner-only; use companyScope for a per-company
 * answer when roles are mixed. Relation predicates need a record, so a list filter is an upper bound
 * for an action that has them: row-level security and can() per record narrow it.
 */
export function scope(actor: Actor, action: RoleAction): Scope {
  const allowed = MATRIX[action];
  const roles = effectiveRoles(actor).filter((r) => allowed.includes(r.role));
  if (roles.length === 0) return { kind: 'none' };
  const companyIds = [...new Set(roles.flatMap((r) => r.scopeCompanyIds))];
  const ownerOnly = roles.every((r) => isOwnerOnly(action, r.role));
  return { kind: 'companies', companyIds, ownerOnly };
}

/**
 * Per-company list filter: companies where every record is in scope (`all`) and companies where only
 * the actor's own records are (`ownOnly`, never also in `all`).
 */
export function companyScope(actor: Actor, action: RoleAction): { all: string[]; ownOnly: string[] } {
  const all = new Set<string>();
  const own = new Set<string>();
  for (const r of effectiveRoles(actor)) {
    if (!MATRIX[action].includes(r.role)) continue;
    for (const id of r.scopeCompanyIds) (isOwnerOnly(action, r.role) ? own : all).add(id);
  }
  return { all: [...all], ownOnly: [...own].filter((id) => !all.has(id)) };
}

export type ForbiddenReason = 'not_permitted' | 'two_factor_required';

/**
 * The actor may not perform the action. A DomainError, so the caller can show a translated message:
 * `errors.auth.two_factor_required` when a staff role would allow it once the person has a second
 * factor, `errors.forbidden` otherwise. The message names only the action, never the resource.
 */
export class ForbiddenError extends DomainError {
  constructor(
    public readonly action: Action,
    public readonly reason: ForbiddenReason = 'not_permitted',
  ) {
    super(reason === 'two_factor_required' ? 'errors.auth.two_factor_required' : 'errors.forbidden');
    this.name = 'ForbiddenError';
    this.message = `forbidden: ${action}`;
  }
}

/** Throws ForbiddenError unless `can` allows the action on this record. */
export function authorize(actor: Actor, action: Action, resource: Resource): void {
  if (can(actor, action, resource)) return;
  const withSecondFactor =
    !actor.twoFactorEnabled && can({ ...actor, twoFactorEnabled: true }, action, resource);
  throw new ForbiddenError(action, withSecondFactor ? 'two_factor_required' : 'not_permitted');
}

/** Throws ForbiddenError unless canInAnyCompany allows the action; the same upper bound, as a gate. */
export function authorizeInAnyCompany(actor: Actor, action: RoleAction): void {
  if (canInAnyCompany(actor, action)) return;
  const withSecondFactor =
    !actor.twoFactorEnabled && canInAnyCompany({ ...actor, twoFactorEnabled: true }, action);
  throw new ForbiddenError(action, withSecondFactor ? 'two_factor_required' : 'not_permitted');
}
