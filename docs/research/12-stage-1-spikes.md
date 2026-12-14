# 12 — Stage 1 spikes: checks made while building

Status: research note for [`../plans/stage-1.md`](../plans/stage-1.md). Each item is a fact the plan marked
*to verify*, or a fact the implementation depended on. Each row says how it was checked and when, and
"not verified" stays "not verified" until a check is recorded here.

## Slice 1.1 — first acceptance check: the Stage 0 container run

### Checked here (build container, 2026-12-13)

No Docker daemon on this machine; Docker CLI 29.9.3 and Compose v5.7.1 are installed (they render
`docker compose config` without a daemon). Node.js 26.15.0, pnpm 12.29.0, PostgreSQL 18 on port 5433.

| Fact | How it was checked | Result |
|---|---|---|
| The application role `tema_app` can read dbmate's `public.schema_migrations` | `has_table_privilege('tema_app', 'public.schema_migrations', 'select')` on the local database | **No** (`f`). The health route needs it, so `db/migrations/20261213100000_health_version_read.sql` grants `SELECT (version)` and nothing else. `tests/health.test.ts` proves read works and insert, update and delete are refused |
| The image build stage (`COPY . .`, then `pnpm build` with no environment variables) works on the context `.dockerignore` leaves | The context reproduced in a scratch directory with the same exclusions, then `pnpm install --frozen-lockfile` and `env -i … pnpm build` | **Failed** before the fix: `next build` type-checks every file `tsconfig.json` includes, and `tests/prototype-build.test.ts` imports `../design/prototype/cobrand.mjs`, while `design` is left out of the context ("TS2307: Cannot find module"). Fixed by leaving `tests`, `e2e`, `playwright.config.ts` and `vitest.config.ts` out of the context as well; the build then passes. `tests/deploy-config.test.ts` now fails if a kept source file imports from a left-out path (checked: it fails on the old `.dockerignore`) |
| `env` in `next.config.ts` fixes the value into the server bundle at build time, so no run-time variable changes it | Built output searched for the version; standalone server started with `TEMA_SCHEMA_VERSION=bogus` in its environment | The route chunk contains `expectedVersion:"20261213100000"`; `GET /api/health` answered **200** with an empty body and `Cache-Control: no-store` despite the bogus variable. `HEAD` also answered 200 |
| The health route answers 503 when it should | Same standalone server against a database at migration `20261212140000`, and against a closed port | **503** in both cases; the log says `migration_not_applied` (after the permission-denied mapping) and `database_unreachable`. The body stays empty |
| The `setup` sequence and the verifier work as the compose services run them | `pnpm db:bootstrap && pnpm db:migrate && pnpm db:seed` with the compose-like demo environment against a fresh database, then `pnpm worker` and `pnpm audit:verify` | Seed loaded; "audit chains: verified (6 chains, 109 entries)"; worker started; `audit:verify` printed `RESULT: VERIFIED`, exit 0 |
| `pnpm` (the worker's PID 1 in the `tools` image) passes SIGTERM on to the worker, so `stop_grace_period` is meaningful | `setsid pnpm worker`, then SIGTERM to the pnpm process only | The worker logged "worker stopping" and "worker stopped"; no process left |

Not checked here (no daemon): pulling the images, building them, running the containers, the `app`
image's distroless runtime, the named volumes and their ownership.

### On GitHub (job `compose-smoke`)

Runner `ubuntu-24.04`: Docker client and server 28.0.4, Docker Compose v2.38.2 (printed by the job,
2026-12-13).

| Run | Commit | Result |
|---|---|---|
| 49139289823 | `3a26c49` | Images built (pnpm install 4 s, `next build` 14 s), `setup` exited 0, `app` and `worker` started, `GET /api/health` answered 200 within 3 s of `up -d` returning. **Failed** at `docker compose exec -T worker pnpm audit:verify`: "exec /usr/local/bin/pnpm: exec format error". Jobs `check` and `e2e` green |
| 49139940348 | `42a9a0e` | **Green**, all three jobs. `compose-smoke`: both pnpm tarballs "OK", "added 2 packages", `pnpm --version` 12.29.0 in the image; `setup` exited 0; `GET /api/health` 200 about 3 s after `up -d` returned; `docker compose exec -T worker pnpm audit:verify`: "decision chains ok 6 chains, 109 entries", "RESULT: VERIFIED"; `down -v` removed containers, volumes and network. Jobs `check` and `e2e` installed pnpm the new way ("added 2 packages", 12.29.0) and passed |

Cause of the failure, checked in the pnpm 12.29.0 tarball on 2026-12-13: installed with
`--ignore-scripts`, the package's `pnpm` bin is a shebang-less shell script (a placeholder that its
`install.js` replaces with the native binary). Its own comment says "the kernel answers ENOEXEC for it";
a shell retries it as a script, which is why `setup` (`sh -c`) and the worker (through the node image's
`docker-entrypoint.sh`) ran, while `docker compose exec` executes the file directly and fails. The
placeholder then runs the native binary from `@pnpm/exe.linux-x64`, which npm had fetched without a
pinned checksum (security check SC-F01).

Fix (Dockerfile and CI): download the pnpm tarball and the native-binary tarball, check each against the
lockfile's SHA-512 (`@pnpm/exe.linux-x64@12.29.0`: `983aee28…d341`, `@pnpm/exe.linux-arm64@12.29.0`:
`b5e8e75e…48de`; both equal to the registry tarballs downloaded on 2026-12-13), install exactly those two
with `npm install -g --ignore-scripts --offline`, then run pnpm's own `install.js` from the pinned tarball,
which hard-links the verified binary over the placeholder. Checked here with a cold npm cache and under
`dash`: "added 2 packages", the bin is an x86-64 ELF identical to the one in the verified tarball, a direct
`execv` and a run with no Node.js on PATH both print 12.29.0, and `pnpm install --frozen-lockfile` and
`pnpm audit:verify` work with it. The arm64 path was not run (no arm64 machine).

### Still to verify (not done in this change)

- `docker compose up --wait` with the one-shot `setup` service (plan, slice 1.1 "CI changes", step 1). The
  job does not use `--wait`.
- The path of the Node.js binary in the distroless `app` image, for an exec-form compose health check
  (plan, slice 1.1 "Compose health check"). Until then the runner-side poll is the check.
- `pull_request.base.sha` as the path filter's base: no pull request is opened from this branch, so no run has
  shown it. The other path-filter facts are checked in "Slice 1.1, Track B" below. *(No longer needed since
  2026-12-14: the base now comes from the Actions API; see "Review fixes of slice 1.1".)*

## Slice 1.1, Track A — database and worker rails

### Checked here (build container, PostgreSQL 18.7, pg-boss 12.41.0, 2026-12-13)

- **An insert-only role and `ON CONFLICT`.** As a role with `INSERT` on four columns of
  `tema.job_outbox` and no `SELECT`: `INSERT … ON CONFLICT (queue, singleton_key) WHERE dispatched_at IS
  NULL DO NOTHING` fails with "permission denied" (a conflict target needs `SELECT` on its columns), and
  so does any `RETURNING`; `INSERT … ON CONFLICT DO NOTHING` without a target works, and a duplicate of a
  waiting row reports `INSERT 0 0`. So `OutboxJobQueue.send` uses no conflict target and no `RETURNING`
  and decides by the row count (`src/platform/jobs.ts`; `tests/job-outbox.test.ts`).
- **The same statement under row-level security, as `tema_app` in an actor-bound transaction** (insert
  policy only, the select policy requires no actor): the row is inserted and the transaction sees none
  (`tests/job-outbox.test.ts`, "lets an actor-bound transaction enqueue but not read").
- **`session_user` inside a `SECURITY DEFINER` function.** Connected as `tema_worker`, `session_user` is
  `tema_worker` inside `audit.append`, while `current_user` there is the owner; the worker rule tests
  `session_user`. A transaction of `tema_worker` that sets `tema.actor_id` to a person is still refused
  (`tests/audit-worker-rule.test.ts`).
- **pg-boss `send` on our transaction.** The installed 12.41.0 exports `fromKysely(trx)`, an `executeSql`
  adapter over a Kysely transaction (`node_modules/pg-boss/dist/adapters/kysely.js`), and `send` with
  `{ db }` runs its insert through it. A throw after `send` and before the dispatch mark rolls back the
  pg-boss job with the transaction: `findJobs` returns nothing for its singleton key and the outbox row
  stays undispatched. Two dispatchers with batches of 3 over 40 rows: each row was sent once and pg-boss
  holds one job per key (`tests/job-outbox.test.ts`).
- **pg-boss `send` needs the queue to exist** ("Queue X does not exist" from `getQueueCache`). The worker
  therefore creates all eleven pipeline queues, each after its `<queue>.dead` dead-letter queue, at
  start (`createPipelineQueues` in `src/worker/worker.ts`); a queue's `deadLetter` must name an existing
  queue.
- **Singleton keys in pg-boss.** With the default `standard` policy pg-boss does not refuse a second job
  with the same `singletonKey` unless `singletonSeconds` is set: the unique indexes in 12.41.0
  (`node_modules/pg-boss/dist/plans.js`, `job_i1` to `job_i13`) cover the `short`, `singleton`,
  `stately`, `exclusive` and `key_strict_fifo` policies, `singleton_on` and upserts by key, not
  `standard`. Exactly-once hand-over therefore comes from the outbox transaction, not from pg-boss; the
  plan's "the singleton key makes a repeated dispatch harmless" (§E.1) holds only together with
  idempotent handlers (§E.2).
- **`LISTEN`/`NOTIFY`.** The insert trigger's `pg_notify('tema_job_outbox', queue)` reaches a dedicated
  `LISTEN` connection at commit; a dispatcher polling every 60 s dispatched a new row within the test's
  wait (`tests/job-outbox.test.ts`, "wakes on the outbox notification").
- **Commit status for the in-memory queue.** `pg_current_xact_id()` and `pg_xact_status(xid8)` are
  callable by `tema_worker` and `tema_app`; a rolled-back transaction reports `aborted`, which is how
  `InMemoryJobQueue` drops its sends (`tests/job-outbox.test.ts`).
- **Audit procedure for `20261213110000_worker_role`.** On the development database: `pnpm db:migrate` up
  to `20261213100000`, a checkpoint (`pnpm audit:checkpoint`, short code `RS0Y-5779-YBHN-M3Q4`) and
  `pnpm audit:verify --witness-dir .data/witness` VERIFIED before the migration; the result after it is in
  the slice's hand-over. `audit.append` in the new migration was compared line by line with the one in
  `20261212150000_audit_scope.sql`: the only change is the worker block (and two comments).
- **`scripts/dev-up.sh` on an older env file.** Run in a scratch copy with the `docker compose` line
  replaced by an echo: a Stage 0 file without a trailing newline gained `TEMA_WORKER_PASSWORD` on a line
  of its own and kept every other value; a second run changed nothing; a fresh file got all ten keys,
  mode 600.

### Not checked here

- The compose stack with `tema_worker` (no Docker daemon here): `docker compose config` renders, the
  worker gets only its own variables, and a missing secret stops rendering (`tests/deploy-config.test.ts`);
  the `compose-smoke` job on GitHub is the check that the stack starts.


## Slice 1.1, Track B (first half) — platform rails

### Build container set-up (`scripts/setup-build-container.sh`, run here as root, 2026-12-13)

Ubuntu 24.04.5 LTS, kernel 6.18.44. Three runs: the first failed on the script's own parsing of
`apt-cache madison` (a leading space made the Tesseract `kaz` and `rus` pins look missing); the second installed
all six pins; the third, after fixing the idempotence check (`apt-mark hold` turns the status into
`hold ok installed`), found all six "already installed" and exited 0. The script starts no daemon and downloads
no ClamAV signature database.

| Package | Pinned and installed | Note |
|---|---|---|
| `postgresql-18-pgvector` | 0.8.7-2.pgdg24.04+1 | The default candidate was 1.0.0; the 0.8.7 pin was offered (0.8.7-2 and 0.8.7-1), so the planning-time question is settled for this source. Installed as a downgrade from 1.0.0; no database had the extension. `vector.control` default_version 0.8.7; `pg_available_extensions` lists `vector` 0.8.7 |
| `clamav`, `clamav-daemon` | 1.5.5+dfsg-0ubuntu0.24.04.1 | `clamd --version` and `clamscan --version`: ClamAV 1.5.5. No signature database, so clamd does not start: `requires('clamd')` skips here |
| `tesseract-ocr` | 5.3.4-1build5 | `tesseract --version` 5.3.4; languages eng, kaz, osd, rus |
| `tesseract-ocr-kaz`, `tesseract-ocr-rus` | 1:4.1.0-2 | |

