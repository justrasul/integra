# Stage 0 security check, 12-13 December 2026

Internal check by automated probes. Tree at commit `a8976cc`; application code as of commit `97e12a4`.
Every count in this document is computed by a script from the probe results; nothing was counted by eye.

## Summary

The owner asked to check cyber security and to show how the system was made safe. Five automated probes
examined Stage 0 on 2026-12-12 and 2026-12-13: the supply chain, secrets and configuration, the data layer
and audit log, the two live demo sites, and the running web application.

- **201 checks**: 140 passed, 40 passed in part, 11 failed, 8 concern controls that are not built yet, 2 did not apply.
- **63 findings**: 1 high, 12 medium, 31 low, 19 informational. They are reported with evidence; reproduction is the first step of the fix. The planned adversarial re-run of the findings did not happen (usage limit), so no finding has been reproduced independently yet.
- **The one high finding (DL-F01)**: the only witness of the audit log is a folder on the same host. Someone who controls the database as owner or superuser and can also write to that folder can rewrite the history, and the verifier still answers VERIFIED. Today the log is tamper-evident against the application and ordinary users, not against the people who run the server.

Plain conclusion. The controls that Stage 0 has built held against the attacks that were tried: separation of
companies, the second-factor gate, refusal of forged requests and redirects, storage of secrets, the insert-only
log, pinned dependencies and a history without secrets (section "What is proven"). What is open falls into three
groups: controls that the project documents promise and that are not built yet (external witness, secret scanner,
content security policy, continuous dependency monitoring); limits at the edges of built controls (entries after
the last checkpoint, the trusted-device option of the sign-in library, raw SQL as the application role); and
deployment traps for the pilot (demo accounts and demo defaults). No production deployment exists (SEC-F01) and the
seed data is fictional, so no finding describes a leak of real data. The probes name fixes that must land before
any production use (DL-F01) and before the pilot (SC-F05, SEC-F14; SEC-F01 is described as a trap for the pilot).

## What this check is and is not

It is:

- An internal check by five automated probes working in the repository, on throwaway databases, on a local production build and against the two public demo addresses. Each check records its method, its evidence and its numbers.
- A check of a named state: the tree at commit `a8976cc`. In the application paths (`src/`, `db/`, tests, build and deployment files) only `package.json`, `pnpm-lock.yaml` and `tests/architecture-build.test.ts` differ from `97e12a4` (`git diff --name-only 97e12a4 a8976cc`). Two probes recorded `fa0a728` as the head when they ran; the same paths are identical between `fa0a728` and `a8976cc`.

It is not:

- An external penetration test. A penetration test by a third party chosen by the holding is a Stage 5 item in `docs/ROADMAP.md`.
- A certification or a statement of compliance.
- A review of a production deployment: none exists. Hosting, network, TLS in front of the application, backups and container images were not exercised.
- A test of Stage 1. Voice, file upload, document parsing, AI scoring, the redaction gateway, the messenger bot and object storage are not built, so they were not tested.

Limits of the method:

- The probes were passive: no load test, no fuzzing, no timing attack from a remote network. The live sites received GET, HEAD and OPTIONS requests only.
- The findings were not re-run by a second, adversarial pass. Treat each one as reported with evidence; reproduction is the first step of the fix.
- Two probes corrected their own tooling during the run and said so: the tamper harness first showed false VERIFIED results because a syntax error had rolled the tampering back (DL-40), and the SQL-injection probe first counted 24 hits that were its own pattern matching echoed request text (W-44). Both were fixed and rerun.
- The probe scripts and raw outputs are scratch logs (not kept in the repository). This document is the kept record.
- Leftovers reported by the data-layer probe on the check machine, outside the repository: one small log file written by a failed command at the filesystem root, to be removed by a person, and one test database from an earlier run that the probe did not create and left alone.

Result words: **pass** = the control held with evidence; **partial** = it held in part, the open part is a finding;
**fail** = the attack or the rule check succeeded against us; **not_built** = the control belongs to a later step and
does not exist; **not_applicable** = the check could not be run in this setup.

Finding ids are the probes' ids with area prefixes: `SC-F` (was `F-` in the supply-chain probe), `SEC-F` (unchanged),
`DL-F` (was `F-` in the data-layer probe), `LIVE-F` (was `LIVE-F1` to `LIVE-F8`), `WEB-F` (was `F-` in the web probe).
Check ids are unchanged: `SC-`, `SEC-C`, `DL-`, `LIVE-`, `W-`.

## Results by area

Checks by result:

| Area | Checks | Pass | Partial | Fail | Not built | Not applicable |
|---|---:|---:|---:|---:|---:|---:|
| Supply chain (`SC-`) | 30 | 19 | 9 | 1 | 1 | 0 |
| Secrets and configuration (`SEC-C`) | 34 | 21 | 9 | 2 | 2 | 0 |
| Data layer and audit log (`DL-`) | 51 | 34 | 12 | 3 | 1 | 1 |
| Live demo sites (`LIVE-`) | 32 | 20 | 6 | 4 | 1 | 1 |
| Web application at run time (`W-`) | 54 | 46 | 4 | 1 | 3 | 0 |
| **Total** | **201** | **140** | **40** | **11** | **8** | **2** |

Findings by severity:

| Area | Findings | High | Medium | Low | Info |
|---|---:|---:|---:|---:|---:|
| Supply chain (`SC-F`) | 14 | 0 | 2 | 8 | 4 |
| Secrets and configuration (`SEC-F`) | 14 | 0 | 4 | 7 | 3 |
| Data layer and audit log (`DL-F`) | 15 | 1 | 4 | 6 | 4 |
| Live demo sites (`LIVE-F`) | 8 | 0 | 0 | 4 | 4 |
| Web application at run time (`WEB-F`) | 12 | 0 | 2 | 6 | 4 |
| **Total** | **63** | **1** | **12** | **31** | **19** |

Some findings describe the same gap seen by two probes: the missing secret scanner and the ignore rules (SC-F06,
SEC-F03, SEC-F05), the third-party fonts of the prototype (SC-F10, LIVE-F01) and session tokens stored as issued
(SEC-F13, WEB-F11). They are counted as reported, not merged.

Checks that failed (11):

| Check | What was checked | Measured |
|---|---|---|
| SC-09 | Does the 7-day rule also hold for the tools outside pnpm's check (Node.js and pnpm itself), as rule 3 of docs/DEPENDENCIES.md requires | pnpm 3 days old, Node.js 5 days old at adoption; 0 recorded exceptions |
| SEC-C17 | Can demo credentials exist and work outside demo mode: a production deployment pointed at a database that was seeded in demo mode. | 8 seeded accounts keep the published password; 1 (author) signs in with it alone; 7 staff accounts are left with one unknown factor |
| SEC-C29 | Whether a database password is passed on a command line. | schema-owner password visible in 2 process-list entries for the length of a migration |
| DL-10 | Can the owner role (which owns the tables) switch the guard off? | 1 statement is enough |
| DL-26 | What the application role can do with raw SQL when it sets no actor, or picks an actor itself. | 2 forged entries accepted in the test |
| DL-27 | Function shadowing through the one schema where tema_app may create objects (pgboss). | 2 guards bypassed |
| LIVE-08 | X-Content-Type-Options | first site 0 of 18; second site 35 of 35 |
| LIVE-09 | Frame protection (can another site embed ours) | first site: embeddable; second site: not embeddable |
| LIVE-12 | Referrer policy | first site 0 of 18; second site 35 of 35 |
| LIVE-13 | Every request the first site makes (expected: same origin only) | 70 requests on 15 pages: 55 same origin, 15 to one other host (1 per page, 15 of 15 pages); 0 non-GET |
| W-28 | Trusted-device option: can a staff sign-in skip the second factor | 30 days, renewed at each such sign-in (library code) |

Checks on controls that are not built (8):

| Check | What was checked | Measured |
|---|---|---|
| SC-22 | Release-image rules (rule 14): non-root, read-only root filesystem, signed, built from a clean checkout | 0 images built or scanned in this run |
| SEC-C28 | The secret scanner that docs/DEPENDENCIES.md rule 16 says "runs pre-commit and in CI". | 0 scanner steps in CI, 0 commit hooks |
| SEC-C32 | A rotation procedure for the session secret and the database passwords. | 1 secret protects 4 things (sessions, second factors, access-code hashes, rate-limit keys); 0 rotation runbooks |
| DL-53 | External witnesses (time-stamp authority, write-once storage). | no number recorded |
| LIVE-10 | Content security policy on the first site (prototype) | 0 of 18 files carry a policy |
| W-02 | Content-Security-Policy on HTML pages | no number recorded |
| W-03 | Strict-Transport-Security | no number recorded |
| W-04 | Cross-Origin-Opener-Policy / Cross-Origin-Resource-Policy / Cross-Origin-Embedder-Policy on pages | no number recorded |

In these tables the first site is the clickable prototype (the first demo address) and the second site is the
architecture page (the second demo address). The 40 partial checks are explained by the findings below.

## What is proven

The 15 strongest proofs. Each names the attack that was tried, how, what was observed and the check ids. Quoted
text is the probes' own output.

### P1. Staff of one company cannot read another company's rows (database level)

- Attack tried: As the application's database role, acting in turn as each of 17 actors (8 demo users, 7 fixture users, no actor, unknown id), read 15 tables that hold company data; then cross-company and self-promotion writes.
- How: A scratch matrix script and SQL probes in rolled-back transactions on a throwaway database (scratch log, not kept in the repository).
- Observed: "255 checks; rows of other companies returned: 0; rows beyond the rules: 0". A user who is staff in one company and author in another got "0 rows and 0 writes in the company where the user is only an author". Of about 25 write probes only the legitimate ones succeeded.
- Checks: DL-20, DL-22, DL-24

### P2. The web application gives each role only its pages and refuses another company's identifiers

- Attack tried: 9 fictional accounts opened 7 pages each; a curator of company A called actions with identifiers of company B and of the holding and opened B's pages; all signed-in routes were requested without a session.
- How: HTTP requests against a production build on a throwaway database.
- Observed: "63 combinations, 0 deviations". Issuing for company B answered 'You do not have access to this.'; B's codes stayed unrevoked; the audit page for B showed the forbidden card. Signed out, all 7 routes (in 2 formats) only redirect to sign-in.
- Checks: W-21, W-22, W-23, W-24

### P3. Staff rights do not work without the second factor

- Attack tried: Fixture staff users with no second factor opened every page and called every action; at the database the same kind of user read audit entries and access codes; wrong one-time codes were guessed.
- How: HTTP requests and SQL as the application role with the actor set.
- Observed: Pages redirect to the security page; actions answer 'Staff accounts must turn on two-step verification before continuing.'; "0 of 110 audit entries; 0 access codes". 5 wrong codes cancel the step; after 10 failures the account is locked (locked_for_s=900).
- Limit: One exception was found: check W-28 failed (the trusted-device option), see WEB-F01.
- Checks: W-26, W-27, W-38, DL-21

### P4. A sign-in link cannot send the person to another site

- Attack tried: 40 variants of the return address on the server (double slashes, encoded slashes, script and data addresses, line breaks); 10 hostile values through the real sign-in form in a browser.
- How: curl against the production build; Chromium recording the final address and every host contacted.
- Observed: "40 variants, 0 off-site"; 'variants: 10 | landed or requested off-site: 0 | script dialogs: 0'. Control: a legitimate return address landed where it should.
- Checks: W-31, W-32

### P5. Forged requests and forged sessions are refused

