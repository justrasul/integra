---
name: audit-log
description: Rules for writing to, querying and verifying the append-only, hash-chained audit log, including checkpoints and the two lanes for decisions and reads. Use when adding any state-changing action, any screen that shows a topic or attachment, any migration touching audit tables, or when asked to verify log integrity or investigate who did what.
---

# Audit log

Design: `docs/adr/0007-audit-log.md`. Evidence: `docs/research/07-audit-log-authz-auth.md`.

## The promise

Nobody can change history without it being detected by an independent witness. Do not describe the log
as "impossible to edit"; a database superuser can always tamper. Say "tamper-evident".

## Invariants

1. **Every state-changing action writes its log entry in the same transaction.** If the entry cannot be
   written, the action fails.
2. **Write only through the audit module's function.** No direct INSERT, and never UPDATE, DELETE or
   TRUNCATE on audit tables, in code or in migrations.
3. **Entries carry IDs, not personal data.** No names, phone numbers, e-mails or free text copied from a topic.
4. **`before` and `after` are recorded for every edit**, with amounts as strings in minor units.
5. **Canonical serialisation** (RFC 8785) before hashing; never change the serialisation of existing entry types.
   A new shape is a new entry-type version.
6. **Views are logged** for topic cards and attachments (reads lane). List screens log the query, not each row.
7. **Decisions lane is synchronous and chained per company.** Do not move a decision-type event to the reads lane.

## Adding a new action

- [ ] Choose an action code and entry-type version; add it to the action registry.
- [ ] Decide the lane (decision or read).
- [ ] Write the entry inside the action's transaction.
- [ ] Add a test: action succeeds leaves one entry with correct before/after; simulated log failure rolls the action back.
- [ ] Run chain verification in the test suite.

## Migrations touching audit tables

Additive only. Never rewrite rows. Any change needs a second reviewer and a note in the ADR.
After applying, run the verifier against a checkpoint taken before the migration.

## Verification

- Nightly job re-computes chains and compares with the external checkpoints; a mismatch alerts the auditor role.
- The auditor's command-line verifier runs against a read-only replica and needs no application access.
- When investigating, export entries with their hashes and the covering checkpoint so the evidence is self-proving.
