# ADR 0006 — Permissions: one typed policy module, database row-level security as the backstop

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/07-audit-log-authz-auth.md`](../research/07-audit-log-authz-auth.md) §5–7

## Context

Access depends on four things at once: role, holding company, confidentiality level, and the
person's relation to the topic (author, curator of the line, assignee, declared conflict). Two rules
are relational and safety-critical: a person with a conflict cannot decide, and two keys must come
from two different people.

Research compared policy engines (Cerbos, OpenFGA, Casbin, Cedar, CASL and others). Cerbos fits
best among external engines because it can turn a policy into a database filter for list screens.
Several alternatives fell away: one open-source engine was archived in October 2026, others cannot
filter lists efficiently. For authentication, Auth.js has been folded into Better Auth; Better Auth
is active but has a long advisory history and its two-factor step does not cover sign-ins that come
through single sign-on; Keycloak is the mature self-hosted identity provider but has no built-in
phone or magic-link sign-in.

## Decision

1. **Authorisation starts as one in-process, typed policy module** with two functions used
   everywhere: `can(actor, action, resource)` for a single decision and `scope(actor, action)` that
   returns a database filter for lists. Policies are plain code with a table-driven test for every
   role × action × scope combination, reviewed like any other change. At pilot size (a handful of
   roles, tens of users) this is easier to reason about and audit than a separate policy service.
2. **The module's interface is engine-neutral.** If policy changes must be made without a release, or
   the number of rules outgrows code, the same two functions can be backed by a Cerbos sidecar. This
   is a planned upgrade path, not a rewrite.
3. **PostgreSQL row-level security is the backstop** for the two rules that must never fail: company
   isolation and the confidentiality ceiling. Every request sets the actor's companies and maximum
   level on the transaction; even a bug in application code cannot read across companies.
4. **Relational rules are enforced in the database as well as in code:** no decision without a
   conflict declaration; no decision by a person with an open conflict; second key from a different person.
5. **Authentication.** Staff sign in through the holding's identity provider (OpenID Connect) once it
   is connected in Stage 5; until then with local accounts and mandatory two-factor. Authors are
   onboarded by access code (ADR 0010) and sign in with a passkey, or a password plus a one-time code.
   Sessions are stored in the database and revocable.
6. **Library choice:** Better Auth, pinned to an exact version, with the minimum set of plugins and a
   dependency-update review on every advisory; the second factor for staff is enforced by the
   identity provider's own policy, because the library's step does not cover single sign-on.
   **Fallback:** Keycloak as a dedicated identity provider if the security service requires one.
7. **Administrative separation of duties:** the protocol office edits dictionaries and configuration
   but not decisions or the log; the auditor reads everything and changes nothing; database
   administrator access is itself logged off-host.

## Amendment (Stage 1, slice 1.1)

Built in slice 1.1 on 2026-12-13 and made to fail closed by its review on 2026-12-14
(`docs/plans/stage-1.md` §C.1, §C.2). The two functions of point 1 stay; what they decide on grows, in
`src/modules/access/policy.ts`.

- **Resource attributes.** `can(actor, action, resource)` and `authorize` take the record's attributes:
  company, owner, confidentiality level, assigned curator, business line, department, routed, escalated.
  The resource is required; there is no default.
- **Relation predicates** per action and role (`RELATIONS`): a grant needs the matrix role, the company
  scope, the owner-only rule and every predicate listed for that action and role (`levelAllowed`,
  `routedOnly`, `inLineScope`, `inDepartmentScope`, `assignedCurator`, `escalatedOnly`, combined with
  `anyOf`). The table is empty until the slices that add topic actions fill it, each with the SQL twin in
  its row-level security policies and rows in `tests/access-policy-stage1.test.ts`.
- **Self actions** (`consent.grant`, `consent.withdraw`, `dsr.create`): any signed-in person, on their own
  record only, with no role, company or second factor.
- **Fail closed.** An attribute a rule needs that was not looked up (undefined) is refused like null: a role
  action needs the record's company as a string inside the role's scope, an owner-only rule needs the
  record's owner as a string equal to the actor, and each predicate is false without its attribute. Checks
  that have no record yet (navigation, a role gate before validation, the upper bound of a list filter)
  say so explicitly with `canInAnyCompany()` or `authorizeInAnyCompany()`; leaving the company out is no
  longer a way to ask "any company". The matrix, the owner-only table and `RELATIONS` are frozen to the
  last array, so no code can change a rule after start.
- **The database backstop grows with it.** The worker role sees rows only through policies written to
  `tema_worker` (`20261213110000_worker_role.sql`), without the person columns of lines and departments
  (`20261213180000_worker_reference_columns.sql`); settings are read in SQL only through the accessors of
  `20261213120000_settings_accessors.sql`, which take the AI switches from approved holding-wide versions only.

## Amendment (Stage 1, slice 1.4, 2026-12-14)

Built in slice 1.4, part A1 (`docs/plans/stage-1.md` §B.4, §C.1, §C.2; migrations `20261214231000_routing`,
`20261214231100_decisions`, `20261214231200_topic_extract`). Points 3 and 4 of the decision now cover topics.

- **Topic actions and relations.** `RELATIONS` gains `topic.read`, `attachment.read`,
  `topic.read_author_identity`, `topic.read_parties_for_conflict`, `topic.read_log`, `topic.route`,
  `topic.write_canonical`, `topic.declare_conflict`, `topic.decide`, `topic.escalate` and `topic.resubmit`,
  with the predicate `returnedOnly` and the resource attribute `state`. A curator acts on a routed topic of
  their line or one they are the assigned curator of; a department member reads a routed topic of their line
  and department; a top executive decides only on an escalated topic; every staff relation needs
  `levelAllowed`.
- **One predicate, two encodings.** `tema.actor_topic_grants(topic, action)` is the SQL twin of those
  relations, and `tema.topic_visible_to_actor(topic)` (the author, or any grant of `topic.read`) is the
  predicate of `topics_app_read` and so of every child policy that reads `tema.topics`.
  `tests/access-rls-parity.test.ts` compares `can()` with `tema.topic_rights` and with what row-level
  security returns, case by case.
- **Relational rules in the database (point 4).** `tema.decisions_guard` refuses a decision without the
  decider's own declaration of the same revision, by anyone who ever declared a conflict on the topic, or by
  the topic's author. The two-key rule waits for its slice.
- **When, not only who.** The relations say who may decide; the state machine says when.
  `tema.topic_decision_open(topic, role)` lets the conflict step (`tema.conflict_declarations` and
  `tema.conflict_parties`) happen only while the state machine leaves the actor a decision in the topic's
  position. The TypeScript relations stay position-free; the domain checks the position with
  `transitionTarget` before it offers the step.
- **The author's identity (working default, owner question §L item 6 of the plan).** Curators, department
  members and top executives see the author as a role and a company (`tema.topic_author_ref`, role code
  and company ID only). At the conflict-declaration step the decider sees the author and the sponsor who
  issued the author's access code, with their companies, through `tema.conflict_parties`, which needs
  `topic.read_parties_for_conflict` and an open decision and writes its read event before it returns
  anything. The protocol office and the auditor see the identity through `topic.read_author_identity`, also
  logged. The author never sees who decided: decisions reach them through `tema.author_topic_decisions`,
  with the decider's role code only. Limit: `tema_app` can still read `tema.topics.author_id` of a visible
  topic, so hiding the identity from a curator's screen is the server's job (DL-F05 class,
  `docs/security/stage-0-check.md`); the database guarantees only that the conflict-step read is logged.
- **Dated deviations from §C.2** (recorded in the plan's slice 1.4 notes): the assigned curator always reads
  the topic; `topic.route` and `topic.write_canonical` need `levelAllowed`; the decider may not be the topic's
  author; the conflict step needs an open decision.
- **Review of slice 1.4 (2026-12-14): who may read the person.** `users_app_read` let every staff role read
  every member of a company where it holds a staff role, authors included, so a curator, a department member
  or a top executive could resolve the author ID of a visible topic to a name and an e-mail. Migration
  `20261214231400_author_identity_people` replaces the scope with `tema.actor_visible_user_ids()`: the
  protocol office and the auditor role read every member of their companies (they hold
  `topic.read_author_identity`); the other staff roles read members who hold a staff role there, never a
  member whose only role there is author. `audit.topic_extract` returns the `actor_id` of the author's own
  entries only to a caller who also holds `topic.read_author_identity`, so the top executive's
  `topic.read_log` no longer reveals the author (`20261214231500`). The application keeps the author's ID
  out of staff code paths (`readTopicRow`, `topicAuthoredBy`). Still open for the security fix round: the
  opaque author ID in `tema.topics.author_id` and the other columns listed in DL-F05; column grants and
  definer accessors are the planned fix.

## Consequences

- Permission logic is in one place and fully covered by tests that read like the access matrix.
- Row-level security requires discipline with connection pooling (the scope is set per transaction);
  this is covered by an integration test that tries to cross companies and must fail.
- Choosing an in-process module over the research's first recommendation (Cerbos) trades run-time
  policy editing for simplicity. The owner said to start small and change fast; this is the small start.

## Alternatives considered

- **Cerbos from day one:** stronger for large rule sets; adds a service to deploy, and its adapter
  for our query builder is young and needs a spike first.
- **Role checks scattered in handlers:** the usual source of access bugs; rejected.
- **Row-level security alone:** cannot express relational rules such as conflicts and two keys readably.
