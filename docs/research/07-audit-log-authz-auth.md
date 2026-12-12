# 07 — Append-only audit log, authorisation and authentication

Research date: **2026-12-12**. Every source below was opened on that date ("checked 2026-12-12") unless marked otherwise.
Versions and licences of npm packages were read with `npm view <pkg> version license time.modified` on the same date; GitHub release dates were read from each repository's `releases.atom` feed.

Labels used:

- **UNVERIFIED** — could not be confirmed from a primary source today; treat as a hypothesis.
- **SECONDARY** — confirmed only from a non-primary source (named).
- **DESIGN** — our own engineering reasoning, not a sourced fact.

Scope: TypeScript/Node.js (Next.js) + PostgreSQL system, several tenant companies in one holding, Kazakhstan.

---

## 1. Append-only tables in PostgreSQL

### Findings

**Versions and EOL (postgresql.org versioning page).**

| Major | Current minor | First release | EOL |
|---|---|---|---|
| 19 | 19.0 | 2026-11-19 | 2031-11-19 |
| 18 | 18.7 | 2025-09-25 | 2030-11-14 |
| 17 | 17.12 | 2024-09-26 | 2029-11-08 |
| 16 | 16.16 | 2023-09-14 | 2028-11-09 |
| 15 | 15.20 | 2022-10-13 | 2027-11-11 |
| 14 | 14.25 | 2021-09-30 | 2026-11-12 (already EOL) |

Policy: each major is supported for 5 years. PostgreSQL 19 is the current major but is three weeks old; pgAudit 19.0 already exists. DESIGN: target **PostgreSQL 18** (or 19 once the first minor releases have landed and the hosting provider supports it); nothing in this document needs a 19-only feature.

**Privileges.**

- `TRUNCATE` is a separate table privilege; it is not granted to `PUBLIC` by default.
- "The right to modify or destroy an object is inherent in being the object's owner, and cannot be granted or revoked in itself." Owners "can always re-grant their own privileges". An owner can revoke their own ordinary privileges to make a table read-only for themselves, but can undo that.
- Consequence: `REVOKE UPDATE, DELETE, TRUNCATE` protects against the **application role**, not against the **owner role**. The application must therefore never connect as the owner of the audit table.

**Triggers.**

- A `BEFORE UPDATE OR DELETE` row trigger plus a `BEFORE TRUNCATE` statement trigger that `RAISE EXCEPTION` blocks accidental and application-level modification even if a privilege is granted by mistake.
- Bypass paths: `ALTER TABLE … DISABLE TRIGGER` (requires table ownership); `session_replication_role = replica` stops ordinary triggers from firing ("Only superusers and users with the appropriate `SET` privilege can change this setting"). Declaring the trigger `ENABLE ALWAYS` makes it fire "regardless of the current replication role", which closes the second path for non-owners.

**Row-level security on the audit table.**

- "Superusers and roles with the `BYPASSRLS` attribute always bypass the row security system"; "Table owners normally bypass row security as well", unless `ALTER TABLE … FORCE ROW LEVEL SECURITY`.
- "If no policy exists for the table, a default-deny policy is used." So an audit table with RLS enabled and only `FOR INSERT` / `FOR SELECT` policies denies `UPDATE`/`DELETE` to every non-bypass role.
- "Operations that apply to the whole table, such as `TRUNCATE` and `REFERENCES`, are not subject to row security" — RLS does not replace the `TRUNCATE` revoke and trigger.

**pgAudit.**

