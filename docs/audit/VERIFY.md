# Verifying the audit log

How to check that nobody has changed TEMA's audit log, what each check proves, and where the checks
stop. Design: [ADR 0007](../adr/0007-audit-log.md). The log is **tamper-evident**, not impossible to
edit: a database superuser can still change rows. The checks below make such a change detectable,
provided a checkpoint and an independent witness exist from before the change.

## Commands

```sh
pnpm audit:checkpoint                       # seal pending views, anchor every chain, write the witness
pnpm audit:verify                           # verify the whole log (DATABASE_AUDITOR_URL)
pnpm audit:verify --witness-dir .data/witness
DATABASE_AUDITOR_URL=postgres://tema_auditor:...@replica:5432/tema pnpm audit:verify --json
pnpm audit:verify --company <uuid> --company <uuid>   # only these chains and read batches
pnpm audit:verify --max-anchor-age-hours 26  # also fail when the newest checkpoint is older than 26 h
```

| Command | Connects as | Writes |
|---|---|---|
| `audit:checkpoint` | `DATABASE_APP_URL` (application role, no user) | one anchor, one `audit.checkpoint_created` entry on the holding chain, one witness file in `AUDIT_WITNESS_DIR` (default `.data/witness`) |
| `audit:verify` | `--url`, or `DATABASE_AUDITOR_URL` (read-only auditor role) | nothing |

`audit:verify` reads `.env.local` and then `.env` only when `--url` is not given; variables already
set in the shell take precedence. Give the connection in `DATABASE_AUDITOR_URL`, as above, or in an env
file readable only by the auditor: a password in `--url` is visible in the process list and stays in the
shell history (security check SEC-F09). Use `--url` only for a connection string that carries no password. Exit codes: **0** everything verified, **1** at least one problem
found, **2** the check could not run (bad arguments, no connection). The human report ends with
`RESULT: VERIFIED` or `RESULT: FAILED, N problem(s)`; `--json` prints the full report.

The verifier (`src/cli/audit-verify.ts` and `src/cli/audit-verifier/`) imports only Node built-ins,
the `pg` driver and its own files; a test enforces this. An auditor can copy those files and run them
with Node and `pg` against a read-only replica, without the application or its credentials. The
application's "verify now" (`verifyNow` in the audit module) runs the same code over the auditor
connection and records the outcome as `audit.chain_verified`.

All checks of the database run in one `REPEATABLE READ READ ONLY` transaction, so the report
describes one consistent snapshot even while the application keeps writing.

## What is stored

**Decisions lane** (`audit.entries`): one hash chain per company, written only by `audit.append`
in the transaction of the action it records.

- `body` is RFC 8785 canonical JSON of `{v, company_id, action, actor_id, actor_role, subject_type,
  subject_id, before, after, request_id}`.
- `hash = SHA-256(prev_hash | seq | at_text | body)`, hex. The first entry's `prev_hash` is 64 zeros.
- `at_text` is the entry time in UTC, `YYYY-MM-DDTHH:MM:SS.ffffffZ`.
- `audit.chain_heads` holds each chain's last `seq` and `hash`.

**Reads lane** (`audit.read_events`): who viewed which topic or attachment, in which role and
scope. A sealing job groups each company's views into batches (`audit.read_batches`) and stores a
Merkle root per batch:

- leaf data: RFC 8785 JSON of `{v: 1, id, company_id, at, actor_id, actor_role, subject_type,
  subject_id, scope, request_id}`, where `id` is a decimal string and `at` is UTC text as above;
- leaf hash `SHA-256(0x00 || data)`, node hash `SHA-256(0x01 || left || right)`, tree shape as the
  Merkle Tree Hash of RFC 9162 §2.1.1.

**Anchors** (`audit.anchors`): a checkpoint is the canonical JSON body `{v: 1, created_at,
prev_root_hash, heads, read_batches}`. It holds every chain head, every read batch that no earlier
checkpoint listed, and the root of the previous checkpoint. `root_hash = SHA-256(body)`. The
**short code** is the first 80 bits of the root in Crockford base32, in four groups of four (for
example `04HM-ASW9-NF6Y-Y093`), for a paper or mailbox archive. Each witness receives the body, the
root and the short code.

## What each check proves