- Attack tried: Cross-origin POSTs to authentication endpoints and server actions carrying a victim's cookie; attack pages in a real browser, cross-site and same-site; unsigned, wrongly signed and taken-from-the-database session tokens.
- How: curl, fetch and Chromium against the production build.
- Observed: Foreign origin: 403 INVALID_ORIGIN; server actions: 'Invalid Server Actions request'; after all browser attempts the session was alive and the session, code and locale counts were unchanged. All four forged cookies gave no session; a raw token read from the database "is not usable without the AUTH_SECRET signature".
- Limit: W-19 is partial (requests with no Origin header behind a misconfigured proxy), see WEB-F06.
- Checks: W-12, W-13, W-14, W-17, W-18, W-20

### P6. Guessing passwords, one-time codes and access codes is slowed down and locked

- Attack tried: Wrong passwords from one address and from rotating addresses; wrong access codes from one address and, with a real code's hint, from rotating addresses; spoofed client address.
- How: Scripted HTTP requests (a few dozen per limit, no load test).
- Observed: Per address: 401x3, 429x5. Per account: 401x10, 429x4, and the right password is refused during the window. Access codes: 10 answered, then 'Too many attempts...'; after 5 wrong codes the real code is locked for 900 s. Code strength: "40 bits; 25 bits unknown to someone who sees the hint; at 5 tries per 15 min that is about 480 tries a day against 33.5 million possibilities". All thresholds are draft values.
- Limit: The price of the per-account limit is a possible nuisance lock-out, see WEB-F08.
- Checks: W-35, W-36, W-37, W-39, W-40, W-41, DL-74

### P7. Injected script, injected SQL and hostile framing do not work

- Attack tried: Script payloads stored in every stored-and-shown field in three languages and crawled in a browser; payloads in address parameters; 14 SQL payloads on 21 inputs; an attacker page framing the sign-in and home pages.
- How: Chromium crawl, curl, database snapshot before and after.
- Observed: "59 page views, 0 executions"; '294 requests with SQL payloads: SQL error text in 0, slower than 2.5 s: 0 (slowest 88 ms), HTTP 5xx: 0'; table count 26 before and after; both frames were refused by the browser (X-Frame-Options deny).
- Limit: There is no content security policy as a second line, see WEB-F02 (check W-02, not built).
- Checks: W-05, W-42, W-43, W-44

### P8. A copy of the database does not hand over usable secrets

- Attack tried: Inspection of the stored form of every secret in a seeded throwaway database; the application role trying to read access-code hashes and the sign-in tables.
- How: SQL shape queries (lengths and character classes only) and grants; SQL probes as the application role.
- Observed: "8 password hashes, 7 encrypted second factors, 2 hashed access codes, 0 plaintext secrets except session tokens". Access codes are a 64-character keyed hash plus a 3-character hint. As the application role: "5 read forms + 4 write forms, 0 succeeded" on the code hashes; "6 tables closed" for sign-in secrets.
- Limit: Password hashing cost is below the published minimum (DL-F11); session tokens are stored as issued (SEC-F13, WEB-F11).
- Checks: SEC-C24, DL-03, DL-04, DL-12, DL-74

### P9. The application cannot change the log or raise its own rights

- Attack tried: As the application role: UPDATE, DELETE, TRUNCATE and direct INSERT on the log tables, switching guard triggers off, switching row-level security off, changing role, creating policies, reading server files.
- How: Each statement in a rolled-back transaction, with no actor, as protocol office and as auditor.
- Observed: "about 20 statements, 0 succeeded"; "more than 20 attempts, 0 succeeded"; "4 roles, 0 with elevated attributes". While the guard triggers are on, the log is insert-only even for the owner role and for a superuser in replication mode ("10 guard triggers always on").
- Limit: The owner role can switch the guard off with one statement (DL-10, DL-F12); raw SQL as the application role without an actor is a separate case (DL-26, DL-F05; DL-27, DL-F07).
- Checks: DL-01, DL-02, DL-05, DL-07, DL-08, DL-09

### P10. Tampering with sealed history is detected, even with full database rights

- Attack tried: On fresh clones of a verified baseline (119 entries, 6 chains, 2 checkpoints, 2 witness files), as superuser with the guards switched off: change one field (7 variants), delete an entry (3), reorder entries (4), rewrite with all hashes recomputed (5), delete or edit witness files (7), remove the newest entries (6), change the reads lane (7).
- How: `pnpm audit:verify --witness-dir <dir>` as the read-only auditor role after each change.
- Observed: 7 of 7, 3 of 3 and 4 of 4 detected for edits, deletions and reorderings. Over all seven groups: 32 of 39 detected with the witness directory. The 7 that were not detected are tests T4c, T4d, T5b, T6a, T7c, T7d and T7f: they are findings DL-F01, DL-F02 and DL-F08.
- Limit: The probe discarded its first batch: a harness error had rolled the tampering back and shown false VERIFIED results; the harness was changed to refuse to report unless the change was applied.
- Checks: DL-40, DL-41, DL-42, DL-43, DL-44, DL-45, DL-46, DL-47

### P11. Dependencies are pinned, verified against the registry and clean today

- Attack tried: An all-zero digest for one package in a scratch lockfile; a probe package whose install script writes a marker file; adding a 3-day-old release; a lockfile written with the release-age delay switched off.
- How: `pnpm install --frozen-lockfile` in scratch copies; `pnpm deps:audit`; a query of the OSV database for every lockfile entry with a positive control; `pnpm audit signatures`.
- Observed: The altered digest stopped the install (ERR_PNPM_TARBALL_INTEGRITY, exit=1); the marker file was absent; the young release and the bypassing lockfile were refused (ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION, exit=1). "355 of 355 integrity values match the registry; 0 entries without SHA-512"; "355 packages audited, 0 advisories at any severity"; OSV: 355 queries, 0 hits; "355/355 registry signatures verified".
- Limit: The package manager's native binary is not checksum-pinned (SC-10, SC-F01) and continuous monitoring is not built (SC-21, SC-F04).
- Checks: SC-01, SC-02, SC-06, SC-08, SC-13, SC-14, SC-15

### P12. No secret was ever committed

- Attack tried: Two independent scanners over every blob git holds, unreachable commits included; a search of the history for the real local secret values; the private folder searched by path and by content.
- How: A scratch pattern scanner (34 rules) and a second published scanner (27 plugins), both read-only.
- Observed: "764 unique blobs (5,647,525 bytes), 58 commits (34 reachable + 24 unreachable), 445 working-tree files, 34 rules, 0 real secrets"; "27 plugins, 125 findings in history, 63 in the working tree, 0 real secrets" (each reviewed); "52 local values checked against 764 blobs, 0 secret values found in git"; "8 private files, 0 in git by path or by content".
- Limit: This rests on discipline: no automatic scanner exists yet (SEC-C28, SEC-F03). The history carries the checkout directory name in nine commits (SEC-F10).
- Checks: SEC-C01, SEC-C02, SEC-C05, SEC-C06, SEC-C08

### P13. Demo mode cannot be switched on in production, and the browser receives no secrets

- Attack tried: 13 environment combinations; every demo helper called outside demo mode; a search of browser files, server files and the page responses of every role for secret values.
- How: A scratch script calling the repository's own environment and demo modules; grep over the build output; HTTP crawl.
- Observed: "13 combinations: production refused in 3 of 3, typos refused in 4 of 4, staging with demo accepted"; "4 of 4 helpers refuse in production"; "63 browser files and 2,091 server files searched, 0 secrets"; "94 responses, 0 hits".
- Limit: Staging accepts demo mode (SEC-F02), and a database seeded for a demo keeps its demo accounts when served by a production deployment (SEC-C17, SEC-F01).
- Checks: SEC-C13, SEC-C14, SEC-C16, SEC-C25, W-48, W-50

### P14. The live demo sites serve exactly our build over current TLS

- Attack tried: TLS versions and weak suites on both demo addresses; 96 probes for configuration, repository and source files; sha256 of every live file against a fresh build; on the architecture page, 9 probe actions against its content security policy.
- How: openssl, curl (GET, HEAD and OPTIONS only) and headless Chromium.
- Observed: "TLS 1.0 refused, 1.1 refused, 1.2 accepted, 1.3 accepted (2 of 2 hosts)"; "96 probes, 0 unexpected files served"; "18 of 18 and 35 of 35 live files byte-identical to our build output"; on the architecture page inline script did not run and "81 requests in 3 loads, 81 same origin, 0 to other hosts, 0 non-GET".
- Limit: The prototype site (the first demo address) has none of these headers and loads fonts from a third-party service (LIVE-F01, LIVE-F02).
- Checks: LIVE-01, LIVE-11, LIVE-14, LIVE-21, LIVE-25

### P15. The project's own security tests pass

- Attack tried: Not an attack: the security-relevant unit and database test suites were run as they are.
- How: vitest with a scratch configuration that only renamed the harness databases; tests and global setup unchanged.
- Observed: "27 files, 883 tests, 883 passed, 0 failed, 0 skipped": access 658, audit log 174, isolation between companies 19, guards and hygiene 32.
- Limit: The two browser tests for isolation and the second-factor gate were counted, not run (DL-65).
- Checks: DL-60, DL-61, DL-62, DL-63, DL-64

## Findings

All 63 findings. Status of every finding: reported with evidence, not reproduced by a second pass; reproduction is
the first step of the fix. None is fixed in the tree that was checked. *Updated 2026-12-14:* findings fixed in
passing in Stage 1 slice 1.1 (owner decision of 2026-12-13: fix a finding when its code is changed) carry a
**Fixed** line under their details, with the reproduction and the test.