- Licence: PostgreSQL licence. Releases: 19.0 (PG 19), 18.1 (PG 18), 17.2 (PG 17), 16.2 (PG 16), 1.7.2 (PG 15), all published 17 Nov (year not shown on the page; 2026 inferred from PG 19's release date).
- Logs statement classes `READ`, `WRITE`, `FUNCTION`, `ROLE`, `DDL`, `MISC`, `MISC_SET`, `ALL`. **Session** mode logs by class for every statement; **object** mode logs `SELECT/INSERT/UPDATE/DELETE` on relations on which the `pgaudit.role` has privileges (not `TRUNCATE`).
- Output goes to the standard PostgreSQL server log, not to a table.
- Caveats stated by the project: settings can be changed only by a superuser; **superusers cannot be reliably audited** (the project suggests restricting superuser accounts and using the `set_user` extension); logging is not transactional and entries can be lost on crash; volume can be very large.
- Managed services: supported on all Amazon RDS for PostgreSQL versions (AWS docs). Other managed services: UNVERIFIED today. Note that data localisation (section 3) probably rules out foreign managed databases anyway.

**Event triggers (DDL tampering).**

- Events: `login`, `ddl_command_start`, `ddl_command_end`, `sql_drop`, `table_rewrite`. "Only superusers can create event triggers."
- They are disabled in single-user mode and when `event_triggers = false` (settable by superusers and roles with the `SET` privilege).
- Consequence: an event trigger that blocks or records `ALTER`/`DROP` on the audit schema stops an owner-level role and creates evidence, but a superuser can switch it off. It is a detective control against superusers, a preventive control against everyone else.

**Superuser.**

- "A database superuser bypasses all permission checks, except the right to log in."
- There is no in-database control that a superuser (or anyone with OS access to the data directory) cannot remove. Compensating controls have to live **outside** the database:
  1. No routine superuser logins; personal DBA accounts without `SUPERUSER`, escalation only through a logged path (pgAudit recommends `set_user`).
  2. pgAudit `ROLE`, `DDL` (and `WRITE` on the audit schema) shipped in near-real time to a log sink the DBAs do not administer.
  3. A copy of the audit rows in a separately administered store (logical replication, below).
  4. External anchoring of the chain head (section 2), which turns undetectable tampering into detectable tampering.
  5. Organisational: separation of duties, two-person rule for audit-schema changes (section 7).

**Replication to a separate store.**

- `CREATE PUBLICATION … WITH (publish = 'insert')` publishes only inserts; the default is `'insert, update, delete, truncate'`. A subscriber fed by an insert-only publication does not receive an `UPDATE`/`DELETE`/`TRUNCATE` executed on the primary, so a tampered primary and the subscriber diverge and the verifier can see it.
- DESIGN: the subscriber database sits under a different administrative owner (compliance/security), with no login for application DBAs. WAL archiving to WORM object storage additionally preserves a physical history for forensics.

### Sources

- https://www.postgresql.org/support/versioning/ — checked 2026-12-12
- https://www.postgresql.org/docs/current/ddl-priv.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/role-attributes.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/sql-altertable.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/runtime-config-client.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/event-trigger-definition.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/sql-createeventtrigger.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/sql-createpublication.html — checked 2026-12-12
- https://github.com/pgaudit/pgaudit , https://github.com/pgaudit/pgaudit/releases , https://raw.githubusercontent.com/pgaudit/pgaudit/main/LICENSE — checked 2026-12-12
- https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Appendix.PostgreSQL.CommonDBATasks.pgaudit.html — checked 2026-12-12

### Impact on design

- Three database roles at minimum: `audit_owner` (NOLOGIN, owns the `audit` schema, used only by reviewed migrations), `app_rw` (application; `INSERT` + `SELECT` on audit tables, nothing else), `auditor_ro` (`SELECT` only). None has `SUPERUSER` or `BYPASSRLS`.
- Layered guards on each audit table: privilege revokes → `ENABLE ALWAYS` blocking triggers → RLS with `FORCE` and no `UPDATE`/`DELETE` policy → event trigger recording DDL on the schema → pgAudit to an off-host sink → insert-only logical replica → external anchors.
- Inserts into the audit table go through one `SECURITY DEFINER` function that computes sequence number and hash, so the application cannot write a malformed or out-of-order record.
- State plainly in the product documentation: PostgreSQL gives **tamper resistance against the application and ordinary admins** and **tamper evidence against superusers**; it does not give immutability against a superuser.

---

## 2. Tamper evidence

### Findings

**Hash chain.** Each record stores `hash = H(prev_hash ‖ canonical(record))`. Changing or deleting any record breaks every later hash. Limits (DESIGN, consistent with the write-ups found): a chain alone does not detect truncation of the tail, and anyone who can rewrite all rows can recompute the whole chain. Both are solved only by publishing the head outside the attacker's reach.

**Merkle trees and signed tree heads.**

- RFC 6962 (Certificate Transparency, June 2013, Experimental). RFC 9162 (CT v2.0, December 2021, Experimental) obsoletes it.
- RFC 9162 §2.1.1: leaf hash `HASH(0x00 ‖ leaf)`, node hash `HASH(0x01 ‖ left ‖ right)` (domain separation). §2.1.3 inclusion proofs; §2.1.4 consistency proofs (proof that tree of size *m* is a prefix of tree of size *n*, at most ⌈log2 n⌉+1 nodes). §4.9–4.10: a Signed Tree Head carries timestamp, tree size, root hash and a signature.
- Advantage over a linear chain: an auditor can verify that one record is included, and that the log only grew, in O(log n) without reading every row.

**Trillian / Tessera / Rekor.**

- Trillian: "Trillian is in maintenance mode"; new log operators are told to try Tessera first. Latest release v1.8.1 (2026-12-08). Apache-2.0.
- Tessera: Go library for tile-based transparency logs; v1.0.4 (2026-07-16); Apache-2.0; storage drivers for AWS, GCP and POSIX; publishes signed checkpoints and supports a witness policy. No PostgreSQL driver is mentioned.
- Sigstore Rekor v2: GA announced 2025-10-10; tile-backed log on Tessera; search index removed; only `hashedrekord` and `dsse` entry types. The GA post says witnessing "will be integrated" (not yet implemented at GA). `rekor-tiles` latest v2.4.10 (2026-12-11), Apache-2.0.
- C2SP `tlog-witness`: a witness cosigns a checkpoint only after verifying a consistency proof against the last checkpoint it signed, which prevents rollback and split views towards that witness. A checkpoint is: origin line, tree size, base64 root hash, signature lines.

**External anchoring options.**

| Witness | What it gives | Verified facts | Caveats |
|---|---|---|---|
| RFC 3161 time-stamp authority | Signed token binding a hash to a time | RFC 3161, August 2001, Standards Track. Token = CMS SignedData over TSTInfo (messageImprint, genTime, serialNumber, policy). TSA sees only the hash. | Token validity depends on the TSA certificate chain; keep the chain and revocation data with the token. |
| Kazakhstan national CA (NCA RK) TSP | Same, from a national authority | The NCA developer page lists "Сервис штампа времени (TSP)" at `http://tsp.pki.gov.kz` (HTTP), next to OCSP `http://ocsp.pki.gov.kz/`. The SDK is issued to the information-system owner on request (`sdk.pki.gov.kz`). | Hash algorithms accepted (SHA-256 vs GOST), policy OID, terms of use, rate limits and SLA: **UNVERIFIED**. An NCA notice about OCSP/TSP availability problems exists (seen via search on pki.gov.kz; date unknown). |
| S3 Object Lock, compliance mode | WORM storage | "a protected object version can't be overwritten or deleted by any user, including the root user"; mode cannot be changed and retention cannot be shortened; the only way to delete early is to delete the AWS account. Requires versioning. Assessed by Cohasset for SEC 17a-4. | Hosted outside Kazakhstan. Storing only hashes there is probably not "personal data storage" (DESIGN; needs legal confirmation). |
| Self-hosted S3-compatible WORM | Same, in-country | The MinIO community repository was **archived on 2026-04-25** ("THIS REPOSITORY IS NO LONGER MAINTAINED", no community binaries). Ceph RGW Object Lock with GOVERNANCE/COMPLIANCE modes is described in Red Hat Ceph Storage docs (SECONDARY, via search). | The upstream Ceph S3 feature table does not list Object Lock; treat support and correctness as UNVERIFIED until tested. Self-hosted WORM is only as strong as the separation between its admins and the DBAs. |
| E-mail / print of the daily root | Human witness | — | DESIGN: cheap, independent of infrastructure, understandable to auditors. E-mail to at least two mailboxes outside the IT department's control; print and sign for the paper archive. |
| OpenTimestamps | Proof anchored in Bitcoin via free calendar servers | Official site: hash-only submission, `.ots` proof, clients in Python, JavaScript, Java, Rust. | npm `opentimestamps` 0.4.9 was last published 2022-05-12 (stale). Use as an optional extra, not as the primary witness. |

**Canonical serialisation.**

- RFC 8785 JSON Canonicalization Scheme (June 2020, Informational): I-JSON input, no whitespace, object members sorted by UTF-16 code units, numbers serialised by ECMAScript rules (IEEE 754 doubles), UTF-8 output, no Unicode normalisation.
- Numbers outside double precision "MUST be wrapped" as strings. Money amounts must therefore be decimal **strings** with an explicit currency field.
- npm implementations: `canonicalize` 5.1.0 (Apache-2.0, 2026-09-18), `json-canonicalize` 3.0.1 (MIT, 2026-10-14).
- DESIGN: store the exact canonical bytes (or be able to regenerate them from typed columns deterministically), include a `schema_version`, and hash with SHA-256. PostgreSQL has `sha256(bytea)` in core; `pgcrypto` adds `digest()` and `hmac()` and is a "trusted" extension, but its documentation warns that all its functions run inside the server so "you must … trust both system and database administrator" — signing keys therefore do not belong in the database.

**Concurrency of hash chains under parallel inserts.** Two transactions that read the same `prev_hash` fork the chain.

| Approach | How | Pros | Cons |
|---|---|---|---|
| Transaction-level advisory lock | `pg_advisory_xact_lock(chain_id)` at the start of the insert function; released automatically at commit/rollback | Simple; record is chained in the same transaction as the business change; no gap between action and evidence | Serialises all writers of that chain; lock is held until commit, so long transactions stall others |
| Unique `(chain_id, seq)` + retry | Optimistic; conflict → retry | No explicit lock | Retries under contention; same serial throughput |
| Single-writer queue | Application enqueues events; one worker appends | No contention in request path | Evidence is written after the business transaction — a crash window where an action exists without a log record, unless the queue is a transactional outbox in the same database |
| Per-tenant (per-company) chains | One chain per company | Parallelism across tenants; a tenant's auditor verifies only that tenant | Cross-tenant ordering is lost; more heads to anchor |
| Batch Merkle roots | Rows inserted unchained with a gapless ordering key; a sealer periodically builds a Merkle tree over the batch and chains the batch roots | Writers never block; inclusion proofs; fits high-volume read events | Rows are unprotected until sealed; the sealer must handle rows that commit late (sequence values are allocated before commit) |

Transaction-level advisory locks "are automatically released at the end of the transaction, and there is no explicit unlock operation" (PostgreSQL docs).

**Existing products.**

- **immudb**: Business Source License 1.1 for "immudb Version 1.9DOM.2 or later"; change licence Apache 2.0 four years after publication; additional use grant allows production use except offering it as a competing hosted/embedded service. Latest v1.12.3 (2026-12-07). The Node SDK `immudb-node` 1.1.1 was last published 2022-09-28 (stale). It is a second database to operate.
- **Amazon QLDB**: end of support **2025-07-31**. Read from AWS documentation only through search-result excerpts of the localised developer guide, because the English developer-guide pages returned 404 today. An AWS Database Blog post on migrating a QLDB ledger to Aurora PostgreSQL appears in search results, but its content could not be read today. Not an option.
- **Azure SQL / SQL Server ledger**: tamper-evidence for SQL Server 2022+, Azure SQL Database and Managed Instance; SHA-256 Merkle tree per transaction, blocks chained, "database digests" stored in immutable Blob storage or Azure Confidential Ledger; Microsoft states an administrator with machine control can still tamper, and that verification then detects it. Not PostgreSQL; useful as a reference design.
- **PostgreSQL extensions**: no maintained extension for tamper-evident tables was found. `pg_credereum` (Postgres Pro) targets PostgreSQL 10 and describes itself as not production-ready (SECONDARY, search summary).

### Sources

- https://www.rfc-editor.org/rfc/rfc6962.html , https://www.rfc-editor.org/rfc/rfc9162.html — checked 2026-12-12
- https://github.com/google/trillian , https://github.com/google/trillian/releases.atom — checked 2026-12-12
- https://github.com/transparency-dev/tessera , https://github.com/transparency-dev/tessera/releases.atom — checked 2026-12-12
- https://github.com/sigstore/rekor-tiles , https://github.com/sigstore/rekor-tiles/releases.atom , https://blog.sigstore.dev/rekor-v2-ga/ — checked 2026-12-12
- https://github.com/C2SP/C2SP/blob/main/tlog-witness.md — checked 2026-12-12
- https://www.rfc-editor.org/rfc/rfc3161.html — checked 2026-12-12
- https://pki.gov.kz/en/developers/ (NCA RK developer page; TSP/OCSP/CRL endpoints) — checked 2026-12-12
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html — checked 2026-12-12
- https://github.com/minio/minio (archive notice) — checked 2026-12-12
- https://docs.ceph.com/en/latest/radosgw/s3/ (no Object Lock row) ; https://docs.redhat.com/en/documentation/red_hat_ceph_storage/7/html/object_gateway_guide/the-ceph-object-gateway (SECONDARY, via search) — checked 2026-12-12
- https://opentimestamps.org/ — checked 2026-12-12
- https://www.rfc-editor.org/rfc/rfc8785.html — checked 2026-12-12
- https://www.postgresql.org/docs/current/explicit-locking.html , https://www.postgresql.org/docs/current/functions-binarystring.html , https://www.postgresql.org/docs/current/pgcrypto.html — checked 2026-12-12
- https://github.com/codenotary/immudb , https://raw.githubusercontent.com/codenotary/immudb/master/LICENSE , https://github.com/codenotary/immudb/releases.atom — checked 2026-12-12
- https://docs.aws.amazon.com/de_de/qldb/latest/developerguide/getting-started-next-steps.html (QLDB end-of-support notice, read via search-result excerpt only) ; https://docs.aws.amazon.com/qldb/latest/developerguide/what-is.html (HTTP 404) ; https://aws.amazon.com/blogs/database/migrate-an-amazon-qldb-ledger-to-amazon-aurora-postgresql/ (listed in search; content not readable) — checked 2026-12-12
- https://learn.microsoft.com/en-us/azure/azure-sql/database/ledger-overview — checked 2026-12-12 (page updated 2026-10-19)
- https://github.com/postgrespro/pg_credereum (SECONDARY, via search) — checked 2026-12-12

### Impact on design

**Build it ourselves, in PostgreSQL, with an independent verifier.** Reasons: the algorithm is small; no maintained PostgreSQL extension exists; immudb adds a BSL-licensed second database with a stale Node SDK; QLDB is gone; the transparency-log servers (Tessera, Rekor) are Go services aimed at public logs and do not store in PostgreSQL. We borrow their formats instead.

Proposed structure (DESIGN):

1. **Two lanes.**
   - *Decision lane* (status change, amount edit, decision, approval, role change, COI declaration, admin action): synchronous hash chain, one chain per company plus one holding-level chain for cross-company admin events, serialised with `pg_advisory_xact_lock`, written in the same transaction as the business change. Expected volume is low (an internal workflow system), so serialisation costs nothing noticeable.
   - *Read lane* (views, downloads, searches): rows inserted without a chain link; a sealer job every few minutes builds an RFC 9162-style Merkle root over the new rows and appends a `batch_sealed` record carrying that root to the decision-lane chain.
2. **Record content:** `chain_id`, gapless `seq`, `occurred_at` (UTC), actor pseudonymous id, actor role and company at the time, action, object type/id, `prev_value`/`new_value` (canonical JSON, amounts as strings), request id, IP/user-agent digest, policy decision id, `prev_hash`, `hash`, `schema_version`.
3. **Checkpoints:** every N minutes and at least daily, a checkpoint `(chain_id, seq, hash, time)` is signed with an Ed25519 key held outside the database (HSM/KMS or a small signing service the DBAs cannot administer), in the C2SP checkpoint text format so standard tooling can read it.
4. **Anchors, at least two independent ones:** (a) RFC 3161 token from the NCA RK TSP (and/or a second public TSA) over each daily checkpoint; (b) WORM object storage with compliance-mode retention; (c) the daily root e-mailed to named auditors and printed for the signed paper archive.
5. **Verification job:**
   - incremental: every few minutes re-compute hashes from the last verified checkpoint to the head, check `seq` is gapless, check batch Merkle roots;
   - nightly: full re-walk from genesis, compare every stored checkpoint with its external anchors (TSA token signature and time, WORM object, e-mailed value);
   - cross-check: compare primary with the insert-only logical replica (row count and head hash per chain);
   - independent: a standalone CLI (open code, no dependency on the application) that an auditor runs against a read-only replica with only the public key and the anchors;
   - any mismatch raises an alert to compliance and auditors, not only to IT.

---

## 3. Logging reads efficiently, and the privacy-law tension

### Findings

**What standards say about access logging.** OWASP Logging Cheat Sheet lists "sensitive data access" among events to log and says "All access to the logs must be recorded and monitored". It also lists data to exclude or mask: session IDs, access tokens, passwords, keys, "sensitive personal data".

**Kazakhstan personal-data rules** (Law No. 94-V "On Personal Data and Their Protection", text as amended to 14.09.2026, read on prg.kz — a commercial legal database; the official Adilet site could not be fetched today because of a TLS error, so article wording is SECONDARY):

- Art. 12(2): storage is carried out "in a database" which must be **located on the territory of the Republic of Kazakhstan**; "the retention period is determined by the date of achieving the purposes of collection and processing", unless legislation sets otherwise. Point 2 was amended by Law No. 326-VIII of 24.06.2026 (in force 25.08.2026).
- Art. 18: personal data must be destroyed/deleted when the retention period expires, when legal relations end, on a court decision, when collected without consent, and in other cases set by law. A deletion request is not executed in the cases of Art. 41(4) of the Digital Code.
- Art. 22: the owner/operator must prevent unauthorised access, **detect unauthorised access in time**, and minimise consequences; obligations last until destruction, deletion, anonymisation or depersonalisation.
- Art. 24: the subject may demand blocking/anonymisation, destruction/deletion (if processing was unlawful and in other cases set by law), and may withdraw consent (with exceptions).
- Further amendments: Law No. 311-VIII of 12.06.2026 enters into force 1 January 2027; Law No. 350-VIII of 14.07.2026 entered into force 14.09.2026 (contents not reviewed — UNVERIFIED).

**Digital Code of the Republic of Kazakhstan** (9 January 2026, No. 255-VIII; read on prg.kz, SECONDARY), Art. 41 "Right to deletion, anonymisation and restriction of processing":

- (1) the subject may demand deletion, anonymisation or restriction of processing, except in cases provided by laws;
- (3) where a law sets a mandatory retention period, the holder must on request **restrict access and suspend processing** rather than delete (with exceptions for court acts, legal obligations, contracts, archival storage);
- (4) the request is not executed where retention is needed to protect life/health or the rights and lawful interests of third parties, to consider offences, for justice, for a public interest expressly set by law, for state statistics/research with anonymisation, or for state functions and services.
- The date the Code entered into force was not visible on the page (UNVERIFIED).

### Sources

- https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html — checked 2026-12-12
- https://prg.kz/m/amp/document/31396226/2/120000 , https://prg.kz/m/amp/document/31396226/2/180000 , https://prg.kz/m/amp/document/31396226/2/240000 (Law No. 94-V, Arts. 11–18, 22, 24, 25) — checked 2026-12-12
- https://prg.kz/m/amp/document/38546537/2/410000 (Digital Code, Art. 41) — checked 2026-12-12
- https://adilet.zan.kz/rus/docs/Z1300000094 — official text; fetch failed on 2026-12-12 (TLS error), not read

### Impact on design

**What to log (DESIGN).**

| Event | Log? | Granularity |
|---|---|---|
| Opening a topic card | Yes | One record per actor × topic × session, plus a counter for repeats (see below) |
| Opening or downloading an attachment, export, print | Yes, always, individually | Per file, with file hash |
| Search / list | Yes | Query parameters and result count; not one record per row shown. For "strictly confidential" topics, also the ids that appeared in the list |
| Viewing the audit log itself | Yes | Per query (who, filter, time range) — OWASP: access to logs is recorded |
| Denied access attempts | Yes, always | Individually, with the policy decision |
| Background/API reads by system jobs | Yes, aggregated | Per job run |

**Volume control (DESIGN).**

- Coalesce repeat views: the first view of a topic by an actor in a session is one record; later views in the same window (for example 15 minutes) increment an in-memory counter flushed as a single `views_repeated` record. Nothing is ever updated in the log.
- Read lane is batched (section 2): inserts are plain appends; integrity comes from the periodic Merkle seal.
- Fail-closed for confidential levels: for "confidential" and "strictly confidential" topics the view record is written in the request before data is returned; if the write fails, the content is not shown. For normal topics an in-database outbox is acceptable.
- Monthly range partitions for the read lane. Dropping an expired partition is a retention action performed under dual authorisation, itself logged, and the partition's final Merkle root stays in the chain, so the deletion is provable and the remaining chain still verifies.
- Write the business-level view event from the application (it knows actor, topic, confidentiality). pgAudit `READ` is unsuitable for this: it logs SQL, not "who looked at which topic", and its volume is large.

**Immutability versus erasure and retention (DESIGN; legal review required).**

- The audit log contains personal data (actor identity, sometimes names and amounts inside old/new values). It must be stored in Kazakhstan (Art. 12) and needs a documented purpose and retention period.
- **Pseudonymous references.** Log records carry only opaque ids (staff: internal UUID mapped from the IdP `oid`+`tid`; external: internal UUID). Names, phone numbers and e-mail live in ordinary mutable tables. Erasing or anonymising a person there leaves the chain intact and the log entries pseudonymous.
- **Crypto-shredding for free text.** Old/new values that may contain personal data are stored encrypted with a per-subject (or per-topic) data key kept in a key store outside the audit schema; the hash chain covers the **ciphertext**. Destroying the key makes the content unrecoverable while every hash still verifies.
- **Restriction instead of deletion.** Digital Code Art. 41(3)–(4) appears to allow refusing or converting a deletion request where retention is required by law or protects third parties' rights. Whether an internal anti-corruption log qualifies, and whether crypto-shredding counts as "deletion without possibility of recovery", are legal questions — **UNVERIFIED**.
- Set a retention period per record class in the data policy (for example decision lane: long, aligned with document-retention rules; read lane: shorter). The numbers must come from the group's legal/compliance function.

---

## 4. Standards and guidance on log protection

### Findings

| Source | Status | What it requires for logs |
|---|---|---|
| OWASP Logging Cheat Sheet | Living document | Record when/where/who/what; "Build in tamper detection so you know if a record has been modified or deleted"; "Store or copy log data to read-only media as soon as possible"; "All access to the logs must be recorded and monitored"; restrict and periodically review read privileges; synchronise time; never log secrets, tokens, sensitive personal data. |
| OWASP ASVS 5.0.0 | Released 2025-05-30 (latest stable) | V16 Security Logging and Error Handling. 16.2.1 (L2) entries include when/where/who/what; 16.2.2 (L2) synchronised time sources, UTC or explicit offset; 16.2.5 (L2) logging respects data protection level; 16.4.1 (L2) encode to prevent log injection; **16.4.2 (L2) "logs are protected from unauthorized access and cannot be modified"**; **16.4.3 (L2) logs "securely transmitted to a logically separate system"**. |
| NIST SP 800-92 | Final, September 2006 — still the current final | Log management infrastructure and processes; high level. |
| NIST SP 800-92 Rev. 1 | **Initial Public Draft** of 2023-10-11; comment period closed 2023-11-29; no final version listed | "Cybersecurity Log Management Planning Guide". Do not cite as final. |
| NIST SP 800-53 Rev. 5 (Release 5.2.0 issued 2025-08-27; control text below read from the Release 5.1 OSCAL-derived PDF) | Final | **AU-9** protect audit information and tools from unauthorised access, modification, deletion; alert on detection. AU-9(1) hardware write-once media; AU-9(2) store in a physically different system; AU-9(3) cryptographic integrity protection ("signed hash functions using asymmetric cryptography"); AU-9(4) only a defined subset of privileged users manage audit functions — those audited by a system should not control its audit; AU-9(5) dual authorisation for movement/deletion of audit information; AU-9(6) read-only access. **AC-5** separation of duties ("security personnel who administer access control functions do not also administer audit functions"). **AC-3(2)** dual authorisation. AU-10 non-repudiation. |
| ISO/IEC 27001:2022 Annex A 8.15 "Logging" | Standard is paywalled; iso.org returned HTTP 403 today | SECONDARY (isms.online and similar): logs recording activities, exceptions, faults and other relevant events are to be produced, stored, protected and analysed; 8.15 merges the 2013 controls 12.4.1 event logging, 12.4.2 protection of log information, 12.4.3 administrator and operator logs. Exact wording **UNVERIFIED**. |

### Sources

- https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html — checked 2026-12-12
- https://github.com/OWASP/ASVS/blob/master/5.0/en/0x25-V16-Security-Logging-and-Error-Handling.md , https://github.com/OWASP/ASVS/releases.atom — checked 2026-12-12
- https://csrc.nist.gov/pubs/sp/800/92/final , https://csrc.nist.gov/pubs/sp/800/92/r1/ipd — checked 2026-12-12
- https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final ; control text from the NIST OSCAL-derived PDF https://csrc.nist.gov/CSRC/media/Projects/risk-management/800-53%20Downloads/800-53r5/SP_800-53_v5_1-derived-OSCAL.pdf — checked 2026-12-12
- https://www.isms.online/iso-27001/annex-a-2022/8-15-logging/ (SECONDARY) ; https://www.iso.org/standard/27001 (HTTP 403) — checked 2026-12-12

### Impact on design

- The design in sections 1–2 maps directly: ASVS 16.4.2/16.4.3 and AU-9(2) → insert-only replica and off-host sink; AU-9(3) → signed checkpoints; AU-9(1) → WORM anchors; AU-9(4)/AC-5 → audit administration separated from application and database administration; AU-9(5) → dual authorisation for retention deletions; ASVS 16.2.2 → UTC timestamps from synchronised hosts, plus TSA time on checkpoints.
- Use ASVS 5.0 V16 Level 2 as the acceptance checklist for the logging subsystem.

---

## 5. Authorisation engines

### Findings

Our model: six roles; scoping by holding company; three confidentiality levels; relationship rules (author → own topics; curator → topics in their business line; department → assigned topics); a conflict-of-interest block; a two-key rule above an amount threshold. All relationship facts already live in our PostgreSQL tables.

| Engine | Licence | Latest release (date) | Maintenance signal | Deployment | List filtering against Postgres | Policy-change auditability | Testability |
|---|---|---|---|---|---|---|---|
| **Casbin** (`casbin` npm, node-casbin) | Apache-2.0 | 5.51.1 (2026-06-25) | Now "Apache Casbin (Incubating)" at the ASF; repository `apache/casbin-node-casbin`; next distribution is to be published as `apache-casbin` (not on npm yet) | In-process library; model in a `.conf` file, policy rows in an adapter | README describes ACL/RBAC/ABAC; no query-plan or SQL-filter feature is described — filtering would be per-row `enforce` or hand-written (UNVERIFIED beyond README) | Policy rows in a database table: needs our own change log | Unit tests in our code |
| **Cerbos** | Apache-2.0 | v0.58.0 (2026-11-23) | Active; JS SDK `@cerbos/grpc` 0.29.4 (2026-11-13) | Stateless PDP as sidecar/service (also systemd, Lambda); embedded PDP only via the commercial Hub | **PlanResources** returns `ALWAYS_ALLOWED` / `ALWAYS_DENIED` / `CONDITIONAL` + AST; official adapters `@cerbos/orm-drizzle` 0.7.0 and `@cerbos/orm-prisma` 7.0.0 (both 2026-12-07) turn the plan into a `WHERE` | Policies are YAML files (disk, git, object store or DB); git history is the change log. Decision/access audit logs with file, Kafka, local or Hub backends; each response has a `cerbosCallId` | `cerbos compile` validates and runs YAML test suites with principal/resource fixtures; CI actions exist |
| **OpenFGA** | Apache-2.0 | v1.23.1 (2026-12-10) | CNCF **Incubating** since 2025-10-28; JS SDK `@openfga/sdk` 0.9.8 (2026-11-12) | Separate service (HTTP+gRPC) with its own store: Postgres, MySQL, SQLite, memory | `ListObjects` (defaults: 3 s deadline, 1000 results) for small sets; otherwise "search then check" with `BatchCheck` per page | Model versions are stored and immutable ids are returned (UNVERIFIED today); tuple writes need our own log | `.fga.yaml` store tests, `fga model test`, GitHub Action |
| **SpiceDB** | Apache-2.0 | v1.57.1 (2026-11-10) | Active; Node client `@authzed/authzed-node` 1.6.1 (2025-10-06) | Separate service; datastores PostgreSQL, CockroachDB, Spanner, MySQL | Reverse lookups ("what can subject access"); caveats combine ABAC with ReBAC | Schema in files; relationship writes need our own log | Schema validation, `zed`, playground |
| **Oso** (open-source library) | Apache-2.0 | 0.27.3 (2024-01-13) | **Repository archived 2026-10-22**: "It's no longer maintained"; successor is the hosted Oso Cloud | In-process (dead) / SaaS | — | — | — |
| **Permit.io / OPAL** | PDP, OPAL, SDKs open source (licence not stated on the page read); `permitio` npm 2.7.7 MIT (2026-10-30) | OPAL 0.9.9 stable (27 Aug, year not shown); 0.10.0-rc.7 (2026-12-11) | Active | Edge PDP container (OPA + OPAL client) in our network; "The control plane runs in Permit's cloud". A "full on-premise" mode is mentioned without detail | Resource-search endpoints; otherwise per-candidate evaluation | Vendor audit-log screen | Via OPA |
| **Open Policy Agent** | Apache-2.0 | v1.23.2 (2026-12-09) | CNCF **Graduated** (2021-01-29) | Daemon/sidecar, Go library, or WASM (`@open-policy-agent/opa-wasm` 1.10.0, last published 2024-11-08) | "Data filtering": partial evaluation of a policy with unknowns produces a SQL `WHERE`; dialect list and client libraries not confirmed today (UNVERIFIED) | Rego bundles in git; decision logs | `opa test` (Rego unit tests) |
| **Cedar** | Apache-2.0 | v4.15.0 (2026-11-16) | CNCF **Sandbox** (accepted 2025-10-08) | In-process via `@cedar-policy/cedar-wasm` 4.15.0, or Amazon Verified Permissions (AWS-hosted) | Type-aware partial evaluation (`tpe`) exists but is flagged **experimental** in the crate docs; no ORM adapter | Policies as text in git; schema validation on create/update | Policy validation against schema; CLI |
| **CASL** | MIT | `@casl/ability` 7.1.4 (2026-12-01) | Active (governance/maintainer count not reviewed) | In-process TypeScript; rules built in code per request | `@casl/prisma` 2.2.1: `accessibleBy(ability).ofType('Post')` returns a Prisma `WhereInput` (peer deps Prisma 4.16–7). **No Drizzle package** (`@casl/drizzle` does not exist on npm) | Rules are code: git history and code review | Ordinary unit tests |

**PostgreSQL RLS as defence in depth.**

- Pattern: `CREATE POLICY company_isolation ON topic USING (company_id = current_setting('app.current_company')::uuid)`; the application sets the value per request.
- `SET LOCAL` "last[s] only till the end of the current transaction"; `set_config(name, value, true)` is the function form; `SET LOCAL` outside a transaction block "emits a warning and otherwise has no effect".
- PgBouncer: session-level `SET/RESET` is supported in session pooling and **"Never"** in transaction pooling. Transaction-local settings are the only safe form with a transaction pooler (DESIGN inference from the above).
- Pitfalls:
  - the application role must not own the tables, and must have neither `SUPERUSER` nor `BYPASSRLS`; use `FORCE ROW LEVEL SECURITY` anyway;
  - every query must run inside a transaction that first sets the context — a query outside one sees no rows (if the policy treats a missing setting as deny) or errors;
  - `TRUNCATE` and `REFERENCES` are not covered; foreign-key and unique checks bypass RLS and can leak existence;
  - policies that sub-select from other tables can race under `READ COMMITTED` (documented in the PostgreSQL RLS chapter);
  - views need `security_invoker` to apply the caller's policies (Drizzle docs).
- **Drizzle** (`drizzle-orm` 0.45.4 stable, 2026-10-08; 1.0 still in beta/rc tags): first-class `pgPolicy`, `pgRole`, `pgTable.withRLS(...)` (`.enableRLS()` deprecated in v1); drizzle-kit generates policy migrations; role management is opt-in. No built-in per-request context API — the documented pattern is a transaction that calls `set_config(..., TRUE)` and `SET LOCAL ROLE`. The docs' example builds statements with `sql.raw`; ours must use bound parameters.
- **Prisma**: `@prisma/client` latest is 7.10.1 (2026-10-15); the `prisma` CLI's `latest` tag is already 8.0.0-rc.43. The Prisma ORM 8 docs describe `@@rls` and `policy_*` blocks in `contract.prisma`, with `set_config('app.user_id', …, true)` inside a transaction; roles, `GRANT`, `FORCE ROW LEVEL SECURITY`, triggers and functions are **not** part of the contract and need raw SQL. For Prisma ≤ 7 the long-standing native-RLS request (issue #12735) is still open and the usual approach is a client extension that wraps queries in a transaction (SECONDARY, via search).

### Sources

- npm registry via `npm view` (casbin, @cerbos/grpc, @cerbos/orm-drizzle, @cerbos/orm-prisma, @openfga/sdk, @authzed/authzed-node, oso, permitio, @open-policy-agent/opa-wasm, @cedar-policy/cedar-wasm, @casl/ability, @casl/prisma, drizzle-orm, prisma, @prisma/client) — checked 2026-12-12
- https://github.com/apache/casbin-node-casbin — checked 2026-12-12
- https://github.com/cerbos/cerbos , https://github.com/cerbos/cerbos/releases.atom , https://docs.cerbos.dev/cerbos/latest/api/index.html , https://github.com/cerbos/query-plan-adapters , https://docs.cerbos.dev/cerbos/latest/policies/compile.html , https://docs.cerbos.dev/cerbos/latest/configuration/audit.html , https://docs.cerbos.dev/cerbos/latest/policies/scoped_policies.html — checked 2026-12-12
- https://github.com/openfga/openfga/releases.atom , https://www.cncf.io/projects/openfga/ , https://openfga.dev/docs/interacting/relationship-queries , https://openfga.dev/docs/modeling/conditions , https://openfga.dev/docs/modeling/testing , https://openfga.dev/docs/getting-started/setup-openfga/configure-openfga — checked 2026-12-12
- https://github.com/authzed/spicedb , https://github.com/authzed/spicedb/releases.atom — checked 2026-12-12
- https://github.com/osohq/oso — checked 2026-12-12
- https://docs.permit.io/concepts/pdp/overview/ , https://github.com/permitio/opal/releases.atom — checked 2026-12-12
- https://github.com/open-policy-agent/opa/releases.atom , https://www.cncf.io/projects/open-policy-agent-opa/ , https://www.openpolicyagent.org/docs/filtering — checked 2026-12-12
- https://github.com/cedar-policy/cedar/releases.atom , https://docs.cedarpolicy.com/ , https://www.cncf.io/projects/cedar/ (via search) , https://docs.rs/cedar-policy (tpe, via search) — checked 2026-12-12
- npm README of `@casl/prisma` (via `npm view @casl/prisma readme`) — checked 2026-12-12
- https://www.postgresql.org/docs/current/ddl-rowsecurity.html , https://www.postgresql.org/docs/current/sql-set.html — checked 2026-12-12
- https://www.pgbouncer.org/features.html — checked 2026-12-12
- https://orm.drizzle.team/docs/rls — checked 2026-12-12
- https://www.prisma.io/docs/orm/contract-authoring/advanced-postgresql — checked 2026-12-12

### Impact on design

**Assessment against our model (DESIGN).**

- Zanzibar-style stores (OpenFGA, SpiceDB) excel when relationships are deep and shared across many services. Ours are shallow and already in PostgreSQL. Using them means dual-writing every assignment/curator change into a second store and keeping it consistent; amount thresholds and confidentiality levels become conditions/caveats; list queries hit result caps or need search-then-check. Cost exceeds benefit here.
- OPA is general-purpose and mature, but Rego is a second language for a small team, and its SQL data-filtering path could not be fully confirmed today.
- Cedar has the cleanest semantics and an in-process WASM build, but list filtering depends on an experimental API.
- Oso OSS is dead; Permit.io keeps the control plane in the vendor's cloud (data-residency and independence problem).
- Casbin fits RBAC-with-domains but offers no confirmed route to SQL list filtering.
- Cerbos matches the shape of the problem: roles + derived roles from attributes (author, curator of business line, assigned department, has-COI), tenant scoping, conditions on amount and confidentiality, and a supported query-plan → Drizzle `WHERE` adapter. It is stateless: we pass facts from PostgreSQL, so there is no second source of truth.

**Recommended: policy engine for decisions + RLS backstop.**

1. **Cerbos PDP** as a sidecar next to the Next.js server (gRPC on localhost; no external network path).
   - Resource policies per resource kind (`topic`, `decision`, `attachment`, `audit_log`), derived roles for `owner`, `curator_of_line`, `assigned_department`, `conflicted`.
   - `conflicted` produces an explicit `EFFECT_DENY` rule on `decide`. That a deny rule takes precedence over allow rules in the same policy was not re-read in the Cerbos docs today (UNVERIFIED) — assert it in the policy test suite.
   - Two-key rule: the policy allows `approve_second` only when `principal.id != resource.attr.first_approver_id` and the amount exceeds the threshold; the database enforces the same thing (section 7).
   - List pages call `PlanResources` and pass the plan through `@cerbos/orm-drizzle`. Risk: the adapter is version 0.7.0 — pin it, and cover every policy condition with integration tests that compare `PlanResources`-filtered lists with per-row `CheckResources`.
   - Policies live in the application repository; changes go through code review by a compliance-designated reviewer; CI runs `cerbos compile` with a test matrix (role × company × confidentiality × relationship × COI × amount).
   - The policy bundle hash and each `cerbosCallId` are written into our audit records, so every logged action is traceable to the exact policy version that allowed it.
2. **RLS backstop in PostgreSQL** for the two invariants that must never fail even if application code is wrong:
   - company isolation: `company_id = ANY(current_setting('app.company_ids')::uuid[])`;
   - confidentiality ceiling: `confidentiality <= current_setting('app.max_confidentiality')::int`.
   Set both with `set_config(..., true)` at the start of every request transaction, through one Drizzle wrapper that is the only way to obtain a database handle. Relationship rules stay in the policy engine; duplicating them in RLS would create two diverging rule sets.
3. Every authorisation decision on a mutating or confidential action is recorded in the audit log (allow and deny).

**Simpler alternative.** One in-process TypeScript policy module — hand-written or built on CASL — exporting `can(actor, action, resource)` and `scope(actor, action)` (a Drizzle `WHERE` fragment), plus the same RLS backstop.
- For: no extra process; fully typed; six roles and five relationship rules fit in a few hundred lines; table-driven tests cover the matrix.
- Against: the two functions can drift apart (must be tested against each other); policy is readable only by developers; no independent decision log; CASL's list-filtering helper targets Prisma, not Drizzle.
- Choose this if the team wants the fewest moving parts for the first release; the `can`/`scope` interface keeps a later move to Cerbos mechanical.

---

## 6. Authentication

### Findings

**Status of the JavaScript libraries.**

- **Auth.js / NextAuth**: on 2025-09-22 Better Auth announced that "Auth.js, formerly known as NextAuth.js, is now being maintained and overseen by Better Auth team"; security patches and urgent issues continue; new projects are advised to start with Better Auth "unless there are some very specific feature gaps" (stateless sessions without a database). The authjs.dev home page carries the banner "The Auth.js project is now part of Better Auth". On npm, `next-auth` `latest` is still **4.24.15** (2026-07-20) and v5 is still a beta (**5.0.0-beta.32**, 2026-07-20).
- **Better Auth**: 1.7.30 (2026-12-07), MIT. On 2026-07-07 the project announced "Better Auth joins Vercel"; the post says it stays open source and framework/platform agnostic and announces no licence change.
- **Better Auth security record**: the GitHub advisories list has five pages (about 49 entries by the tab counter). The ten most recent are dated 2026-09-29 to 2026-11-03 and include two Critical (OAuth state usable as a magic link to sign in as another user — GHSA-965c-763c-88jm; Expo authorization proxy signing — GHSA-4wq4-2ppv-q3hg) and High-severity issues in `@better-auth/sso` (personal SSO providers could sign in as another provider's users — GHSA-mx9r-x6ww-qjw9). Older ones go back to December 2024.
- **Keycloak**: 26.8.2 (2026-11-05), Apache-2.0, CNCF Incubating (accepted 2023-04-10). The 26.8.2 release notes list 33 CVEs fixed, including account-takeover and SAML signature-bypass issues.

**Comparison.**

| | Better Auth | Auth.js (NextAuth) | Keycloak | Ory Kratos (+Hydra) | authentik | ZITADEL | Logto | SuperTokens |
|---|---|---|---|---|---|---|---|---|
| Kind | TS library inside the app | TS library inside the app | Standalone IdP (Java/Quarkus) | Headless identity service (Go) | Standalone IdP (Python) | Standalone IdP (Go) | Standalone IdP (Node.js) | Core service (Java) + SDK |
| Licence | MIT | ISC | Apache-2.0 | Apache-2.0; enterprise build under OEL | MIT core; `authentik/enterprise` under EE licence | AGPL-3.0-only (some dirs Apache-2.0/MIT) | MPL-2.0 | Apache-2.0 outside `ee/` |
| Latest (date) | 1.7.30 (2026-12-07) | 4.24.15 stable; 5.0.0-beta.32 (2026-07-20) | 26.8.2 (2026-11-05) | v26.2.0 (2026-03-20) | 2026.11.0 (2026-12-03) | v4.22.0 (2026-12-09) | v1.47.0 (2026-12-07) | core v12.5.2 (2026-12-11) |
| Entra ID / AD FS SSO | `@better-auth/sso`: OIDC discovery + SAML 2.0 (SP- and IdP-initiated), per-domain providers, org provisioning; also a built-in Microsoft provider (`tenantId`) | OIDC providers incl. Microsoft Entra ID; no SAML in core (UNVERIFIED today) | OIDC and SAML v2 brokering; LDAP/Active Directory federation; Kerberos | OIDC social sign-in in OSS; **SAML and organisation SSO are "not available in the open source version"** | SAML, OAuth2/OIDC, LDAP, RADIUS | OIDC certified, SAML 2.0, LDAP, IdP templates | OIDC, OAuth 2.1, SAML; Azure AD connector; OSS limits: 3 SAML apps, IdP-initiated SSO is Cloud-only | "Enterprise SSO" listed; paid scope not stated on the page read |
| TOTP / WebAuthn | 2FA plugin: TOTP, OTP, backup codes, trusted devices. **By default only credential sign-ins are challenged; OAuth/social and passkey sign-ins are "not gated by 2FA by default"**. Passkey plugin (`@better-auth/passkey`, SimpleWebAuthn) | Not built in (UNVERIFIED today) | TOTP/HOTP policies, WebAuthn, passkeys, recovery codes, step-up flows | Passkeys, TOTP listed | SMS authenticator stage (Twilio/generic) documented; others UNVERIFIED today | OTP, U2F, OTP e-mail, OTP SMS, passkeys | MFA listed; details UNVERIFIED today | MFA listed |
| Phone OTP / magic link for externals | Phone-number plugin: `sendOTP` hook (bring your own channel), 6 digits, 300 s expiry, 3 attempts, `storeOTP` plain by default (docs recommend `encrypted`). Magic-link plugin: 300 s expiry, single use, 5 requests/60 s | E-mail magic link (UNVERIFIED today); no phone OTP | **Not found** in the admin guide (first 100 k characters read): only TOTP/HOTP; phone/WhatsApp OTP or magic link would need a custom authenticator SPI or a community extension | "magic link", "SMS" listed | SMS as authenticator stage | OTP SMS, OTP e-mail | Passwordless listed; connectors for SMS/e-mail | Passwordless login listed |
| Sessions | Database-backed by default (id, token, user, expiry, IP, user agent); 7-day default expiry; revoke one/others/all; optional cookie cache (revocation lag) | JWT or database | Server-side SSO sessions, admin revocation | Server-side | Server-side | Server-side | Server-side | Server-side |
| Organisations / tenants | Organization plugin: orgs, members, roles, teams, invitations; docs warn that application queries still need tenant scoping | — | Organizations feature; realms | Organisations in enterprise builds | UNVERIFIED today | Organisations "native & unlimited" | Organisations; multi-tenant console is Cloud-only | Multi-tenancy listed |
| Audit events | Hooks (`hooks.before/after`); no built-in audit log found in the hooks docs | Events callbacks (UNVERIFIED today) | User (login) events and admin events | — | — | Every mutation stored as an immutable event; audit-trail API | UNVERIFIED today | — |
| Self-host in Kazakhstan | Yes — runs in our app and our PostgreSQL | Yes | Yes (needs its own DB and JVM ops) | Yes | Yes | Yes (PostgreSQL ≥ 14) | Yes (Node.js + PostgreSQL) | Yes |
| Security track record | ~49 advisories since Dec 2024, several Critical/High in 2026 | Low-activity maintenance mode | Many CVEs per release (33 in 26.8.2) but an established disclosure process | OSS builds are positioned for "unimportant workloads without SLAs"; CVE patches flow to OEL | not reviewed | not reviewed | not reviewed | not reviewed |

**Microsoft identity facts relevant to the relying party.**

- Entra ID supports OpenID Connect and SAML 2.0 for application SSO; tenant-specific endpoints exist.
- ID-token claims: restrict sign-in by the tenant GUID in `iss`/`tid`; use `oid` (+`tid`) or `sub` as the stable user key; `preferred_username` "can't be used to make authorization decisions"; `email` — "Never use it for authorization or to save data for a user". Group claims overflow above 200 groups (JWT) and must then be read from Microsoft Graph.
- The current ID-token claims reference does not list an `amr` claim (as read today), so the application cannot rely on the token to prove MFA was performed (UNVERIFIED whether another supported claim exists). MFA for staff is therefore enforced at the identity provider.
- AD FS 2016 and later supports OpenID Connect/OAuth with `/.well-known/openid-configuration`; AD FS can trigger Microsoft Entra MFA or third-party MFA as an additional method.

**WhatsApp one-time codes.** Meta's WhatsApp Business Platform has "authentication templates": fixed, non-customisable text; buttons copy-code, one-tap autofill, zero-tap (Android only); optional expiry line of 1–90 minutes; codes are delivered to the primary device only. Pricing, country eligibility and business-verification requirements for Kazakhstan numbers: **UNVERIFIED**.

### Sources

- https://better-auth.com/blog/authjs-joins-better-auth , https://authjs.dev/ , https://authjs.dev/getting-started/migrate-to-better-auth — checked 2026-12-12
- https://better-auth.com/blog/better-auth-joins-vercel — checked 2026-12-12
- npm registry via `npm view` (better-auth, @better-auth/sso, @better-auth/passkey, next-auth incl. dist-tags and time, @auth/core, openid-client, @node-saml/node-saml, @simplewebauthn/server, otplib) — checked 2026-12-12
- https://www.better-auth.com/docs/plugins/sso , /docs/plugins/phone-number , /docs/plugins/2fa , /docs/plugins/passkey , /docs/plugins/magic-link , /docs/plugins/organization , /docs/concepts/session-management , /docs/concepts/hooks , /docs/authentication/microsoft — checked 2026-12-12
- https://github.com/better-auth/better-auth/security/advisories (pages 1 and 5) — checked 2026-12-12
- https://github.com/keycloak/keycloak , https://github.com/keycloak/keycloak/releases/latest , https://www.keycloak.org/docs/latest/server_admin/index.html , https://www.cncf.io/projects/keycloak/ — checked 2026-12-12
- https://github.com/ory/kratos , https://github.com/ory/kratos/releases.atom — checked 2026-12-12
- https://github.com/goauthentik/authentik , https://github.com/goauthentik/authentik/releases.atom , https://docs.goauthentik.io/docs/add-secure-apps/flows-stages/stages/authenticator_sms/ — checked 2026-12-12
- https://github.com/zitadel/zitadel , https://github.com/zitadel/zitadel/blob/main/LICENSING.md , https://github.com/zitadel/zitadel/releases.atom — checked 2026-12-12
- https://github.com/logto-io/logto , https://docs.logto.io/logto-oss , https://github.com/logto-io/logto/releases.atom — checked 2026-12-12
- https://github.com/supertokens/supertokens-core , https://github.com/supertokens/supertokens-core/releases.atom — checked 2026-12-12
- https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference (updated 2026-12-05) , https://learn.microsoft.com/en-us/entra/identity-platform/saml-protocol-reference — checked 2026-12-12
- https://learn.microsoft.com/en-us/windows-server/identity/ad-fs/development/ad-fs-openid-connect-oauth-concepts (updated 2025-08-25) — checked 2026-12-12
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/authentication-templates/authentication-templates/ — checked 2026-12-12

### Impact on design

**Primary recommendation: Better Auth inside the application**, restricted to what we need.

- Staff: OIDC to Microsoft Entra ID (single tenant per company, or one tenant for the group) through the SSO plugin or the built-in Microsoft provider. Validate `tid` against an allow-list; key users by `oid`+`tid`; never by e-mail. If the group runs AD FS only, use its OIDC endpoint (2016+) or SAML through the same plugin.
- Staff 2FA is enforced by the identity provider (Entra Conditional Access / AD FS additional authentication), because Better Auth does not challenge SSO sign-ins for a second factor by default. If the application must add its own step-up (for example before signing a decision), implement it as an explicit passkey/TOTP confirmation on that action.
- External authors: phone-number plugin with our own `sendOTP` that calls the WhatsApp Business Platform authentication template, SMS as fallback; set `storeOTP: "encrypted"`, keep the 5-minute expiry and 3 attempts, add our own per-number and per-IP rate limits. Magic link by e-mail as a second channel.
- Sessions in our PostgreSQL (in Kazakhstan); cookie cache **off** so revocation is immediate; short session lifetime for privileged roles.
- Do not use the organization plugin as the authorisation source; company membership and roles stay in our own tables and policy engine (section 5).
- Emit our own audit events (sign-in, failure, OTP sent/verified, session revoked, SSO provider change) from `hooks.after` and database hooks into the audit log.
- Mitigation for the advisory rate: pin exact versions; enable only the plugins listed above; disable e-mail/password sign-up and self-service SSO-provider registration (`providersLimit: 0`, providers defined in code); subscribe to the repository's advisories; target patching within days; add integration tests for account-linking and redirect-validation behaviour.

Why not the others as primary: Auth.js is in maintenance with v5 never released as stable; Keycloak lacks built-in phone OTP/magic link and adds a JVM service; Ory's OSS build excludes SAML/organisation SSO; ZITADEL is AGPL-3.0; Logto OSS caps SAML apps and keeps IdP-initiated SSO for its cloud.

**Alternative: Keycloak as a dedicated identity provider**, with the application as a plain OIDC relying party (`openid-client` 6.9.1).

- Prefer it if the group wants one IdP for several internal systems; if staff identities are in on-premises Active Directory without Entra ID (Keycloak federates LDAP/AD and Kerberos directly); or if the security function wants authentication isolated from application code and deployed, patched and audited separately.
- Costs: a Java service with its own database and upgrade cadence (frequent security releases); phone/WhatsApp OTP for externals needs a custom authenticator SPI (Java) or a vetted community extension; login UI theming is separate from the Next.js UI.

**External-user risk note (DESIGN).** A phone number is a single possession factor and can be recycled or SIM-swapped. Limit what an external session can do (own topics only), re-verify the number before sensitive actions, and record the verified number hash in the audit log.

---

## 7. Two-key approval, conflict of interest, separation of duties

### Findings

- NIST SP 800-53 Rev. 5 **AC-3(2) Dual Authorization**: "Enforce dual authorization for [organization-defined privileged commands and/or other actions]"; also known as two-person control; organisations should consider rotating the duties to reduce collusion risk.
- **AC-5 Separation of Duties**: identify duties requiring separation and define access authorisations to support it; explicitly, those who administer access control should not also administer audit functions.
- **AU-9(4)**: individuals with privileged access who are also subject to audit by the system may affect the reliability of audit information; audit-related privileges are to be separated from other privileges. **AU-9(5)**: dual authorisation for movement or deletion of audit information. **AU-10**: non-repudiation of defined actions.
- OWASP Logging Cheat Sheet lists "use of default, shared, or break-glass accounts" among higher-risk events to log.
- Kazakhstan's national CA publishes NCALayer and a developer SDK for qualified electronic signatures (pki.gov.kz); whether staff of the group hold such keys and may use them in this system is UNVERIFIED.

### Sources

- NIST SP 800-53 Rev. 5 control text (OSCAL-derived PDF, URL in section 4) — checked 2026-12-12
- https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html — checked 2026-12-12
- https://pki.gov.kz/en/developers/ — checked 2026-12-12

### Impact on design

All of the following is DESIGN.

**Two-key approval.**

- A decision is not a mutable status field. It is a set of **approval records**, each an append-only row and an audit-chain entry: `(decision_id, approver_person_id, role_at_time, content_hash, decided_at, key_index)`.
- `content_hash` is the hash of the exact topic version being approved (amount, currency, counterparties, text). Any amount edit creates a new version; approvals of the old version do not count. This closes the "approve small, edit large" path.
- The threshold is evaluated on the amount in the approved version, in the database function that finalises the decision, not only in the UI or the policy engine.
- Different persons, enforced in three places: policy engine (`principal.id != first_approver`), a unique constraint on `(decision_id, approver_person_id)`, and a check in the finalising function that the two approvers differ from each other **and** from the author. "Person" is the stable identity (`oid`+`tid`), not the account or session, so one person with two accounts or two roles cannot supply both keys. Delegations (acting deputy) are explicit, time-boxed, logged records, and a delegate cannot be the second key for their delegator.
- Optional stronger form: each approval is signed by the approver — with a passkey assertion over `content_hash` (WebAuthn step-up) or with a national qualified signature through NCALayer — and the signature is stored in the approval record. This gives non-repudiation (AU-10) that does not depend on trusting the application server.

**Conflict of interest.**

- COI declarations are append-only records (declare / withdraw), each in the audit chain; the current state is derived, never updated in place.
- The policy engine returns an explicit deny for `decide`/`approve` when an active declaration links the principal to the topic; the finalising database function repeats the check inside the transaction, so a declaration filed between page load and click still blocks.
- Automatic conflicts without a declaration: approver is the author; approver is the curator who prepared the recommendation (if the process requires independence).
- A blocked attempt is logged as a denied action. The topic is routed to the next authorised decider; the conflicted person keeps or loses read access according to the confidentiality policy (business decision needed).

**Break-glass.**

- A separate, normally empty role; activation requires a written reason, is time-boxed (hours), and immediately notifies compliance and the auditors through a channel IT does not control.
- Every action under break-glass is flagged in the log and appears in a standing report; a second person must review and countersign within a fixed number of days, and the missing countersignature is itself an alert.
- Break-glass never grants the ability to alter the log, and never satisfies the two-key rule on its own.

**Separation of duties for administrators.**

| Actor | May | May not |
|---|---|---|
| Protocol-office admin (application role) | Manage agenda, routing, reference data, user-role assignments (each a logged event; role grants above a level need a second approver) | Read or write the database directly; edit or delete log records; change policies |
| Application service account (`app_rw`) | `INSERT`/`SELECT` on audit tables via the insert function; DML on business tables under RLS | `UPDATE`/`DELETE`/`TRUNCATE` on audit tables; DDL |
| DBA (personal account, no `SUPERUSER`) | Operate the database, backups, performance | Hold an application role; hold the checkpoint signing key; administer the off-host log sink or the WORM store |
| Superuser | Used only via break-glass with two-person presence | — (technically unrestricted; controlled by procedure, pgAudit to the off-host sink, session recording on the bastion, and external anchors) |
| Compliance / auditor | Read the log and decision records; run the independent verifier; hold the public verification key; receive daily roots and alerts | Change business data; administer the application |
| Developers / release | Change code and policies through reviewed merges; migrations to the `audit` schema need a second reviewer from compliance | Access production data |

DBA access is itself logged: connections only through a bastion with session recording; pgAudit `ROLE`+`DDL` for all roles and `WRITE` on the audit schema; an event trigger writes every DDL on the audit schema into the chain; the log sink and its retention are administered by a different team.

---

## Recommended design in ten bullets

1. **Be honest about the guarantee.** PostgreSQL cannot make a table immutable against a superuser or anyone with access to the data files. What we can deliver: modification is *impossible* for the application and for application admins, *hard and loud* for DBAs, and *detectable after the fact* by independent auditors for anyone — provided the external anchors and the verifier are outside IT's sole control. Collusion between a superuser and every anchor holder, or tampering between an event and the next anchor (minutes), cannot be excluded technically; shorten the anchor interval and split custody to shrink it.
2. **Append-only tables with layered guards** on PostgreSQL 18: separate owner / application / auditor roles, revoked `UPDATE`/`DELETE`/`TRUNCATE`, `ENABLE ALWAYS` blocking triggers, forced RLS without update/delete policies, inserts only through one `SECURITY DEFINER` function, DDL event trigger, pgAudit shipped off-host.
3. **Two-lane tamper evidence built in-house:** a synchronous SHA-256 hash chain per company for decisions and changes (serialised by transaction-level advisory lock, written in the business transaction); periodically sealed Merkle batches for high-volume read events; records canonicalised with RFC 8785, amounts as strings.
4. **Signed checkpoints anchored to at least two independent witnesses:** RFC 3161 tokens (NCA RK TSP and/or a second TSA), WORM object storage in compliance mode, and the daily root e-mailed to auditors and printed. Signing key outside the database.
5. **Independent verification:** incremental and nightly re-computation, comparison with anchors and with an insert-only logical replica under separate administration, and a standalone verifier CLI the auditors run themselves. Alerts go to compliance, not only to IT.
6. **Read logging by design, not by SQL trace:** application-level view/download/search events, coalesced repeats, fail-closed for confidential levels, monthly partitions with dual-authorised, provable retention deletion.
7. **Privacy by construction:** pseudonymous ids in the log, personal data by reference in mutable tables, crypto-shredding for free-text values, all storage in Kazakhstan; retention periods and the legal basis for refusing erasure confirmed by counsel.
8. **Authorisation = Cerbos PDP sidecar + PostgreSQL RLS backstop.** Policies as reviewed YAML with a CI test matrix; `PlanResources` → Drizzle `WHERE` for lists; RLS enforces company isolation and the confidentiality ceiling via `set_config(..., true)` per transaction; every decision id and policy version recorded in the audit log. Simpler fallback: one typed in-process `can`/`scope` module plus the same RLS.
9. **Authentication = Better Auth in-app (pinned, minimal plugins):** Entra ID / AD FS via OIDC (or SAML) with MFA enforced at the identity provider, tenant allow-listing and `oid`+`tid` keys; externals by WhatsApp/SMS OTP or magic link; database sessions without cookie cache. Alternative: Keycloak as a dedicated IdP with a custom phone-OTP authenticator.
10. **Two-key, COI and admin separation enforced in the database as well as in policy:** approvals as separate append-only (optionally signed) records bound to a content hash; distinct-person checks; COI re-checked in the deciding transaction; break-glass with mandatory reason, notification and countersignature; no single role can both act and administer the evidence of the act.

---

## Deviations from the brief's assumptions

- **"Immutable even for admins and DBAs"** is not achievable inside PostgreSQL. The achievable property is tamper *evidence* with split custody (sections 1–2).
- **Current PostgreSQL major is 19** (released 2026-11-19), not 17 or 18; PostgreSQL 14 went EOL on 2026-11-12.
- **Amazon QLDB** reached end of support on 2025-07-31 and its English documentation pages are gone.
- **immudb** is under the Business Source License 1.1, and its Node SDK has not been published since 2022.
- **Trillian** is in maintenance mode; the transparency-log ecosystem moved to tile-based logs (Tessera, Rekor v2). These are Go services without PostgreSQL storage — reference designs for us, not components.
- **MinIO community edition** was archived on 2026-04-25; it can no longer be assumed as the self-hosted WORM store.
- **Oso's open-source library** was archived on 2026-10-22. **Casbin** is now an Apache incubating project and its npm package name is due to change.
- **Auth.js/NextAuth** is part of Better Auth since 2025-09-22 and in maintenance; v5 is still beta. **Better Auth** itself joined Vercel on 2026-07-07 and has a high rate of security advisories.
- **Better Auth 2FA does not gate SSO sign-ins by default** — staff MFA must come from Entra ID / AD FS.
- **Keycloak** has no built-in phone/WhatsApp OTP or magic link (as far as the admin guide was read).
- **NIST SP 800-92 Rev. 1** is still an initial public draft from October 2023; the 2006 edition remains the final one.
- **Kazakhstan law changed in 2026:** a Digital Code (No. 255-VIII of 9 January 2026) introduces a right to deletion/anonymisation/restriction with listed exceptions, and Law No. 94-V was amended several times in 2026, with another amendment in force from 1 January 2027. Data must be stored in a database located in Kazakhstan — this constrains the use of foreign cloud WORM storage and hosted authorisation/authentication services.
- **Prisma** now documents native RLS policy declarations (ORM 8, release candidate); **Drizzle** has first-class RLS policy support but no request-context helper.

---

## Open questions / unverified

1. **NCA RK time-stamp service** (`http://tsp.pki.gov.kz`): accepted hash algorithms (SHA-256 vs GOST), policy OID, terms of use for non-signature timestamping, rate limits, availability, and how long its tokens remain verifiable — UNVERIFIED. Needs a test request and a question to the NCA.
2. **Kazakhstan legal texts** were read on prg.kz, not on the official Adilet portal (TLS failure). Exact wording of Law No. 94-V Arts. 12, 18, 22, 24, 25 and Digital Code Art. 41, the Code's commencement date, the content of Laws No. 311-VIII and No. 350-VIII, breach-notification duties, and any statutory retention period applicable to this log — to be confirmed by counsel.
3. Whether **crypto-shredding** satisfies "deletion without possibility of recovery", and whether an internal anti-corruption log falls under the Art. 41(3)/(4) exceptions — legal opinion needed.
4. Whether storing **only hashes/checkpoints** in foreign WORM storage (S3 Object Lock) is compatible with the localisation rule — legal opinion needed. If not, an in-country WORM store must be chosen and tested (Ceph RGW Object Lock correctness is UNVERIFIED; a 2021 Red Hat bug about switching COMPLIANCE to GOVERNANCE was seen in search results, fix status unknown).
5. **ISO/IEC 27001:2022 A.8.15** wording — paywalled; summarised from secondary sources only.
6. **OPA data filtering**: supported SQL dialects, the OPA version that introduced it, and JS client libraries — not confirmed. **Cedar**: only the experimental status of type-aware partial evaluation was confirmed. **Casbin**: RBAC-with-domains and filtered-policy features were not re-read today. **OpenFGA**: contextual tuples and authorisation-model versioning not re-read today. **Permit.io/OPAL**: licence text and on-premise control-plane availability not confirmed.
7. **Cerbos Drizzle adapter** is 0.7.0: operator coverage for our conditions (array membership for company lists, relation traversals for assignments) must be proven in a spike before committing.
8. **pgAudit on managed services** other than Amazon RDS — not checked. Which in-country hosting option the group will use (and whether it gives superuser to the provider) changes the threat model in section 1.
9. **Entra ID**: whether a supported ID-token claim proves MFA was performed (`amr`/`acr`) and the exact Conditional Access configuration — not verified; whether the group uses Entra ID, AD FS, or on-premises AD only is unknown.
10. **WhatsApp Business Platform**: pricing category, eligibility and business verification for Kazakhstan, whether the business must generate the code itself, delivery reliability, and the SMS fallback provider — UNVERIFIED.
11. **Better Auth**: whether phone-OTP sign-in can be combined with a second factor without custom code; whether the open-source library has any built-in audit log; total advisory count (the "49" is a tab counter). Auth.js capabilities in the comparison table (SAML, MFA, events) were not re-read today.
12. **Keycloak**: absence of phone OTP/magic link was concluded from the first 100,000 characters of the admin guide only; community extensions were not evaluated.
13. Release years for pgAudit (17 Nov) and OPAL 0.9.9 (27 Aug) were not shown on the pages read; 2026 is inferred.
14. Whether staff hold NCA RK qualified signature keys usable for signing decisions (NCALayer) — organisational question.
15. Expected event volumes (views per day, concurrent deciders) — needed to confirm that a serialised per-company chain and a few-minute sealing interval are adequate.
