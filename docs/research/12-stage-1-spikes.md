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
- The scheduled-workflow and path-filter facts of slice 1.1 "CI changes" (`schedule` on the default branch,
  `github.event.before`, fetching a base commit by SHA).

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

