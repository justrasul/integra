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
   also blocked by always-on triggers; row-level security is forced; database-level audit (pgAudit)
   ships to a host the application administrators cannot reach.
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