| Check | Problem codes | Detects |
|---|---|---|
| Chain links | `chain.seq_gap`, `chain.prev_hash_mismatch`, `chain.hash_mismatch` | an entry changed, inserted or removed inside a chain, unless every later hash was re-computed too |
| Entry contents | `chain.body_invalid`, `chain.body_not_canonical`, `chain.body_column_mismatch`, `chain.at_mismatch`, `chain.id_order` | the readable columns (actor, subject, before, after, time) changed so they no longer agree with the hashed body |
| Chain heads | `chain.head_missing`, `chain.head_mismatch`, `chain.head_without_entries` | the newest entries removed without rolling the head back |
| Read batches | `reads.batch_invalid`, `reads.batch_overlap`, `reads.unsealed_gap`, `reads.count_mismatch`, `reads.range_mismatch`, `reads.root_mismatch` | a sealed view changed, removed, or inserted before or inside a sealed range |
| Anchors | `anchor.root_hash_mismatch`, `anchor.short_code_mismatch`, `anchor.body_invalid`, `anchor.body_not_canonical`, `anchor.link_broken` | a checkpoint edited, or an anchor removed from the middle of the anchor chain |
| Anchored state | `anchor.head_mismatch`, `anchor.head_missing`, `anchor.batch_mismatch`, `anchor.batch_missing`, `anchor.batch_unlisted` | history rewritten consistently after a checkpoint: the chain or batch no longer matches what the checkpoint fixed |
| Checkpoint age (only with `--max-anchor-age-hours`) | `anchor.stale` | no checkpoint at all, or the newest is older than the limit: the checkpoint job stopped, so the unprotected window keeps growing |
| Witness directory | `witness.anchor_missing`, `witness.anchor_mismatch`, `witness.file_missing`, `witness.file_invalid`, `witness.no_files`, `witness.dir_unreadable` | the latest anchor deleted, the database restored to an earlier state, or chains and anchors rewritten together |

`tests/audit-verifier.test.ts` plays each attack against a real database as the superuser, with the
insert-only triggers switched off, and checks that the expected problem codes appear.

## Protections in the database

These make tampering harder for everyone except a superuser; the checks above cover the superuser.

- The application role can only `SELECT` the audit tables, call `audit.append`, and insert its own
  views into `read_events` (columns it may set are limited; `id` and `at` are the database's).
- `audit.append` refuses unknown keys and malformed values. Inside a user's transaction, it refuses an
  entry that names another user.
- Insert-only triggers on every audit table refuse `UPDATE`, `DELETE` and `TRUNCATE`, for the owner
  too. They are `ENABLE ALWAYS`, so `session_replication_role = replica` does not switch them off.
- A chain head only moves forward to the entry just appended and is never deleted.
- `audit.seal_read_batch` and `audit.record_anchor` re-check their inputs against the stored rows:
  contiguous ranges, exact counts, `root_hash = SHA-256(body)`, link to the previous anchor.

## Limits

- **Before the first checkpoint, consistent truncation is invisible.** Someone who deletes the newest
  entries of a chain and rolls its head back leaves a valid, shorter chain. Only a later checkpoint
  can show the loss, and only for entries the checkpoint covered. The time between checkpoints is the
  window; ADR 0007 asks for at least one checkpoint a day. The same holds after every checkpoint:
  entries newer than the newest checkpoint can be rewritten consistently by whoever controls the
  database, until the next checkpoint covers them. Run the verifier with `--max-anchor-age-hours` from
  a monitor outside the server to notice when checkpoints stop.
- **Without a witness, a full rewrite is invisible.** Someone who rewrites chains and also re-computes
  every anchor leaves a database that agrees with itself. Deleting the newest anchor, or restoring an
  older backup, is the same case. Only witness copies outside the database expose it, so
  `--witness-dir` (and, later, the external witnesses) is not optional for an audit.
- **Unsealed views are not protected yet.** Views recorded since the last sealing run can be changed
  without detection until they are sealed. Each checkpoint seals first.
- **The filesystem witness is development-grade.** Its files are created read-only and never
  overwritten by TEMA, but anyone with write access to the directory can replace them. The
  production witnesses (an RFC 3161 timestamp authority, write-once object storage) have interfaces
  (`TimestampAuthority`, `WriteOnceObjectStore`) but wait for the hosting decision (ADR 0008).
- **A failed witness write stays failed.** If the witness directory could not be written when a
  checkpoint was taken, the retry creates a new checkpoint; the first one never gets its file and
  every later run reports `witness.file_missing` for it. Re-delivery is not built yet (ADR 0007,
  Amendments). Check the job log for `audit_checkpoint_unwitnessed` at that time before treating it as
  an attack.
- **An interrupted checkpoint leaves a witness file without an anchor** (`witness.anchor_missing`).
  Compare the file's time with the job log before treating it as an attack. A checkpoint that
  commits while a verification is running can show the same problem; run the verification again.
- **Entries written without a user** (the worker, the authentication role) are not tied to the
  transaction's user by the database. Their actor fields are what the calling code passed.
- **The checks prove integrity, not truth.** A wrong decision recorded correctly verifies fine.