| Id | Severity | Title | Status |
|---|---|---|---|
| DL-F01 | high | The only witness of the log is a folder on the same host; external witnesses are not built yet | reported, not reproduced |
| SC-F01 | medium | The pnpm checksum pin covers only a small wrapper; the native pnpm binary that actually runs every install is fetched without a pinned checksum | reported, not reproduced |
| SC-F04 | medium | Continuous dependency monitoring from the policy is not built yet: no scheduled advisory check, no OSV scanner in CI, no image scan, no update bot | reported, not reproduced |
| SEC-F01 | medium | Demo accounts with the published password keep working when a demo-seeded database is served by a production deployment | reported, not reproduced |
| SEC-F02 | medium | Demo mode and the demo seed are allowed in a staging deployment (deny-list of 'production' instead of an allow-list) | fixed in slice 1.1 (reproduced) |
| SEC-F03 | medium | The documented secret scanner (pre-commit and CI) does not exist | reported, not reproduced |
| SEC-F04 | medium | Log redaction is one level deep and raw error objects are logged, so personal data can reach the logs | partly fixed in the review of slice 1.2 (reproduced): errors pass an `err` serializer; the one-level path list is open |
| DL-F02 | medium | Entries and views recorded after the last checkpoint can be removed or rewritten without detection | reported, not reproduced |
| DL-F03 | medium | The verifier run without --witness-dir reports VERIFIED after checkpoints were rewritten or rolled back | reported, not reproduced |
| DL-F04 | medium | The application role can record a checkpoint with a made-up date and a claimed witness result | reported, not reproduced |
| DL-F05 | medium | With raw SQL as the application role, audit entries can be written in anyone's name and any user's view can be assumed | narrowed in slice 1.1 (reproduced) and in passing in the review of slice 1.4 (the funnel's audit entries required at commit, staff no longer read authors' rows); part open, including a worker-value gap found in the slice 1.1a review, an audit-entry gap of the rights register found in the slice 1.2 review, and opaque author IDs and a savepoint gap found in the slice 1.4 review; slice 1.5 applies the fixes to its meeting marks from the start |
| WEB-F01 | medium | A hidden 'trust this device' option lets a staff sign-in skip the second factor for 30 days, and sign-out does not end it | reported, not reproduced |
| WEB-F02 | medium | Content-Security-Policy is not built for the application pages | reported, not reproduced |
| SC-F02 | low | The Dockerfile build frontend is a floating tag, not a digest | reported, not reproduced |
| SC-F03 | low | The worker and setup image carries the full development dependency tree, a shell and the package manager | reported, not reproduced |
| SC-F05 | low | Release-image controls are not built yet: signing, software bill of materials, read-only root filesystem; the image has never been built or scanned | reported, not reproduced |
| SC-F06 | low | No secret scanner runs before commit or in CI; .gitignore does not cover every env file name | reported, not reproduced |
| SC-F07 | low | Node.js and pnpm were adopted younger than the project's own 7-day rule, without the recorded exception the rule requires | reported, not reproduced |
| SC-F08 | low | No test protects the pnpm policy settings, the exact version pins or the image digests from being weakened | reported, not reproduced |
| SC-F09 | low | An LGPL native image library ships in the web runtime output although its licence exception says it is not used | reported, not reproduced |
| SC-F10 | low | The clickable prototype site loads its fonts from a third-party font service at runtime | reported, not reproduced |
| SEC-F05 | low | .gitignore does not cover the env file names Next.js loads by itself, nor token and key files | reported, not reproduced |
| SEC-F06 | low | Production accepts weak or publicly known secrets and settings | fixed in slice 1.1 (reproduced) |
| SEC-F07 | low | The web process does not stop on an invalid secret configuration; it stays up and answers 500 | reported, not reproduced |
| SEC-F08 | low | compose.yaml defaults to demo mode and renders empty secrets without stopping | fixed in slice 1.1 |
| SEC-F09 | low | The schema-owner database password is passed on the command line of the migration tool | fixed in slice 1.1 (reproduced) |
| SEC-F10 | low | Nine commits in the pushed history carry the checkout directory name, which equals the co-brand company's name; the current file still holds absolute temp paths | reported, not reproduced |
| SEC-F14 | low | No rotation procedure for the session secret or the database role passwords | reported, not reproduced |
| DL-F06 | low | One non-canonical entry from the application role makes the verifier fail forever | fixed in slice 1.1 (reproduced) |
| DL-F07 | low | Five trigger and check functions have no fixed search path, and the application role may create objects in one schema | reported, not reproduced |
| DL-F08 | low | Deleting the oldest witness file is not reported | reported, not reproduced |
| DL-F09 | low | E-mail changes and new session rows written directly by the authentication role leave no log entry | reported, not reproduced |
| DL-F10 | low | Any signed-in user can read checkpoint bodies and chain heads of all companies at database level | reported, not reproduced |
| DL-F11 | low | Password hashing cost is below the published minimum | reported, not reproduced |
| LIVE-F01 | low | The prototype site calls a third-party font service on every page (the one place where 'same origin only' does not hold) | reported, not reproduced |
| LIVE-F02 | low | The prototype site has none of the browser hardening headers that the architecture page has | reported, not reproduced |
| LIVE-F03 | low | A realistic sign-in mock with a password field sits on the public brand page under the real parent brand | reported, not reproduced |
| LIVE-F04 | low | A crafted ?lang= value breaks the language state of the architecture page | reported, not reproduced |
| WEB-F03 | low | Strict-Transport-Security is neither sent by the application nor required in the operations guide | reported, not reproduced |
| WEB-F04 | low | No Cross-Origin-Opener-Policy and Cross-Origin-Resource-Policy on pages | reported, not reproduced |
| WEB-F05 | low | Authentication JSON endpoints: missing no-store on two of them, raw session tokens returned to scripts, unused endpoints open | reported, not reproduced |
| WEB-F06 | low | Server actions run when the Origin header is absent and trust X-Forwarded-Host | reported, not reproduced |
| WEB-F07 | low | Input validation gaps: control characters and malformed ids reach the database; a refused sign-in with a NUL byte is not written to the audit log | reported, not reproduced |
| WEB-F08 | low | Anyone can block a known account's sign-in for 15 minutes; the limiter uses a non-standard retry header | reported, not reproduced |
| SC-F11 | info | The licence check covers only the platform it runs on | reported, not reproduced |
| SC-F12 | info | A tracked agent-instruction file is generated by a dependency and tells coding agents to follow text emitted by that dependency | reported, not reproduced |
| SC-F13 | info | CI hardening notes that are accepted or minor | reported, not reproduced; the root step's scope narrowed in the slice 1.1a review |
| SC-F14 | info | One deprecated transitive package and seven direct dependencies without provenance attestations | reported, not reproduced |
| SEC-F11 | info | A server-actions encryption key is generated at build time and stored inside the image; the app does not require the runtime key | fixed in slice 1.1 |
| SEC-F12 | info | The worker receives secrets it does not use | reported, not reproduced |
| SEC-F13 | info | Session tokens are stored as issued in the database (library default) | reported, not reproduced |
| DL-F12 | info | The owner role can switch the insert-only guard off; row-level security is not forced for it | reported, not reproduced |
| DL-F13 | info | Home-made canonical JSON in three places | reported, not reproduced |
| DL-F14 | info | Database connections in the container setup are not encrypted | reported, not reproduced |
| DL-F15 | info | Staff who have not enrolled a second factor still read the company tree, dictionaries and settings versions at database level | reported, not reproduced |
| LIVE-F05 | info | The brand page has no robots meta tag (the header still covers it) | reported, not reproduced |
| LIVE-F06 | info | Both sites are open to anyone who has or guesses the address; they show the real parent brand and the security design, including what is not built yet | reported, not reproduced |
| LIVE-F07 | info | Hosting project settings were not verified and there is no documented read-only way to verify them | reported, not reproduced |
| LIVE-F08 | info | The architecture page's policy allows inline styles and sets no Permissions-Policy | reported, not reproduced |
| WEB-F09 | info | proposeSettingsAction validates the content before it checks the role | reported, not reproduced |
| WEB-F10 | info | Small fingerprints and conventions | reported, not reproduced |
| WEB-F11 | info | Session tokens are stored unhashed in the database | reported, not reproduced |
| WEB-F12 | info | Two behaviours to confirm as intended | reported, not reproduced |

### High (1)

**DL-F01. The only witness of the log is a folder on the same host; external witnesses are not built yet**

- Impact: Someone who controls the database as owner or superuser and can write to the witness folder (a host administrator, or an attacker who took the host) can rewrite the whole history and the verifier will still say VERIFIED. Today the log is tamper-evident against the application and ordinary users, not against the people who run the server.
- Evidence: Test T4c: chain rewritten with recomputed hashes, both checkpoints rewritten in the database and both witness files rewritten: "RESULT: VERIFIED". `src/modules/audit/witness.ts` line 82 says of the external witnesses: "nothing implements them yet". `compose.yaml` lines 64 and 75: the witness is a local volume, writable by the worker.
- Fix: Before any production use: implement at least one witness outside the host (RFC 3161 time-stamp token for each checkpoint root and/or a write-once object store in Kazakhstan), and send each checkpoint's short code to a channel the server administrators do not control (for example an e-mail to the auditor). Run pnpm audit:verify from a separate machine that keeps its own copy of the witness files. Until then describe the witness as development-grade in every owner-facing text.

### Medium (12)

**SC-F01. The pnpm checksum pin covers only a small wrapper; the native pnpm binary that actually runs every install is fetched without a pinned checksum**

- Impact: The control documented as "pnpm is checked against a pinned SHA-512 before it is installed" protects the launcher, not the program. If the registry or the publisher account served a different binary package for that version, CI and the image build would run it with network access and the repository token, and it would install every other dependency. npm still checks the registry's own integrity value, so this needs a registry-level or publisher-level compromise.
- Evidence: `Dockerfile`:15-18 and `.github/workflows/ci.yml`:80-83 and :176-179 verify pnpm-12.29.0.tgz (1.3 MB) and then run "npm install -g --ignore-scripts &lt;tarball>". Reproducing the step: "npm http fetch GET 200 https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-12.29.0.tgz" / "added 2 packages"; the result is a 63 MB executable that no step compares with a pinned value. Today it is the right file: its tarball digest equals `pnpm-lock.yaml`:83.
- Fix: In CI and in the Dockerfile download both tarballs (pnpm and @pnpm/exe.linux-x64, plus linux-arm64 if images are built for it), verify each against a pinned SHA-512 taken from the first document of pnpm-lock.yaml, and install them together with "npm install -g --ignore-scripts --offline pnpm.tgz exe.tgz" so nothing else can be fetched. […]

**SC-F04. Continuous dependency monitoring from the policy is not built yet: no scheduled advisory check, no OSV scanner in CI, no image scan, no update bot**

- Impact: A new advisory against an unchanged dependency is noticed only when someone next pushes, and updates depend on someone remembering. The documented patch deadlines (48 hours for critical) cannot be met by process alone. Today both advisory sources are clean (SC-01, SC-02), so this is a gap in keeping it that way, not a present vulnerability.
- Evidence: `docs/DEPENDENCIES.md` rules 8-9 state "OSV-Scanner and pnpm audit run on every pull request and nightly against the lockfile and the built image" and that updates "arrive through a bot". The workflow triggers are only push and pull_request; the only advisory step is "pnpm deps:audit". No update-bot, OSV-scanner or image-scanner configuration is tracked.
- Fix: Add a nightly scheduled run of the dependency audit and an OSV lockfile scan (checksum-pinned binary, same style as the rest of CI); scan the built image once images are built in CI; enable an update bot configured with the 7-day delay. Until then, describe these as planned, not as in place.

**SEC-F01. Demo accounts with the published password keep working when a demo-seeded database is served by a production deployment**

- Impact: If the pilot is started on a database or volume that was once seeded for a demo (switching TEMA_DEMO and TEMA_DEPLOYMENT but keeping the data), anyone who reads the repository can sign in as the demo author with one known password, and the seven demo staff accounts, including the protocol office that grants all memberships, are protected only by their one-time code. The seed refusing to run in production does not help, because the accounts already exist. […]
- Evidence: Throwaway database seeded in demo mode, server started with TEMA_DEPLOYMENT=production and TEMA_DEMO=0: sign-in as the demo author with the published password gave "status=200", "token present: True"; a staff demo account with the same password passed the first factor ("twoFactorRedirect": True). `src/modules/demo/mode.ts` guards only the helpers that display credentials; nothing at start-up or at sign-in checks for demo accounts. `compose.yaml` seeds the demo by default.
- Fix: 1) Refuse to serve a non-demo deployment while demo accounts exist: at start-up of the web process and the worker (and in the session-create hook at src/modules/access/auth.ts:318-329) reject accounts whose e-mail is in DEMO_ACCOUNTS unless isDemo(), or store a 'demo seed' marker row at seeding and refuse to start outside development/test/demo when it is present. […]

**SEC-F02. Demo mode and the demo seed are allowed in a staging deployment (deny-list of 'production' instead of an allow-list)**

