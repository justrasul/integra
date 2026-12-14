# TEMA — Roadmap

Status: **approved 2026-12-12**. No calendar dates until the owner answers question 12
(pilot deadline, budget, sign-off). Stages are vertical slices: each ends with a working
end-to-end scenario, tests, seed data with fictional topics, and a Russian demo walkthrough.

## Definition of done for every stage

1. Acceptance criteria below are met and demonstrated on seed data.
2. Unit, integration and end-to-end tests of the main scenario pass in CI.
3. No hard-coded user-facing strings; EN, RU and KK catalogs complete; i18n lint green.
4. Every state-changing action in the slice writes to the audit log; the chain verifies.
5. `docs/ru/OBZOR.md` updated; `docs/ARCHITECTURE.md` and `docs/DATA_MODEL.md` match the code.
6. A Russian demo script in `docs/ru/demo/` that the owner can follow by clicking.

## Stage −1 — Research and plan (done; approved 2026-12-12)

| Deliverable | State |
|---|---|
| `docs/RESEARCH.md` and ten topic files with sources and dates | Done |
| `docs/DEPENDENCIES.md` with licence, release and advisory checks | Done |
| Nine project skills in `.claude/skills/` | Done |
| Product, architecture, data model, eleven ADRs, pilot design, roadmap, time-savings model | Done — proposed |
| Owner answers to the 12 questions | Received 2026-12-12; open items listed in `OWNER_DECISIONS.md` |
| Plan approval | Approved 2026-12-12 |
| UX/UI concept: thirteen clickable screens, phone and desktop (`docs/UX.md`), published as a prototype site (`design/prototype/`) | Done — awaiting owner feedback |
| Speech-to-text bake-off on 20–30 real anonymised voice notes | **Blocked: needs audio from the owner** |
| OCR bake-off on typical documents | **Blocked: needs sample documents** |
| Lawyers' answers to the compliance questions | **Not started: needs the holding's counsel** |

Exit: the owner approves the plan and the proposed ADRs (or changes them).

## Stage 0 — Skeleton (criteria met; closed 2026-12-14 in slice 1.1)

Goal: an empty but real system — sign in, roles, dictionaries, audit log, three languages.

Acceptance criteria (state on 2026-12-14; commands are listed in `CLAUDE.md`):

