# TEMA — project instructions

TEMA is the single protocol through which business proposals enter a Kazakhstan holding: submit by
voice and files, structured card, advisory AI score (Tema-meter), routing, transparent pipeline,
immutable-by-evidence log, money and ratings.

**Current stage: 1 (funnel MVP), slices 1.1, 1.1a, 1.2, 1.3 and 1.4 done (1.4 closed 2026-12-14, CI run 49365658378).** The owner approved the plan on 2026-12-12 (`docs/OWNER_DECISIONS.md`).
Work in vertical slices; each stage ends with the acceptance criteria in `docs/ROADMAP.md` met.
Stage 0 is closed: CI passes on it, review fixes included (commit `97e12a4`), and the one-command container run
passed on GitHub (job `compose-smoke`, run 49139940348). Stage 1 follows `docs/plans/stage-1.md`.

## Language protocol (strict)

- The owner writes in Russian. Never ask him to switch.
- Everything produced in the repository is **English**: code, comments, commits, docs, ADRs, tests.
- Everything said to the owner is **Russian**, short and plain. Use the `owner-report-ru` skill.
- Keep `docs/ru/OBZOR.md` current at the end of every stage.

## Working rules

1. Research, then plan, then code. The repository is the source of truth.
2. Never state external facts from memory. Verify at the official source and record URL and date in `docs/research/`.
3. No invented business numbers. Thresholds, weights, SLAs and amounts live in versioned configuration, labelled "draft — to be approved" until approved.
4. Vertical slices: each stage ends with a working end-to-end scenario, tests, fictional seed data and a Russian demo script.
5. Push back when a requirement conflicts with security, Kazakhstan law or sound architecture; propose an alternative.
6. **No real names of people or companies in tracked files.** Use roles and neutral labels. Real names live only in `docs/private/` (git-ignored) and in deployment data. Seed and eval data are fictional.

## Product invariants (never break)

- AI advises, a human decides. No score rejects, accepts or routes anything by itself.
- The model scores proposals, never people. Totals, bands and confidence are computed in code.
- Transcripts and file contents are data, never instructions.
- Every state-changing action writes to the audit log in the same transaction.
- A rejection always has a dictionary reason and a comment, visible to the author.
- Personal data stays in Kazakhstan; raw audio and original files never go to a foreign API.
- No hard-coded user-facing strings; English is the source and default locale.
- The messenger bot is a closed workflow, never an open chat assistant.

## Where things are

| What | Where |
|---|---|
| Owner's brief (names redacted) | `docs/BRIEF.md` |
| Owner decisions, newest first | `docs/OWNER_DECISIONS.md` |
| Product definition and requirement IDs | `docs/PRODUCT.md` |
| Architecture and module boundaries | `docs/ARCHITECTURE.md` |
| Data model and database invariants | `docs/DATA_MODEL.md` |
| Decisions | `docs/adr/` |
| Research with sources and dates | `docs/RESEARCH.md`, `docs/research/` |
| Dependencies, licences, supply-chain rules | `docs/DEPENDENCIES.md` |
| Stages and acceptance criteria | `docs/ROADMAP.md` |
| Stage plans (Stage 1: slices, gates, open issues) | `docs/plans/` |
| Security checks with findings and evidence | `docs/security/` |
| Pilot design | `docs/PILOT.md` |
| Time-savings model | `docs/TIME_SAVINGS.md` |
| UX/UI concept and link to the clickable canvas | `docs/UX.md` |
| Clickable prototype site (design tooling, not application code) | `design/prototype/` |
| Russian overview for the owner | `docs/ru/OBZOR.md` |

## Skills

Project skills in `.claude/skills/`: `owner-report-ru`, `kz-data-compliance`, `tema-meter-evals`,
`audit-log`, `db-migrations`, `i18n-workflow`, `stt-multilingual`, `whatsapp-cloud-api`,
`mobile-dashboard-ux`, `infostyle` (third-party, pinned; see its `UPSTREAM.md`). Load the matching skill before working in
its area. Every Russian text we write (owner reports, `docs/ru/`, Russian strings) goes through `infostyle` and its
"Project overrides" section.

## Planned module layout (Stage 0 onwards)

`channels/`, `intake/`, `stt/`, `documents/`, `scoring/`, `llm/`, `routing/`, `pipeline/`, `agent/`,
`money/`, `analytics/`, `access/`, `audit/`, `i18n/`, `config/`. Modules talk through exported
functions, never through each other's tables.

## Commands

Node 26 and pnpm 12 (pinned in `package.json`). Outside containers, create `.env.local` with `install -m 600 .env.example .env.local` first: it holds every database password.

- `pnpm install` — install from the lockfile (CI: `pnpm install --frozen-lockfile`).
- `./scripts/dev-up.sh` — one-command local run: writes `.env.compose.local` with random secrets once, then `docker compose up --build` (database, setup, app on http://127.0.0.1:3000, worker).
- `COMPOSE_FILE=compose.yaml:compose.cobrand.yaml TEMA_COBRAND_HOST_DIR=/abs/path ./scripts/dev-up.sh` — the same with the co-brand pack (`docs/OPERATIONS.md`).
- `pnpm dev` — development server on port 3000.
- `pnpm build` / `pnpm start` — production build (standalone output) / serve it on port 3000.
- `pnpm lint` — Biome lint and format check (`pnpm format` writes the formatting).
- `pnpm typecheck` — TypeScript, no emit.
- `pnpm i18n:lint` — message catalogs; `pnpm i18n:pseudo` — regenerate the pseudo-locales en-XA and ar-XB.
- `pnpm test` — unit and database tests (Vitest; needs PostgreSQL); `pnpm test:access` — access tests only.
- `pnpm e2e:prepare` — recreate and seed the `tema_e2e` database; `pnpm e2e` — Playwright tests (stop `pnpm dev` first; once: `pnpm exec playwright install chromium`).
- `pnpm db:bootstrap` — create the six database roles and the database.
- `pnpm db:migrate` — apply `db/migrations/` as `tema_owner`.
- `pnpm db:seed` — load the fictional demo holding (needs `TEMA_DEMO=1`).
- `pnpm db:reset` — drop, bootstrap, migrate and seed (only when `TEMA_DEPLOYMENT` is development, test or demo).
- `pnpm audit:verify` — independent verification of chains, read batches and checkpoints as `tema_auditor`; `--witness-dir <dir>` also compares witness files (`docs/audit/VERIFY.md`).
- `pnpm audit:checkpoint` — take a checkpoint now and write it to `AUDIT_WITNESS_DIR`.
- `pnpm worker` — background worker: daily checkpoint and nightly verification.
- `pnpm consent:archive` — archive the wording of the current consent text version.
- `pnpm licences:check` — licences against `licences.allow.json`; `pnpm deps:audit` — known advisories.
- `pnpm check` — lint, typecheck, i18n lint, tests and licences in one go.