- Impact: A staging installation, which normally holds a copy of real configuration or data, can show the demo password and the live one-time codes of every demo staff account on its public sign-in page, and can be seeded with published-password accounts, by one environment variable.
- Evidence: Probe: "NODE_ENV=production, TEMA_DEPLOYMENT=staging, DEMO=1 -> OK deployment=staging TEMA_DEMO=true isDemo()=true"; "seedRefusal, staging + TEMA_DEMO=1: null". `src/platform/env.ts`:55 refuses only "deployment === 'production'".
- Fix: Allow demo only where the deployment is development, test or demo: in env.ts throw when TEMA_DEMO is on and TEMA_DEPLOYMENT is anything else; make isDemo() and seedRefusal() use the same allow-list (one shared constant, as RESETTABLE_DEPLOYMENTS already is). Add the staging cases to tests/seed.test.ts.
- **Fixed (slice 1.1, 2026-12-14).** Reproduced first: `env()` accepted `TEMA_DEPLOYMENT=staging` with `TEMA_DEMO=1`, and `seedRefusal` returned null for it. Now one allow-list, `FICTIONAL_DATA_DEPLOYMENTS` (development, test, demo) in `src/platform/deployment.ts`, is used by `env()`, `isDemo()` and `seedRefusal()`; staging, production and any unknown name are refused. `TEMA_DEPLOYMENT` is required (no fallback from `NODE_ENV` except under the test runner), and `demo` with `NODE_ENV=production` needs `TEMA_DEMO=1`. Tests: `tests/env.test.ts`, `tests/seed.test.ts` (staging, production and an unknown name).

**SEC-F03. The documented secret scanner (pre-commit and CI) does not exist**

- Impact: Nothing automatic stops the next accidental commit of a key. Stage 1 adds real keys (speech-to-text, model API, messenger API), written largely by automated agents; a leaked key in a pushed commit stays in history and must be revoked.
- Evidence: `docs/DEPENDENCIES.md`:411 says "a secret scanner runs pre-commit and in CI." A repository-wide search for six scanner names returns only that sentence; `.github/workflows/ci.yml` has no such step; no git hook is active; `tests/repo-hygiene.test.ts` checks paths, bidirectional characters and the brand name, not secrets.
- Fix: Add a scan to CI and to a commit hook: either a pinned, checksum-verified scanner binary in the style the workflow already uses for Node and pnpm, or extend tests/repo-hygiene.test.ts with the vendor-prefix, private-key and JWT patterns used in this check (they produced 0 hits on 764 blobs, so no false alarms to clear). Scan the pushed commit range, not only the working tree. […]

**SEC-F04. Log redaction is one level deep and raw error objects are logged, so personal data can reach the logs**

