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
`witness` volume with the setup job.

| Variable | Used for |
|---|---|
| `DATABASE_APP_URL` | pg-boss and the job handlers, as `tema_app` (no user) |
| `DATABASE_AUDITOR_URL` | the verifier's read-only connection (`tema_auditor`); required |
| `AUDIT_WITNESS_DIR` | where checkpoints are written and what verification compares with (default `.data/witness`) |
| `LOG_LEVEL` | `info` by default |

The other variables of `.env.example` are validated at start as for the web process.

Exit codes: **0** after a clean stop, **1** when the worker cannot start (bad environment, missing
migration, unwritable witness directory, database unreachable) or crashes, **2** on bad arguments.
On SIGTERM or SIGINT the worker takes no new jobs, waits up to 30 seconds for running ones, then
closes its connections; pg-boss fails a job still running at that point and retries it later. A
second signal exits at once.

### Database role and the `pgboss` schema

pg-boss creates and owns its own tables: it installs them on first start, migrates them when the
library is upgraded, adds tables at run time (partitioned queues, daily statistics partitions) and
rebuilds its indexes, which only an index's owner may do. Migration
`20261212140000_worker.sql` therefore creates schema `pgboss`, owned by `tema_owner`, and grants
`tema_app` only `USAGE` and `CREATE` on it. pg-boss runs as `tema_app` with `createSchema: false`:

- the worker never needs the owner's credentials, and `tema_app` gains no right on the database or
  on any other schema (it cannot create schemas; CREATE on the database stays revoked);
- every pg-boss object belongs to `tema_app`, and nothing of the `tema` or `audit` schemas depends
  on them (no SECURITY DEFINER function has `pgboss` on its search path);
- the web process can later send jobs with the same role.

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

### Checking it by hand

```sh
pnpm worker --run-now                         # watch for "audit checkpoint created, short code …"
pnpm audit:verify --witness-dir .data/witness # the same verification from the auditor's side
```

The witness directory belongs to one database. After `pnpm db:reset` the old files no longer match
any anchor, and verification reports `witness.anchor_missing`; empty the directory when you reset a
development database.