Already present, not installed by the script: psql 18.7 (18.7-1.pgdg24.04+5), ffmpeg 6.1.1-3ubuntu5, LibreOffice
24.2.7.2 (below the office-suite floor 26.8.3: a warning outside production, §D.2), `unshare` and `setpriv` from
util-linux 2.39.3, Python 3.13.18, uv 0.11.32. These versions are the build container's; the CI images differ
(the CI database is the `postgres:18.7-trixie` image, without pgvector).

### GitHub documentation (read 2026-12-13)

| Fact | Source | Result |
|---|---|---|
| Which commit a `schedule` run uses | docs.github.com, "Events that trigger workflows", `schedule` | "Scheduled workflows run on the latest commit on the default branch"; `GITHUB_SHA` "Last commit on default branch", `GITHUB_REF` "Default branch". Also: a schedule "can be delayed during periods of high loads", and in a public repository scheduled workflows are disabled after 60 days without activity. So the nightly trigger takes effect once the workflow is on the default branch |
| `GITHUB_SHA` of a `pull_request` run | same page | "the last merge commit of the pull request merge branch" |
| `before` of a `push` event | docs.github.com, "Webhook events and payloads", `push` | "The SHA of the most recent commit on ref before the push." The page does not say what it is for a new branch; the workflow treats an empty or all-zero value as an unknown base and runs everything |
| `pull_request.base.sha` | same page | Not described on the page. Still to verify in a run; the workflow treats an empty value as unknown |

### Checked here

- **The path filter's shell step** (`changes` job, extracted from the workflow) against a local bare clone,
  git 2.43: a push whose diff touches code gives `heavy=true`; a documentation-only diff gives `heavy=false`;
  an all-zero base, a `schedule` event and an unfetchable base each give `heavy=true` with the reason printed.
  Whether GitHub serves a base fetched by SHA is checked by the first run.
- **Vitest's JSON reporter.** `pnpm test <file> --reporter=default --reporter=json --outputFile.json=<file>`
  (pnpm passes the flags through) writes a Jest-shaped report: `testResults[].name` is the absolute file path,
  `assertionResults[].status` is `skipped` for a skipped test, with `fullName` the describe titles and the test
  title joined by spaces. `scripts/ci/no-skips.mjs` reads that.
- **Playwright's JSON reporter** (`['json', { outputFile }]`, 1.65.2) on a scratch spec with one passing, one
  `test.skip()` inside a describe and one top-level `test.skip`: `config.rootDir` is the test directory,
  `suites[]` nest by file and describe, `specs[].tests[].status` is `skipped` for both skips, `stats.skipped` 2.
- **`requires()` in CI mode** on the real files: with `TEMA_CI=1 TEMA_CI_JOB=check`, the Chromium block of
  `tests/architecture-build.test.ts` skips as declared and `tests/cobrand-startup.test.ts` fails here with
  `MissingNeedError` (this container runs as root); with `TEMA_CI_JOB=e2e` the Chromium entry no longer excuses
  the skip and the file fails. With `TEMA_TEST_CHROMIUM` set to the pre-installed Chromium the browser block
  runs and passes (28 tests).
- **The web start-up hook during `next build`.** `pnpm build` passes with the development environment, and
  also in a clean copy of the build context with `env -i` (no variable but `PATH`, `HOME` and
  `NEXT_TELEMETRY_DISABLED`), as the image build runs it: exit 0, no start-up refusal in the output. The hook
  returns before reading the environment when `NEXT_PHASE` is `phase-production-build`.
- **Start-up checks in the worker.** `pnpm worker` in development started as before; with
  `TEMA_DEPLOYMENT=staging` and `STT_ADAPTER=fixed` it exited 1 after one fatal line listing each refused
  adapter (`adapter_not_configured` for the unset ones, `test_double_refused` for `fixed`).
- **Time zones in the work calendar.** The local date and wall time come from `Intl.DateTimeFormat` with the
  calendar's IANA zone (Node.js 26.15.0, its bundled ICU): `tests/work-calendar.test.ts` checks a fixed
  UTC+5 zone across the local midnight and `Europe/Berlin` across the change to summer time on 2031-03-30
  (Friday 09:00 plus one working day is Monday 09:00 local, 07:00Z).

### On GitHub

| Run | Commit | Result |
|---|---|---|
| 49148395348 | `a48cec3` | **Green**, all four jobs. `changes`: `github.event.before` was `973e7be`, the branch head before this push of two commits; GitHub served that base fetched by its SHA at depth 1, the diff listed seven files and the heavy jobs ran ("more than documentation changed"). `check`: 1354 tests, 4 skipped, each declared in `tests/support/here-only.json` (the Chromium block, proved by `e2e`; the two private-pack checks, proved by no job); `requires()` printed the reason for each. `e2e`: Playwright 16 tests, 0 skipped; the architecture page's Vitest file 28 tests, 1 skipped (private pack), so the Chromium block ran there. `compose-smoke` green with the adapter variables in `compose.yaml` |

### Not verified

- **The official Kazakhstan holiday calendar.** No official source was opened. The work calendar reads its
  dates only from a `calendar` config version; the demo seed's calendar is fictional (`source.kind`
  `fictional`) and stays a draft — to be approved. The first real calendar needs an official source with
  its URL and date (`source.kind` `official` requires both).
- Process-runner tests under `sudo` on the GitHub runner (§F.0 "one declared exception"): no process-runner
  test existed yet. Checked in slice 1.1a: `sudo`, `unshare -n` and `setpriv` work on the runner (CI run
  49215197973; section "Slice 1.1a" below).

## Slice 1.1, Track B (second half) — settings v2, the policy mechanism, the settings screens

No external fact was needed for this part: the plan marks nothing in it *to verify*. What the code relies on
was checked here, in tests, on 2026-12-13 (Node.js 26.15.0, Zod 4, next-intl 4, Next.js 16.5.0, Playwright
1.65.2, PostgreSQL 18.7).

### Checked here

- **Zod 4 behaviour the settings schema relies on.** A `z.discriminatedUnion('schemaVersion', …)` over the two
  shapes refuses an unknown version with the issue on `schemaVersion`; a strict object refuses the "set in
  1.x" keys that are not in version 2 yet; a `superRefine` that adds a `too_big` issue maps to the existing
  `errors.field.out_of_range` (minimum valid runs above the runs). `tests/config-validation.test.ts`,
  `tests/settings-upgrade.test.ts`.
- **Upgrade parity with SQL.** For every key of `SETTING_KEYS`, `upgradeSettings()` of the version 1 draft
  gives the same value as `tema.setting()` on the stored version 1 row, and the stored row keeps its
  `content` text and `xmin` after a version 2 is proposed and approved. `tests/settings-upgrade.test.ts`.
- **The AI switches stay off.** `tema.ai_switches()` reads everything off for the seed's unapproved version 1,
  after a holding-wide version 2 with `ai.enabled` on is only proposed, and for both database handles (app and
  worker). A version that switches the foreign path on is refused at proposal and, when inserted by the owner,
  at approval (`errors.config.foreign_path_locked`). A company-level version that switches on a holding-only
  key is refused in code before the database trigger (`errors.config.holding_only`).
- **Relation predicates fail closed.** A missing record attribute never matches; `anyOf()` of nothing is
  false; a self action needs the actor's own record and no role, no second factor and no company.
  `tests/access-policy-stage1.test.ts` (with a stand-in relation table, because `RELATIONS` is empty).
- **Role gate before validation (security check WEB-F09).** A person without `config.propose` who sends a
  document that fails the schema gets the no-access refusal, not the field errors; the protocol office still
  gets the field errors. Settings and calendar proposals, in the server action and in the config module.
  `tests/config-settings.test.ts`.
- **The screen at 360 px.** `e2e/settings-v2-approval.spec.ts` against the production build: the protocol
  office sees every switch off with the draft label, "Nothing is sent abroad" and "No model has passed a live
  evaluation", proposes version 2, is refused when approving it, and the top executive approves it; no
  sideways scroll with every section open in English, Russian and Kazakh. The first measurement found the
  page 454 px wide in Russian and 387 px in Kazakh: a long "not set" badge does not wrap (`.badge` is
  `nowrap`) and the grid column took its width. Fixed by letting those badges wrap and the grid children
  shrink (`min-w-0`); `e2e/rtl-smoke.spec.ts` now also opens the settings page in `en-XA` and `ar-XB` at 390 px.
- **Playwright's `browser.newContext()` in a spec** takes the project's `baseURL`, so the second person's
  context opens relative paths (seen in the run; `e2e/join-by-code.spec.ts` already relied on it).

### Not verified

- **What the owner approves.** Every value of `DRAFT_SETTINGS_V2` is a draft — to be approved; the screen says
  so until a second person approves a version. The plan's §L item 30 lists the technical limits for the
  owner. Approval by the top executive in the demo is a demo step, not the owner's decision.
- **The foreign-path lock is a code constant.** `foreignPathLocked()` returns true until slice 1.7 adds the
  evaluation runs and the production gate; there is no database rule behind it yet. *(Superseded on
  2026-12-14: the database rule exists now, `tema.foreign_path_gate_open()`; see "Review fixes of slice 1.1".)*
- **Kazakh and Russian wording** of the new catalog keys is a machine draft (both locales are
  `machine-draft`); a native reviewer has not read it.

## Review fixes of slice 1.1 (2026-12-14)

Each defect of the review was reproduced before it was changed; the reproductions ran against scratch
databases on the local PostgreSQL 18.7 and are summarised here with what now holds.

### Checked here (build container, PostgreSQL 18.7, Node 26, pg 8.23.1, dbmate 2.38.2)

- **Outbox race.** With `dispatched_at = now()`, a row enqueued by a transaction that began after the
  dispatcher's `BEGIN` and committed before its scan was refused by the CHECK `dispatched_at >= created_at`
  (23514), rolling back the batch. With `clock_timestamp()` at the update (`20261213140000_outbox_hardening.sql`)
  the same interleaving marks the row. `tests/job-outbox.test.ts`, "began after the dispatch transaction".
- **Actor-less appends (DL-F05), non-canonical bodies (DL-F06), the worker's bodies.** Before the writer
  rules: as `tema_app` without an actor an entry naming the top executive on another chain was accepted, as
  `tema_auth` a `config.approved` entry, as `tema_worker` a `topic.decided` entry, an unknown entry version
  and a 1 MB transcript in `after`; a non-canonical body from each of the three roles. After
  `20261213150000_audit_writer_rules.sql`: each refused (42501 or 22023). `tests/audit-writer-rules.test.ts`.
- **pg-boss as the web role.** Before: `tema_app` had USAGE and CREATE on schema `pgboss`, could create a
  table there and mark an outbox row dispatched without sending it. After `20261213160000_queue_role.sql`:
  no privilege, both refused; the pg-boss tables are owned by `tema_queue`. `tests/worker-policies.test.ts`,
  `tests/worker.test.ts`.
- **The foreign path in the database.** An owner-inserted, approved holding-wide settings version with the
  foreign path on made `tema.ai_switches()` report it on; after `20261213170000_foreign_path_gate.sql` it
  reads false. `tests/settings-v1-guards.test.ts`.
- **Verifier across the review migrations.** A scratch database at the migrations of `d0f516d` had a
  witnessed checkpoint taken by the worker; after `20261213140000` to `20261213180000`, the worker's
  verification job (with the witness directory) reported no problems: 113 entries, 6 chains, 2 checkpoints,
  2 witness files.
- **Health route.** With a lock held on the version table and 12 probes, the old route wrote 12 warning lines,
  left 10 application connections waiting and blocked an ordinary application query. With its own pool
  (one connection, `statement_timeout` 2 s, one query in flight), a 1 s result cache and a log line only on
  a change of state: 1 warning line, at most 1 waiting connection, and the application query answered in
  6 ms. pg 8.23.1 applies the pool option `statement_timeout: 2000` per connection (`SHOW statement_timeout`
  gives `2s`). `tests/health.test.ts`.
- **Waiting sessions are counted through `pg_locks`.** Seen as `tema_owner`, the wait columns of
  `pg_stat_activity` for sessions of other roles were empty, so the tests count ungranted locks instead.
- **dbmate reads `DATABASE_URL` from its environment** (2.38.2): every `pnpm test` run migrates its
  template database through `migrate()`, which now passes the owner URL only there (SEC-F09). A stand-in
  `dbmate` that records its arguments showed the password on the command line before the change and not
  after.
- **Policy fail-closed.** Before: `can(curator, 'access_code.revoke', {})` and `can(curator, 'user.read', {})`
  were true (company not looked up), and so was the owner-only revoke with no `ownerId`. After: false.
  `tests/access-policy-stage1.test.ts`.
- **Enqueue boundary.** The regular-expression scan flagged `jobs.send(` on the outbox queue and missed an
  aliased pg-boss `insert`. The test now resolves each call with the TypeScript 6.0.3 checker and reports
  only those whose declaration is in pg-boss. `tests/job-enqueue-boundary.test.ts` with two fixtures.