- Impact: The project invariant is that logs carry no personal data. Database errors on constraint violations include row values (the 'detail' field), so an unexpected error in a server action or a worker job can write e-mail addresses, and later proposal content, into logs that are kept and shipped outside the database's access rules. Today the auth paths are safe (they log a summary and the library's arguments are dropped); the gap is the generic error path and the shallow path list.
- Evidence: `src/platform/logger.ts`:8-23 lists only top-level and one-level paths. Probe through the repository's logger: 22 of 32 marker values came out in clear. A real PostgreSQL error logged the way `src/app/_lib/action-errors.ts`:23 does printed 'detail': 'Key (email)=(fictional.person@example.com) already exists.' 13 call sites pass a raw error. No test covers redaction.
- Fix: In src/platform/logger.ts add an error serializer (serializers: { err }) that keeps name, message, SQLSTATE code and stack and drops detail, where, internalQuery, parameters and any attached request or config; this fixes all 13 sites at once. […]
- **Partly fixed (review of slice 1.2, 2026-12-14).** Fixed in passing, because the review asked for it (its defect 19: the server actions' error state logged the raw error). Reproduced first on a scratch table with a fictional address: a unique violation logged the way `src/app/_lib/action-errors.ts` does contained the address ("contains the e-mail: true"). `src/platform/logger.ts` now has `serializeError` as the `err` serializer: a database error (a five-character SQLSTATE and a severity) is logged as its SQLSTATE and the names of the constraint, routine, schema, table and column only, without message, detail, where, hint, internal query or stack, because the message can quote a value too (`invalid input syntax for type uuid: "…"`); any other error keeps its name, message, code (as `errorCode`, since the path `code` is redacted) and stack, and its cause up to three levels, serialised the same way; the summaries that seven call sites log (`errorSummary`, `dbErrorSummary`) keep name, message and code, or only the SQLSTATE; anything else is logged as its type only. After the fix the same probe gave "contains the e-mail: false" and `{"type":"error","sqlstate":"23505","constraint":"probe_people_email_key",…}`. Test: `tests/logger.test.ts`. **Open:** the redaction path list is still one level deep (personal data under a deeper key of a log object is not redacted); that stays for the security fix round after Stage 1.

**DL-F02. Entries and views recorded after the last checkpoint can be removed or rewritten without detection**

- Impact: Up to a full day of decisions (and of 'who viewed what' records) is protected only by database permissions, not by the hash evidence. Right after installation nothing is protected until the first checkpoint runs. The log entry that records a checkpoint is itself always outside it.
- Evidence: T6a (4 newest entries removed, heads rolled back): "RESULT: VERIFIED". T4d (entry after the checkpoint rewritten and re-hashed): VERIFIED. T7c, T7d, T7f (unsealed views deleted, re-attributed, planted): VERIFIED. Measured: "entries 119, covered by newest checkpoint 114"; 2 views unsealed. Draft schedule: one checkpoint a day (`src/worker/schedules.ts` line 22). After `pnpm db:seed`: 0 checkpoints, 0 witness files.
- Fix: Shorten the interval (hourly is cheap: a checkpoint is one row and one small file) and make it a versioned setting; take a checkpoint at the end of seeding/setup and after sensitive actions (role grants, configuration approvals, blocks); print in the verifier report how many entries and views lie beyond the newest checkpoint; run the verifier with --max-anchor-age-hours from an outside monitor.

**DL-F03. The verifier run without --witness-dir reports VERIFIED after checkpoints were rewritten or rolled back**

- Impact: A person who runs the documented command by hand gets a green result that covers only internal consistency of the database. That is exactly the case an insider rewrite produces.
- Evidence: T4b (chain and both checkpoints rewritten in the database): without `--witness-dir` "RESULT: VERIFIED"; with it FAILED witness.anchor_missing x2. T6d and T6e (newest checkpoint removed; state rolled back to before it): VERIFIED without, FAILED with. The worker's nightly job does pass the directory (`src/worker/worker.ts` lines 70-121).
- Fix: Make the witness comparison the default (use AUDIT_WITNESS_DIR when set) and require an explicit --no-witness to skip it; when skipped, print "VERIFIED (database only, checkpoints not compared with witnesses)" and use a distinct exit code.

**DL-F04. The application role can record a checkpoint with a made-up date and a claimed witness result**

- Impact: Anyone able to run SQL as the application (a bug, an injection, a stolen app credential) can silence the 'checkpoint too old' alarm for good and plant a checkpoint no witness ever saw; noticed only when the witness directory is compared.
- Evidence: T9: as tema_app, audit.record_anchor accepted a body dated 2099-01-01 with a claimed witness result and no file written. Verifier without the witness directory: "RESULT: VERIFIED"; with `--max-anchor-age-hours 1`: still VERIFIED; with the witness directory: FAILED [witness.file_missing].
- Fix: In audit.record_anchor refuse a body whose created_at differs from the database clock by more than a small tolerance and store the database time; in the verifier compute age from the database column and the witness file, and report checkpoints dated in the future. Together with DL-F03 this closes the gap.

**DL-F05. With raw SQL as the application role, audit entries can be written in anyone's name and any user's view can be assumed**

- Impact: Row-level security and actor binding protect against application bugs and cross-company requests. They do not protect against a compromise of the application process or an SQL injection: such an attacker reads every company's data and can add (not change or delete) false log entries. Documented limit in docs/audit/VERIFY.md.
- Evidence: As tema_app with no actor set: audit.append accepted entries naming the top executive and the protocol office on other chains ("FORGED seq 8", "FORGED seq 75", rolled back). With the actor setting chosen by hand: 110 audit entries, 15 users, 16 memberships readable. With an actor set by the application the same forgeries are refused (DL-25).
- Fix: Narrow what a transaction without an actor may append: only entries with no actor and role 'system', or an allow-list of sign-in actions for tema_auth; give the worker its own database role so that the web process never needs actor-less appends. Keep parameterised queries only (already the case with the query builder) and treat the application database password as a top-level secret.
- **Narrowed (slice 1.1, 2026-12-14); part open.** Reproduced first: as `tema_app` with no actor, an entry naming the top executive on another chain was accepted; as `tema_auth`, a `config.approved` entry naming a person was accepted. `20261213150000_audit_writer_rules.sql` adds `audit.writer_actions`: without an actor, `tema_app` may append only its two audit-job actions as the system, `tema_auth` only its three sign-in actions about a user; any other role is refused. The worker has its own role (`tema_worker`) with tighter rules, and pg-boss its own (`tema_queue`), so the web process needs no other actor-less append. Tests: `tests/audit-writer-rules.test.ts`, verified against a checkpoint taken before the migration (ADR 0007). **Open:** a session that sets `tema.actor_id` by hand still reads and writes as that person; this stays for the security fix round after Stage 1.
- **Also open (found in the review of slice 1.1a, 2026-12-14).** The worker's value rule, `audit.worker_value_ok` (`20261213150000_audit_writer_rules.sql`), accepts personal data that looks like a short code. On a scratch database, as `tema_worker`, each append rolled back: a phone number written with dashes and a lower-case name under a neutral key were **accepted**; free text, a 12-digit number, a person as actor and a name as `subject_id` were refused. The TypeScript guard (`assertNoPersonalData`) catches the dashed phone but not the name, and raw SQL as `tema_worker` does not pass through it. Proposed fix for the security fix round: refuse strings that hold 10 or more digits once separators are removed, and register the allowed `before` and `after` keys (and value sets) per action in `audit.writer_actions`. It needs a migration, which slice 1.1a may not add (`docs/research/12-stage-1-spikes.md`, "Review fixes of slice 1.1a", defect 24).

- **Also open (found in the review of slice 1.2, 2026-12-14): the database does not require an audit entry for a rights-register status change or a consent withdrawal.** The application writes both in the same transaction (`closeDsr`, `withdrawConsent`), and `tests/consent-v3.test.ts` checks it, but nothing in the database ties them together. On a scratch database, as `tema_app` with the actor bound and raw SQL: the protocol office set an `access` request to `answered` and it committed with one entry for the request, `dsr.received`, and no `dsr.answered`; the author set `withdrawn_at` on their own AI consent and it committed with no withdrawal request in the register. Same class as this finding (raw SQL as the application role), and the same foothold. Proposed fix for the security fix round: a deferred constraint trigger on `tema.data_subject_requests` (status change) and `tema.consents` (`withdrawn_at` set) that requires, at commit, the matching entry in `audit.entries` with the same `subject_id` written by the same transaction, and for a consent withdrawal the matching register row. Not added in slice 1.2: it needs a design for "the same transaction" in `audit.entries` and the verifier, which the slice may not grow to.

- **Narrowed in passing (review of slice 1.4, 2026-12-14); part open.** The review of slice 1.4 found the same class in the human funnel, and the slice fixed it for its own actions because it changed that code:
  - *Audit entries of the funnel are required at commit.* Reproduced first (`tests/funnel-review-db.test.ts`, with the migration moved aside): as `tema_app` with the actor bound, raw calls of `tema.route_topic`, `tema.decide_topic` and `tema.resubmit_topic`, and inserts of a conflict declaration and a human canonical text, committed with no `topic.routed`, `topic.taken`, `topic.resubmitted`, `conflict.declared` or `content.canonical_written` entry. `20261214231600_funnel_audit_required.sql` adds the constraint trigger `tema.funnel_audit_written()` (deferred to commit) on `tema.stage_transitions`, `tema.conflict_declarations`, `tema.escalation_resolutions` and `tema.content_texts`: the matching entry (action, subject, actor, and for a transition its revision) must have been appended by the same top-level transaction, compared on `xmin`, or the commit fails with `TJ001`. That is the design for "the same transaction" the slice 1.2 note above was missing; applying it to `tema.data_subject_requests` and `tema.consents` stays for the security fix round, as do registration, assessment and the worker's proposal entries.
  - *Who may read the person.* Reproduced first: with the actor bound to a curator, a department member or the top executive, `tema.users` returned the author's row (name, e-mail, sponsor) for the author ID that a visible topic carries. `20261214231400_author_identity_people.sql` narrows `users_app_read` (`tema.actor_visible_user_ids()`): authors are readable only by the protocol office and the auditor role. **Open:** `tema_app` still reads the opaque author ID in `tema.topics.author_id`, `tema.stage_transitions.actor_id`, `tema.topic_card_versions.created_by`, `tema.content_texts.created_by`, `tema.memberships` and the issuer's access-code redemptions; it names nobody but links one author's topics together. Planned fix for the security fix round: column grants without those columns and `SECURITY DEFINER` accessors. The application already hands the ID to the author and the system only (`readTopicRow`, `src/modules/content/texts.ts`).
  - *A read event in a rolled-back savepoint is lost* (documented, not refused). `tema.conflict_parties` and `audit.topic_extract` write their read event in the caller's transaction; a caller that wraps the call in a savepoint and rolls it back keeps what it read and loses the event, exactly as a full rollback does. The domain uses no savepoints (the `xmin` checks forbid them), and the application role is trusted to commit what it reads. An autonomous write (a second connection) would close it and is left for the security fix round with the rest of this finding.

- **Narrowed in passing (slice 1.5, part A, 2026-12-14); part open.** Slice 1.5 replaces `tema.funnel_audit_written()`, so it applies this finding's fixes to what it adds. `20261214232000_meeting_marks.sql`: a "meeting held" mark commits only with its `topic.meeting_marked` entry from the same top-level transaction (constraint trigger `meeting_marks_audit_written`, `TJ001`), and `tema_app` cannot read who made a mark (`SELECT` granted on every column but `marked_by`; screens get the role). The dashboard functions of `20261214232100_dashboard_functions.sql` and the registry rows return no author or person ID. Tests: `tests/dashboard.test.ts` (`TJ001` on a raw insert without the entry; 42501 on reading `marked_by`). **Still open**, unchanged by this slice: the hand-set actor, the worker value rule, the rights register and consents, registration, assessment and proposal entries, the opaque author IDs of the older tables and the savepoint gap.

**WEB-F01. A hidden 'trust this device' option lets a staff sign-in skip the second factor for 30 days, and sign-out does not end it**

- Impact: The rule 'staff roles count only with a second factor' can be switched off for a browser by anyone who passes the second factor once there (the user, or an attacker who phished one password plus one code). The bypass token survives sign-out, is not listed or revocable in the product and is not visible in the audit trail, so a stolen password is enough for up to 30 rolling days.
- Evidence: POST to the second-factor verification endpoint with trustDevice:true (the form in `src/app/(public)/sign-in/SignInForm.tsx`:103 always sends false, the server accepts true) set a trust cookie with Max-Age=2592000. After sign-out: 'trust cookie still in jar: true | trust records in DB before/after: 3 / 3'. Next sign-in with the password only: 200, twoFactorRedirect: false, home page rendered with staff rights. The audit row says only "method":"password".
- Fix: In src/modules/access/auth.ts refuse the option on the server: in the existing HTTP hook reject or overwrite trustDevice on /two-factor/verify-totp and /two-factor/verify-backup-code, ignore and clear the trust_device cookie on /sign-in/email, and delete existing trust-device-\* rows from tema.auth_verifications in a migration. […]

**WEB-F02. Content-Security-Policy is not built for the application pages**

- Impact: No injection was found (59 browser page views with stored payloads, 0 executions), but there is no second line of defence: one future escaping mistake or a compromised dependency script would run with full access to the page, including the session token that /api/auth/get-session returns to scripts.
- Evidence: No Content-Security-Policy header on /sign-in or on any signed-in page (grep count 0). `next.config.ts` sets five headers and no policy; there is no proxy or middleware file. Only the logo route sends a policy.
- Fix: Add a per-request nonce policy in the framework's request proxy file: default-src 'self'; script-src 'self' 'nonce-&lt;n>' 'strict-dynamic'; style-src 'self' 'nonce-&lt;n>'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'. […]

### Low (31)

**SC-F02. The Dockerfile build frontend is a floating tag, not a digest**

- Impact: A changed or compromised frontend image would run inside every image build without any change in the repository.
- Evidence: Dockerfile:1 "# syntax=docker/dockerfile:1" while line 2 says "Images are pinned by digest". The three base images are pinned (SC-12); this fourth image, pulled at the start of every build and controlling how the build runs, is not.
- Fix: Remove the line (the file uses no syntax beyond the built-in frontend), or pin it as docker/dockerfile:&lt;version>@sha256:&lt;digest> and record the digest in docs/DEPENDENCIES.md with the other three.

**SC-F03. The worker and setup image carries the full development dependency tree, a shell and the package manager**

- Impact: The worker holds the application, authentication and auditor database credentials and writes the audit witness files. Running it through a development-time TypeScript runner with test and build tools on disk widens what […]
- Evidence: Dockerfile:21 "RUN pnpm install --frozen-lockfile" (all dependencies), :29-35 "FROM deps AS tools ... CMD ["pnpm", "worker"]"; package.json "worker": "tsx src/worker/main.ts"; compose.yaml worker "NODE_ENV: development". 197 packages are installed there against 38 in the web runtime output.
- Fix: Bundle the worker to plain JavaScript at build time and run it on the same distroless non-root runtime as the web app, with only the modules it imports. Keep the tools image for one-off jobs (migrations, seed) only.

**SC-F05. Release-image controls are not built yet: signing, software bill of materials, read-only root filesystem; the image has never been built or scanned**

- Impact: Nothing proves that a deployed image is the one built from the reviewed commit, and the operating-system packages inside the base images have not been checked for known vulnerabilities.
- Evidence: docs/DEPENDENCIES.md rules 10 and 14. No release workflow exists; compose.yaml has no read_only, cap_drop or no-new-privileges for app or worker; no SBOM or signing step anywhere. docs/DEPENDENCIES.md itself says the images "have not been built or pulled from the build environment"; in this run the […]
- Fix: Before the pilot: build the images in CI, generate and store an SBOM, scan the image, sign it, deploy by digest, and add read_only: true with a tmpfs, cap_drop: [ALL] and no-new-privileges to the app and worker services.

**SC-F06. No secret scanner runs before commit or in CI; .gitignore does not cover every env file name**

- Impact: A credential committed by mistake would not be caught automatically. The repository is clean today.
- Evidence: docs/DEPENDENCIES.md rule 16: "a secret scanner runs pre-commit and in CI". No git hooks are installed and ci.yml has no scanning step. "git check-ignore": ".env.production: NOT ignored", ".env.staging: NOT ignored" (.gitignore lists .env, .env.local, .env.\*.local only; .dockerignore does cover […]
- Fix: Add a checksum-pinned secret scanner step to CI and a local pre-commit hook; change .gitignore to .env\* with !.env.example.

**SC-F07. Node.js and pnpm were adopted younger than the project's own 7-day rule, without the recorded exception the rule requires**

- Impact: The waiting period exists to let the community catch a bad release. The package manager, which has the most power in the build, skipped it. […]
- Evidence: Registry: pnpm 12.29.0 published 2026-12-10T00:47:55Z (3 days before the check). nodejs.org index: v26.15.0 dated 2026-12-07 (5 days, a security release). docs/DEPENDENCIES.md: "Supply-chain rule 3 asks for a recorded exception for such cases; none is recorded yet."
- Fix: Record the two exceptions with reasons (Node.js: security release; pnpm: state the reason or go back to the newest release older than 7 days), and add a test that fails when the pinned pnpm or Node.js version is younger than 7 […]

**SC-F08. No test protects the pnpm policy settings, the exact version pins or the image digests from being weakened**

- Impact: A later change that lowers the delay, allows a build script, swaps a digest for a tag or adds a direct dependency from a URL would pass CI unnoticed.
- Evidence: tests/supply-chain.test.ts checks the licence list, the pnpm checksum and telemetry only. grep for minimumReleaseAge|strictDepBuilds|trustPolicy|blockExoticSubdeps|pnpm-workspace in tests/, e2e/ and src/ returns nothing; no test reads the digests in Dockerfile, compose.yaml or ci.yml. […]
- Fix: Extend tests/supply-chain.test.ts: assert the five settings in pnpm-workspace.yaml, that every allowBuilds entry is false or has a listed reason, that every specifier in package.json is an exact version, and that every image […]

**SC-F09. An LGPL native image library ships in the web runtime output although its licence exception says it is not used**

- Impact: The product image would distribute an LGPL library (allowed, but it brings notice obligations the exception text does not mention) and keeps an unused native image parser in the runtime.
- Evidence: licences.allow.json: "@img/sharp-libvips-linux-x64 ... LGPL-3.0-or-later ... not used: images.unoptimized is set and builds are blocked. Candidate for removal." Today's local standalone build contains .next/standalone/node_modules/.pnpm/@img+sharp-libvips-linux-x64@1.3.5 (19M, […]
- Fix: Exclude it from the build (outputFileTracingExcludes for sharp and @img in next.config.ts, or ignoredOptionalDependencies in pnpm-workspace.yaml), rebuild and confirm it is gone; then delete the exception. […]

**SC-F10. The clickable prototype site loads its fonts from a third-party font service at runtime**

- Impact: Every visitor of the public prototype sends a request (with their address) to a foreign third party, and the page's styling depends on that party's response. […]
- Evidence: design/prototype/build.mjs:119 and :244 and 13 files under design/prototype/screens/ contain &lt;link rel="stylesheet" href="the third-party font service">. The application itself does not: 0 external resource references in src/ and public/.
- Fix: Copy the same font files from the installed @fontsource packages into the prototype build, as the application and the architecture page already do, and remove the external links.

**SEC-F05. .gitignore does not cover the env file names Next.js loads by itself, nor token and key files**

- Impact: A deployment file created under a conventional name (.env.production) would be picked up by 'git add .' and committed with real secrets; a project-level .npmrc with a registry token would be committed and copied into […]
- Evidence: git check-ignore: ".env.production NOT-IGNORED", ".env.development NOT-IGNORED", ".env.test NOT-IGNORED", ".env.compose NOT-IGNORED", "secrets.json NOT-IGNORED". .gitignore lists only ".env", ".env.local", ".env.\*.local". […]
- Fix: In .gitignore replace the three env lines with ".env\*" followed by "!.env.example", and add ".npmrc", "\*.pem", "\*.key", "\*.p12". Add ".npmrc" and the key patterns to .dockerignore.

**SEC-F06. Production accepts weak or publicly known secrets and settings**

- Impact: A copy-paste from .env.example, from a test or from CI into a real deployment passes validation. With a known AUTH_SECRET an attacker can sign session cookies and recompute access-code hashes; with the placeholder role […]
- Evidence: env() probe with TEMA_DEPLOYMENT=production: "AUTH_SECRET = 32 x "a" (no entropy), production -> OK"; "AUTH_SECRET = test fixture value, production -> OK" (the value is committed in tests/access-fixtures.ts:13); "dev placeholder DB password, production -> OK" (app-dev from .env.example:8); […]
- Fix: In env.ts, for staging and production: reject the committed fixture and placeholder values (test secrets, owner-dev/app-dev/auth-dev/auditor-dev, the -ci variants, 'postgres'), require a minimum number of distinct characters in […]
- **Fixed (slice 1.1, 2026-12-14).** Reproduced first: the placeholder role passwords and the committed fixture secret passed `env()` for staging. Outside development and test, `src/platform/env.ts` now refuses the placeholder passwords (the `-dev` and `-ci` values, including `worker-dev` and `worker-ci`, and `postgres`), the session secrets committed in this repository, and a session secret with too few distinct characters; each message names the variable, never its value. Tests: `tests/env.test.ts`.

**SEC-F07. The web process does not stop on an invalid secret configuration; it stays up and answers 500**

- Impact: Fail-closed, so no data is exposed, but a container orchestrator sees a running process: a bad rollout is not rolled back, and operators learn about it from users. […]
- Evidence: Ports 3933 (production + TEMA_DEMO=1) and 3934 (15-character AUTH_SECRET): "✓ Ready", then "GET /sign-in -> status=500", "GET /api/auth/get-session -> status=500", "process still running: yes"; the reason appears only in the log, once per request (33 and 22 lines). […]
- Fix: Call env() and the client-address configuration check inside register() in src/instrumentation.ts and exit with code 1 and one fatal log line on failure, as that file already does for the co-brand pack (instrumentation.ts:17-31). […]

**SEC-F08. compose.yaml defaults to demo mode and renders empty secrets without stopping**

- Impact: If this file is reused for the pilot, as tests/deploy-config.test.ts:7 anticipates, forgetting two variables brings the stack up in demo mode with seeded published-password accounts and codes on the sign-in page […]
- Evidence: compose.yaml:21-22 "TEMA_DEMO: ${TEMA_DEMO:-1}", "TEMA_DEPLOYMENT: ${TEMA_DEPLOYMENT:-demo}"; :19 "AUTH_SECRET: ${AUTH_SECRET}"; :31 "POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}". docker compose config with no env file: "exit=0", 28 "variable is not set" warnings, "app: AUTH_SECRET='' TEMA_DEMO='1' […]
- Fix: Keep compose.yaml as the demo file but make secrets mandatory with the ${VAR:?message} form. Create the pilot file separately (compose.prod.yaml or an override) where TEMA_DEPLOYMENT is required with no default, TEMA_DEMO is […]
- **Fixed (slice 1.1).** `compose.yaml` has no demo default: `TEMA_DEPLOYMENT`, `TEMA_DEMO`, `AUTH_SECRET`, `POSTGRES_PASSWORD`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` and the role passwords use `${VAR:?run scripts/dev-up.sh}`, so `docker compose config` stops without them; `scripts/dev-up.sh` writes them to `.env.compose.local`. Test: `tests/deploy-config.test.ts`. The separate pilot compose file is not written yet.

**SEC-F09. The schema-owner database password is passed on the command line of the migration tool**

- Impact: Any local user or monitoring agent that can list processes on the host or in the container sees the password of the role that owns every table, including the audit log, while a migration runs; shell history keeps the […]
- Evidence: src/platform/dbadmin.ts:162-165 spawnSync(bin, ['--url', ownerUrl, ...]). Reproduced with a marker: "process list entries showing the password while a migration runs: 2" - "dbmate/dist/cli.js --url postgres://tema_owner:ARGVMARK@127.0.0.1:1/...". docs/audit/VERIFY.md documents "pnpm audit:verify […]
- Fix: Pass the URL in the child's environment (dbmate reads DATABASE_URL, option --env) instead of --url in dbadmin.ts migrate(); in docs/audit/VERIFY.md show DATABASE_AUDITOR_URL in the environment or a password file as the normal […]
- **Fixed (slice 1.1, 2026-12-14).** Reproduced first with a stand-in `dbmate` that records its arguments: the owner password was on the command line (`--url postgres://tema_owner:<marker>@…`). `migrate()` in `src/platform/dbadmin.ts` now passes the URL as `DATABASE_URL` in the child's environment and no `--url`. `docs/audit/VERIFY.md` shows `DATABASE_AUDITOR_URL` in the environment. Tests: `tests/db-admin.test.ts` (the argument list holds no URL; a stand-in `dbmate` receives it in its environment).

**SEC-F10. Nine commits in the pushed history carry the checkout directory name, which equals the co-brand company's name; the current file still holds absolute temp paths**

- Impact: CLAUDE.md rule 6 (no real company names in tracked files) was broken for nine commits and the history cannot forget it. No secret is involved, and while the repository itself is named after the same company the extra […]
- Evidence: Word-boundary search for the parent brand name over all 764 blobs: 1 file, `docs/research/brand-directions.md` line 161, inside an absolute home path whose checkout directory name equals that name, present in 9 commits; "in HEAD: 0". Fixed at HEAD in 98b6c8b; `tests/repo-hygiene.test.ts` now blocks both home paths and the name (4 of 4 pass). At HEAD the same document still has absolute scratch paths (lines 32-35).
- Fix: Record the decision in `docs/OWNER_DECISIONS.md`: either accept (private repository) or, before the repository is shared outside the owner's organisation, rewrite that one line in history with the owner's consent. Give the repository and the checkout directory a neutral name for new clones. Replace the scratch paths in `docs/research/brand-directions.md` with relative descriptions and widen the hygiene pattern to temporary and root-user paths.

**SEC-F14. No rotation procedure for the session secret or the database role passwords**

- Impact: After a suspected leak the only move is to replace AUTH_SECRET at once: every session ends, every unused access code dies and, by the code's design, stored second factors can no longer be decrypted, so all staff must […]
- Evidence: docs/OPERATIONS.md:149-152 covers only access codes ("Rotating the secret invalidates every unused access code"). One AUTH_SECRET protects session signatures, the encryption of stored second-factor secrets (src/modules/demo/totp.ts:8), access-code hashes (code-format.ts:59) and rate-limit keys […]
- Fix: Write the runbook in docs/OPERATIONS.md (what breaks, in which order to restore: staff second factors, access codes, sessions; how to change each role password with ALTER ROLE and restart). […]

**DL-F06. One non-canonical entry from the application role makes the verifier fail forever**

- Impact: No data is lost and the problem is reported loudly, but the log is insert-only, so the red result cannot be cleared. A permanently red verifier trains people to ignore it.
- Evidence: T8: "tema_app appended a non-canonical body at seq 12"; verifier: "RESULT: FAILED, 1 problem(s)" [chain.body_not_canonical]; still FAILED after the next normal entry. audit.append checks keys and types but not canonical form (db/migrations/20261212150000_audit_scope.sql lines 77-106).
- Fix: In audit.append add: IF p_body &lt;> tema.canonical_json(b) THEN RAISE EXCEPTION (the SQL canonicaliser already exists, access migration line 41). Add a test for it.
- **Fixed (slice 1.1, 2026-12-14).** Reproduced first: a non-canonical body was accepted from the application role. `audit.append_entry` now refuses any body that is not exactly `tema.canonical_json` of itself (22023), for every login role. Tests: `tests/audit-writer-rules.test.ts`, one per role (`tema_app`, `tema_auth`, `tema_worker`).

**DL-F07. Five trigger and check functions have no fixed search path, and the application role may create objects in one schema**

- Impact: Someone with SQL access as the application can falsify 'last changed' timestamps and get past the name-format check. The audit log itself is not affected. Needs the same foothold as DL-F05.
- Evidence: As tema_app: created pgboss.now() and set search_path = pgboss, pg_catalog; tema.touch_updated_at then wrote updated_at = "2001-01-01 00:00:00+00" on tema.companies and tema.users; with shadowed jsonb_typeof/length the constraint business_lines_name_i18n_check accepted name_i18n = "not an object". […]
- Fix: New forward migration: ALTER FUNCTION ... SET search_path = pg_catalog, tema for these five functions; add a test that fails when any function in schemas tema or audit lacks a fixed search_path.

**DL-F08. Deleting the oldest witness file is not reported**

- Impact: Witness evidence can be trimmed from the old end without an alarm; combined with database access this widens what can be rewritten unnoticed to everything before the oldest remaining file.
- Evidence: T5b: oldest witness file deleted: "RESULT: VERIFIED". src/cli/audit-verifier/witness-dir.ts lines 75-80: a file is required only for checkpoints not older than the oldest file present.
- Fix: Require a witness file for every checkpoint in the database; if old files must be allowed to expire, record the retention start in a signed or externally witnessed manifest and compare against it.

**DL-F09. E-mail changes and new session rows written directly by the authentication role leave no log entry**

- Impact: An account take-over done at database level through the authentication credential (change e-mail, plant a session) would not appear in the log. […]
- Evidence: T11 as tema_auth: e-mail of the protocol office changed and a session row inserted for it; "holding chain entries before 76, after 77; new entries: auth.two_factor_enabled" (only the third change was logged). […]
- Fix: Add database triggers like the existing ones: AFTER UPDATE OF email ON tema.users writing auth.email_changed, and AFTER INSERT ON tema.auth_sessions writing auth.session_created (session id only), so the record does not depend on […]

**DL-F10. Any signed-in user can read checkpoint bodies and chain heads of all companies at database level**

- Impact: Company identifiers and how much each company's log grows are visible to every actor if any screen or query ever exposes them. No decision content leaks.
- Evidence: As tema_app with the demo author's id: "2 anchors readable; newest body names 6 company chains with their entry counts"; "6 rows from audit.current_heads()". Policy anchors_app_read: USING (tema.actor_id() IS NOT NULL). Entry contents stay closed: "0 rows from audit.entries".
- Fix: Restrict the anchors read policy to holding-level auditor, protocol office and top executive (with second factor), and make audit.current_heads() refuse when an actor is set, as audit.checkpoint_inputs() already does.

**DL-F11. Password hashing cost is below the published minimum**

- Impact: If the password table leaks, offline guessing is about 3 to 4 times cheaper than with the recommended setting. Mitigated by the 12-character minimum and the mandatory second factor for staff.
- Evidence: Library default in use: scrypt N=16384, r=16, p=1 (@better-auth/utils 0.5.1 dist/password.node.mjs lines 3-8): 32 MiB, 68 ms per hash measured. OWASP Password Storage Cheat Sheet (https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html, fetched 2026-12-12): "N=2^17 (128 […]
- Fix: Pass custom emailAndPassword.password.hash and verify functions to the library: scrypt N=2^17, r=8, p=1 (292 ms here) or Argon2id, with timingSafeEqual, and re-hash old hashes at the next successful sign-in. […]

**LIVE-F01. The prototype site calls a third-party font service on every page (the one place where 'same origin only' does not hold)**

- Impact: Every visitor's IP address, browser details and the site address go to another company's servers each time a page opens, and that company's stylesheet is applied to our pages without any check. […]
- Evidence: LIVE-13: 15 requests to a third-party font service on 15 pages (1 per page); the local proxy refused the same 15. Source: `design/prototype/build.mjs`:119 and :244 and the head block of each of the 13 files in `design/prototype/screens/`. The font-file downloads from the second font host are inferred from the HTML, not observed.
- Fix: Self-host the three font families exactly as design/architecture/build.mjs:53-81 does (copy the woff2 subsets from @fontsource into dist/fonts and write @font-face rules into shell.css and the landing page style). […]

**LIVE-F02. The prototype site has none of the browser hardening headers that the architecture page has**

- Impact: Today the practical risk is small: the site is static, has no login, no cookies and no real data, and I found no place where outside input reaches the page (LIVE-24). […]
- Evidence: LIVE-08: nosniff on 0 of 18 files. LIVE-09: another origin can embed the site ({"childTitle":"TEMA · clickable prototype","childText":2149}). LIVE-10: no policy; {"inlineScriptRan":true,"inlineHandlerRan":true,"baseApplied":true,"violations":[]}. […]
- Fix: In design/prototype/build.mjs:375-386 add the same header block as design/architecture/build.mjs:153-164 and :197-200: Content-Security-Policy (default-src 'self'; script-src 'self' plus the sha256 of each page's inline script, […]

**LIVE-F03. A realistic sign-in mock with a password field sits on the public brand page under the real parent brand**

- Impact: Nothing typed there leaves the browser, so no credential can be captured by us or through us. The risk is human: a visitor can take it for a real login and type a real corporate password into a public demo page, a […]
- Evidence: LIVE-16: /brand contains &lt;form class="signin-card" onsubmit="event.preventDefault();"> with type="email" autocomplete="username" and type="password" autocomplete="current-password", the parent brand's logo above it and the text that asks for the holding's corporate account; no word on the page […]
- Fix: In the brandbook file of the brand pack: replace the &lt;form> with a &lt;div>, make both fields readonly (or type="text" with dots as sample content), remove the autocomplete attributes and the onsubmit attribute, and add a visible […]

**LIVE-F04. A crafted ?lang= value breaks the language state of the architecture page**

- Impact: No script runs and nothing is stored; the policy from LIVE-11 would block injected script anyway. A prepared link can only make the page open with a nonsense language attribute and in the wrong language. […]
- Evidence: LIVE-24: ?lang=constructor gives {"htmlLang":"function Object() { [native code] }"}, the page falls back to English and no language button is pressed; ?lang=__proto__ gives htmlLang "[object Object]". design/architecture/app.js:21-22: "const q = new […]
- Fix: In design/architecture/app.js use Object.hasOwn(LANG_TAG, q) for the address value (line 22) and for the stored value (line 25), or check against a fixed array as design/prototype/runtime.js:20-23 does. […]

**WEB-F03. Strict-Transport-Security is neither sent by the application nor required in the operations guide**

- Impact: On a real host a first visit over http or a downgrade on a hostile network is not prevented by the browser. Session cookies are protected by the Secure flag and the __Secure- prefix, so the gap is the first request and […]
- Evidence: Header absent in all responses; grep for 'strict-transport|HSTS' in src, next.config.ts, compose.yaml, Dockerfile and docs returns nothing. Not testable end to end here (no TLS on this machine).
- Fix: Send Strict-Transport-Security: max-age=31536000; includeSubDomains for https deployments (in next.config.ts headers when APP_BASE_URL is https, or at the TLS proxy) and add it, with an http to https redirect, to the deployment […]

**WEB-F04. No Cross-Origin-Opener-Policy and Cross-Origin-Resource-Policy on pages**

- Impact: Another site can keep a handle on the application window (navigation of the opener, cross-window side channels). Framing is already blocked.
- Evidence: Headers absent on all pages. Chromium: a window opened by another site with window.open() keeps a live window.opener relationship to the app window.
- Fix: Add Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Resource-Policy: same-origin to the global header list in next.config.ts; cover both in the header test.

**WEB-F05. Authentication JSON endpoints: missing no-store on two of them, raw session tokens returned to scripts, unused endpoints open**

- Impact: Secrets may be kept by an intermediate cache or the browser cache; any script running in the page can read the session token despite HttpOnly (the token alone was not accepted as a cookie in my test, so this is a […]
- Evidence: /api/auth/list-sessions: no Cache-Control, body lists all own sessions with token, ipAddress, userAgent. /api/auth/two-factor/get-totp-uri: 200 with the otpauth secret, 'cache-control: null'. get-session, sign-in and change-password responses include the session token. list-sessions, […]
- Fix: Set Cache-Control: no-store on every /api/auth/\* response in the route handler; remove the unused session endpoints from HTTP_ENDPOINTS until a screen needs them; strip token from session objects returned over HTTP.

**WEB-F06. Server actions run when the Origin header is absent and trust X-Forwarded-Host**

- Impact: Not exploitable from a browser today (browsers send Origin on POST, cannot set forwarded headers, and the cookie is SameSite=Lax). […]
- Evidence: POST with Next-Action id, victim cookie and no Origin header -> action executed (access code issued). Origin: evil.example together with X-Forwarded-Host: evil.example -> action executed. […]
- Fix: In the shared action gate (src/app/_lib/session.ts) compare the Origin header with APP_BASE_URL and refuse when it is missing or different. […]

**WEB-F07. Input validation gaps: control characters and malformed ids reach the database; a refused sign-in with a NUL byte is not written to the audit log**

- Impact: Noise and avoidable 500 answers; one class of refused sign-in attempts leaves no audit trace. No data access.
- Evidence: Label containing a NUL byte -> generic error; log: DatabaseError 'invalid byte sequence for encoding "UTF8": 0x00'. Sign-in e-mail with a NUL byte -> 400 INVALID_EMAIL but log: 'failed sign-in could not be logged'. […]
- Fix: Add a shared refinement that rejects control characters in all text fields of the form schemas; validate ids as UUID before any query on the passkey endpoints (hook in auth.ts); strip control characters from the e-mail before the […]

**WEB-F08. Anyone can block a known account's sign-in for 15 minutes; the limiter uses a non-standard retry header**

- Impact: Targeted nuisance lock-out of a known e-mail (for example the protocol office) for as long as the attacker repeats 10 requests every 15 minutes. This is the usual price of per-account limits.
- Evidence: 10 wrong passwords from rotating addresses -> 429 TOO_MANY_SIGN_IN_ATTEMPTS; the right password during the window -> 429. 429 answers carry X-Retry-After: 10 and no Retry-After.
- Fix: Record the trade-off as an owner decision with the draft thresholds; let a sign-in that presents a valid passkey bypass the password counter once passkeys are used; alert on repeated account locks; send the standard Retry-After […]

### Informational (19)

**SC-F11. The licence check covers only the platform it runs on**

- Impact: On another platform (a macOS developer machine, or an arm64 image build) the check would fail or the equivalent libraries would ship unchecked. […]
- Evidence: pnpm licences:check reports 195 packages (linux-x64); the lockfile has 338 entries. Entries for other platforms carry the same MPL-2.0 and LGPL-3.0-or-later terms (12 and 10 entries, plus 4 combined expressions) but exceptions […]
- Fix: Either check licences for every lockfile entry from registry metadata, or name exceptions by package family and document that images are built for linux-x64 only.

**SC-F12. A tracked agent-instruction file is generated by a dependency and tells coding agents to follow text emitted by that dependency**

- Impact: Instructions for AI coding tools can change through a dependency update rather than through a reviewed decision of the team. […]
- Evidence: AGENTS.md (tracked since commit 950de7f): "This block is written and re-added by `next dev`" and "Upgrade reminders emitted by this project's installed Next.js CLI ... Follow these reminders' instructions". […]
- Fix: Review this block on every framework upgrade as part of the dependency review; consider switching the generation off in the framework configuration and keeping only […]

**SC-F13. CI hardening notes that are accepted or minor**

- Impact: Low: the header is never printed, and the e2e job has nothing to steal beyond a read-only token.
- Evidence: ci.yml:65-67 builds a base64 form of the token for the fetch header; only the raw token is masked automatically. ci.yml:197 "pnpm exec playwright install --with-deps chromium" downloads a browser and system packages not pinned by […]
- Fix: Add an explicit mask for the encoded header value in the checkout step. Keep the browser download confined to the e2e job as now.
- **The root step, recorded as an accepted CI exception (slice 1.1a review, 2026-12-14).** Since slice 1.1a the `check` job runs the two process-runner test files as root, because namespaces, `chroot` and `setpriv` need it. The step first used `sudo -E`, which handed the job's whole environment, `AUTH_SECRET` included, to root. It now runs `sudo --preserve-env=DATABASE_ADMIN_URL,DATABASE_OWNER_URL,DATABASE_APP_URL,DATABASE_AUTH_URL,DATABASE_AUDITOR_URL,DATABASE_WORKER_URL,DATABASE_QUEUE_URL,TEMA_DEPLOYMENT,TEMA_CI,TEMA_CI_JOB env "PATH=$PATH" node_modules/.bin/vitest run <the two files>`. Accepted because the runner is discarded after the job and the database passwords are CI-only values. What remains: the development dependencies loaded by those two files run as root on the runner. Green in CI run 49222406120; locally, the two files plus the contract test passed 33 of 33 in an empty environment holding only that list and `PATH`.

**SC-F14. One deprecated transitive package and seven direct dependencies without provenance attestations**

- Impact: None today. The trust policy blocks a loss of provenance, but cannot require it where a publisher never offered it; the database driver is one of those.
- Evidence: pnpm audit deprecations: "po-parser ... Moved to @eloqnt/po-parser ... 1 deprecated package" (reached through next-intl; the successor is 5 days old, so the delay rule correctly holds it back). […]
- Fix: Take the renamed package when next-intl moves to it and it is older than 7 days. Keep the seven packages on the review list for each update.

**SEC-F11. A server-actions encryption key is generated at build time and stored inside the image; the app does not require the runtime key**

- Impact: Anyone who can pull the image can read that key. It only protects values captured by inline server actions, of which there are none today; the risk appears if such […]
- Evidence: Next.js 16.5.0 runtime (next/dist/server/app-render/encryption-utils.js:78): "const rawKey = process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY || serverActionsManifest.encryptionKey". […]
- Fix: Add NEXT_SERVER_ACTIONS_ENCRYPTION_KEY to the env schema as required for staging and production (32 bytes, base64) and document it in .env.example and […]
- **Fixed (slice 1.1).** `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is in the environment schema, required for staging and production (32 bytes, base64), and listed in `.env.example` and `compose.yaml`. Tests: `tests/env.test.ts`. The key generated at build time is still inside the image; it is no longer used where the runtime key is set.

**SEC-F12. The worker receives secrets it does not use**

- Impact: A compromise of the worker (which runs the full tools image with a shell) also yields the session-signing secret and the authentication role, which it never needed.
- Evidence: docker compose config: "worker receives: app-role password, auth-role password, auditor-role password, AUTH_SECRET, server-actions key". src/worker/main.ts:71-81 uses only DATABASE_APP_URL, DATABASE_AUDITOR_URL and […]
- Fix: Split the schema: a base part for every process and a web part (AUTH_SECRET, DATABASE_AUTH_URL, proxy settings). […]

**SEC-F13. Session tokens are stored as issued in the database (library default)**

- Impact: A leaked database backup alone does not give working sessions, because the signature needs AUTH_SECRET; a backup together with AUTH_SECRET does. […]
- Evidence: After a sign-in on tema_sec_demo: "sessions in table: 1 | rows whose token column equals the cookie token (plain): 1 | equals its SHA-256: 0 | cookie carries a signature part: True". […]
- Fix: No change needed for Stage 0. Keep backups encrypted and AUTH_SECRET out of them; when the hosting is chosen, consider hashing stored session tokens if the […]

**DL-F12. The owner role can switch the insert-only guard off; row-level security is not forced for it**

- Impact: Whoever holds the migration credential can alter history; detection then rests on checkpoints and witnesses (DL-F01, DL-F02). […]
- Evidence: As tema_owner: alter table audit.entries disable trigger entries_insert_only, then an update changed one row (rolled back). Row-level security is enabled on 26 tables and forced on none. compose.yaml lines 5-15, 40-45: only the […]
- Fix: Keep the owner credential off the application host after setup (inject it only for migrations), ship PostgreSQL DDL logs (log_statement = ddl) to a place the database […]

**DL-F13. Home-made canonical JSON in three places**

- Impact: A difference between the three copies on an unusual input (number formats, unusual Unicode) would show up as a false alarm of the verifier, not as silent tampering.
- Evidence: RFC 8785 written in-house in src/modules/audit/canonical.ts, src/cli/audit-verifier/canonical.ts and SQL tema.canonical_json. Tests pass: 41/41, 8/8 and 20/20 parity. […]
- Fix: Keep the two TypeScript copies separate on purpose (independence of the verifier), and add the RFC 8785 published test vectors plus a randomised three-way parity test […]

**DL-F14. Database connections in the container setup are not encrypted**

- Impact: Fine on a single host. If the database later moves to another machine, passwords are still protected by SCRAM but all data would travel in clear text.
- Evidence: compose.yaml lines 9-15: every DATABASE_\*_URL ends with sslmode=disable (database and app in one Docker network on one host). The test cluster itself reports ssl=on.
- Fix: When the database is not on the same host, switch to sslmode=verify-full with the server certificate pinned, and add a deploy-config test that refuses sslmode=disable […]

**DL-F15. Staff who have not enrolled a second factor still read the company tree, dictionaries and settings versions at database level**

- Impact: Low: these are reference data of the user's own scope, and the web application sends such a user to the security page (browser spec staff-2fa-gate, counted, not run […]
- Evidence: Fixture auditor at holding level without a second factor: audit.entries 0 of 110, read events 0, users 1, but companies 6, config versions 6, dictionary revisions 53. Those policies use membership, not role-with-second-factor.
- Fix: Decide explicitly whether reference data may be read before enrolment; if not, switch those policies to the role-scoped helper that requires the second factor.

**LIVE-F05. The brand page has no robots meta tag (the header still covers it)**

- Impact: None while the page is served by this host with our vercel.json. If the folder is ever served by another static host without the header, this one page could be indexed […]
- Evidence: LIVE-07: meta robots {"noindex, nofollow":14,"(none)":1}, the one being /brand; LIVE-06: "x-robots-tag: noindex, nofollow" is present on /brand.
- Fix: In design/prototype/build.mjs:370 insert &lt;meta name="robots" content="noindex, nofollow"> into the brandbook head when it is missing (or make cobrand.mjs require it), […]

**LIVE-F06. Both sites are open to anyone who has or guesses the address; they show the real parent brand and the security design, including what is not built yet**

- Impact: No personal data or secret is exposed (LIVE-19, LIVE-20). What is exposed is the concept, the link to the real company, and a map of which protections exist today, which […]
- Evidence: All pages return 200 without any login (LIVE-13, LIVE-14); the only barrier is noindex (LIVE-06, LIVE-07). design/prototype/README.md says "open to anyone with the link, noindex". […]
- Fix: Owner decision. If the concept or the architecture should not be public: turn on the hosting platform's access protection for these two projects (password or sign-in) or […]

**LIVE-F07. Hosting project settings were not verified and there is no documented read-only way to verify them**

- Impact: Unknown, not shown to be bad: I could not confirm that deployment source and build logs are hidden from the public, which other addresses point at these deployments, […]
- Evidence: LIVE-31: design/prototype/payload.mjs:4-6 and design/architecture/payload.mjs:4-6 document only the POST that creates a deployment; README.md documents no API call. […]
- Fix: Add to design/prototype/README.md one documented read-only call (GET the project and its domains with the same team id and a Bearer placeholder) and the expected values: […]

**LIVE-F08. The architecture page's policy allows inline styles and sets no Permissions-Policy**

- Impact: Defence in depth only: script injection is blocked, but injected styling would not be, and a host name could still be contacted by a frame attempt. […]
- Evidence: LIVE-11: "style-src 'self' 'unsafe-inline'" in the live header (design/architecture/build.mjs:156). LIVE-26: Permissions-Policy, Cross-Origin-Opener-Policy and Cross-Origin-Resource-Policy are absent on both sites. […]
- Fix: Optional: move inline style attributes into classes and drop 'unsafe-inline' from style-src; add "Permissions-Policy: camera=(), microphone=(), geolocation=()" and […]

**WEB-F09. proposeSettingsAction validates the content before it checks the role**

- Impact: Any signed-in user can learn the names of the settings fields. No write.
- Evidence: As author: invalid content returns field errors naming the settings schema fields; valid content is refused with the no-access message. No version was created in either case.
- Fix: Call the role gate first in src/app/(app)/office/settings/actions.ts, as the other actions do, then validate.

**WEB-F10. Small fingerprints and conventions**

- Impact: Exact framework and tool versions are readable by anyone, which shortens the search for known flaws; status-code based monitoring cannot see refusals.
- Evidence: A public chunk contains the build string '/ROOT/node_modules/.pnpm/next@16.5.0_..._@playwright+test@1.65.2_@types+node@26.6.11_react_...'; action responses carry the build id; chunk names start with turbopack-. […]
- Fix: Keep dependencies current (covered by the dependency audit); split the demo messages out of the production catalog; add security.txt when a contact exists; exclude […]

**WEB-F11. Session tokens are stored unhashed in the database**

- Impact: A leaked database copy alone does not give sessions; a copy together with AUTH_SECRET does.
- Evidence: tema.auth_sessions.token holds the raw token (I matched 41 stored tokens against live cookies). A raw token without the AUTH_SECRET signature was rejected as a cookie (W-13).
- Fix: Keep AUTH_SECRET out of database backups and rotate it after any suspected leak; consider storing a hash of the token if the library version supports it.

**WEB-F12. Two behaviours to confirm as intended**

- Impact: Both look like design choices; neither crosses a company boundary.
- Evidence: A company curator can issue an access code of user kind 'employee' for the own company. A person holding a valid access code can tell whether an e-mail already has an account (a new e-mail creates the account, an existing one […]
- Fix: Confirm both in the access ADR or restrict employee-kind codes to the protocol office.

Text marked […] was trimmed from the probe's wording; the hand-trimmed evidence of the high and medium findings
keeps the probes' quotations.

Grouping used for the open items on the public architecture page (every high and medium finding is in a group):

- O1 (high): DL-F01
- O2 (medium): DL-F02, DL-F03, DL-F04
- O3 (medium): WEB-F01
- O4 (medium): DL-F05
- O5 (medium): WEB-F02, WEB-F03, WEB-F04
- O6 (medium): SEC-F01, SEC-F02, SEC-F08
- O7 (medium): SEC-F03, SEC-F05, SC-F06
- O8 (medium): SEC-F04
- O9 (medium): SC-F01, SC-F04, SC-F05
- O10 (low): DL-F11, SEC-F14, SEC-F06, SEC-F07
- O11 (low): LIVE-F01, LIVE-F02, LIVE-F03, SC-F10
- O12 (info): Stage 1 controls that are not built, and the external penetration test of Stage 5

## Not checked

The probes listed 59 things they did not check. The ones that matter most:

The whole check:

- The adversarial re-run of the findings (usage limit).
- Load, fuzzing and timing attacks from a remote network; anything a third-party penetration test would add.
- Everything that Stage 1 and later stages build: topic text, comments, file upload, voice, AI scoring and prompt injection, the redaction gateway, the messenger bot, money. Their injection, upload and request-forgery checks could not be run.

Supply chain:

- Container images were not built, run or scanned (no container daemon on the check machine). The Dockerfile was verified by reading it and by reproducing its download-and-checksum step.
- Code-host settings (branch protection, required checks, hosted secret scanning, dependency alerts) and the actual CI run results.
- Cryptographic validation of provenance attestations (registry signatures were verified, attestation bundles were not).
- Advisories for components outside the package registry: the database server, operating-system packages in the images, the test browser.
- Other platforms (macOS, arm64): everything ran on linux-x64.

Secrets and configuration:

- Rotation of the session secret was read from the code, not exercised.
- Keys for speech-to-text, model APIs, the messenger API, object storage, backups and TLS do not exist yet.
- The developer machine outside the repository (shell history, credential files, editor caches).
- Real names in history were searched with a heuristic; inflected forms, initials and transliterations are not covered.

Data layer and audit log:

- The two browser tests for isolation and the second-factor gate were counted, not run.
- A real deployment: network exposure of the database port, TLS between application and database, backups and their encryption, operating-system permissions on the witness volume. Only `compose.yaml` was read.
- The worker end to end (nightly checkpoint and verification with alerting): only its tests were run.
- Whether the application role can stop checkpoints by editing the job tables of the queue.
- Internals of the third-party authentication libraries: read for the listed parameters only, not audited.

Live demo sites:

- Hosting project settings: deployment protection, source and log protection, other addresses of the same deployments, team members, scope of the deployment token.
- Whether a search engine has indexed either site; certificate transparency logs.
- One vantage point and one browser (headless Chromium at one viewport); other networks, phones and browsers were not tried.
- What the third-party font service returns or sets: its requests were refused on purpose.

Web application at run time:

- Real TLS and the real reverse proxy: effect of strict transport security, secure cookies over https, whether the proxy overwrites the forwarded headers.
- Passkey registration and sign-in end to end (no authenticator in the setup).
- Whether a password change or a new enrolment of the second factor cancels a trusted-device record (only sign-out was tested: it does not).
- Expiry over real time, and rate limits with several application instances or after a restart.
- Demo-mode pages, e-mail flows and single sign-on.

## How to repeat the checks

What the repository can repeat by itself (Node 26 and pnpm 12; PostgreSQL for the tests; see `CLAUDE.md`):

| What | Command | Result in this check |
|---|---|---|
| Install exactly what the lockfile pins | `pnpm install --frozen-lockfile` | SC-05, SC-06: pass |
| Known advisories | `pnpm deps:audit` | SC-01: 355 packages, 0 advisories |
| Registry signatures | `pnpm audit signatures` | SC-15: 355 of 355 verified |
| Licences | `pnpm licences:check` | SC-03: 195 packages, 0 failures |
| Unit and database tests | `pnpm test` (access only: `pnpm test:access`) | DL-60: 883 of 883 security-relevant tests passed |
| Audit log against its witness | `pnpm audit:verify --witness-dir <dir>` (`docs/audit/VERIFY.md`) | DL-40: VERIFIED on the untouched baseline |
| Browser tests, isolation and second-factor gate included | `pnpm e2e:prepare`, then `pnpm e2e` | not run in this check (DL-65) |
| Lint, types, catalogs, tests, licences | `pnpm check` | not run as one command in this check |

What needs the probe scripts:

- The row-level security matrix (P1), the tamper tests T1 to T11 (P10), the HTTP and browser probes (P2 to P7), the two secret scanners (P12) and the live-site probes (P14) were scratch scripts and are not kept in the repository. Each proof and each finding names its method, so a probe can be written again; turning the decisive ones into repository tests is part of the fix work.
- Rules the probes followed and a repeat should follow: use throwaway databases (the probes created databases with the prefix `tema_sec_` and dropped them), never the shared development or end-to-end database; run the web probes against a production build on a local port; send the live sites read-only requests.
- Always run the verifier with the witness directory. Without it the result covers only the internal consistency of the database (DL-F03).
