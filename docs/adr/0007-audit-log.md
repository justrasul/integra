# ADR 0007 — Audit log: tamper-evident, externally witnessed, honest about its limits

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/07-audit-log-authz-auth.md`](../research/07-audit-log-authz-auth.md) §1–4, §7

## Context

The brief requires a log of every view, status change, amount edit and decision that is "not
editable by anyone, admins included". No database can promise that against its own superuser: whoever
controls the server can rewrite storage. What can be guaranteed is that **any change is detectable
by someone who does not control the server**. Ready-made ledgers are not an option: Amazon QLDB was
shut down in July 2025, immudb moved to a source-available licence, and Trillian is in maintenance mode.

The log also holds personal data, while Kazakhstan law gives people rights to deletion.

## Decision

1. **Built in-house on PostgreSQL**, in the same database as the business data so that an action and
   its log entry commit in one transaction or not at all.
2. **Prevention layers:** separate database roles for schema owner, application and auditor; the
   application role can only call an insert function; UPDATE, DELETE and TRUNCATE are revoked and
   also blocked by always-on triggers; row-level security is enabled on every table (not forced: the
   owner role runs only migrations, and its `SECURITY DEFINER` functions check their callers
   themselves; see `docs/DATA_MODEL.md` §7); database-level audit (pgAudit) ships to a host the
   application administrators cannot reach.
3. **Two lanes.**
   - *Decisions lane* (status changes, amount edits, decisions, approvals, configuration changes,
     access-code issue): a SHA-256 hash chain per company, written synchronously, each entry binding
     the previous hash and a canonical serialisation (RFC 8785) of itself, amounts as strings.
   - *Reads lane* (card and attachment views): written in batches and sealed periodically into
     Merkle trees, so logging every view does not slow the interface.
4. **External witnesses.** A signed checkpoint of both lanes is produced at least daily and sent to
   three independent places: a trusted timestamping authority (RFC 3161), write-once object storage,
   and the auditor's mailbox as a short code that can also be printed. Tampering after a checkpoint
   would have to defeat all three.
5. **An independent verifier**: a command-line tool the auditor runs from their own machine against
   a read-only replica, re-computing the chain and comparing with the checkpoints. Verification also
   runs nightly and raises an alert on mismatch.
6. **Personal data by reference.** Log entries carry actor and subject IDs, not names or phone
   numbers; the identity table can be anonymised on a lawful request without breaking the chain.
7. **What is logged for a view:** who, which topic or attachment, when, from which role and scope.
   List screens log the query, not every row.
8. **Two-key approvals and conflict declarations are log entries of their own**; the second key must
   come from a different person, enforced in the database.
9. **Break-glass access** (emergency access outside one's scope) exists only as an explicit action
   with a mandatory reason, an immediate notification to the auditor and its own log entry.

## Implementation note

**2026-12-12, Stage 0 as built** (`db/migrations/20261212110000_audit_lanes.sql`; how each part is
verified: `docs/audit/VERIFY.md`). The decision above is unchanged; this records how far Stage 0 takes it.
The migration is additive and rewrites no audit row.

- *Always-on guards* (§2): the insert-only and no-truncate triggers on `audit.entries`,
  `audit.read_events`, `audit.read_batches`, `audit.anchors` and `audit.chain_heads` are `ENABLE ALWAYS`,
  so they fire in replica mode too. Only the table owner or a superuser can switch them off, and the
  checkpoints exist to make that detectable.
- *Chain heads move forward only*: a head starts at sequence 0 with the all-zero genesis hash and may only
  move one entry forward, to an entry that exists; heads are never deleted.
- *Decisions lane* (§3): `audit.append` accepts only the ten known body keys with their types; the entry
  names the transaction's actor, or no actor and the role `system`; the time is taken after the
  per-company chain lock, so it never decreases along a chain. The hash formula is unchanged.
- *Reads lane* (§3): the application role inserts only company, actor, role, subject, scope and request
  id (the database sets id and time); check constraints admit codes and identifiers only, and a policy
  admits only one's own views. Sealing runs in `SECURITY DEFINER` functions that refuse a transaction
  bound to a user, waits for in-flight inserts so no event is skipped, and enforces continuous batches
  (no overlap, no gap, exact leaf count). Each checkpoint first seals the pending read events and
  computes their Merkle root (RFC 9162); the verifier re-computes it. There is no separate sealing job,
  and no Stage 0 screen records views yet (there are no topic cards).
- *Checkpoints* (§4): one at a time. The body (version 1) is canonical JSON of `created_at`, chain heads,
  `prev_root_hash` and the newly sealed read batches; the root is SHA-256 of the body, and the printable
  short code is its first 80 bits in Crockford base32 (`XXXX-XXXX-XXXX-XXXX`). `audit.record_anchor`
  re-checks hash, short code, link to the previous checkpoint, heads and batches. Checkpoints are hashed
  and chained, not yet signed.
- *Witnesses* (§4): only a file-system witness is built (a directory outside the database; a separate
  volume in `compose.yaml`). The time-stamp authority (RFC 3161) and write-once storage exist as
  interfaces only and wait for the hosting decision (ADR 0008) and the "Open" items below; the
  auditor's mailbox copy of the short code is not built; the short code is shown on the auditor screen.
- *Verifier and schedule* (§5): `pnpm audit:verify` (independent of the application code) and the worker
  jobs `audit.checkpoint` (daily, 02:00) and `audit.verify` (nightly, 03:00) in the holding's time zone;
  the times are draft — to be approved (`src/worker/schedules.ts`). A mismatch writes an alert line to
  the worker log; delivering it to a person is not built (see Amendments).
- *Not built in Stage 0*: database-level audit (pgAudit) shipped to a separate host (§2), the auditor's
  read-only replica (§5), and break-glass access (§9).

## Amendments

**2026-12-12, after the Stage 0 review** (findings named in brackets). None rewrites an existing entry;
each is a new migration or a new entry-type version.

- *Scope of a write* [audit-append-no-company-scope]: `audit.append` accepts an entry only for a company in
  the acting user's role scope, or with no actor for system jobs (`20261212150000_audit_scope.sql`).
- *Account events in the same transaction* [audit-session-events-not-atomic,
  audit-2fa-backup-codes-passkey-rename-unaudited]: deleted sessions (`auth.session_ended`), backup-code
  changes and passkey renames are logged by triggers on the authentication tables
  (`20261212170000_account_audit.sql`). The library's own sign-out hook still adds `auth.signed_out` with
  the reason on a best-effort basis; it is an annotation, not the record of the change.
- *Failed attempts* [audit-failed-attempts-unaudited]: every counted wrong access-code guess is logged as
  `access_code.attempt_failed` (system actor, counter before and after only), bounded per code by the
  lock-out threshold (`20261212190000_access_attempt_audit.sql`). Guesses whose hint matches no live code
  change nothing and are not logged; they are limited per client address.
- *Personal data in entries* [audit-pd-guard-gaps]: the guard refuses more name and contact keys and
  values that look like a phone number or a 12-digit identity number, in bodies and in references.
- *Dictionary labels* [audit-dictionary-label-unbound]: `dictionary.created` and `dictionary.updated`
  are version 2 and carry `label_sha256` (SHA-256 of the canonical label object) instead of a
  `label_changed` flag, so an entry binds the exact label that was saved without copying it.
- *Witness check* [audit-verify-now-skips-witness]: verification started from the auditor screen checks
  the configured witness directory too; an unreadable directory makes the result fail.
- *The window after the last checkpoint* [audit-post-checkpoint-rewrite-undetected]: entries written
  after the newest checkpoint are protected only by the chain itself; whoever controls the database can
  rewrite that tail without detection until the next checkpoint covers it. The promise in Consequences
  holds for history older than the newest witnessed checkpoint. The verifier's
  `--max-anchor-age-hours <n>` reports `anchor.stale` when the newest checkpoint is older than `n`
  hours, so a monitor outside the server can tell when the window has grown. How often checkpoints are
  taken (daily today) is an operations decision for the owner.
- *Not yet built*: re-delivery of a checkpoint to a witness that failed or was interrupted (such a
  failure stays visible as `witness.file_missing` or `witness.anchor_missing` in every later
  verification; `docs/audit/VERIFY.md` "Limits" says how to tell it from an attack), a separate worker
  database role, and an out-of-band alert channel.

**2026-12-13, Stage 1 slice 1.1: the worker writes as the system** (`docs/plans/stage-1.md` §E.1;
`20261213110000_worker_role.sql`). Behaviour only: the ten body keys, the hash formula, the stored rows
and the independent verifier are unchanged.

- The pipeline handlers connect as a separate role, `tema_worker` (the "separate worker database role"
  above is now built; pg-boss and the two audit jobs stay on `tema_app`).
- `audit.append` refuses an entry when the session user is `tema_worker` unless it has `actor_id` null
  and `actor_role` `system`, whatever the transaction's `tema.actor_id` says. The check uses
  `session_user`: inside this `SECURITY DEFINER` function `current_user` is its owner.
- Procedure (skill `audit-log`): additive; `tests/audit-worker-rule.test.ts` migrates a database to the
  migration before, writes entries, takes a witnessed checkpoint, applies the rule and runs the verifier
  green against that checkpoint, then checks the refusals and that the `tema_app` and `tema_auth` paths
  are unchanged. On the development database `pnpm audit:verify --witness-dir` was green against a
  checkpoint taken before the migration. The second reviewer the skill asks for has not reviewed it yet.
- Still open: a session of `tema_app` or `tema_auth` without an actor may write an entry naming any person
  (Stage 0 behaviour, needed by sign-in and the audit jobs; security check DL-F05). It is listed for the
  security review of slice 1.1. *(Narrowed by the writer rules below.)*

**Amendment (Stage 1, slice 1.1): writer rules** (review of slice 1.1, 2026-12-13 to 2026-12-14; security
check DL-F05 and DL-F06; `20261213150000_audit_writer_rules.sql`). Behaviour only: the ten body keys, the
hash formula, the tables, every stored row and the independent verifier are unchanged; the functions only
refuse more.

- *Who may write without an actor* (DL-F05, narrowed): a new insert-only table, `audit.writer_actions`,
  filled by migrations only, says which login role may append which action, entry version and subject type
  when no actor is bound. `tema_app` without an actor may write only the two audit-job actions, as the system
  and on the holding's chain; `tema_auth` only the three sign-in actions about a user on the holding's chain
  (a sign-in names an existing session of that user; a failed sign-in names no actor), and never with an
  actor bound. Any other login role is refused. `tema_owner` (migrations and the demo seed, whose system
  entries use that role) is not bound by these rules. The database's own access triggers keep writing
  through the internal `audit.append_entry`.
- *Only canonical bodies* (DL-F06): an entry whose body is not exactly its canonical text
  (`tema.canonical_json`, the same text as `src/modules/audit/canonical.ts`) is refused with 22023, so no
  role can store a body the verifier would later report.
- *What the worker may write*: besides `actor_id` null and `actor_role` `system`, the action, version and
  subject type must be registered for `tema_worker` (none is yet; each slice registers its handlers'
  actions), the IDs are null or a UUID, the body is at most 4 KB, and every value in `before` and `after`
  is null, a boolean, a short integer or a short code. Transcript or file text cannot fit.
- pg-boss no longer runs as `tema_app`: it moved to the sixth role, `tema_queue`, which has no audit
  function at all (ADR 0001, amendment of slice 1.1). The two audit jobs stay on `tema_app`.
- Procedure (skill `audit-log`): additive; `tests/audit-writer-rules.test.ts` migrates a database to the
  migration before, writes entries for each role, takes a witnessed checkpoint, applies the rules and runs
  the verifier green against that checkpoint, then checks each refusal (one test per role for a
  non-canonical body). On 2026-12-14 a scratch database at the migrations of commit `d0f516d` (before the
  review) had a witnessed checkpoint taken by the worker; after `20261213140000` to `20261213180000` were
  applied, the worker's verification job, which also reads the witness directory, reported no problems
  (113 entries, 6 chains, 2 checkpoints, 2 witness files). **The second reviewer
  the skill asks for has not reviewed `20261213110000` or `20261213150000` yet**; the review of slice 1.1
  that found these gaps was not that second reviewer.
- Still open: a session that sets `tema.actor_id` by hand acts as that person, for reads and for entries;
  the application role is trusted to bind the actor. It stays on the list for the security fix round after
  Stage 1.

**Amendment (Stage 1, slice 1.3): topics and submissions on the log** (2026-12-14; plan §F.0.1 and §F.0.2;
`20261214190000_audit_topic_indexes.sql`; review of slice 1.3, defects 7, 15 and 19). The ten body keys,
the hash formula, every stored row and the independent verifier are unchanged.

- *Author actions on the submission company's chain*: the author's intake steps (`submission.*`, `card.*`,
  `clarification.*`) and `topic.registered` go on the chain of the submission's company, role `author`;
  `topic.assessed` goes on the topic's current company, role `system`.
- *Finding a topic's entries without a format change*: `topic_id` and `submission_id` travel inside `after`
  (or `before`), and two partial expression indexes on `after ->> 'topic_id'` and `after ->> 'submission_id'`
  find them. An index changes no row, hash or body key. Built in the migration's transaction, not
  concurrently, because before the pilot the table holds demo and test rows only (the migration says why).
- *The worker's first action*: `audit.writer_actions` registers `topic.assessed` (version 1, subject type
  `topic`) for `tema_worker`. The scoring job of slice 1.3 records "Not AI-assessed" with it.
- *New actions* (review of slice 1.3, defect 7): `submission.processing_started` and
  `submission.clarification_requested` record the two state changes that had no entry.
- *New entry versions* (defect 15): `card.edited` version 2 carries `before` (the previous draft's ID,
  revision, language, its source and structured values) next to `after`; `dsr.refused` version 2 carries
  `refusal_reason_id` in `after`. Version 1 entries stay as written and still verify.
- Procedure (skill `audit-log`), 2026-12-14: a scratch build of the development database at the
  migrations before `20261214190000` (seed run as far as it goes without the worker's registration: 125
  entries, 6 chains) got a witnessed checkpoint; after `20261214190000` to `20261214230000` were applied,
  `pnpm audit:verify --witness-dir` reported VERIFIED (6 chains, 125 entries, 1 checkpoint, 1 witness
  file). `tests/audit-writer-rules.test.ts` applies every later migration after its own witnessed checkpoint
  and stays green. **The second reviewer the skill asks for has not reviewed `20261214190000`**, as for
  `20261213110000` and `20261213150000`; who that person is waits for the owner (OWNER_DECISIONS §L
  item 35).

**Amendment (Stage 1, slice 1.4): the conflict-step read and the topic's log extract** (2026-12-14; plan
§B.4, §C.2, §F.0.1, §F.0.2 and slice 1.4 "Audit conventions"; `20261214231000_routing.sql`,
`20261214231100_decisions.sql`, `20261214231200_topic_extract.sql`). The ten body keys, the hash formula,
every stored row and the independent verifier are unchanged.

- *The conflict-step read is logged by the database* (point 7): `tema.conflict_parties(topic, request)`
  shows a decider the author and the sponsor only after it has inserted its read event in the caller's
  transaction (subject type `topic`, scope `conflict_parties:company` or `:subtree`, registry label
  `topic.parties_viewed`). One event per call; if the event cannot be written, nothing is returned. The
  application records no second event for it.
- *The log-extract rule*: `audit.topic_extract(topic, request)` serves whoever sees the topic (its author,
  or a staff reader of §B.4). It returns the entries whose `after` names the topic or its submission, found
  through the two indexes of slice 1.3, on every chain that carries them: the submission company's chain
  and each company chain the topic has belonged to. `actor_id` is returned only to a holder of
  `topic.read_log` for the topic (auditor, protocol office, top executive, at the topic's company or a
  parent, level allowed); everyone else gets the role code with `actor_id` null and the `curator_id` keys
  of `before` and `after` nulled, so the author never learns who decided and a curator never learns who
  wrote the topic. Consent and rights-request entries appear only where the actor is the protocol office
  or the auditor, the rule of `entries_app_read_rights`. Each entry carries the status of its chain from
  the last `audit.chain_verified` run that covered it (`verified`, `failed`, `not_verified`); a run's body
  names kinds and counts, not chains, so a failed full run marks every chain failed. The read event
  (scope `log:company`, `:subtree` or `:own`, label `audit.log_viewed`) is written first, in the caller's
  transaction; no event, no entries.
- *The worker's second action*: `audit.writer_actions` registers `routing.proposed` (version 1, subject type
  `topic`) for `tema_worker`; the routing-proposal job records it as the system with codes only.
- *An additive index*: `audit_entries_chain_verified_idx` on `audit.entries (company_id, id)` where the
  action is `audit.chain_verified`, so the last run per chain is found without scanning the chain. No row,
  hash or body key changes; built in the migration's transaction for the reason of slice 1.3.
- Not enforced by the database (the DL-F05 class): that routing, each decision, escalation, resubmission,
  conflict declaration and canonical text writes its decision-lane entry (`topic.routed`, `topic.rerouted`,
  `topic.taken`, `topic.returned`, `topic.rejected`, `topic.escalated`, `topic.escalation_resolved`,
  `topic.resubmitted`, `conflict.declared`, `content.canonical_written`). The topic functions write the
  rows; the domain module of slice 1.4, part A2 appends the entries in the same transaction.
- Procedure (skill `audit-log`), 2026-12-14: a scratch database was built at the migrations before
  `20261214231000` and seeded (170 entries, 6 chains), a checkpoint was taken with the file-system witness,
  then `20261214231000` to `20261214231200` were applied, and `pnpm audit:verify --witness-dir` reported
  VERIFIED (6 chains, 171 entries, 1 checkpoint, 1 witness file). `tests/audit-writer-rules.test.ts`
  applies every later migration after its own witnessed checkpoint and stays green. **The second reviewer
  the skill asks for has not reviewed `20261214231000` (a row of `audit.writer_actions`) or `20261214231200`
  (an index on `audit.entries`)**, the two of the three that touch the audit schema, as for the three before
  them (OWNER_DECISIONS §L item 35).

**Amendment (Stage 1, review of slice 1.4): the funnel's entries required, and who the extract names**
(2026-12-14; plan slice 1.4 "Review fixes", §B.4, §C.2, §F.0.1; `20261214231500_topic_extract_identity.sql`,
`20261214231600_funnel_audit_required.sql`). The ten body keys, the hash formula, every stored row and the
independent verifier are unchanged.

- *Point 1 in the database for the funnel.* The constraint trigger `tema.funnel_audit_written()`, deferred
  to commit, makes a route, reroute, take, rework, reject, escalation or resubmission transition, a conflict
  declaration, an escalation resolution and a human canonical text commit only with the matching entry
  (action, subject, actor, and for a transition the topic revision in `after`) appended by the same top-level
  transaction: the entry's `xmin` must be the current transaction ID, the test the `TX007`, `TT024` and
  `TT028` checks already use. Otherwise the commit fails with `TJ001`. The rest of each body still comes
  only from the TypeScript builders. Registration, assessment, the worker's proposal and the rights register
  are not covered yet (DL-F05). This replaces the "not enforced by the database" bullet of the slice 1.4
  amendment above for those ten actions.
- *Entry type versions.* `content.canonical_written` is version 2: it adds `source_sha256`, the hash of the
  original the English text was written from (§F.0.1); version 1 rows keep their shape and hash.
- *The extract and the author.* `audit.topic_extract` (replaced, same signature, grants and read event)
  returns the `actor_id` of the author's own entries only to a caller who also holds
  `topic.read_author_identity` (protocol office, auditor), not to the top executive, and gives the author no
  `conflict.declared` entry. The topic's read list for the auditor shows the newest 500 events and says when
  older ones were left out.
- *A read event in a rolled-back savepoint is lost*, as with a full rollback: the event is written in the
  caller's transaction and the application role is trusted to commit it (DL-F05). The domain uses no
  savepoints.
- Procedure (skill `audit-log`), 2026-12-14: a scratch database was built at the migrations before
  `20261214231300` and seeded (306 entries, 6 chains), a checkpoint was taken with the file-system witness,
  then `20261214231300` to `20261214231700` were applied, and `pnpm audit:verify --witness-dir` reported
  VERIFIED (6 chains, 306 entries, 1 batch, 1 checkpoint, 1 witness file). Only `20261214231500` touches the
  audit schema (a function, no table); **the second reviewer the skill asks for has not reviewed it**
  (OWNER_DECISIONS §L item 35).

## Consequences

- The promise we make to the owner and auditors is precise: *nobody can change history without it
  being detected*, not *nobody can change history*.
- A second small moving part (checkpoint job and verifier) must be operated and monitored.
- Deletion requests are answered by anonymising identities, which lawyers must confirm is sufficient.

## Open

- Whether the national timestamping service can be used (terms and algorithms unconfirmed) or a
  commercial authority is needed.
- Retention period of the log itself and of read events.
- Whether write-once storage must be inside Kazakhstan when it holds only hashes.