| Criterion | State | Evidence |
|---|---|---|
| Repository, CI (lint, type-check, tests, i18n lint, dependency audit), containerised local run with one command. | Met. CI passed both jobs on commit `97e12a4`, which includes the review fixes (run 48987297826, 2026-12-12). The one-command container run was executed for the first time on GitHub on 2026-12-13: job `compose-smoke` of run 49139940348 (commit `42a9a0e`) built the images, started the stack with `./scripts/dev-up.sh -d`, got 200 from `GET /api/health`, ran `pnpm audit:verify` inside the worker ("RESULT: VERIFIED") and removed the stack. Its first run (49139289823) had failed on a direct `pnpm` exec in the image; fixed in the Dockerfile (`docs/research/12-stage-1-spikes.md`). The job has run on every code change since; last seen green on 2026-12-14 in run 49209129823 (commit `8633788`, after the slice 1.1 review fixes), with the same four results: images built, 200 from the health route, "RESULT: VERIFIED", stack removed. Not yet run by a person on their own machine with Docker. | `.github/workflows/ci.yml` (jobs `check`, `e2e`, `compose-smoke`); its steps pass locally: `pnpm lint`, `pnpm typecheck`, `pnpm i18n:lint`, `pnpm test`, `pnpm deps:audit`, `pnpm licences:check`. One command: `./scripts/dev-up.sh`, `compose.yaml`, `Dockerfile`; files checked by `tests/deploy-config.test.ts`, `tests/supply-chain.test.ts`; health route `src/app/api/health/route.ts`, `tests/health.test.ts` |
| Database schema and migrations for organisation, access, configuration and audit entities. | Met | `db/migrations/` (ten migrations), `pnpm db:migrate`; `tests/foundation.test.ts`, `tests/migrations.test.ts`, `tests/data-guards.test.ts`, `tests/data-model-doc.test.ts`; `docs/DATA_MODEL.md` §7 |
| Sign-in for staff (local accounts with 2FA now; SSO adapter stubbed until question 9) and for authors (one-time code). | Met. Authors use a single-use access code (ADR 0010); SSO is an interface that returns nothing (`src/modules/access/sso.ts`). | `tests/access-auth.test.ts`, `tests/access-passkey.test.ts`, `tests/access-codes.test.ts`, `e2e/staff-2fa-gate.spec.ts`, `e2e/join-by-code.spec.ts` |
| Roles and scoping enforced on the server and backed by row-level security; tests prove a curator of company A cannot read company B. | Met | `tests/access-policy.test.ts`, `tests/foundation.test.ts` ("a curator of company A cannot see company B"), `tests/audit-scope.test.ts`, `e2e/isolation.spec.ts` |
| Audit log: insert-only, hash-chained, with a verification command and a daily anchor job. | Met. The only witness is a file directory; the time-stamp authority and write-once storage wait for ADR 0008 (ADR 0007, implementation note). | `tests/audit.test.ts`, `tests/audit-verifier.test.ts`, `pnpm audit:verify`; job `audit.checkpoint` in `src/worker/`, `tests/worker.test.ts` |
| Dictionaries (companies, business lines, departments, rejection reasons, stages, SLAs) editable by the protocol office, versioned. | Met. Values are draft — to be approved. | `/office/dictionaries`; `tests/config-dictionaries.test.ts`, `e2e/demo-path.spec.ts`, `e2e/office-ux.spec.ts` |
| i18n scaffolding: EN, RU, KK catalogs, locale switcher, pseudo-locale, one RTL smoke test. | Met. Russian and Kazakh are machine drafts awaiting a native reviewer (ADR 0009). | `locales/`, `pnpm i18n:lint`, `pnpm i18n:pseudo` (en-XA, ar-XB), `tests/i18n-*.test.ts`, `e2e/rtl-smoke.spec.ts` |
| Seed script with a fictional holding. | Met | `pnpm db:seed`, `tests/seed.test.ts`, `docs/ru/demo/accounts.md` |

Demo: sign in as protocol office, add a department, switch language, show the log entry and run chain
verification. Automated in `e2e/demo-path.spec.ts`; the owner's walkthrough is `docs/ru/demo/stage-0.md`.

Definition of done: items 2–6 are met. Item 2: run 48987297826 (commit `97e12a4`, with the review fixes)
passed the `check` and `e2e` jobs, and run 49139940348 (commit `42a9a0e`) passed `compose-smoke` as well.
Items 3–6: `docs/ru/OBZOR.md`, `docs/ARCHITECTURE.md` §12, `docs/DATA_MODEL.md` §7, `docs/ru/demo/stage-0.md`.
Item 1 waits for the demonstration to the owner.

## Stage 1 — Funnel MVP (web)

Goal: a topic travels from a web form to a decision, and the author sees it.

