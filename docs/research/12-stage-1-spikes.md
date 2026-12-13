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
