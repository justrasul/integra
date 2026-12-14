# Operations

How to run and watch TEMA's processes. Architecture: [ARCHITECTURE.md](ARCHITECTURE.md) §3.

## Background worker

The worker is the second process of the monolith (same code as the web process). It runs scheduled
and queued jobs through [pg-boss](https://github.com/timgit/pg-boss) (ADR 0001), which keeps its
queue in PostgreSQL. Code: `src/worker/`.

### Running it

```sh
pnpm worker              # run until SIGTERM or SIGINT
pnpm worker --run-now    # also run every job once right after start: checkpoint, then verify
```

In Docker Compose the `worker` service runs `pnpm worker` (the `tools` image) and shares the
`witness` volume with the setup job; the `app` service mounts the same volume read-only for "Verify
now" on the audit screen. The `tools` image creates `/witness` owned by the unprivileged `node` user,
and a new named volume copies that ownership. A volume created by an older image may still belong to
root, and the worker then stops with "unwritable witness directory": in development remove it
(`docker compose down && docker volume rm <project>_witness`), elsewhere change its owner once
(`docker compose run --rm --user root worker chown node:node /witness`).

| Variable | Used for |
|---|---|
| `DATABASE_QUEUE_URL` | the queue handle: pg-boss and the outbox dispatcher, as `tema_queue`, and nothing else; required (slice 1.1 review) |
| `DATABASE_APP_URL` | the application handle: the two audit jobs, as `tema_app` (no user) |
| `DATABASE_WORKER_URL` | the pipeline handle: every pipeline handler, as `tema_worker`; required, and it must name a role other than the application's (slice 1.1) |
| `DATABASE_AUDITOR_URL` | the verifier's read-only connection (`tema_auditor`); required |
| `AUDIT_WITNESS_DIR` | where checkpoints are written and what verification compares with (default `.data/witness`) |
| `LOG_LEVEL` | `info` by default |

The worker reads only these and `NODE_ENV`, `TEMA_DEPLOYMENT` and `TEMA_DEMO` (`workerEnv()` in
`src/platform/env.ts`): it needs neither `AUTH_SECRET` nor the authentication role, and compose does not
give them to it. At start it checks that `DATABASE_WORKER_URL` connects as `tema_worker` and
`DATABASE_QUEUE_URL` as `tema_queue`, and stops otherwise.

### Pipeline jobs and the outbox (slice 1.1)

Pipeline jobs are never sent to pg-boss directly. Code that causes one inserts a row into
`tema.job_outbox` in its own transaction; the worker's dispatcher hands each row to pg-boss in one
transaction with marking it dispatched, so a job is handed over exactly once. It wakes on
`LISTEN tema_job_outbox` and polls every 2 seconds as well (technical defaults in
`src/worker/jobs/pipeline-settings.ts`). At start the worker creates the eleven pipeline queues and a
`<queue>.dead` dead-letter queue for each; until a slice adds a queue's handler, its jobs wait there.
Waiting rows: `select queue, count(*) from tema.job_outbox where dispatched_at is null group by 1`
(as the owner or the administrator; only the queue role reads the outbox, and neither the application, the worker nor the auditor role can). Dispatched rows
are kept; there is no clean-up job yet.

Exit codes: **0** after a clean stop, **1** when the worker cannot start (bad environment, missing
migration, unwritable witness directory, database unreachable) or crashes, **2** on bad arguments.
On SIGTERM or SIGINT the worker takes no new jobs, waits up to 30 seconds for running ones, then
closes its connections; pg-boss fails a job still running at that point and retries it later. A
second signal exits at once. Compose gives the worker 45 seconds (`stop_grace_period`) before it
sends SIGKILL, so the 30-second wait can finish; keep the grace period above 30 seconds in any other
orchestrator. A job cut off by SIGKILL stays active in pg-boss until its expiry and is retried then.

### Database role and the `pgboss` schema

pg-boss creates and owns its own tables: it installs them on first start, migrates them when the
library is upgraded, adds tables at run time (partitioned queues, daily statistics partitions) and
rebuilds its indexes, which only an index's owner may do. Schema
`pgboss` is owned by `tema_owner`, and only `tema_queue`, the sixth role, has `USAGE` and `CREATE` on it
(`20261213160000_queue_role.sql`; until then it was `tema_app`). pg-boss runs as `tema_queue` with
`createSchema: false`:

- the worker never needs the owner's credentials, and `tema_queue` gains no right on the database or on
  any other schema; it reads the outbox and marks rows dispatched, and touches no business table, no
  person, no setting and no audit function;
- every pg-boss object belongs to `tema_queue`, and nothing of the `tema` or `audit` schemas depends on
  them (no SECURITY DEFINER function has `pgboss` on its search path);
- the web process (`tema_app`) and the pipeline handlers (`tema_worker`) have no privilege on schema
  `pgboss`; they enqueue in `tema.job_outbox` (above), whose CHECKs hold for every job.

Upgrading a database from before `20261213160000`: stop the worker, run `pnpm db:migrate` (the compose
`setup` job does this before the worker starts), start the worker. The migration drops schema `pgboss`
with pg-boss's queues, schedules and job history, because the tables belonged to `tema_app`; the worker
installs them again as `tema_queue` and applies its schedules at start, and undispatched outbox rows are
kept. Before that migration no pipeline handler existed, so no pipeline job is lost.

The worker checks at start that the schema exists and is usable and stops with a clear message
otherwise (`pnpm db:migrate` fixes it).

### Jobs and schedules

| Job | Schedule (draft — to be approved) | What it does |
|---|---|---|
| `audit.checkpoint` | daily 02:00 | Seals pending views, anchors every chain head and new read batch, writes the anchor to the witness directory, logs the short code. Skipped while the holding does not exist. |
| `audit.verify` | daily 03:00 | Runs the independent verifier (`src/cli/audit-verifier`) over the auditor connection, compares with the witness directory, records `audit.chain_verified` on the holding's chain as `system`. |

The times are in `src/worker/schedules.ts`, labelled "draft — to be approved"; ADR 0007 only requires
a checkpoint at least daily and a nightly verification. The time zone is the holding-wide `timeZone`
of the effective settings (Asia/Almaty in the draft settings), read when the worker starts. A run
missed while the worker was down runs once on the next start. Change a time by editing the file and
restarting the worker; the log line `job schedules applied` shows what is in force.

The two audit jobs never overlap: each holds the PostgreSQL advisory lock `tema.worker.audit`, so a
verification cannot catch a checkpoint between writing its witness file and committing. The manual
`pnpm audit:checkpoint` does not take this lock; do not run it while a verification is running.

Retries (technical defaults in `src/worker/jobs/settings.ts`): a failed run is retried twice, after
5–10 and then 10–20 minutes (exponential back-off with jitter). Each queue holds at most one waiting
and one running job.

### Logs and alerts

Logs are JSON lines (pino) on standard output, one object per line, with `component: "worker"` and,
for a job, `job`, `jobId`, `trigger` (`schedule` or `run-now`) and `retryCount`. Alerts are logged
at level `error` (50) with a message starting `ALERT:` and an `alert` field:

| `alert` | Meaning | What happens |
|---|---|---|
| `audit_verify_failed` | Verification found problems (`failures` lists problem kinds and counts, `details` the first 20) | Recorded as `audit.chain_verified` with `ok: false`; the job completes. Run `pnpm audit:verify --witness-dir <dir>` for the full report and read docs/audit/VERIFY.md before treating it as an attack. |
| `audit_verify_not_run` | The verifier could not run (auditor connection, query error) | Nothing is recorded; the job is retried. |
| `audit_checkpoint_unwitnessed` | A checkpoint was recorded but a witness did not store it | The job fails and is retried; check the witness storage. |

Until notifications exist, an alert reaches nobody by itself: route `level >= 50` lines that carry an
`alert` field to the on-call person and the auditor in the log pipeline. Search a local log with
`grep '"alert":' worker.log`.

A worker that has stopped logs nothing at all. Run the verifier from a monitor outside the server as
well, with a limit on the age of the newest checkpoint (26 hours fits the daily schedule):
`pnpm audit:verify --witness-dir <dir> --max-anchor-age-hours 26`. It exits 1 with `anchor.stale`
when checkpoints have stopped, and 1 with other problem codes when the log does not verify.

### Checking it by hand

```sh
pnpm worker --run-now                         # watch for "audit checkpoint created, short code …"
pnpm audit:verify --witness-dir .data/witness # the same verification from the auditor's side
```

The witness directory belongs to one database. `pnpm db:reset` removes the checkpoint files of the
dropped database from `AUDIT_WITNESS_DIR` (only file names of the form `<time>-<root hash>.json`), so
the new database starts with an empty witness. It refuses to run unless `TEMA_DEPLOYMENT` is
`development`, `test` or `demo` and `NODE_ENV` is not `production`, and exits 2 without dropping
anything otherwise.

## Deployment safety

### Database credentials

Only the one-off `setup` service (bootstrap, migrations, seed) receives `DATABASE_ADMIN_URL` and
`DATABASE_OWNER_URL` in `compose.yaml`. The `app` service gets the application, authentication and
auditor URLs; the `worker` service the application, auditor, worker and queue URLs, and no session secret. A
compromised web or worker process cannot reach the superuser or the schema owner. Keep the same split in
any other deployment. Every secret in `compose.yaml` is required (`${VAR:?…}`): a missing one stops
`docker compose` instead of starting with an empty password. `scripts/dev-up.sh` writes them all, and
adds a key an older `.env.compose.local` lacks (for example `TEMA_WORKER_PASSWORD` or `TEMA_QUEUE_PASSWORD`) without changing
the values already there.

`pnpm db:bootstrap` creates missing roles but never changes an existing role's password. When a role
exists with a password that differs from its URL (for example a new `.env` against an old database
volume), it stops with "role tema_… exists with a different password than its configured URL";
change the password as the administrator (`ALTER ROLE … PASSWORD …`) or reset the development volume.

### Adapters and start-up checks

Each port has one variable naming its adapter (`.env.example` lists them: `OBJECT_STORE_ADAPTER`,
`ANTIVIRUS_ADAPTER`, `SANDBOX_ADAPTER`, `STT_ADAPTER`, `LLM_ADAPTER`, `EMBEDDER_ADAPTER`,
`TRANSLATOR_ADAPTER`). In development, test and demo an unset variable takes the local double. Staging and
production refuse every test double (`fake`, `fixed`, `replay`), the file-system object store and the
process sandbox runner, and need each variable set; `LLM_ADAPTER` and `TRANSLATOR_ADAPTER` default to `none`
there, which sends nothing anywhere. The process sandbox runner (`SANDBOX_ADAPTER=process`) is refused in demo
as well: it runs only in development and test, on generated fictional fixtures. `SANDBOX_ALLOW_UNISOLATED` is
accepted only in development.

The web process and the worker check this before they serve or take work, and every deployment other than
development, test and demo (staging and production) also refuses to start when `OBJECT_STORE_IN_COUNTRY` is not `attested`, when the office suite in the sandbox is below the floor (or
its version cannot be read), when the consent text is still a draft or a locale's consent is not reviewed,
when `retention.audioDays` or `dataSubjectRequests.responseDays` is not set, or when the foreign model path is
on for a task without a passed evaluation gate (`docs/plans/stage-1.md` §D.2). In development, test and demo
these checks are warnings. A refusal is one fatal log line naming every failed check (`checks`), then exit
code 1; a container restart loop with that line means the configuration, not the code, needs a change.

### Health route

`GET /api/health` answers **200** when the database answers and the newest migration of the running build
is applied, and **503** otherwise (database down or refusing, migration missing, invalid environment, or no
answer within 3 s). It needs no sign-in and returns no body and no version; why it is not ready goes to
the log (`component: health`, `problem`), once per change of state: one warning when it stops being ready
and one information line when it is ready again, however often it is polled.

The route has its own pool of one connection as `tema_app`, with `statement_timeout` 2 s, and runs at
most one query at a time; a probe that arrives while one is running answers 503 at once. Results are
cached for 1 s, and probes that arrive together share one query. So a held lock or a slow database costs
at most one waiting connection, and the application's own pool stays free (`src/platform/health.ts`). The expected migration is fixed into the build from
`db/migrations` by `next.config.ts`; a database that is ahead of the build still counts as ready, since
migrations run before a new web process starts. CI's `compose-smoke` job waits on this route after
`./scripts/dev-up.sh -d`.

### Rollback

Migrations are forward-only (skill `db-migrations`). Every migration since `20261212150000` has a down
section that fails on purpose, so `dbmate rollback` exits non-zero and changes nothing. To undo a
release, restore the database from the backup taken before it and deploy the previous image; to fix
a bad migration, write a new one.

### Client address

Rate limits on sign-in and on access-code checks key on the client address. Behind a reverse proxy,
set one of these for the web process, or a client can choose its own address in `X-Forwarded-For`:

| Variable | Meaning |
|---|---|
| `AUTH_TRUSTED_PROXIES` | Comma-separated IP addresses or CIDR ranges of the proxies whose `X-Forwarded-For` is trusted |
| `AUTH_IP_HEADER` | One header that the proxy always sets and overwrites, for example `x-real-ip` |

A `staging` or `production` web process refuses to start when neither is set. The application must
be reachable only through that proxy.

### AUTH_SECRET

Access codes are stored as an HMAC keyed from `AUTH_SECRET` (ADR 0010, Implementation notes).
Rotating the secret invalidates every unused access code; issue them again after a rotation.

## Co-brand pack

The interface can show the product as "TEMA · Powered by <parent brand>" (owner decision of
2026-12-12): a quiet lockup with the parent brand's logo under the product mark on the sign-in and
join pages, and beside it in the signed-in header from 1280 px wide (narrower screens have no room
next to the language and account menus, so the lockup is hidden there). The parent brand's name and
logo are **deployment data** (CLAUDE.md rule 6): they are never committed, never baked into an image
(`.dockerignore` leaves out `docs/private/`), and reach the app only through a directory mounted at
run time. Without that directory the app shows no co-brand and serves no logo.

### Format

```text
<pack>/cobrand.json
<pack>/<logo files>
```

```json
{
  "name": "<parent brand name>",
  "logo": { "onLight": "<file for light surfaces>", "onDark": "<file for dark surfaces>" },
  "prototype": { "…": "read by design/prototype, ignored by the app" }
}
```

| Field | Rule |
|---|---|
| `name` | 1–80 characters after trimming, no control characters. Alt text of the logo. |
| `logo.onLight`, `logo.onDark` | Optional each. A plain file name in the pack directory (letters, digits, `.`, `_`, `-`; no path, no leading dot, no link leaving the directory), ending in `.png`, at most 512 KB. A surface without its logo shows the text "Powered by <name>". |
| PNG | Checked by its signature and header, not only by the extension. The logo is shown 22 px high (18 px in the signed-in header), so a file at least 66 px high stays sharp on a 3× screen. |
| SVG | Not accepted. A vector file can carry scripts, style sheets, animations and links, and telling a safe one from an unsafe one needs a full XML parser with an allow-list; the parent brand supplies PNG. Export a vector-only logo to PNG first. |

The header is dark, so the app uses `onDark` today; `onLight` is for light surfaces.

### Configuration

| Variable | Meaning |
|---|---|
| `TEMA_COBRAND_DIR` | Absolute path of the pack directory inside the container or on the host. Unset or empty: no co-brand. A relative path is resolved against the server's working directory, which for `node .next/standalone/server.js` is `.next/standalone`, so use an absolute path. |

The pack is read and validated once, when the web process starts (`src/instrumentation.ts`,
`src/platform/cobrand.ts`), and kept in memory. Any problem with it stops the process with exit
code 1 and one log line at level `fatal`: an invalid `cobrand.json`, a missing or malformed logo, and
also a directory or file the server user may not read. For example
`Invalid co-brand pack in TEMA_COBRAND_DIR=/run/tema-brand: logo.onDark "logo.png" does not exist in the pack directory`, or
`Invalid co-brand pack in TEMA_COBRAND_DIR=/run/tema-brand: logo.onDark "logo.png" cannot be read (EACCES); make the directory 0555 and the files 0444`.
A changed pack takes effect after a restart. Should a process ever run without that start-up check,
a pack that cannot be loaded shows no co-brand (both logo URLs answer 404) and is logged once at
level `error`; pages never fail because of it.

### Mounting it read-only

Docker Compose: `compose.yaml` starts without a pack. The overlay `compose.cobrand.yaml` adds a
read-only bind mount at `/run/tema-brand` and sets `TEMA_COBRAND_DIR`; it refuses to start without
`TEMA_COBRAND_HOST_DIR` and does not create a missing host directory:

```sh
COMPOSE_FILE=compose.yaml:compose.cobrand.yaml TEMA_COBRAND_HOST_DIR=/srv/tema/brand ./scripts/dev-up.sh
```

Plain Docker:

```sh
docker run … -v /srv/tema/brand:/run/tema-brand:ro -e TEMA_COBRAND_DIR=/run/tema-brand <app image>
```

The app image runs as the distroless `nonroot` user (uid 65532): make the directory readable and
listable (`chmod 0555`) and the files readable (`chmod 0444`) by everyone, owned by any user. Files
copied with mode `0600` are the usual mistake; the server then refuses to start and names the file.

### Checking the pack before a co-branded deployment

Two tests check that the parent brand's name appears nowhere in the repository and nowhere in the built
architecture page (`tests/repo-hygiene.test.ts`, `tests/architecture-build.test.ts`). They need the pack
at `docs/private/brand/cobrand.json` and skip where it is absent, which is every CI job: the pack is
never on GitHub. They are therefore an accepted exception in `tests/support/here-only.json`, owned by the
**deployment operator**, the person who holds the pack: before every co-branded deployment, run
`pnpm test` on the deployment machine with the pack in `docs/private/brand/`, and deploy only when those
two tests ran and passed (the run lists them; a skip there means the pack was not found).

### How the logo is served

`GET /cobrand/logo/on-light` and `GET /cobrand/logo/on-dark` (`src/app/cobrand/logo/[variant]/route.ts`)
are the only logo URLs; every other name is 404, and so are both when no pack is configured. The bytes
come from memory, so nothing in a request reaches the file system. The route is public on purpose: the
sign-in page shows the logo before anyone has a session, and there is no proxy in front of the routes.

- `Content-Type` from the checked format, `X-Content-Type-Options: nosniff`,
  `Cross-Origin-Resource-Policy: same-origin`.
- Caching by content hash: the page links `/cobrand/logo/<variant>?v=<first 16 hex digits of SHA-256>`,
  answered with `Cache-Control: public, max-age=31536000, immutable`; any other request gets
  `public, no-cache` and the strong `ETag`, and a matching `If-None-Match` gets 304.
- What protects the browser is how the logo is delivered, not a content filter: the page shows the
  logo only through `<img>`, and every logo response carries
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` with `nosniff`, so
  opening the URL directly cannot run anything in the app's origin. The loader accepts PNG only, so no
  file that can hold scripts or links reaches the route in the first place.

### Language

"Powered by" comes from the catalogs (`common.coBrand.poweredBy`, and `common.coBrand.poweredByName`
with the name as an ICU argument for the text form). It stays in English in Russian and Kazakh too:
the owner chose that exact phrase for the lockup, and it stands next to a Latin-script logo as part of
one sign. Both keys are allowlisted in `locales/untranslated-allowlist.json`, with the reason in
`locales/en/descriptions.json`; the pseudo-locales still transform them for layout tests.