Progress: started 2026-12-13; the plan is `docs/plans/stage-1.md` (15 slices plus the walking skeleton 1.1a).
Slice 1.1, platform rails, is done (2026-12-14); by itself it meets none of the criteria below. Its CI jobs
(`check`, `e2e`, `compose-smoke`, the path filter) were green on GitHub in run 49209129823 (commit `8633788`).
Open from it: a second reviewer for the audit migrations `20261213110000` and `20261213150000` (ADR 0007), and
the rest of finding DL-F05, which goes to the security fix round after Stage 1 (`docs/security/stage-0-check.md`).
Slice 1.1a, the walking skeleton (a throwaway spike), is done (2026-12-14); it meets none of the criteria below
either. It proved the path app → outbox → worker → sandbox process → object store → audit entry → second step,
a worker crash between the steps, and a sandbox with no network or host files; dispatch takes about 2 s per step
(the queue's poll). With its 24 review defects fixed or handed to slices 1.8 and 1.9 as dated notes, all four CI
jobs were green in run 49222406120 (commit `9060a7d`), the skeleton included. Open from it: a seccomp filter and
the sandbox container's checks (slice 1.9), and a database rule that accepts a dashed phone number or a name as a
worker's short code (DL-F05, security fix round). Details: `docs/research/12-stage-1-spikes.md`.
Slice 1.2, consent v3, one AI-route function and the rights register, is done (2026-12-14); it closes the consent
part of the first criterion below. The join form shows the consent wording v3 and the AI notice with an explicit
choice, neither option preselected, and no cross-border tick while the foreign path is off. A person whose consent
names an older wording, or who withdrew it, is sent to re-acceptance before the submission entry `/submit`.
Cabinet → Privacy turns AI review on or off and files requests; Office → Requests answers them. `decideAiRoute`
reads only live consents and switches. Checked by `e2e/consent-v3.spec.ts` at 360 px; all four CI jobs were green
in run 49234492787 (commit `eede846`). Its review found 20 defects; 19 are fixed, each shown to exist first, and one
(the database does not require the audit entry of a register change or a withdrawal) is recorded next to DL-F05
for the security fix round (`docs/plans/stage-1.md` slice 1.2, "Done"). Since then the consent wording is v4
(`draft-2026-12-14.4`), withdrawing the personal-data consent also turns AI review off, Privacy shows the AI notice
before AI review is turned on, a request cannot be refused until slice 1.3 brings the reason, and the due date
comes from approved settings only. All four CI jobs were green in run 49243183499 (commit `c50b8e9`). Open from
it: the pilot blockers on the consent texts and the request period below, three new questions for the lawyers
(`docs/plans/stage-1.md` §L items 32 to 34), and the submission form itself (slice 1.3).
Slice 1.3, the topic core, is done (2026-12-14). It closes the text-input part of the first criterion, the
fourth (card, clarifying questions, author confirmation, topic ID) and the first half of the ninth (own topics
and their stage; the decision and its reason come with slice 1.4). An author types a proposal; fixed rules, not a
model, prefill amount, currency, date and company, each with its source in the text. The detected language of
the original is shown for the author to confirm or change. The rules ask for missing fields, up to the limit in
the settings (a draft value). Confirmation registers the topic as `T-YYYY-NNNNNN`, numbered without gaps per
calendar year. The worker then records "Not AI-assessed", because AI is off in the settings. The protocol office
sees the topic in a read-only routing queue, and can now refuse a rights request with a reason from the
dictionary and a reply the person reads in Privacy. Checked by `e2e/submit-text.spec.ts` (360 px, the C3
refusal, the `en-XA` pseudo-locale) and `e2e/stage1-demo.spec.ts`. All four CI jobs were green in run
49272947017 (commit `b3a8f31`), with 26 end-to-end tests passed and none skipped. Its review found 19 defects;
all are fixed, each reproduced first (`docs/plans/stage-1.md` slice 1.3, "Review" and "Done"). The database now
checks live consent at every intake step, builds the topic from the confirmed draft only and refuses a database
that is not UTF-8; the topic page shows the author's own text as a logged read; the author always reads the
reason a rights request was refused, a parent company's reason included. All four CI jobs were green in run
49314569912 (commit `e02c2c1`). Open from it: the Kazakh words of the prefill and the language proposal and the
list of removed invisible characters, which no reviewer has checked yet; detection accuracy on real short texts
(research 12, "Slice 1.3, part A2"); the second reviewer of three migrations that touch the audit log
(`docs/plans/stage-1.md` §L item 35); the Sources disclosure on the card review and resubmission (slice 1.4);
the optional service worker (slice 1.15).
Slice 1.4, the human funnel, is done (2026-12-14). It closes the seventh
criterion (manual routing by the protocol office with a system proposal), the eighth (take, rework, reject with a
reason, escalate, with a conflict-of-interest declaration before deciding) and the second half of the ninth (the
decision and its reason in the author's cabinet), and the human path of the eleventh in part: while machine
translation is off, a card not in English is routed only with an English title and summary that a person writes.
The proposal comes from fixed rules (company from the card, line by keyword, the one eligible curator or the
line's default), with its explanation, and the protocol office decides. The curator sees the author as a role and
a company; the parties are shown only at the conflict step, and that view is logged. A rejection needs an active
reason the author may see and a comment, both shown to the author; the top executive resolves escalations from the
decision queue; the author resubmits a returned topic, and a changed company sends it back to routing. Checked by
`e2e/human-funnel.spec.ts` (360 px and the `en-XA` pseudo-locale) and `e2e/stage1-demo.spec.ts`; CI passed on
part B (run 49351134869, all four jobs). Its review found 15 defects (one reported twice): 13 are fixed, each
reproduced first; the missing English title and summary of a plainly resubmitted version is marked on the staff
view, its step handed to slice 1.14; a read event lost in a rolled-back savepoint is documented under DL-F05
(`docs/plans/stage-1.md` slice 1.4, "Review fixes" and "Done"). The database now refuses a funnel change committed
without its audit entry, shows an author's name and e-mail only to the protocol office and the auditor, keeps the
escalation note from the author and the author's ID from the top executive's log extract, and refuses a comment
without a letter or a digit; the pseudo-locale test covers every funnel screen in `en-XA` and `ar-XB`. All four
CI jobs were green in run 49365658378 (commit `30091fa`), with 32 end-to-end tests passed and none skipped. Open from
it: the Russian and Kazakh strings awaiting the holding's review, the opaque author ID still readable by the
application role (DL-F05, security fix round), a keyword field in Office → Dictionaries (slice 1.5), escalation
due times once a work calendar is approved, scores in the decision form (slice 1.7), and the English step for a
plainly resubmitted version (slice 1.14).

Acceptance criteria:
- Web form (PWA): consent, in-browser audio recording, file upload, text input.
- Transcription through the `SttEngine` interface (engine chosen by the bake-off; until then a pluggable default flagged "provisional").
- Document text extraction with page, slide and sheet references; antivirus scan; sandboxed parsing.
- Topic card, up to 3 clarifying questions, author confirmation, topic ID.
- Tema-meter with criterion scores, code-computed total, reasons linked to quotes or pages, flags, confidence; `evals/` set with at least 25 fictional reference topics in three languages, including injection attempts; eval run in CI.
- Duplicate search across past topics.
- Manual routing by the protocol office with a system proposal.
- Curator actions: take, rework, reject with reason, escalate; conflict-of-interest declaration before deciding.
- Author cabinet: own topics, stage, decision, reason.
- Basic executive dashboard: funnel, decision queue, overdue list.
- Original + canonical English stored; card shown in the reader's language with "show original".

Demo: record a voice note in mixed Kazakh-Russian, attach a deck, confirm the card, decide as curator, see the result as author.

## Stage 2 — WhatsApp

Precondition: a WhatsApp Business number and a verified legal entity (question 7). Template approval
by Meta takes calendar time, so template submission starts at the beginning of this stage.

Acceptance criteria:
- `ChannelAdapter` for WhatsApp Cloud API: verified webhooks, idempotent processing, media download to our storage.
- Intake dialogue identical to the web form; hand-off to the web form for large or confidential material.
- Message templates in EN, RU, KK for every out-of-window notification; fallback rules when a template is not approved.
- Status notifications and "where is my topic?".
- Content minimisation by confidentiality level.
- A compliance note showing the bot stays a narrow business workflow.

Demo: scan a QR, send a voice note, confirm the card in chat, receive the curator's decision.

## Stage 3 — Protocol agent

Acceptance criteria:
- SLA clock on a working calendar; pre- and post-deadline reminders; escalation on repeat breach.
- Daily and weekly digests per role in the recipient's language; quiet hours and frequency settings.
- One-page topic brief; "next step" proposals for idle topics.
- Human confirmation for any action on someone's behalf.
- Morning executive digest in WhatsApp.

Demo: fast-forward the clock on seed data and watch reminders, escalation and the digest.

## Stage 4 — Money and game

Acceptance criteria:
- Money events with finance confirmation; expected vs. confirmed money on the dashboard by company and line.
- Attribution shares per closed topic.
- Author, curator and department ratings from versioned, visible formulas; levels.
- Anti-gaming rules; two-key rule above the approved threshold.
- Time-savings calculator with assumed, baseline and measured columns.

Demo: close a topic with confirmed money and see ratings and the dashboard change.

## Stage 5 — Hardening

Acceptance criteria:
- SSO with the holding's identity provider; mandatory 2FA.
- Affiliation register and automatic author ↔ decider cross-check; conflict-of-interest report.
- Tema-meter calibration report (predicted band vs. outcome).
- Integrations agreed in question 9 (mail, calendar, 1C / ERP).
- Additional locales through the catalog workflow; RTL screenshots.
- Security review, backup and restore drill, load test, penetration test by a third party chosen by the holding.
- "Topics outside protocol" report in use.

## Critical path and external dependencies

| Dependency | Needed by | Lead time risk |
|---|---|---|
| Hosting decision and environment (question 5) | Stage 0 deployment | Procurement and security approval |
| AI data policy (question 6) | Stage 1 scoring and transcription | Determines external vs. self-hosted models and hardware |
| 20–30 anonymised voice notes | Speech-to-text choice (Stage 1) | Collection and anonymisation effort |
| Meta business verification and number (question 7) | Stage 2 | Verification and template approval are outside our control |
| Lawyer review of consent text, retention and cross-border transfer | Before any real personal data enters the system | Legal calendar |
| Human review of the consent and AI-notice texts in every offered locale; Russian and Kazakh are machine drafts (`docs/plans/stage-1.md` §L item 27). The English wording v4 (`draft-2026-12-14.4`) also awaits the lawyers' approval and still has placeholders (§L items 32 and 33) | Pilot: production start-up refuses with `consent_text_unreviewed` and `consent_wording_unapproved` (slice 1.2); every other deployment shows "Draft wording — awaiting legal review" and, in Russian and Kazakh, "Draft translation — awaiting human review" on the consent screens | A native reviewer must be named |
| Response period and legal basis of data-subject requests (`docs/plans/stage-1.md` §L item 5); research 03 records different working-day periods by kind | Pilot: production start-up refuses with `dsr_response_days_unset`; until then every request shows "Due date not set — legal input pending" (slice 1.2) | Legal calendar |
| A live evaluation run of the chosen model; none exists, because no API key is available to the build or CI (`docs/plans/stage-1.md` §A.2, §L items 1 and 23) | Switching on the foreign model path; until then the pilot runs without it | Needs the lawyers' answer on cross-border transfer and a key |
| Identity provider details (question 9) | Stage 5, can be pulled earlier | IT calendar |

## Risks

| Risk | Mitigation |
|---|---|
| Mixed Kazakh-Russian speech is transcribed poorly | Bake-off before choosing; engine behind an interface; author confirms the card; text input always available |
| People keep using the back door | "No ID — no budget" rule from leadership; outside-protocol report; make submission faster than a phone call |
| AI score is trusted too much or gamed | Advisory only; reasons with quotes; evals with injection cases; calibration report; code-computed total |
| WhatsApp policy or pricing changes | Channel abstraction; web form always available; templates kept minimal |
| Legal requirements shift (personal data, AI) | Compliance skill with dated sources; re-check at every stage; lawyers confirm before go-live |
| Scope creep before the first working slice | Vertical slices; anything not in the stage's acceptance criteria waits |