- **Path filter.** The old inline filter, after a cancelled run on `c1` and a docs-only push `c2`, printed
  "heavy jobs: false". `scripts/ci/heavy-jobs.sh` takes the base from the newest run whose `e2e` and
  `compose-smoke` jobs both succeeded and gives `true` there. `tests/ci-heavy-jobs.test.ts`, against a fake
  API and a local repository.

### On GitHub

- **Collation.** CI run 49207295555: the PostgreSQL service sorted `auth.signed_in` before
  `auth.sign_in_failed`; the local cluster sorts them bytewise. A test that compares ordered text now
  orders with `collate "C"`.
- **The path filter on the runner.** CI run 49207957141 (commit `608aa69`): the job, with `actions: read`
  and the workflow token, listed the runs of `ci.yml` on the branch, found the base `d0f516d` proven by run
  49152274978, fetched it by its SHA with depth 1, and printed "heavy jobs: true (more than documentation
  changed since …)". So `jq` is on the runner, the token may read Actions, and GitHub serves a base commit
  fetched by its SHA (§M item 15 of the plan).

### GitHub documentation (read 2026-12-14)

- [List workflow runs for a workflow](https://docs.github.com/en/rest/actions/workflow-runs?apiVersion=2022-11-28#list-workflow-runs-for-a-workflow):
  `workflow_id` takes the ID or the workflow file name; `branch` and `status` (`completed` among the values)
  filter; anyone with read access to the repository may call it. The order of the results is not stated, so
  the script sorts by `created_at` itself.
- [List jobs for a workflow run](https://docs.github.com/en/rest/actions/workflow-jobs?apiVersion=2022-11-28#list-jobs-for-a-workflow-run):
  `filter=latest` (the default) returns the jobs of the most recent attempt; each job has `name` and
  `conclusion` (`success`, `failure`, `cancelled`, `skipped`, … or null).
- [Workflow syntax, `permissions`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax):
  `actions` is the scope for working with GitHub Actions; once any permission is given, the others are
  `none`; job-level permissions are applied after the workflow level. The same page: "Scheduled workflows
  run on the latest commit on the default branch" (§M item 15, first point).

### Not verified

- **A second reviewer** for `20261213110000_worker_role.sql` and `20261213150000_audit_writer_rules.sql`, as
  the `audit-log` skill asks: none has reviewed them (ADR 0007).
- **The health pool under a real outage** (database host down, not a held lock): only the lock case and a
  wrong configuration were run.
- **The path filter on a pull request** from this repository: only `push` events ran on GitHub.


## Slice 1.1a — walking skeleton (2026-12-14)

The throwaway spike of the plan: app → outbox → dispatcher → pg-boss → handler on the pipeline handle
(`tema_worker`) → `ProcessSandboxRunner` with the `echo` task and `FixedSttEngine` → result rows and audit
entries written by the worker → a second step through the outbox. Code: `src/worker/jobs/spike-skeleton.ts`
(handlers, fixture), `src/worker/spike-skeleton.ts` (driver, `pnpm spike:skeleton`),
`tests/spike-walking-skeleton.test.ts`. The rails it exercised stay: `src/platform/object-store/`,
`src/platform/sandbox/{process,spool,fake}.ts`, `sandbox/tema_sandbox/main.py`, `src/modules/stt/`.

### Checked here (build container, as root, PostgreSQL 18.7, pg-boss 12.41.0, util-linux 2.39.3, Python 3.13.18)

- **The isolation chain.** `unshare -n` → `prlimit` (`--as`, `--cpu=N:N+1`, `--fsize`, `--nofile`,
  `--core=0`, `--nproc=32`) → `setpriv --reuid --regid --clear-groups --no-new-privs --inh-caps=-all
  --bounding-set=-all` → `python3 -I -S main.py <job dir>`, with a fixed environment of five variables (`PATH`, `LANG`,
  `LC_ALL`, `TZ`, `HOME`), in its own process group. `tests/sandbox-spool-permissions.test.ts` (12 tests) runs a probe through it:
  - identity: the sandbox uid and gid, no supplementary groups, `NoNewPrivs` 1, every capability set 0,
    `sys.flags.isolated` and `no_site` 1, umask 007;
  - network: a TCP connect fails with `ENETUNREACH`, a DNS lookup with `gaierror` -3, and the only
    interface is `lo`;
  - files: a root-only file (0600) and the spool's parent directory give `EACCES`; another uid can neither
    read nor list a job directory; a worker-like uid in the spool group reads the result and removes the
    job directory;
  - limits: memory gives `MemoryError`, file size `EFBIG`, open files `EMFILE`, CPU the signal `SIGXCPU`;
    the wall-clock timeout kills the whole group with `SIGKILL`.

  *(Superseded on 2026-12-14: this chain cut IP only. The host's file system, its Unix sockets bound to a
  path (the PostgreSQL socket among them), `.env.local`, every process in `/proc`, System V IPC and the
  host's `/tmp` stayed reachable, and a nested user namespace gave back a full capability set. The probes
  tested a TCP connect and a DNS lookup only, so they proved less than this bullet said. The chain in use
  now is in "Review fixes of slice 1.1a".)*
- **CPU limit.** With the soft limit equal to the hard one the kernel sends `SIGKILL` at the limit (a busy
  loop exited 137 after about 1 s with `--cpu=1`). The runner sets the hard limit one second above the soft
  one, so the job first gets `SIGXCPU` and the result can say "CPU limit" rather than "killed".
- **No PID namespace.** `unshare -p -f` was tried and dropped: Python as PID 1 ignored a signal it sent
  itself (a `SIGSEGV` self-kill exited 0), and `unshare` failed to re-raise the child's signal
  ("sigprocmask unblock failed: Invalid argument", exit 1), so the cause was lost. A process that leaves the
  group with `setsid` survives a group kill (tested). The runner therefore kills the group at the timeout
  and, after every job, kills and waits for each live process of the sandbox uid; zombies (state `Z`) are
  not counted, because a killed child stays a zombie until it is reaped. One job at a time per sandbox uid.
  *(Changed on 2026-12-14: the sweep now kills as the sandbox user, `kill -9 -1`, not by PIDs root read
  from `/proc`; a runner holds its uid alone; the child dies with the worker. See "Review fixes of slice
  1.1a".)*
- **The skeleton.** `pnpm test` (70 files, 1521 passed, 3 skipped, the same skips as before) includes
  `tests/spike-walking-skeleton.test.ts` (8 tests, 5 latency records). `pnpm spike:skeleton --runs 10` on
  its own scratch database printed:
  - crash between the steps: the worker with step 1 only was killed with `SIGKILL` once the record was
    extracted and the step-2 row dispatched; the restarted worker finished it (`extracted` → `unscored`);
  - each step ran once per record: pg-boss holds one completed job per record and queue, and the test's
    direct redelivery of both steps changed nothing (no sandbox call, no new audit entry, two segments);
  - three audit entries per record, all as the system: `spike.created` (`tema_app`, in the transaction
    that inserts the record and its outbox row), `spike.extracted` and `spike.unscored` (`tema_worker`,
    each in its step's transaction, `request_id` the pg-boss job ID). The verifier as `tema_auditor`: "ok,
    33 entries on 1 chain(s)" (11 records);
  - spool entries left: 0; "walking skeleton: OK".
- **Dispatch latency** (outbox row `created_at` to the handler's start, database clock):

  | Run | Step 1 `intake.parse` (min / median / max) | Step 2 `scoring.score` | Outbox → pg-boss job (dispatcher) | pg-boss job → handler |
  |---|---|---|---|---|
  | `pnpm spike:skeleton --runs 10` | 1936.8 / 1963.5 / 1984.6 ms | 1943.1 / 1952.5 / 1960.6 ms | median 5 ms, max 12 ms | median 1949.5 ms, max 1982 ms |
  | `pnpm spike:skeleton --runs 5` | 1967.8 / 1974.5 / 1980.3 ms | 1945.0 / 1957.4 / 1962.2 ms | median 4 ms, max 9 ms | median 1961 ms, max 1977 ms |
  | the test, 5 records | 1944.4 / 1959.3 / 1977.8 ms | 1955.2 / 1964.9 / 1967.1 ms | median 4 ms | median 1960.5 ms |

  The dispatcher (woken by `LISTEN`) hands a row to pg-boss within milliseconds; almost all of the time is
  the pg-boss worker's idle poll, 2 s by default (`pollingIntervalSeconds`, pg-boss 12.41.0
  `dist/types.d.ts`).
- **What broke on the way**:
  - `FORCE ROW LEVEL SECURITY` on the fixture tables hid their rows from the table owner too, so the
    driver's waits as the owner timed out; the fixture now has owner read policies;
  - the driver first lived in `src/cli/` and failed `tests/job-enqueue-boundary.test.ts` (nothing outside
    `src/worker/` imports pg-boss or worker modules); it moved to `src/worker/spike-skeleton.ts`;
  - `ProcessSandboxRunner.create` refused a spool under a `mkdtemp` directory (mode 0700, which the sandbox
    user cannot traverse). The refusal is right; the tests make the parent 0711 *(no longer needed since
    2026-12-14: the sandbox reaches its job directory through a bind mount, and the runner makes its base
    directory 0710 for the spool group itself)*;
  - the stray-process check counted a process that had just been killed (a zombie): the sweep now waits
    and skips zombies;
  - a test that runs a command as another user passes a fixed `PATH`: a wrapper earlier on the caller's
    `PATH` made `rm -r` exit 2 as the other user.
- **Deviation, throwaway only: the spike's audit actions.** The three actions are registered only in the
  fixture's `audit.writer_actions` rows (inserted as the owner in the test database), not in a migration,
  the action registry or the catalogs, because the slice adds no catalog key and nothing under
  `db/migrations/`. The handlers build the body with the audit module's `canonicalize` and its personal-data
  guard and send it to `audit.append`, whose writer rules apply unchanged; they do not go through
  `appendAudit`. The fixture's row policies are not scoped by company either. Neither is a pattern for
  product code. *(Two omissions found in the review, fixed on 2026-12-14: the three writes are now proven
  with `tests/support/audit-same-tx.ts`, and the handler imports the personal-data guard from the audit
  module's index instead of its internal `guard.ts`.)*

### On GitHub

| Run | Commit | Result |
|---|---|---|
| 49215197973 | `1fefde8` | `check` failed in the sandbox step only. Runner image `ubuntu-24.04` 20261129.29.1 (Ubuntu 24.04.5), util-linux 2.39.3, Python 3.12.3. **`sudo` works, and `unshare -n`, `setpriv` and the rlimits work on the runner**: `tests/sandbox-spool-permissions.test.ts` passed 12 of 12 as root (CPU limit 1122 ms, timeout 1516 ms, `setsid` escapee 2065 ms). The walking skeleton failed with `MissingNeedError`: the runner has no ffmpeg (`ffmpeg -version`: `ENOENT`). `compose-smoke` green; `e2e` skipped because `check` failed |
| 49215920099 | `eb05c56` | **Green**, all four jobs. `check`: the sandbox step ran as root again, 12 passed and the skeleton's 8 tests skipped as declared, with the reason printed; the no-skip step listed them as "accepted exception owned by slice 1.9 (sandbox-smoke job)". `e2e`: Playwright 17 passed, 0 skipped; the architecture page 27 passed, 1 skipped (private pack). `compose-smoke` green |
| 49222406120 | `9060a7d` | After the review fixes; see "Review fixes of slice 1.1a", "On GitHub". The skeleton runs in CI: 10 of 10, 0 skipped |

The check job installs no system packages: an apt download stays confined to the `e2e` job (security check
SC-F13). So `tests/spike-walking-skeleton.test.ts` is declared in `tests/support/here-only.json` for its
`ffmpeg` need only, as an accepted exception owned by the `sandbox-smoke` job of slice 1.9 (plan §N, open
issue 9); in CI it is skipped with the reason printed, and `scripts/ci/no-skips.mjs` lists it. Locally,
with a `PATH` that hides ffmpeg and `TEMA_CI=1 TEMA_CI_JOB=check`, the CI step gave the same result:
12 passed, 8 skipped as declared, the no-skip step exit 0. *(Superseded on 2026-12-14: ffmpeg made only a
WAV whose bytes no component reads, so the test now builds the clip in Node, the here-only entry and its
case in `tests/requires.test.ts` are gone, and the skeleton runs in the check job's root step.)*

### Notes for the slices that own them

- **1.8 (object store).** `FsObjectStore` checks each path component with `lstat` and then opens with
  `O_NOFOLLOW`; between the walk and the open a process that can write in the store could swap a directory
  for a link. The store is 0700 and owned by the worker, so only the worker's own user could; the S3 adapter
  has no such window. A crash between the write and the rename leaves a `.tmp-*` file that get and list
  ignore: the orphan sweep (`storage.orphan_sweep`) must remove it. Real pipeline actions go through
  `appendAudit` with their registry entries, catalog keys and a `writer_actions` migration.
  *(2026-12-14, review of 1.1a:)* "owned by the worker" was assumed, not checked: `open()` accepted an
  existing 0777 root of another uid, whose owner could then replace a stored object. It is checked now (see
  "Review fixes of slice 1.1a"); 1.8 keeps the check when it completes the adapter.
- **1.9 (sandbox and pipeline).**
  - Latency: the 2 s poll dominates. pg-boss 12.41.0 offers a queue option `notify: true` (with the
    instance option `useListenNotify`) that wakes workers on job creation, and `pollingIntervalSeconds`
    down to 0.5 (`dist/types.d.ts`). Whether either is worth it for pipeline queues: to decide with the
    pipeline's real step times.
  - A crash *during* a step: the job stays active until it expires, 900 s by default
    (`expireInSeconds`; `intake.parse` sets none) and 300 s for `scoring.score`. `heartbeatSeconds`
    (at least 10, off by default) would catch it sooner; the same type file says `work()` rejects
    `transactional` on a queue that sets it, so check the interplay with the handlers' transactions first.
  - ~~The process runner isolates the network, the user and the limits, not the file system: the sandbox
    user reads whatever is world-readable on the host.~~ *Corrected on 2026-12-14:* before the review it cut
    IP only (Unix sockets on the host's file system, the host's files, `/proc` and `/tmp` were reachable).
    Since the review it runs in its own mount, IPC and UTS namespaces, chrooted into a root built per job
    (see "Review fixes of slice 1.1a"). It stays for generated fictional fixtures in development and test
    only; `demo` refuses it since the same day. The container runner of 1.9 is the one for real files.
  - ~~One sandbox uid and one spool group serve every job, and the spool root is group-readable~~
    *Corrected on 2026-12-14:* the root was group-**writable** (2770), which let a job plant files in it and
    swap its own job directory for a link. It is 2750 now, and a runner holds its sandbox uid alone (an
    abstract-socket lock). Jobs under one uid still run one at a time.
  - A PID namespace (above) needs a small init that forwards and reports signals; the uid sweep and a
    `/proc` with `hidepid=invisible,subset=pid` replace it for now.
  - *(2026-12-14)* **The Python package cannot load under this runner as it is.** It copies one file,
    `main.py`, to `code/` and runs `python3 -I -S`. Under `-I` a script cannot import a module next to it
    (the review: `import helper` gave `ModuleNotFoundError` under `python3 -I -S` and worked under
    `python3 -S`), and `-S` leaves out site-packages. The package of §E.3 (`contract.py`, `hygiene.py`,
    `tasks/`) and its parsers therefore need the whole `sandbox/tema_sandbox/` directory bound or copied
    into the job root and a fixed bootstrap that puts `/code` (and the venv's site-packages) on `sys.path`
    itself, keeping `-I`. Plan §D.2 says the runner spawns `uv run`; uv and the venv then have to be inside
    the job root too.
  - *(2026-12-14)* **The job root is minimal.** It holds `/usr`, the library directories, `/etc/ld.so.cache`
    and a small `/dev`, and nothing else from `/etc`. LibreOffice, fontconfig and Tesseract need their
    configuration and data files bound read-only (locally) or come from the image (compose).
  - *(2026-12-14)* **chroot is not the boundary for real files.** `chroot(2)` says it "is not intended to be
    used for any kind of security purpose". It holds here because the child has no capability (so no
    `CAP_SYS_CHROOT`), no file descriptor outside the root, and its own mount namespace; a chrooted process
    also may not create a user namespace (`unshare(2)`, `EPERM`). The sandbox container of 1.9, whose
    root the container runtime sets up, is the boundary for uploaded files.
  - *(2026-12-14)* **No seccomp filter.** Nested user namespaces are blocked by the chroot rule above, not by
    a filter. A socket of family `AF_VSOCK` can still be created inside the network namespace (a connect to
    CID 1 timed out; no vsock service was looked for), and `bpf`, `keyctl`, `userfaultfd` and
    `perf_event_open` are not filtered. To verify in 1.9: the sandbox container's seccomp profile denies
    `CLONE_NEWUSER` and `AF_VSOCK`, with a probe test in the `sandbox` job.
  - *(2026-12-14)* **The worker owns the spool.** §E.3 creates the volume with `uid=10001,gid=10001,mode=2770`,
    which lets the sandbox create and rename entries in the root, the defect fixed here for the process
    runner. In compose the root should belong to the worker (`node`), mode 2750 with the spool group, and
    job directories 2770; the `sandbox-smoke` test should try to write in the root and fail.
  - *(2026-12-14)* **A per-job temporary directory and a memory cap.** The process runner mounts a fresh
    `/tmp` and `/dev/shm` per job (each at most `maxFileBytes`, 4096 inodes). The container's
    `tmpfs: /tmp` lives as long as the container while its agent loop runs many jobs, so it needs a per-job
    temporary directory, and a cgroup memory limit that covers tmpfs: `RLIMIT_AS` is per process (up to
    `--nproc` processes), and nothing bounds the number of files in the job directory.
  - *(2026-12-14)* **Reading `artifacts/`.** The runner checks that the job directory is still the one it
    created (device and inode) and opens `result.json` with `O_NOFOLLOW`, which covers the last path
    component only. Reading page images from `artifacts/` needs the same care at every level (open each
    directory with `O_NOFOLLOW`, then the file relative to it).
  - Delete the spike: `src/worker/jobs/spike-skeleton.ts`, `src/worker/spike-skeleton.ts`, the test, the
    `spike:skeleton` script, the `pipelineJobs` mentions that name it, and the test file's name in the CI
    root step (`.github/workflows/ci.yml`, "Sandbox tests as root", and the `--exclude` of the step before
    it). There is no `here-only.json` entry to remove any more (since 2026-12-14).
- **1.11 (speech).** The `SttEngine` port takes a spool file reference (name, size, hash) and no bytes. The
  spike passed a reference to a clip it held in memory, which `FixedSttEngine` never reads. The sandbox
  engine needs the bytes in its job's spool, so the port must say who puts them there (the caller, as the
  task's input files, or the engine) before that engine is written. `FixedSttEngine` reports
  `provisional: true` and is refused in staging and production.

### Not verified

- ~~The walking skeleton on GitHub~~: verified on 2026-12-14, CI run 49222406120 (see "Review fixes of
  slice 1.1a").
- Latency under load or with several workers: every number above is one worker, one record at a time, on
  this container.

## Review fixes of slice 1.1a (2026-12-14)

A code review and a sandbox-isolation review found 24 defects. Each was reproduced before it was changed:
with failing tests (in the two sandbox test files, 15 of 23 failed before the fix) or with a scratch driver
that calls `ProcessSandboxRunner.create` and `run()` with the production command chain. Commits `ffe3edf`
(the runner, spool, contract and fake) and `9060a7d` (the skeleton, CI, adapters and the object store).

### The isolation chain now in use

```
setpriv --pdeathsig=KILL -- unshare --net --mount --ipc --uts --propagation private --
  /bin/sh -c <root script> <root> <code> <job dir> <maxFileBytes> chroot
    prlimit --as --cpu=N:N+1 --fsize --nofile --core=0 --nproc=32 --
      setpriv --reuid U --regid G --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all
              --pdeathsig=KILL -- python3 -I -S /code/main.py /job
```

- The root script runs as root inside the new mount namespace and builds the job's own root on a tmpfs:
  `/usr`, `/bin`, `/sbin` and the library directories bound read-only (or the host's symlinks copied),
  `/etc/ld.so.cache` alone in `/etc`, a `/dev` with `null`, `zero`, `full`, `random` and `urandom`, a fresh
  `/tmp` and `/dev/shm` (tmpfs, `maxFileBytes` each, 4096 inodes, `noexec`), a `/proc` mounted with
  `hidepid=invisible,subset=pid`, `/code` read-only and the job directory at `/job` (`noexec`). It then
  makes the root read-only, clears `PWD` and `OLDPWD`, and `exec`s `chroot`.
- `create()`, in order: refuses uid or gid 0 and any uid or gid that `/etc/passwd` or `/etc/group` uses;
  finds `prlimit`, `unshare`, `setpriv`, `chroot`, `sh` and a Python under `/usr`; takes the uid's lock (a
  listening abstract Unix socket `tema-sandbox-uid-<uid>` in the worker's network namespace, released when
  the process dies); sweeps the uid; prepares `base` (root:spool group, 0710), `root/` 0700, `code/` 0755
  with `main.py` 0444, and the spool root; runs the self-check.
- **Self-check.** A short Python program through the same chain reads the host's Unix socket paths from
  `/proc/net/unix` (written to its job directory) and tries each, tries a TCP connect, calls
  `unshare(CLONE_NEWUSER)` and looks for the spool root's host path. The runner refuses to start unless it
  reports the sandbox uid and gid, no groups, 0 sockets reached, `ENETUNREACH`, `EPERM` and no host path.
  Here it passed in 76 ms (4 sockets). With the PostgreSQL socket directory bound into the job root, or
  without `--net`, `create()` failed with `SandboxUnavailableError` ("the sandbox self-check failed:
  unixReached=1", and `inet="ECONNREFUSED"` for the second).
- **Sweep.** `setpriv --reuid U --regid G --clear-groups --no-new-privs --inh-caps=-all --bounding-set=-all --
  /bin/sh -c 'kill -9 -1'`, repeated until `/proc` shows no live process of U. A signal sent as U reaches
  only U's processes, so no PID chosen by root can hit a reused PID. dash, the `sh` here, reads
  `kill -s KILL -1` as an illegal option; `kill -9 -1` works.

### The defects, as the review numbered them

| # | Severity | Reproduced before the fix | Fix | After |
|---|---|---|---|---|
| 1 | high | CI run 49215920099: the skeleton's 8 tests skipped, only for ffmpeg, which made a WAV nobody reads | The clip is built in Node (44-byte RIFF header, 16 kHz mono 16-bit, 2 s of 440 Hz); the describe block needs only root and `unshare`; the here-only entry and its `requires.test.ts` case removed | CI run 49222406120: 10 of 10, 0 skipped |
| 2, 11 | medium, high | Inside the chain the sandbox user connected to `/var/run/postgresql/.s.PGSQL.5433` and logged in as `postgres` (trust); it read `.env.local` (0644, 7 database URLs with passwords); the probes tested TCP and DNS only | Mount, IPC and UTS namespaces and the chroot above; the self-check; probes for a 0777 socket the test opens and for every socket in `/proc/net/unix`; `ENETUNREACH` asserted exactly; `process` refused in `demo`; `.env.local` created 0600 (`install -m 600`, in the instructions and here) | Socket and file: `ENOENT`; `.env.local`, `.env.compose.local` and root's `.pgpass`: `ENOENT`; the tests pass |
| 3 | medium | A runner's node process killed with SIGKILL: the sandbox job, reparented to PID 1, still ran 3 s later | `--pdeathsig=KILL` on both `setpriv` calls (the second because a change of effective uid clears it); a sweep in `create()` | Test "leaves nothing running when the worker dies mid-job, and a new runner sweeps what an earlier one left" |
| 4 | low | Measured: step 1's pg-boss job completes 1.85 to 3.55 ms before the step-2 row is dispatched, so the kill could land in between | Phase 1 also waits until the step-1 job (joined on the outbox `singleton_key`) is `completed`; `reportProblems` checks the pg-boss states | The report says "step 1 was completed in pg-boss at the kill"; 0 not completed, 0 retried |
| 5, 12 | low, medium | The sandbox planted a file in the spool root (kept after the job) and swapped its job directory for a link: the worker read a root-only file as `result.json`, and the real directory stayed | Spool root 2750 (job directories 2770); the job directory's device and inode recorded and checked before the result is read (a mismatch is `contract_violation`); every other entry of the root removed after a job | Plant and swap: `EROFS`; spool empty after the job; test "notices a job directory that was replaced while the job ran" |
| 6 | low | `FakeSandboxRunner` accepted `files: []` and other bytes | One check shared by both runners (`src/platform/sandbox/files.ts`: count, names, size, SHA-256, reserved names) | Fake test "refuses the files the real runner would refuse" |
| 7 | low | Uid 10021 shared by the test and the script; root killed by PID | The per-uid lock and the sweep as the user; the skeleton test uses its own uids (10022, 10023) | Test "gives a sandbox user to one runner at a time and refuses a user that has an account" |
| 8 | low | `import helper` next to `main.py`: `ModuleNotFoundError` under `-I -S` | Not fixed here: it belongs to the package of 1.9 | Note for 1.9 (above) |
| 9 | low | No test of the three audit writes with `audit-same-tx`; a deep import of `@/modules/audit/guard` | `expectAuditSameTx` over `enqueueSpikeRecord`, `runSpikeExtract` and `runSpikeUnscore`; `assertNoPersonalData` exported from the module index | The new test passes; no importer of `guard` outside the module |
| 10 | low | With an unreachable admin URL: exit 2 and the work directory left behind (0 → 1) | `WorkerChild` records its exit and signals no exited child; database set-up inside the `try`; the directory removed in `finally`; the database dropped only if created | Exit 2, no directory left (1 → 1) |
| 13 | medium | A 3000-level tree (path 6065 characters): `fs.rm` threw `ENAMETOOLONG`, `run()` threw, and `create()` failed on a tree left in the root | `rm -rf --one-file-system --` (coreutils walks with file descriptors); a failure to remove is logged and does not replace the result | Test "removes a job directory deeper than PATH_MAX, and a deep tree left in the spool does not block start-up" |
| 14 | medium | `unshare(CLONE_NEWUSER)` worked and gave CapEff and CapBnd `000001ffffffffff` | The chroot: since Linux 3.9 `unshare(2)` returns `EPERM` for `CLONE_NEWUSER` when the caller is in a chroot environment | `userns: EPERM`, checked by the self-check and a test; seccomp left for 1.9 (note above) |
| 15 | medium | A file in `/tmp`, `/dev/shm` and `/var/tmp` written by job A was read by job B | Fresh tmpfs `/tmp` and `/dev/shm` per job, size-limited; there is no `/var/tmp`; `TMPDIR=/tmp` | Job B: `ENOENT` for all three; per-job temporary directory and memory cap noted for 1.9 |
| 16 | low | 97 host processes and their command lines visible; SysV IPC visible | `/proc` with `hidepid=invisible,subset=pid`; `unshare --ipc` | 1 visible process (its own), `/proc/sysvipc`: `ENOENT`; `kill` and `ptrace` of the parent: `EPERM` |
| 17 | low | A result with NUL, with a lone surrogate, and with 500,000 flags was `ok` | One content-text schema (`isWellFormed()` and no NUL) for chunk and segment text; flags at most 32 per array | All three: `contract_violation`; `tests/sandbox-contract.test.ts` |
| 18 | low | Code review only (reproducing could kill host processes) | The sweep as the user (no PID race); a uid or gid with an account is refused | Covered by the test of defect 7 |
| 19 | low | An input named `request.json` made `run()` throw a raw `EEXIST`; `result.json` was written by the worker before the job | Reserved names (`request.json`, `result.json`, `result.json.tmp`, `artifacts`, any `*.tmp`) refused with `SandboxRequestError`; other spool I/O errors wrapped in `SandboxUnavailableError` | All four: `SandboxRequestError` |
| 20 | low | `open()` accepted an existing 0777 root of uid 10031, whose owner then replaced a stored object | Every directory, object and opened file must belong to the worker's effective uid with no group or other bits; an owned root is set to 0700 | "the object store root belongs to another user"; three new tests |
| 21 | low | `socket(AF_VSOCK)` created inside the network namespace; connect to CID 1 timed out | Not fixed here (no seccomp without a new package or a hand-written filter) | Still created; note for 1.9 (above) |
| 22 | low | Research 12 said "isolates the network" and "group-readable"; `demo` accepted `process` | `devTestOnly: ['process']` for the sandbox adapter (problem `dev_test_adapter_refused`); this note corrected | `demo`: "SANDBOX_ADAPTER=process is allowed only in development, test" |
| 23 | low | `sudo -E` passed the job's whole environment, `AUTH_SECRET` included, to the root step | `sudo --preserve-env=<the 7 database URLs>,TEMA_DEPLOYMENT,TEMA_CI,TEMA_CI_JOB env "PATH=$PATH" …`; recorded under SC-F13 | CI run 49222406120: the step passed; locally `env -i` with only that list gave 33 of 33 |
| 24 | low, pre-existing | As `tema_worker`, `audit.append` accepted a dashed phone number and a lower-case name as short codes | Not fixed here: it needs a migration (none allowed in this slice) | Still accepted; recorded under DL-F05 for the security fix round |

### Checked here (build container, as root, kernel 6.18.44, util-linux 2.39.3, Python 3.13.18, PostgreSQL 18.7)

- `tests/sandbox-spool-permissions.test.ts` (19 tests) and `tests/sandbox-contract.test.ts` (4): 23 of 23,
  twice; no process of a sandbox uid and no `/tmp/tema-sandbox-*` left afterwards.
- `tests/spike-walking-skeleton.test.ts`: 10 of 10; the Unix socket probe reached 0 of 4 host sockets.
  The same three files with a clean environment (`env -i` plus the CI's `--preserve-env` list,
  `TEMA_CI=1`, `TEMA_CI_JOB=check`, `.env.local` moved aside): 33 of 33.
- The tone clip: Python's `wave` module reads 1 channel, 16 bit, 16000 Hz, 2.0 s; `ffprobe` 6.1.1 reads
  `pcm_s16le`, 16000 Hz, 1 channel, duration 2.000000. SHA-256 `6550e2ff…f4fcc`.
- `pnpm spike:skeleton --runs 10`: "walking skeleton: OK"; pg-boss 0 not completed, 0 retried; the
  verifier "ok, 33 entries on 1 chain(s)"; spool 0; no directory or database left.
- Dispatch latency after the fixes (outbox `created_at` to handler start):

  | Run | Step 1 (min / median / max) | Step 2 | Dispatcher | pg-boss job → handler |
  |---|---|---|---|---|
  | `pnpm spike:skeleton --runs 10` | 1950.4 / 1969.3 / 1987.5 ms | 1889.4 / 1902.4 / 1913.8 ms | median 5 ms, max 8 ms | median 1928 ms, max 1984 ms |
  | the test, 5 records | 1953 / 1976.3 / 1982.8 ms | 1886.2 / 1901.7 / 1906.6 ms | median 5.5 ms | median 1923 ms |
  | the test on GitHub (run 49222406120) | 1951 / 1967.4 / 1984.5 ms | 1911.4 / 1934.7 / 1941.4 ms | median 4.5 ms | median 1942.5 ms |

  Still the 2 s pg-boss poll; the isolation added no visible time.
- Green gate: `pnpm lint` (416 files), `pnpm typecheck`, `pnpm i18n:lint` clean; `pnpm test` 71 files,
  1538 passed, 3 skipped (the declared Chromium and private-pack cases); `pnpm build` passed;
  `pnpm e2e:prepare` and `pnpm e2e`: 16 passed, 1 skipped (the co-brand logo case, which skips as root,
  as before).
- Still reproduced, left open: the `AF_VSOCK` socket (defect 21) and the worker-value rule (defect 24).

### On GitHub

CI run **49222406120** (commit `9060a7d`), **green, all four jobs**:
- `check`: the main suite 69 files, 1508 passed, 4 skipped, all declared here-only (Chromium, proved by
  `e2e`; the private co-brand pack). The root step printed util-linux 2.39.3 (`unshare`, `setpriv`),
  Python 3.12.3 and Sudo 1.9.15p5, and ran 29 tests with 0 skipped: `sandbox-spool-permissions` 19 (9.3 s;
  CPU limit 1185 ms, timeout 1526 ms, `setsid` escapee 2093 ms, worker death 402 ms, deep tree 309 ms) and
  the skeleton 10 (24.2 s). Network probe `{"connect":"ENETUNREACH","dns":"gaierror","dns_code":-3,
  "interfaces":["lo"]}`; Unix socket probe "0 of 53 host sockets reached". Every `create()` there ran the
  self-check, so it passed on the runner too. The no-skip step: 1512 tests, 4 skipped; 29, 0 skipped.
- `e2e`: Playwright 17 passed, 0 skipped; the architecture page 27 passed, 1 skipped (private pack).
- `compose-smoke`: `RESULT: VERIFIED`, 6 chains, 110 entries.

### Sources (read 2026-12-14)

- [unshare(2)](https://man7.org/linux/man-pages/man2/unshare.2.html): `EPERM` (since Linux 3.9) when
  `CLONE_NEWUSER` is requested and the caller is in a chroot environment, that is, its root directory does
  not match the root of its mount namespace.
- [PR_SET_PDEATHSIG(2const)](https://man7.org/linux/man-pages/man2/PR_SET_PDEATHSIG.2const.html): cleared
  for the child of a fork, and on a change of the effective or file-system user or group ID; preserved
  across `execve` except for set-user-ID, set-group-ID or capability binaries. Hence the second
  `--pdeathsig` after the user change, and the sweep for processes that fork.
- [kill(2)](https://man7.org/linux/man-pages/man2/kill.2.html): pid -1 signals every process the caller
  may signal, except init.
- [network_namespaces(7)](https://man7.org/linux/man-pages/man7/network_namespaces.7.html): network
  namespaces isolate the abstract Unix socket namespace; sockets bound to a path are reached through the
  file system, which is why the mount namespace and the chroot were needed.
- [chroot(2)](https://man7.org/linux/man-pages/man2/chroot.2.html): "not intended to be used for any kind
  of security purpose"; only a process with `CAP_SYS_CHROOT` may call it.
- [proc(5)](https://man7.org/linux/man-pages/man5/proc.5.html) and the kernel's
  [proc documentation](https://docs.kernel.org/filesystems/proc.html): `hidepid=invisible` (or 2) makes
  other users' `/proc/<pid>` invisible; `subset=pid` (since Linux 5.8) hides the top-level files not
  related to tasks and cannot be changed on an existing instance, so each job mounts its own.
- [sudo(8)](https://www.sudo.ws/docs/man/sudo.man/): `--preserve-env=list` adds the listed variables to
  those preserved.

### Not verified

- A seccomp filter, and whether the sandbox container's profile denies `CLONE_NEWUSER` and `AF_VSOCK`
  (slice 1.9).
- Whether any vsock service listens on this host or on the runner: not looked for.
- The skeleton's redelivery test reaches only the early return for a record already `unscored`; the
  locked-state branch and `ON CONFLICT DO NOTHING` are not exercised (a remark of the review, not one of
  its defects). The spike is deleted in 1.9.

## Slice 1.3, part A1 — database and pipeline core (2026-12-14)

The plan marks no external fact of part A1 *to verify* (the manifest question of slice 1.3 belongs to part B).
The migrations of the slice depend on the PostgreSQL behaviours below; each was seen here and read at the
official documentation on the date above.

### Checked here (build container, PostgreSQL 18.7, Node.js 26, vitest 5.1.2)

| Fact | How it was checked | Result |
|---|---|---|
| A function called in a CHECK constraint needs `EXECUTE` for the role that inserts | `tema.is_locator`, `tema.is_card_fields` and `tema.is_field_sources` created with `REVOKE ALL … FROM PUBLIC` and no grant, then a segment insert as `tema_app` | Refused: "permission denied for function". Fixed by `GRANT EXECUTE … TO tema_app, tema_worker` in `20261214160000_intake.sql`; `tests/worker-policies.test.ts` lists the grant for the worker |
| A trigger function is not checked for `EXECUTE` when the trigger fires, only when the trigger is created | Every trigger function of the slice has `REVOKE ALL … FROM PUBLIC` and no grant; inserts as `tema_app` and `tema_worker` fire them | The triggers fire (every DB test of the slice). The documentation names the privilege for creating the trigger only (below) |
| BEFORE row triggers on one event fire in name order | `submissions_consent_guard` and `submissions_insert` on `tema.submissions`; another person inserts a submission naming the author's consent | `TS003` (the consent guard) comes before `TS001` (the insert trigger); with the consent guard disabled, `TS001` (`tests/intake-db.test.ts`) |
| Row-level security `WITH CHECK` is enforced after BEFORE triggers | The worker inserts a `route` transition, which its policy does not allow and `stage_transitions_guard` refuses | `TT011` from the guard, not 42501 from the policy (`tests/topics-db.test.ts`) |
| `WITH CHECK` is enforced before CHECK constraints | The application inserts a non-original `human` text into `tema.content_texts`, which both the policy and CHECK `content_texts_originals_only` refuse | 42501 from the policy; the owner's insert of the same row (no policy applies to the owner) gets 23514 from the CHECK (`tests/content-texts-db.test.ts`) |
| A stored generated column cannot be written and is computed on insert and update | `tema.stages.system` generated from the code; an update of `system` as the owner | Refused with 428C9 ("can only be updated to DEFAULT"); the nine system stages of the test fixture read `system = true` when created, a stage of the holding's own reads false (`tests/topics-db.test.ts`), and the dictionary history trigger (whole-row comparison) needed no change (`tests/config-dictionaries.test.ts`) |
| A deferred constraint trigger runs at commit and its error aborts the commit | `topics_revision_has_transition` and `submissions_confirmed_has_topic`; a worker update of a topic without a transition, a confirmation without a topic | `TT008` and `TT017` at commit; nothing is kept (`tests/topics-db.test.ts`, `tests/intake-db.test.ts`) |
| The per-year counter row lock and the transaction give gapless committed numbers | 24 concurrent confirmations on a pool of 24 connections, every fourth rolled back after taking its number | 18 committed, numbers contiguous; the rolled-back submissions are still drafts (`tests/topic-id.test.ts`) |
| `AT TIME ZONE` with a tz database name gives the local calendar year at the turn of the year | Registration at local midnight computed with `make_timestamp(…) AT TIME ZONE`, for `Asia/Almaty` and then, through a new settings version, `America/Los_Angeles` | The year changes exactly at local midnight in each zone; `2027-01-01T03:00Z` is year 2026 under the second zone (`tests/topic-id.test.ts`) |
| `session_user` inside a `SECURITY DEFINER` function is the login role, `current_user` is the owner | `stage_transitions_guard` tells the worker by `session_user = 'tema_worker'` | The worker's `assess` passes and its `route` gets `TT011`; the same rule is in `audit.append_entry` since slice 1.1 |

### Sources (read 2026-12-14)

- [CREATE TRIGGER](https://www.postgresql.org/docs/18/sql-createtrigger.html): "If multiple triggers of the
  same kind are defined for the same event, they will be fired in alphabetical order by name." "The user must
  also have EXECUTE privilege on the trigger function" (creating the trigger). Constraint triggers "must be
  AFTER ROW triggers on plain tables" and "can be fired either at the end of the statement causing the
  triggering event, or at the end of the containing transaction; in the latter case they are said to be
  deferred."
- [Overview of Trigger Behavior](https://www.postgresql.org/docs/18/trigger-definition.html): "If more than
  one trigger is defined for the same event on the same relation, the triggers will be fired in alphabetical
  order by trigger name."
- [CREATE POLICY](https://www.postgresql.org/docs/18/sql-createpolicy.html): "For INSERT, UPDATE, and MERGE
  statements, WITH CHECK expressions are enforced after BEFORE triggers are fired, and before any actual data
  modifications are made." "WITH CHECK expressions are enforced before any other constraints."
- [Row Security Policies](https://www.postgresql.org/docs/18/ddl-rowsecurity.html): a policy expression "will
  be evaluated for each row prior to any conditions or functions coming from the user's query."
- [ALTER TABLE](https://www.postgresql.org/docs/18/sql-altertable.html): "triggers configured as ENABLE
  ALWAYS will fire regardless of the current replication role."
- [Generated Columns](https://www.postgresql.org/docs/18/ddl-generated-columns.html): "A stored generated
  column is computed when it is written (inserted or updated)"; "A generated column cannot be written to
  directly."
- [CREATE INDEX](https://www.postgresql.org/docs/18/sql-createindex.html): a concurrent build that fails
  leaves "an 'invalid' index" behind, to be dropped by hand. This is why `20261214190000_audit_topic_indexes`
  builds its two indexes inside the migration's transaction while `audit.entries` holds demo and test rows
  only (dated note in the plan, slice 1.3).

### Not verified

- How long the two audit indexes take to build on a log of pilot size: no such log exists. The first
  migration that indexes `audit.entries` after real traffic uses `CONCURRENTLY`.
- The clarifying-question limit under many concurrent requests beyond the test's handful: the row lock
  serialises them by construction; no load test was run.

## Slice 1.3, part A2 — intake domain (2026-12-14)

Part A2 adds the intake module, the rule prefill, the language proposal, the read-lane loaders and the
display-text scan. No model is called and no external service is reached at run time. One external fact
is used by code: the number of minor digits of a currency, which turns "15 млн тенге" into minor units.

### Checked here (build container, Node.js v26.15.0, ICU 78.3, Unicode 17.0, CLDR 48.0, PostgreSQL 18.7)

| Fact | How it was checked | Result |
|---|---|---|
| The runtime's currency data gives the ISO 4217 minor digits of the four currencies the prefill reads | `new Intl.NumberFormat('en', {style: 'currency', currency}).resolvedOptions().maximumFractionDigits` for KZT, USD, EUR, RUB (and JPY, KWD as controls) | KZT 2, USD 2, EUR 2, RUB 2 (JPY 0, KWD 3), the same as ISO 4217 list one below. `prefill/amounts.ts` reads the digits from `Intl`, so the code holds no currency table; `tests/intake-prefill.test.ts` pins the four values, so a runtime whose data differs fails the test |
| The ISO 4217 list one says the same | The XML of list one (published 2026-09-17) downloaded from the maintenance agency's site; `CcyMnrUnts` read for each currency | KZT 2 (KAZAKHSTAN), USD 2, EUR 2, RUB 2 |
| The clarifying-question limit of the database and the intake module agree | `tests/clarifying-limit.test.ts`: the holding's v2 limit 1, a company's stored v1 row with limit 2, a v1 row without the key (0) | The module asks no more questions than the trigger accepts in each case; the v1 row without the key asks none |
| Typed text never reaches a log line, an audit body, a read event, the job outbox, a job payload or an error | `tests/content-canary.test.ts`: a random canary in the text, an answer and a title edit, through every intake step, the scoring job, the four loaders and five refusals, with the application logger's own options and stdout/stderr captured | The canary is in `content_segments` and `content_texts` (positive control) and nowhere else |

### Sources (read 2026-12-14)

- ISO 4217 maintenance agency, list one (current currency and funds code list):
  https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml
  — "Pblshd" 2026-09-17; `CcyMnrUnts` 2 for KZT, USD, EUR and RUB.

### To verify (2026-12-14)

- **Kazakh vocabulary of the prefill and the detector** (`prefill/amounts.ts`, `prefill/dates.ts`,
  `content/detect-vocabulary.json`): scale words (мың, миллион, миллиард), currency words (теңге), month
  names (қаңтар … желтоқсан), quarter and half-year words (тоқсан, жартыжылдық) and the function words were
  written by the team, not taken from a reviewed source. A native reviewer checks them before the pilot.
  Known ambiguities: "қазан" is also a common noun and a city, "тоқсан" also means "ninety"; both need a
  year next to them to count as a date, which limits false dates but does not rule them out.
- **Detection accuracy on real short texts.** The tests use fictional samples. Kazakh against Kyrgyz,
  Russian text full of Kazakh names, and one-line texts are not measured; the result stays a proposal the
  author confirms (`i18n-workflow` skill).
- **The list of invisible characters removed from typed text** (`intake/segments.ts`) was written from
  memory of the Unicode categories (C0 and C1 controls, zero-width and bidirectional marks, tag
  characters, variation selectors). It was not compared with the Unicode `Default_Ignorable_Code_Point`
  property and the bidirectional control list of Unicode 17.0 at the source.
- **Unicode normalisation of typed text.** The text is stored in NFC. Whether browsers and the messenger
  send Kazakh letters precomposed is not checked; NFC makes the stored form the same either way.

### Not verified

- The prefill on real proposals: no cleared real text exists. The phrases of `tests/intake-prefill.test.ts`
  (76 test cases in three languages, with negatives) are fictional.

## Slice 1.3, part B — screens, seed and end-to-end tests (2026-12-14)

Part B adds the author's screens, the cabinet, the read-only routing queue, the refusal of a rights request,
the web app manifest per locale, the seed topics and the end-to-end tests. No model is called. The plan marks
one external fact of part B *to verify*: whether Next.js's metadata-file convention for the manifest can vary
by locale.

### Checked at the source (read 2026-12-14)

- Next.js, "manifest.json" file convention:
  https://nextjs.org/docs/app/api-reference/file-conventions/metadata/manifest (the site shows "Latest
  v16.5.1"; the page says "Last updated March 3, 2026"). The copy bundled with the installed `next` 16.5.0
  (`node_modules/next/dist/docs/app/api-reference/file-conventions/metadata/manifest.md`) has the same text.
  The file goes "in the **root** of `app` directory", and "`manifest.js` is a special Route Handlers that is
  cached by default unless it uses a Request-time API or dynamic config option."
- Next.js, `generateMetadata`, field `manifest` (bundled `functions/generate-metadata.md`, same release):
  "`manifest` links to a web app manifest. It accepts a URL string or a `URL` instance."

**Result.** The convention gives one manifest route at the root of `app`. Our reading: it can differ by
locale only by reading the request (a cookie or a header), which makes it uncached and gives one URL a
different body per reader. The slice keeps the planned route handler: `/manifest/<locale>`
(`src/app/manifest/[locale]/route.ts`) serves the manifest built from that locale's catalog, one URL per
locale, and the root layout links the request's one through `generateMetadata`'s `manifest` field. The
question is closed; no code depends on the metadata-file convention.

### Checked here (build container, Node.js v26.15.0, Playwright 1.65.2, Chromium from /opt/pw-browsers, PostgreSQL 18.7)

| Fact | How it was checked | Result |
|---|---|---|
| A Playwright web server can be declared without an address and be ready on a log line | Read `lib/runner/index.js` of `playwright` 1.65.2: `webServerPluginsForConfig` sets a URL only when `port` or `url` is given, and the plugin matches `wait.stdout` (a RegExp) against the collected output; the plugins' setup tasks run one after another, in the order of `webServer` | The worker is the third server, ready on `"msg":"worker started"`, stopped with SIGTERM. It starts after the app server's command has recreated and seeded `tema_e2e` |
| Project `grep` and `grepInvert` match the file name and the tags as well as the title | `playwright test --list` with a placeholder spec, before the real specs were written | Project `app` runs every spec but `rtl-smoke` and the tests tagged `@pseudo-locale`; project `pseudo-locales` runs `rtl-smoke` and the tagged test of `submit-text` |
| The worker scores a topic registered during a test | `e2e/submit-text.spec.ts` and `e2e/stage1-demo.spec.ts` wait for the topic page to read stage "Scored" with assessment `not_ai_assessed` and reason `settings_off`, and the log to hold `topic.registered` (author) then `topic.assessed` (system) | Both pass; see "End-to-end run" below |
| The seed's four texts give the planned card values through the rule prefill | A scratch probe ran `prefill` and `detectLanguage` over the four texts and the demo text of the plan | Amount, currency, date, company and language as `tests/seed.test.ts` pins them; the demo text gives 15 000 000 KZT (1 500 000 000 minor units), 2027-03-31, the mining company, Russian |

### End-to-end run (here, 2026-12-14)

`pnpm e2e:prepare`, then `pnpm e2e` (production build, development server and worker): 25 passed, 1 skipped,
1.7 minutes. The skipped test is `e2e/cobrand.spec.ts` "a logo the server may not read…": it skips itself when
the process can read any file, as root can here; CI runs it as an ordinary user. The new tests:
`e2e/submit-text.spec.ts` (the demo path at 360 px, the C3 refusal, and the `en-XA` path in the `pseudo-locales`
project), `e2e/stage1-demo.spec.ts`, and the refusal test of `e2e/consent-v3.spec.ts`. The first run failed one
existing check: `consent-v3` expected no visible field on `/submit`, which now holds the level choice; the
check now allows the level radios and still refuses a tick.

### Not verified

- Phones and browsers other than Chromium at a 360 px viewport: the tests emulate the width in Chromium only.
- The `en-XA` check (`untranslatedWords` in `e2e/support/intake.ts`) flags plain ASCII words outside user
  content; a catalog message that is wrong but non-ASCII (for example a name in the wrong language) passes it.
  `tests/web-intake.test.ts` pins the language names because such a mistake was found by reading, not by a test.
- Installing the form as an app: no service worker was built (slice 1.15 note), and no browser's install
  prompt was tried.

## Slice 1.3 — review fixes (2026-12-14)

The review of slice 1.3 found 19 defects (the plan lists the changes under "Review of slice 1.3"). Each was
reproduced before it was fixed: a failing test, or a probe whose output showed it. Four forward-only
migrations (`20261214200000` to `20261214230000`) and changes in the intake, content, audit, worker and screen
code. No model is called.

### Checked at the source (read 2026-12-14)

- RFC 5646 (BCP 47), section 2.2.4, rule 3: https://www.rfc-editor.org/rfc/rfc5646.html — "The region
  subtags 'AA', 'QM'-'QZ', 'XA'-'XZ', and 'ZZ' are reserved for private use in language tags." The pseudo-locales
  `en-XA` and `ar-XB` use such a region; `isStorableLocale` (`src/modules/content/locale.ts`) refuses exactly
  these regions for stored text.
- PostgreSQL 18, CREATE DATABASE, Notes: https://www.postgresql.org/docs/18/sql-createdatabase.html — "The
  encoding and locale settings must match those of the template database, except when `template0` is used as
  template." `createDatabase` therefore names `template0` with `ENCODING 'UTF8'`, and refuses a template that is
  not UTF-8 itself.
- PostgreSQL 18, Character Set Support: https://www.postgresql.org/docs/18/multibyte.html — with `SQL_ASCII`,
  "byte values 128–255 are taken as uninterpreted characters", and "if you are working with any non-ASCII data,
  it is unwise to use the `SQL_ASCII` setting because PostgreSQL will be unable to help you by converting or
  validating non-ASCII characters."
- PostgreSQL 18, System Columns: https://www.postgresql.org/docs/18/ddl-system-columns.html — `xmin` is "The
  identity (transaction ID) of the inserting transaction for this row version." Card versions are insert-only,
  so `TX007` compares a version's `xmin` with `pg_current_xact_id()` to tell the registering transaction.

### Checked here (build container, PostgreSQL 18.7 cluster with default encoding SQL_ASCII, Node.js v26.15.0)

| Fact | How it was checked | Result |
|---|---|---|
| A database created from `template1` on this cluster is SQL_ASCII and counts bytes | `create database` without options, then `length('Қазақстан')` | `SQL_ASCII`; `length` 18 for 9 letters (18 bytes). In the UTF-8 development database after `pnpm db:reset`: 9 |
| The migration refuses a database that is not UTF-8 | `dbmate up` on that SQL_ASCII database | Stops at `20261214200000` with `TE001`; the scratch database was dropped |
| `pnpm db:reset` creates UTF-8 on this cluster | `pnpm db:reset`, then `pg_database.encoding` | `UTF8`; every migration to `20261214230000`; 6 chains, 170 entries verified |
| The audit migration `20261214190000` keeps the log verifiable | A scratch build at the migrations before it, a witnessed checkpoint (`pnpm audit:checkpoint`), then `pnpm db:migrate` and `pnpm audit:verify --witness-dir` | VERIFIED: 6 chains, 125 entries, 1 checkpoint, 1 witness file (ADR 0007 amendment of slice 1.3) |
| The office offers only refusal reasons that `TD004` accepts | `companyChain` cases in `tests/web-intake.test.ts`: the company and every parent up to the holding but no sibling; a missing parent; a loop | file: 20 of 20 passed |
| Each defect's reproduction now passes | The failing tests written first (for example a reply stored under `en-XA`, a consent withdrawn between steps, a second answer to a question, a past date in the prefill) | `pnpm test`: 92 files, 2338 passed, 3 skipped |

### End-to-end run (here, 2026-12-14)

`pnpm e2e` (production build, development server and worker): 26 passed, 1 skipped (the logo-permission test
skips itself as root), 1.8 minutes. New: the segment viewer step of `e2e/submit-text.spec.ts` (the Sources
disclosure opens, the first typed source carries `lang="ru"`, and one read event with subject type
`submission` and scope `segments:own` is added) and the withdrawal case (a confirmation from a tab opened before
the consent was withdrawn in Cabinet → Privacy is refused, the URL stays and no topic exists). The first run of
the withdrawal case failed because it reused the access code the consent spec spends; it now joins with a third
code of its own.

CI on GitHub (2026-12-14): run 49314569912 on commit `e02c2c1`, all four jobs green. Unit and database tests: 90
files, 2,310 passed, 4 skipped; the sandbox job: 2 files, 29 passed; end-to-end: 27 passed, none skipped (CI runs
as an ordinary user, so the logo-permission test runs there).

### Not verified

- Whether Next.js hands `params` to `generateMetadata` percent-decoded. `topicIdFromParam` decodes once inside a
  `try` and then matches the topic ID pattern, so the title shows a valid ID or the catalog's "Card" either
  way; neither case was observed in a running server.
- The Kazakh case endings added to the prefill (теңгеге, долларға, миллиардқа …) were written by the team, like the
  vocabulary of part A2 ("To verify" above); a native reviewer checks them before the pilot.
- The display-text scan's single-word rule was tuned on this repository: a capitalised English code word that is
  not an identifier (for example a word with a hyphen) is flagged and needs an exception with a reason.

## Research track (2026-12-14)

The four spikes of the research track are recorded in `13-stage-1-research-track.md` (commit `3ef0711` "Add
research 13: Stage 1 speech and document spikes", which adds that file only, 777 lines; checked with
`git show --stat 3ef0711`). Their answers, applied as dated notes in the plan:

1. **Speech source:** FLEURS works at run time (`google/fleurs` revision `70bb2e84…`, CC BY 4.0; keep transcripts out of tracked files, parse its float WAV headers); offline text-to-speech (Piper, espeak-ng, GPL-3.0-or-later) is usable for Russian, not for Kazakh quality (37.8–54.1% WER, smoke tests only).
2. **Speech bench:** faster-whisper turbo int8 gave RTF 0.46, 2,024 MiB peak, WER kk/ru/en 13.6/4.1/6.4% (indicative); small misidentifies Kazakh as Azerbaijani.
3. **Docling:** lite by default (no headings or tables); torch found 9/9 headings and 3/3 tables at about 1.2 GB more; keep lite unless tables are needed.
4. **Scanned pages:** Tesseract `kaz+rus+eng` 0.7–1.3 s per page (fast data, 300 dpi), CER at most 0.6%; `tessdata_best` keeps more Kazakh letters; draft `documents.ocrMinCharsPerPage` = 50 (draft — to be approved; plan default 1).

The draft rule-6 record for the FLEURS clips is in research 13 §7, not yet in `docs/DEPENDENCIES.md`; slice 1.11
copies it there after re-checking the source.

## Slice 1.4, part A1 — database (2026-12-14)

The plan marks no external fact of slice 1.4 *to verify*. The three migrations of part A1
(`20261214231000_routing`, `20261214231100_decisions`, `20261214231200_topic_extract`) depend on the PostgreSQL
behaviours below; each was seen here and, where the documentation states it, read there on the date above.

### Checked here (build container, PostgreSQL 18.7, Node.js v26.15.0, vitest 5.1.2)

| Fact | How it was checked | Result |
|---|---|---|
| A policy can pass its whole row to a function | `topics_app_read` is `USING (tema.topic_visible_to_actor(topics))`, a `SECURITY DEFINER` function taking `tema.topics` | Works: what `tema_app` reads equals `can(topic.read)` for every person and topic of `tests/access-rls-parity.test.ts`; curators see nothing unrouted (`tests/routing-db.test.ts`) |
| A child policy's `EXISTS (SELECT 1 FROM tema.topics …)` is filtered by the topic policy of the querying role | Card versions, segments, transitions, proposals, routing events, declarations and decisions read as `tema_app` by each person of the parity world | Each child table widens and narrows with the topic; the author reads only author and system transitions, and no proposal, routing event, declaration or decision (`tests/access-rls-parity.test.ts`, `tests/author-decisions-fn.test.ts`) |
| The dictionary revision trigger needs no change for a new column | `dictionary_revisions_match_row` compares `to_jsonb` of the whole row; a revision of a business line written without `keywords_i18n` | Refused with 23514; a revision with the keywords is accepted and carries them (`tests/routing-db.test.ts`) |
| A BEFORE row trigger's error comes before a CHECK constraint's | A rejection without a reason, which both `tema.decisions_guard` (`TK006`) and CHECK `decisions_reject_explained` refuse | `TK006`; a rejection with a valid reason and no comment gets 23514 from the CHECK (`tests/decisions-guard.test.ts`) |
| A deferred constraint trigger's error at commit rolls everything back | `content_texts_owner_named` (`TX011`), `topic_card_versions_resubmitted` (`TT024`), `topics_revision_has_transition` (`TT026`) | Each fails at commit and nothing is kept: a note no declaration names (`tests/decisions-guard.test.ts`, `tests/content-texts-db.test.ts`), a second card version without its resubmission, a system transition that clears an open escalation (`tests/topic-moves-db.test.ts`) |
| A row written inside a savepoint does not carry the top-level transaction ID in `xmin` | `BEGIN; INSERT …; SAVEPOINT s; INSERT …; SELECT xmin = pg_current_xact_id()::xid` | The first row `true`, the second `false`. So the "written in this transaction" checks of `TX007`, `TT024` and `TT028` refuse rows written in a savepoint; the domain must not wrap these writes in nested transactions (Kysely's `transaction()` inside a transaction, or a savepoint) |
| A function that writes a read event and then returns rows loses both when the insert fails | `tema.conflict_parties` and `audit.topic_extract` with a test trigger that raises on `audit.read_events` | The call raises; no event and no rows (`tests/conflict-parties-db.test.ts`, `tests/topic-extract.test.ts`) |
| The new migrations keep the witnessed log verifiable | A scratch database at the migrations before `20261214231000`, seeded (170 entries, 6 chains), checkpoint with the file-system witness, then the three migrations, then `pnpm audit:verify --witness-dir` | VERIFIED: 6 chains, 171 entries, 1 checkpoint, 1 witness file (ADR 0007, amendment of slice 1.4) |

### Sources (read 2026-12-14)

- [CREATE POLICY](https://www.postgresql.org/docs/18/sql-createpolicy.html): "Since policy expressions are
  added to the user's query directly, they will be run with the rights of the user running the overall
  query." "WITH CHECK expressions are enforced after BEFORE triggers are fired, and before any actual data
  modifications are made." "WITH CHECK expressions are enforced before any other constraints."
- [CREATE TRIGGER](https://www.postgresql.org/docs/18/sql-createtrigger.html): a trigger can fire "before the
  operation is attempted on a row (before constraints are checked and the INSERT, UPDATE, or DELETE is
  attempted)".
- [CREATE FUNCTION, "Writing SECURITY DEFINER Functions Safely"](https://www.postgresql.org/docs/18/sql-createfunction.html):
  the temporary schema "is searched first by default, and is normally writable by anyone. A secure
  arrangement can be obtained by forcing the temporary schema to be searched last. To do this, write pg_temp
  as the last entry in search_path." And: "by default, execute privilege is granted to PUBLIC for newly
  created functions … you must revoke the default PUBLIC privileges and then grant execute privilege
  selectively." Every function of the three migrations sets `search_path = pg_catalog, pg_temp` (security
  check DL-F07) and revokes `PUBLIC`.
- [System Information Functions](https://www.postgresql.org/docs/18/functions-info.html): `pg_current_xact_id()`
  "If executed in a subtransaction, this will return the top-level transaction ID".
- [Subtransactions](https://www.postgresql.org/docs/18/subxacts.html): "Read-only subtransactions are not
  assigned subxids, but once they attempt to write, they will be assigned one." The page does not say that
  the rows carry the subxid; the check above shows it.

### Not verified

- How `audit.topic_extract` performs on a log of pilot size: the two expression indexes of slice 1.3 and the
  partial index of this slice are used by construction, but no large log exists here.
- `tema.routing_candidates` and `tema.actor_topic_grants` walk the company tree with a recursive query capped
  at depth 64; no holding of that depth was tried.

## Slice 1.4, part A2 — domain (2026-12-14)

The plan marks no external fact of slice 1.4 *to verify*, and part A2 checked none at an external source. It
depends on the behaviours below of the code and database already in the repository; each was seen here.

### Checked here (build container, PostgreSQL 18.7, Node.js v26.15.0, vitest 5.1.2)

| Fact | How it was checked | Result |
|---|---|---|
| A step that writes several rows and entries in one transaction leaves nothing when one entry cannot be written | `expectAuditSameTx` with a test trigger refusing the named action, for route, reroute, canonical texts, declaration, take, rework, reject, escalate, resolution and resubmission (`tests/funnel-domain-db.test.ts`) | Each step fails and its rows and entries are gone; with the trigger dropped it writes exactly its entries |
| The resubmission's draft, card version and texts pass the "written in this transaction" checks (`TX007`, `TT024`, `TT028`) when composed across two modules | `resubmitCard` (intake) writes the draft and calls `resubmitTopicIn` (pipeline) in the same top-level transaction, no savepoint | Both cases pass: same company stays with the curator, a changed company goes back to `scored` with `routed_at` null |
| A job sent in a transaction that rolls back is not recorded | `InMemoryJobQueue.committed` after a refused and a successful resubmission | Only the successful one's `scoring.score` job, with the new revision and trigger `resubmission` |
| A loader whose SQL function writes the read event records exactly one event | `getConflictParties` and `getTopicLogExtract`, events counted per actor (`tests/funnel-read-events.test.ts`) | One event each (`conflict_parties:company`, `log:subtree`, `log:own`); with a trigger refusing read events, the loader raises and returns nothing |
| The work calendar's `add` skips a day off when counting working days | `escalationDueAt` with a fictional calendar (weekend Saturday and Sunday, day off Wednesday 15 January 2031) and a fixed clock, Tuesday 14 January 2031 10:00 Asia/Almaty, two working days | Friday 17 January 2031 10:00; without a stored calendar, null |

### Not verified

- The line rule on real cards: the fictional keywords of the tests are English; how well the dictionary match
  finds a line in Russian or Kazakh wording depends on the keywords the protocol office writes (part B makes
  them editable).
- Concurrency between two offices routing the same topic at once: the database's revision check (`TT025`)
  decides, and the loser gets `errors.conflict.stale_revision`; no concurrent run was tried here.

## Slice 1.4, part B — screens, seed and end-to-end tests (2026-12-14)

Part B adds the routing form, the decision queue, the staff topic view with the conflict step and the decision
forms, the log extract, the author's result and resubmission, the seed's funnel topics and the end-to-end
tests. No model is called. The plan marks no external fact of slice 1.4 *to verify*, and part B checked none at
an external source; each behaviour below was seen here.

### Checked here (build container, Node.js v26.15.0, Next.js 16.5.0, Playwright 1.65.2, Chromium from /opt/pw-browsers, PostgreSQL 18.7)

| Fact | How it was checked | Result |
|---|---|---|
| A Russian keyword in its dictionary form finds the word in another case | A scratch probe ran `matchDictionary` over the demo text "…для двух фабрик." with the business-line keyword `фабрика`, then with `фабрика` and `фабрик` | The same match both times (`via: keyword`, `locale: ru`, characters 95 to 101): the matcher lets a final vowel change, so the seed keeps `фабрика` alone and the plan does not ask the office to write case forms |
| The per-account sign-in limit counts every spec of one end-to-end run | The first full run signed the protocol office in 13 times | Two specs got HTTP 429 at the password step (`ACCESS_DEFAULTS.signInAccountRateLimit`, 10 in 15 minutes per e-mail address). With one signed-in page per account in the two funnel specs (`SignedInPages`, `e2e/support/ui.ts`) the office signs in 9 times and the run passes |
| A development server started before `pnpm e2e:prepare` keeps the holding it loaded | Sign-in against a running `next dev` after the database was recreated | HTTP 500 at the TOTP step; after a restart of the server the same sign-in passes. Local runs restart the server after each prepare; `pnpm e2e` starts its own servers after the prepare |
| The `en-XA` check catches a name built into a sentence | The `pseudo-locales` project of `e2e/human-funnel.spec.ts` on the decision queue and the staff view | The first run flagged the author's company and the canonical texts; the company is now its own row inside `<bdi>`, the canonical texts are marked user content, and names inside sentences are isolated (`isolate`, FSI/PDI) |
| Badges keep within 360 px in the production build | `expectNoSidewaysScroll` (`e2e/support/intake.ts`) on the topic log at 360 px, `e2e/human-funnel.spec.ts` in the `app` project | The log's chain badge ("Chain not covered by the check of …") reached past the viewport; badges that hold a sentence now wrap (`whitespace-normal`) |

### End-to-end run (here, 2026-12-14)

`pnpm e2e:prepare`, then `pnpm e2e` (production build, development server and worker): 31 passed, 1 skipped,
2.1 minutes, on the final tree; the run before it gave the same result. The skipped test is
`e2e/cobrand.spec.ts` "a logo the server may not read…", which skips itself when run as root. The first full
run had 27 passed and 4 failed: the chain badge's overflow, the two 429s above, and `e2e/submit-text.spec.ts`,
which expected no `routing.proposed` entry in the log; a scored topic now gets one from the system, and the
expectation lists it.

### Corrections to earlier notes

- Part A2's "Not verified" says part B makes the keywords editable. It does not: the dictionary store accepts
  `keywords` and the seed sets them, but Office → Dictionaries has no keyword field yet (plan, slice 1.5 note).

### Not verified

- The Russian and Kazakh strings of the slice: written here, not yet reviewed by the holding.
- Phones and browsers other than Chromium at a 360 px viewport.
- Escalation due times on the screens with an approved work calendar: the seed's calendar is proposed, so the
  seed's escalations show "no due time"; the due-time arithmetic is tested in part A2 only.
- The `en-XA` check of this slice covers the decision queue and the staff topic view; the routing form, the log
  extract and the author's result are checked in English only.

## Slice 1.4 — review fixes (2026-12-14)

The review of slice 1.4 found fifteen defects (plan, slice 1.4, "Review fixes"). One fix depends on an external
fact: what counts as "a letter or a digit" for CHECK `content_texts_words` and for `hasWords`
(`src/modules/content/words.ts`), which must agree. It was read at the source and checked here on the date
above. The rest depends on the database's own behaviour, seen here.

### Checked at the source (read 2026-12-14)

- [PostgreSQL 18, Locale Support, "builtin" provider](https://www.postgresql.org/docs/18/locale.html): "The
  `C.UTF-8` locale is available only for when the database encoding is `UTF-8`, and the behavior is based on
  Unicode. The collation uses the code point values only. The regular expression character classes are based
  on the "POSIX Compatible" semantics, and the case mapping is the "simple" variant." `pg_c_utf8` is the
  collation of that locale.
- [Unicode Technical Standard #18, revision 25 (2025-01-16), Annex C "Compatibility Properties"](https://www.unicode.org/reports/tr18/):
  `alnum` is "`\p{alpha}` and `\p{digit}`" ("Simple combination of other properties"); `alpha` is
  `\p{Alphabetic}`, with no separate POSIX-compatible value; `digit` is `\p{gc=Decimal_Number}` in the
  standard recommendation and `[0..9]` in the POSIX-compatible column. So `[[:alnum:]]` under `pg_c_utf8` is
  Alphabetic or ASCII 0 to 9, and the TypeScript twin is `/[\p{Alphabetic}0-9]/u`.

### Checked here (build container, PostgreSQL 18.7, Node.js v26.15.0, vitest 5.1.2)

| Fact | How it was checked | Result |
|---|---|---|
| `[[:alnum:]]` under `COLLATE pg_c_utf8` on the strings that matter | A query on a scratch database (`tema_fix14`, UTF-8) | True: "Жас", "ә" (U+04D9), "12", "中" (U+4E2D), "ok.". False: U+0661 U+0662 (Arabic-Indic digits), U+200B, U+2060, U+FEFF, U+00A0, new line and tab, "...". As the source says: Alphabetic letters of any script, ASCII digits only |
| The database and `hasWords` agree | `tests/funnel-review-db.test.ts`, "a comment says something": the same blank strings refused by the CHECK (23514) and by `hasWords`; "No", "Нет", "Жоқ", "12", "ok." and "中" accepted by both | Pass |
| A deferred constraint trigger can require an audit entry from the same top-level transaction | `tema.funnel_audit_written` compares the entry's `xmin` with `pg_current_xact_id()::xid`, the test of part A1 above | A raw `tema.route_topic`, `tema.decide_topic`, `tema.resubmit_topic`, declaration or canonical text committed without its entry fails with `TJ001`; an entry of another revision or action does not count; with the entries the domain writes, every funnel test passes |
| The review's database defects are real and fixed | `tests/funnel-review-db.test.ts` with the five migrations `20261214231300` to `20261214231700` moved aside, then with them | 13 of 16 tests failed without them (the three that passed test the TypeScript fixes); all 16 pass with them |
| The migrations keep the witnessed log verifiable | A scratch database at the migrations before `20261214231300`, seeded (306 entries, 6 chains), checkpoint with the file-system witness, then the five migrations, then `pnpm audit:verify --witness-dir` | VERIFIED: 6 chains, 306 entries, 1 batch, 1 checkpoint, 1 witness file (ADR 0007, amendment of the review of slice 1.4) |
| A read event written in a savepoint that is rolled back is gone | Part A1's savepoint check: a row written in a rolled-back savepoint is discarded with it | Documented under DL-F05, not refused: a full rollback loses the event the same way |

### End-to-end run (here and in CI, 2026-12-14)

Here, after `pnpm e2e:prepare`: `pnpm e2e` 31 passed and 1 skipped (the co-brand test that skips itself as
root), 2.5 minutes. The two runs before it failed only in the extended pseudo-locale test, first on the log's
chain date and then on the routing form's isolated names (below). In CI, run 49365658378 (commit `30091fa`):
all four jobs green, 32 end-to-end tests passed, none skipped.

### Corrections to earlier notes

- Part B's last "Not verified" item is closed: the pseudo-locale end-to-end test now covers the routing form,
  the log extract and the author's result as well, in `en-XA` and `ar-XB`. Its first run flagged the log's chain
  date (formatted, but not inside a `<time>`) and the company and line names in the routing form's target
  sentence (isolated with FSI and PDI, which the check did not yet treat as data); the date is now a `<time>`
  inside the message, and the check skips isolated runs as it skips `<bdi>`.

### Not verified

- The words rule on real comments: the strings above are chosen, not collected; a comment of only an emoji or
  only Arabic-Indic digits is refused, and whether that is ever wrong is not known yet.
- `tema.actor_visible_user_ids()` on a holding of pilot size: it builds one array per statement from the
  actor's memberships; no large membership table exists here.

## Slice 1.5, part A — database and domain (2026-12-14)

The plan marks two things of slice 1.5 *to check*: whether an axe setup exists for the end-to-end tests, and
the `EXPLAIN` check of the (`company_id`, `stage_id`, `state`) index at seed scale. Neither is an external
fact about a vendor; both were checked here. The PostgreSQL behaviour the `EXPLAIN` test relies on was read in
the documentation on the date above.

### Checked here (build container, PostgreSQL 18.7, Node.js v26.15.0, vitest 5.1.2)

| Fact | How it was checked | Result |
|---|---|---|
| An axe setup exists | `axe` searched in `package.json`, `pnpm-lock.yaml` and `e2e/` | None. `@axe-core/playwright` would be a new package: it needs a `docs/DEPENDENCIES.md` rule-6 record and approval first (§F.0), so slice 1.5 adds none; `e2e/today.spec.ts` (part B) checks layout and tap-through without axe unless that is approved |
| The index on (`company_id`, `stage_id`, `state`) exists | `\d tema.topics` | `topics_company_idx`, created by `20261214170000_topics`; slice 1.5 adds no index migration |
| The dashboard functions can scan `tema.topics` through that index | `auto_explain` loaded in a superuser session that then `SET ROLE tema_app`, with `log_min_duration = 0`, `log_nested_statements = on` and `client_min_messages = log`, the actor bound; `tema.dashboard_funnel` and `tema.dashboard_overdue` called on the seeded demo database (12 topics) | With default planner settings: `Seq Scan on topics t`, the cheaper plan for 12 rows. With `enable_seqscan = off`: `Index Scan using topics_company_idx on topics t` in both functions. `tests/dashboard.test.ts` asserts the second on its fixture. So the test proves that the query shape can use the index, not that the planner picks it at seed scale; at pilot volume the plans need a look with real row counts |
| An `sla` dictionary exists | `\d tema.slas`; `src/modules/config/dictionary-kinds.ts` | `tema.slas` since `20261212100000_foundation` (stage, company or holding-wide, duration value and unit, escalate-to role), edited as dictionary kind `sla`; the demo seed holds six draft rows. Corrects the slice 1.4 note "No SLA dictionary exists" (plan, slice 1.4 part A2 notes) |
| Overdue rules count working days, holidays and transferred working days in the configured time zone | `tests/overdue.test.ts`: a fictional calendar (weekend Saturday and Sunday, days off 15 and 16 January 2031, Saturday 18 January 2031 worked) in `Etc/GMT-5`, fixed instants | Friday plus one working day is due on Monday at the same local time; from Tuesday 14 January, one working day skips the two days off and is due on Friday 17 January, and from that Friday it is due on the worked Saturday; a clock started at 19:30 UTC on a Thursday (00:30 on Friday in UTC+5) is due on Monday 00:30 local, where UTC counting would give Friday; minutes and calendar days run through days off; without a calendar a working-day rule is skipped and reported (`calendarMissing`) |
| One read event per load, none per row; a failed read event returns nothing | `tests/dashboard.test.ts`: `loadToday` and `listRegistry` with several rows, events counted; then a test trigger refusing `audit.read_events` | One `dashboard.viewed` (`today:subtree`) or `registry.viewed` (`list:subtree`) per load; with the trigger, the loader raises and returns no rows |
| A meeting mark commits only with its log entry | `expectAuditSameTx` for `markMeeting`; a raw insert without the entry | The mark and its entry are written together or not at all; the raw insert fails at commit with `TJ001` |

### Sources (read 2026-12-14)

- [auto_explain](https://www.postgresql.org/docs/18/auto-explain.html): "You can load it into an individual
  session: LOAD 'auto_explain'; (You must be superuser to do that.)" `auto_explain.log_nested_statements`
  "causes nested statements (statements executed inside a function) to be considered for logging. When it is
  off, only top-level query plans are logged." The test's admin session is the superuser of the test cluster.
- [Query Planning, `enable_seqscan`](https://www.postgresql.org/docs/18/runtime-config-query.html): "It is
  impossible to suppress sequential scans entirely, but turning this variable off discourages the planner from
  using one if there are other methods available."

### Not verified

- That the CI image (`postgres:18.7-trixie`) ships `auto_explain`: the module is in this container's
  PostgreSQL 18.7 build (`/usr/lib/postgresql/18/lib/auto_explain.so`); the CI run of the slice's commit is the
  check.
- Query plans at pilot volume (see the third row).
- The screens, the seed for every overdue state and `e2e/today.spec.ts`: slice 1.5, part B.
