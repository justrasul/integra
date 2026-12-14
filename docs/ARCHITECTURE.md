# TEMA — Architecture

Status: **approved 2026-12-12**; implemented from Stage 0. Decisions are recorded in [`adr/`](adr/); this
document shows how they fit together. Evidence is in [`RESEARCH.md`](RESEARCH.md).

## 1. Shape in one paragraph

TEMA is a **modular monolith in TypeScript** (one web process, one background worker, same code)
with **PostgreSQL** as the single source of truth for data, vectors, job queue and audit log, an
**S3-compatible object store** for originals, and one **sandboxed Python worker** for document
parsing and speech-to-text. Everything external — messenger, speech engine, language model,
storage, identity provider — sits behind a port, so each can be swapped without touching the core.
All of it runs in containers inside Kazakhstan and can be moved from a cloud to the holding's own
servers by redeploying.

## 2. System context

```mermaid
flowchart TB
  author([Author<br/>partner or employee])
  staff([Curator, department,<br/>top executive])
  office([Protocol office,<br/>auditor, finance])

  subgraph KZ[Inside Kazakhstan]
    tema[TEMA]
    idp[Holding identity provider<br/>Stage 5]
    selfllm[Self-hosted models<br/>speech, confidential LLM]
  end

  wa[WhatsApp Cloud API<br/>Stage 2]
  llm[External model API<br/>redacted text only]
  tsa[Timestamp authority and<br/>write-once storage<br/>hashes only]

  author -- web form / PWA --> tema
  author -. WhatsApp .-> wa -.-> tema
  staff -- web cabinet --> tema
  office -- web cabinet --> tema
  tema --> idp
  tema --> selfllm
  tema -- redaction gateway --> llm
  tema -- daily checkpoint --> tsa
```

## 3. Containers

```mermaid
flowchart LR
  subgraph edge[Edge]
    proxy[Reverse proxy<br/>TLS, rate limits]
  end
  subgraph app[TypeScript monolith]
    web[Web process<br/>UI, API, webhooks]
    worker[Worker process<br/>jobs, schedules, agent]
  end
  subgraph py[Sandbox: no network]
    docs[Python worker<br/>parsing, OCR, speech]
    av[Antivirus service]
  end
  pg[(PostgreSQL<br/>data, vectors, queue, audit)]
  s3[(Object storage<br/>originals, audio, renders)]
  gw[Redaction gateway<br/>and transfer ledger]

  proxy --> web
  web --> pg
  web --> s3
  worker --> pg
  worker --> s3
  worker --> gw
  docs --> s3
  docs --> av
  worker -- jobs via PostgreSQL --> docs
```

The web process never calls a model or parses a file; it stores, enqueues and reads. Slow and risky
work happens in the workers.

## 4. Modules and their boundaries

| Module | Responsibility | May depend on |
|---|---|---|
| `access/` | Authentication, access codes, policy module, row-level security context | `audit` |
| `audit/` | Append-only log, hash chains, checkpoints, verifier | — |
| `config/` | Versioned dictionaries, settings, the work calendar, AI data policy | `audit`, `i18n` |
| `i18n/` | Catalogs, locale registry, formatting (content translation moves to `content`) | — |
| `llm/` | `LlmProvider` port, routing by task and confidentiality, redaction gateway, transfer ledger, cost telemetry | `audit`, `config` |
| `content/` | Content texts and their translations | `audit`, `config`, `i18n`, `llm` |
| `stt/` | `SttEngine` port and client to the speech service | — |
| `documents/` | Attachment storage, scan and parse orchestration, `DocumentChunk` | — |
| `pipeline/` | Stages, transitions, SLAs, decisions, two keys, conflict declarations | `access`, `audit`, `config`, `content` |
| `intake/` | Channel-neutral submission dialogue, consent, clarifications, card confirmation, topic ID issue | `access`, `audit`, `config`, `content`, `llm`, `pipeline` |
| `routing/` | Proposal of company, line, curator and department from dictionaries | `audit`, `config`, `pipeline` |
| `scoring/` | Tema-meter: card extraction, criterion scoring, quote verification, totals, duplicates, evals | `audit`, `config`, `content`, `intake`, `llm` |
| `analytics/` | Dashboards, funnel, time-savings measurement, calibration report | `access`, `audit`, `config`, `pipeline` (read models only; widened in slice 1.5, see below) |
| `channels/` | `ChannelAdapter` port; web and WhatsApp adapters; outbound messages and templates | `i18n`, `audit` (not built in Stage 1) |
| `agent/` | Reminders, escalations, digests, briefs, status answers | `pipeline`, `channels`, `llm` (not built in Stage 1) |
| `money/` | Money events, attribution, ratings, levels | `pipeline`, `audit` (not built in Stage 1) |

Modules talk through exported functions, never through each other's tables. This is the table of
`docs/plans/stage-1.md` §D.1, entered whole in slice 1.1 so that no later slice widens it
quietly. `tests/module-deps.test.ts` parses every import under `src/` (static, re-export and dynamic) and fails
on an edge the table does not allow; planted illegal imports in the same test prove that it fails. Its rules:

- **Platform leaf files.** Every module may import `src/platform/*`; nothing under `src/platform/` imports a
  module, an app or a composition root. Shared types live there so that no module imports another for them:
  `locator.ts` (`Locator`), `text-segment.ts` (the `TextSegment` brand and its mint functions),
  `sandbox/` (the `SandboxRunner` port and its contract), `object-store/` (the `ObjectStore` port, slice
  1.1a), `work-calendar.ts`.
- **Access leaf files.** `access/policy.ts` and `access/types.ts` import only `src/platform`, so any module may
  use the role matrix and the `Actor` type without depending on the rest of `access`.
- **The independent verifier** (`src/cli/audit-verifier`) imports nothing else in `src/`; `audit` ("verify
  now") and the seed may call it.
- **Composition roots** (`src/worker`, `src/cli`, `src/instrumentation.ts`, `src/startup-facts.ts`) may import
  any module. **Apps** (`src/app`, `src/components`) import a module only through its `index.ts`.
- **`demo/`** is the seed's composition module: it imports other modules through their `index.ts` only, and
  no module imports it.
- **Database roles follow processes, not modules.** The web application runs as `tema_app`, with `tema_auth`
  for sign-in and `tema_auditor` for "verify now". In the worker, the pipeline handlers run as `tema_worker`,
  pg-boss and the outbox dispatcher as `tema_queue`, and the two audit jobs as `tema_app` (§12 "Processes";
  the slice 1.1 amendments of ADR 0001 and ADR 0007).

**Stage 0 edges outside the table.** Two edges exist since Stage 0 and are allowed by the test with their
reason until they are decided: `access → config` (access codes read their lifetime and limits from the
effective settings) and `access → i18n` (locale checks, the user-preference source, the consent texts). The
test fails if one of them is no longer used, so a removed edge does not stay allowed.

**Widened on 2026-12-14 (slice 1.5).** `analytics` may also import `audit` and `pipeline` (§D.1 of the Stage 1
plan, dated note). The executive "Today" screen and the registry write one read event per load
(`audit`: `recordView`, `dashboard.viewed`, `registry.viewed`), and they reuse the pipeline's read side instead
of copying it: the decision-queue rows of slice 1.4 (`decisionQueueRowsIn`), card titles (`cardTitlesIn`),
the staff topic list (`listStaffTopicsIn`) and the state machine (`transitionTarget`, for the stages a
release reaches). `analytics` reads no other module's tables: its own SQL is the three dashboard functions
(`tema.dashboard_funnel`, `tema.dashboard_queue`, `tema.dashboard_overdue`, migration `20261214232100`) and
the settings and calendar loaders of `config`. Overdue topics are computed in `src/modules/analytics/overdue.ts`
with the `WorkCalendar` port. Meeting marks are a pipeline action (`src/modules/pipeline/meetings.ts`), not an
analytics one.

## 5. Ports

| Port | Purpose | First adapter | Later adapters |
|---|---|---|---|
| `ChannelAdapter` | Receive and send messages and media | Web form | WhatsApp, Telegram, e-mail |
| `SttEngine` | Audio to text with segments and confidence | Open baseline (provisional); the port and the test double `FixedSttEngine` exist since slice 1.1a (`src/modules/stt/`) | Bake-off winner |
| `DocumentParser` | File to chunks with provenance | Python worker pipeline | — |
| `LlmProvider` | Structured generation, by task | Anthropic API | Self-hosted OpenAI-compatible endpoint; other providers |
| `Embedder` | Text to vector | Self-hosted multilingual model | — |
| `ObjectStore` | Originals, audio and derived artifacts under ID-keyed paths (`src/platform/object-store/port.ts`, slice 1.1a; S3 semantics) | `FsObjectStore` (`fs.ts`, slice 1.1a; development, test and demo only): no link followed, atomic write through a temporary file and rename, explicit modes, every directory and object owned by the worker with no group or other access | S3-compatible store in Kazakhstan (slice 1.8); SeaweedFS on own servers |
| `IdentityProvider` | Staff sign-in | Local accounts with 2FA | Holding's OpenID Connect |
| `Witness` | External anchor for log checkpoints | Write-once bucket and auditor mailbox | Timestamp authority |
| `Clock` and `WorkCalendar` | Time and working days | System clock; `WorkCalendar` (`src/platform/work-calendar.ts`) from the approved `calendar` config version in the settings time zone | Test clock for demos |
| `SandboxRunner` | Parse, OCR, transcribe and embed untrusted files out of process | Contract in slice 1.1 (`src/platform/sandbox/`); since slice 1.1a `ProcessSandboxRunner` (`process.ts`: new network, mount, IPC and UTS namespaces, a chroot into a root built per job with its own `/tmp` and a `/proc` that shows only its own processes, an unprivileged user without capabilities through setpriv, rlimits, a wall-clock kill, death with the worker, and a self-check at start-up; development and test only, generated fictional fixtures only), the spool rules (`spool.ts`), the file checks shared with `FakeSandboxRunner` (`files.ts`) and the fake itself | The compose runner with the sandbox container (slice 1.9) |
| `JobQueue` | Enqueue a pipeline job in the transaction of the change that causes it | `OutboxJobQueue` (`src/platform/jobs.ts`, slice 1.1): a `tema.job_outbox` row, handed to pg-boss once by the dispatcher on `tema_queue` | — (`InMemoryJobQueue` is the unit-test double) |

Adapters are chosen by one environment variable per port (`src/platform/adapters.ts`; the list is in
`.env.example`); `JobQueue` has no variable, because application code always uses the outbox. Test doubles
(`fake`, `fixed`, `replay`) and the file-system object store are allowed only in development, test and demo;
staging and production refuse them, and need each variable set. The web process (`src/instrumentation.ts`)
and the worker run the start-up checks (`src/platform/startup-checks.ts`, facts read by `src/startup-facts.ts`)
before they serve or take work: adapter refusals in every deployment; outside development, test and demo
(since the slice 1.1 review) also the object store's in-country attestation, the office-suite floor and the
pilot blockers of `docs/plans/stage-1.md` §D.2, read from approved settings only (since the slice 1.2 review), and
the check that the consent wording the code offers (`ACCESS_DEFAULTS.consentTextVersion`) is the one
`tema.current_consent_text_version()` reports (`consent_version_mismatch`), and, since the slice 1.3 review, that the
database is UTF-8 (`database_not_utf8`; migration `20261214200000` refuses another encoding in every deployment). A refusal is one fatal log line and
exit code 1. The logger serialises errors itself (`serializeError` in `src/platform/logger.ts`, slice 1.2
review): a database error keeps its SQLSTATE and the names of the constraint, table and column, never its
message or detail, which can quote a value; any other error keeps its type, message, code and stack.

## 6. Main scenario: a topic from voice note to decision

```mermaid
sequenceDiagram
  autonumber
  actor A as Author
  participant W as Web / channel
  participant I as Intake
  participant P as Python worker
  participant S as Scoring
  participant L as LLM gateway
  participant D as Database + audit
  actor C as Curator

  A->>W: Access code, consent, voice note, files
  W->>D: Store submission, originals to object storage
  W->>P: Job: scan, parse, transcribe
  P-->>D: Transcript segments, document chunks, risk report
  I->>L: Extract card (redacted, labelled data)
  L-->>I: Structured card
  I->>A: Up to 3 questions, then "here is how we understood you"
  A->>I: Confirms or edits
  I->>D: Topic created, public ID issued (audited)
  S->>L: Criterion levels with quotes, several runs
  S->>S: Verify quotes, compute total, band, confidence
  S->>D: Score, flags, duplicates (audited)
  D-->>C: Routing proposal, card in cabinet, notification
  C->>D: Conflict declaration, then decision with reason
  D-->>A: Status, decision and reason in the author's language
```

## 7. Data and AI boundaries

Three questions decide where a piece of content may go: its confidentiality level, whether it
contains personal data, and whether the destination is in Kazakhstan.

| Content | C1 Normal | C2 Confidential | C3 Strictly confidential |
|---|---|---|---|
| Raw audio, original files | In-country only | In-country only | In-country only |
| Redacted text to an external model | Allowed (owner decision 6), logged in the transfer ledger | Only if lawyers and the owner allow; default self-hosted | Never |
| Speech-to-text | In-country | In-country | In-country, self-hosted |
| Embeddings | Self-hosted, one model for all levels | Same | Same |
| Messenger content | Short card | ID, title, link | Link only |

The redaction gateway replaces names, ID numbers, phones, e-mails, addresses and bank details with
tokens before any external call; the token map stays in Kazakhstan; every outbound call is recorded
with topic ID, destination, model and a redaction report. See ADR 0004.

## 8. Security architecture in brief

- **Identity:** access codes for authors (ADR 0010); staff through the identity provider with a
  second factor; database-backed sessions.
- **Authorisation:** one policy module plus row-level security for company isolation and the
  confidentiality ceiling (ADR 0006).
- **Integrity:** insert-only business records; hash-chained audit log with external checkpoints (ADR 0007).
- **Untrusted input:** files parsed in a sandbox with no network; model input treated as data; the
  scoring model has no tools; outputs validated and rendered as plain text (ADR 0005, 0011).
- **Secrets:** environment-injected, never in the repository; separate keys for audio, documents and backups.
- **Encryption:** TLS everywhere; storage encryption; certified cryptography if the security service requires it.
- **Operations:** backups with a restore drill, error tracking and metrics self-hosted, breach
  runbook with the one-working-day notification in mind.

## 9. Deployment

- **Pilot:** Docker Compose on virtual machines in a Kazakhstan cloud: reverse proxy, web, worker,
  Python worker, antivirus, PostgreSQL (managed or self-run), object storage (provider S3).
- **Later:** the same images on the holding's servers; SeaweedFS replaces provider S3; GPU node for
  speech and the confidential model path.
- **Environments:** local (one command), staging with fictional seed data, production. Real personal
  data only in production, only in Kazakhstan.
- **Stage 0 as built:** §12. The hosting choice is ADR 0008, still open.

## 10. Quality attributes and how they are tested

| Attribute | Mechanism | Test |
|---|---|---|
| Company isolation | Row-level security | Integration test that tries to read across companies and must fail |
| Log integrity | Hash chain and checkpoints | Verifier in CI; tamper test that must be detected |
| Scoring stability | Criterion levels, medians, code-computed totals | Eval set as a release gate |
| Injection resistance | Layered defence | Injection pairs in the eval set |
| Language quality | Catalog lint, pseudo-locale, screenshots | CI checks in EN, RU, KK and one right-to-left locale |
| Portability | Containers, S3 API, plain PostgreSQL | Staging runs on a second provider or bare VM before go-live |
| Speed for the executive | Server rendering, read models | End-to-end test: three taps from queue to decision on a phone viewport |

## 11. What is deliberately not built

Microservices, Kubernetes for the pilot, a separate search engine, a separate vector database, a
message broker, native mobile apps, model fine-tuning. Each can be added when a measured need appears.

## 12. Stage 0 as built (2026-12-12)

Sections 1–11 are the target design. This section records what the code does at the end of Stage 0;
where the two differ, this section describes the code. Commands are listed in `CLAUDE.md`, operations
in `docs/OPERATIONS.md`, the schema in `docs/DATA_MODEL.md` §7.

### Processes

| Process | Entry point | Database roles | Does |
|---|---|---|---|
| Web app | `src/app/` (Next.js App Router, standalone output) | `tema_app`, `tema_auth`, `tema_auditor` (only for "verify now") | Pages, server actions, the authentication endpoints |
| Worker | `src/worker/main.ts` (`pnpm worker`) | queue handle `tema_queue` (pg-boss and the dispatcher); application handle `tema_app` (the audit jobs); pipeline handle `tema_worker`; `tema_auditor` for verification (slice 1.1) | pg-boss queue in schema `pgboss`; jobs `audit.checkpoint` and `audit.verify`; the outbox dispatcher; the eleven pipeline queues with their dead-letter queues; since slice 1.3 one pipeline handler, `scoring.score`, which records "Not AI-assessed" while no model is called |
| Command-line tools | `src/cli/` (`pnpm db:*`, `audit:*`, `i18n:*`, `licences:check`, `consent:archive`) | per command; only setup uses the administrator and owner roles | Bootstrap, migrations, seed, verification, catalog and licence tooling |

There is no Python worker service, antivirus, model access or reverse proxy yet; they arrive with
later stages (`docs/ROADMAP.md`) and the pilot deployment. Since slice 1.1a the sandbox entry point
(`sandbox/tema_sandbox/main.py`, an `echo` task only) runs once per job under `ProcessSandboxRunner` in
development and test (refused in demo, staging and production), and the object store exists as
`FsObjectStore` (refused in staging and production); see `src/platform/adapters.ts`.

### Modules

| Module | Built in Stage 0 | Depends on |
|---|---|---|
| `src/platform/` | Environment schema (`env.ts`; `workerEnv()` for the worker), one connection pool per database role, `withActor` (a transaction that sets `tema.actor_id`), logger (with its own error serialiser since the slice 1.2 review), clock, UUIDv7, typed schema, database administration for the tools, co-brand pack loader, the `JobQueue` port (`jobs.ts`: `OutboxJobQueue`, `InMemoryJobQueue`, the payload schemas); from slice 1.1 also adapter selection (`adapters.ts`), the start-up checks (`startup-checks.ts`), `WorkCalendar` (`work-calendar.ts`) and the leaf types `Locator`, `TextSegment` and the `SandboxRunner` contract; from slice 1.1a the `ObjectStore` port with `FsObjectStore` (`object-store/`), `ProcessSandboxRunner`, `FakeSandboxRunner` and the spool rules (`sandbox/`) | — |
| `src/modules/i18n/` | Locale registry from `locales/*/locale.json`, catalog loading, negotiation (the person's setting, then the cookie `tema_locale`, then the browser, then the configured default), formatting, bidirectional isolation, fonts, lint and pseudo-locale tooling; since slice 1.3 the lint also scans the functions and views of the migrations and the server modules for display text (`tooling/display-text.ts`) | `platform` |
| `src/modules/audit/` | Canonical JSON, personal-data guard, `appendAudit` over `audit.append`, read events and sealing, checkpoints, `FilesystemWitness` and the time-stamp and write-once ports, log queries (consent and rights-request entries only for the protocol office and the auditor, since the slice 1.2 review), "verify now"; from slice 1.2 the typed body builders of the Stage 1 actions (`bodies.ts`) and the read-lane views with `recordView` (`read-views.ts`); slice 1.3 adds the intake actions and the views `topic.viewed`, `topic.sources_viewed` and `routing.queue_viewed`; slice 1.4 adds the funnel actions (`topic.routed`, `topic.rerouted`, `content.canonical_written`, `conflict.declared`, `topic.taken`, `topic.returned`, `topic.rejected`, `topic.escalated`, `topic.escalation_resolved`, `topic.resubmitted`) with their builders, the views `topic.viewed.card` (label `topic.viewed`, view `card`), `topic.author_viewed`, `submission.sources_viewed`, and `topic.parties_viewed` and `audit.log_viewed`, which their SQL functions write themselves (`writer: 'database'`, never `recordView`), and the log extract `getTopicLogExtract` over `audit.topic_extract` (`topic-extract.ts`); part B adds the decision queue's view `decision.queue_viewed` and `listTopicReadEvents`, the reads of one topic for the auditor's log page | `platform`; `access/policy` and `access/types` (leaf files) for the screens that read the log |
| `src/modules/access/` | Better Auth set-up and HTTP allowlist, sessions and actors, policy (`can`, `authorize`, role matrix; from slice 1.1 also record attributes, relation predicates that fail closed, and self actions taken as the person, not under a role; `RELATIONS` is empty until a slice lists a topic action), access codes and redemption, memberships, rate limits, consent texts, SSO port (stub); from slice 1.2 consent v3 (`consent.ts`: grant, withdraw, the live state from `tema.live_consents`, each change under the person's consent lock, and withdrawing personal data withdraws the AI and cross-border consents with it; since slice 1.3 `liveConsentsIn` and `currentPersonalDataConsentId` read them inside a caller's transaction; `consent-review.ts`: the review state of the wording and the draft banners) and the rights register (`dsr.ts`; since slice 1.3 `closeDsr` also refuses, with a reason of `tema.rejection_reasons` and a reply the person reads, which the caller's `writeResponse` (the content module's `writeDsrResponse`) stores in the same transaction, so `access` does not depend on `content`) | `audit`, `config` (access-code settings), `i18n`, `platform` |
| `src/modules/llm/` | Slice 1.2: the one AI-route function `decideAiRoute` (`route.ts`, pure, no imports beyond `platform`) and the mapping from the database rows to its inputs. The gateway that calls it, the redaction gateway and the transfer ledger arrive in slices 1.6 and 1.7 | `platform` |
| `src/modules/intake/` | Slice 1.3: the author's submission before it is a topic, typed text only: `createSubmission` (policy, consent checked again, C1 by default, C2 only with `intake.acceptHigherLevelsManualOnly` and then manual-only, C3 refused, the AI-route snapshot), `submitTypedText` (paragraph segments with locators, the rule draft of the card with its field sources, rule-chosen clarifying questions up to the configured limit), `answerQuestion`, `markReadyForConfirmation`, `editCard`, `confirmSubmission` (calls `registerTopic`), the author's views `getOwnSubmission`, `listOwnOpenSubmissions`, `getIntakeOptions`, and the segment viewer `getTopicSources`; since slice 1.4 the sources on the card review (`getSubmissionSources`, read event `submission.sources_viewed`) and the resubmission of a returned topic (`resubmit.ts`: `resubmitCard` writes the author's new latest draft, then calls the pipeline's `resubmitTopicIn` in the same transaction). The rule prefill (`prefill/`: amounts with scale words and currencies, dates and periods, dictionary matches, in Russian, Kazakh and English) is pure and table-driven. Every step checks the author's live consent first (`requireLiveConsent`, under the person's consent lock; the database checks it again, `TS003`, `TT019`) and writes its log entry on the submission company's chain, role `author`, in its transaction (the state moves `submission.processing_started` and `submission.clarification_requested` included); past dates are dropped against the transaction's date; no model is called | `access`, `audit`, `config`, `content`, `llm` (the route decision), `pipeline` |
| `src/modules/config/` | Six versioned dictionaries with history, settings documents with proposal and approval (schema versions 1 and 2 as a discriminated union; a proposal is always version 2; a stored version 1 is read through `upgradeSettings()` with the safe defaults and never rewritten), validation, effective settings, the AI switches in force (`getAiSwitches`), the registry of settings keys SQL may read (`settings-keys.ts`, mirrored by `tema.setting_keys()`), work calendar versions (`calendar.ts`, slice 1.1); since slice 1.4 the reference reads the routing rules need (`reference.ts`: `activeCompanyIds`, `activeBusinessLines` with `keywords_i18n`) | `audit`, `access/policy`, `i18n`, `platform` |
| `src/modules/stt/` | Slice 1.1a: the `SttEngine` port and `FixedSttEngine` only (slice 1.11 completes it) | `platform` |
| `src/modules/pipeline/` | Slice 1.3: the state machine (`state-machine.ts`, the same table as `tema.topic_transition_allowed`, compared case by case in `tests/pipeline-state-parity.test.ts`), the topic ID (`topic-id.ts`, the same string as `tema.format_topic_id`), the card fields (`card-fields.ts`, the same rules as `tema.is_card_fields`), registration (`topics.ts`: `registerTopic` writes the topic, its first card version, the card texts through `content`, the `register` transition, the log entry `topic.registered` and the job `scoring.score`, all in the author's confirming transaction) and the manual-only assessment (`assess-manual.ts`: `assessManual`, run by the worker as the system, logs `topic.assessed`); the read lane (`read.ts`: the author's topic page `getOwnTopic` and cabinet `listOwnTopics`, the read-only routing queue `listRoutingQueue`, and `topicReadAccess` for the intake module's segment viewer; each records its read event before it reads). Slice 1.4: the topic row as policy and state machine see it (`topic-row.ts`; `topicReadAccess` now reads every staff reader of `tema.topic_visible_to_actor`), the staff topic view and the author-identity view (`staff-view.ts`, read events `topic.viewed` view `card` and `topic.author_viewed`; the author appears as a role and a company through `tema.topic_author_ref`), the conflict step (`conflicts.ts`: `getConflictParties` over `tema.conflict_parties`, `declareConflict`), decisions (`decisions.ts`: `decideTopic` take, rework, reject over `tema.decide_topic`, with the form's own "no conflict" declaration in the same transaction when none was made), escalation (`escalations.ts`: `escalateTopic`, due time from `deadlines.escalationResponse` on the work calendar), the human canonical English title and summary (`canonical.ts`), resubmission (`resubmit.ts`: `resubmitTopicIn` over `tema.resubmit_topic`, a new `scoring.score` job), the author's result (`getOwnTopic` returns the decisions of `tema.author_topic_decisions`) and the mapping of the topic functions' SQLSTATEs to catalog codes (`topic-errors.ts`). Every step authorises, checks the revision the form showed and writes its log entry in its transaction: staff entries on the topic's current company chain, the author's on the submission company's; since the review of slice 1.4 the database refuses the commit without that entry (`TJ001`). The topic row carries the author's ID only for the author and the system (`topicAuthoredBy` answers "is this person the author" for staff code) | `access`, `audit`, `config`, `content`, `platform` |
| `src/modules/content/` | Slice 1.3: originals of free text in `tema.content_texts` (`texts.ts`: `writeOriginal`, `writeCardOriginals`, `writeDsrResponse`, `readOriginals`, `readOriginalsOf`, `readContentText`) and the second mint of `TextSegment` (`toTextSegment`, card, decision and segment originals only; a reply to a rights request is never model input); the language proposal (`detect.ts`: script and stop words over the offered content locales, the largest part of a mixed text wins; it only proposes, the author decides; `replyLanguage` for a reply typed by the protocol office); `locale.ts` (`isStorableLocale`: stored text never carries a pseudo-locale, ADR 0009 amendment). Since slice 1.4 the human canonical English title and summary (`canonical.ts`: `writeHumanCanonical`, `readHumanCanonical`; the database decides who may write them and when, `TX004`, `TX009`). Since the review of slice 1.4 `words.ts` (`hasWords`: a letter or an ASCII digit, the rule of CHECK `content_texts_words`), and `created_by` of a content text goes to its writer only (and on rights-request replies). Translation and the reader view arrive with slice 1.14 | `platform` |
| `src/modules/routing/` | Slice 1.4: the pure routing rules (`rules.ts`: the card's proposed company, the line by name or keyword through a matcher the composition root passes in (the intake prefill's `matchDictionary`, so `routing` does not import `intake`), the curator when exactly one candidate or one line default is eligible, and an explanation of codes and counts only); the system's proposal (`propose.ts`: `proposeRouting`, run by the scoring job as the system, `routing.proposed`); routing by the protocol office (`confirm.ts`: `confirmRouting` over `tema.route_topic` with the human canonical texts when the card is not in English, `topic.routed` or `topic.rerouted` on the target company's chain; the loaders `getRoutingProposal` and `listRoutingCandidates`) | `audit`, `config`, `pipeline`; `access/policy` and `access/types` (leaf files) |
| `src/modules/demo/` | Demo mode guard, fictional holding and accounts, seed, the demo panel's one-time codes | `access`, `audit`, `config`, `platform` |
| `src/worker/` | Schedules (draft — to be approved), the two job registries (`jobs/audit-jobs.ts` on the queue handle, `jobs/pipeline-jobs.ts` on the pipeline handle, empty in slice 1.1; since slice 1.3 it holds `scoring.score` (`jobs/scoring-score.ts`), which calls `assessManual` with a reason derived from the submission's AI route and the author's consent at that moment (`settings_off`, `author_choice`, `consent_withdrawn`) and skips a topic that has moved on or no longer exists; since slice 1.4 it then runs the routing module's `proposeRouting` in the same transaction, so a registered topic and one resubmitted to another company get a proposal), the outbox dispatcher (`dispatcher.ts`), advisory lock, graceful stop; the throwaway walking skeleton of slice 1.1a (`spike-skeleton.ts`, `jobs/spike-skeleton.ts`, `pnpm spike:skeleton`; deleted in slice 1.9), which passes its handlers through `startWorker`'s `pipelineJobs` option | a composition root: `access`, `audit`, `config`, `intake` (the prefill matcher), `llm`, `pipeline`, `routing`, `stt`, `platform`, the verifier |
| `src/cli/audit-verifier/` | Independent verifier: chains, read batches, checkpoints, witness files | nothing in `src/` (own canonical JSON; a parity test compares it with `audit`) |
| `src/app/`, `src/components/` | Web screens and shared UI | the modules' exported functions and `platform` |

`access/policy.ts` and `access/types.ts` import only `platform`, so `audit` and `config` can use the
role matrix without a cycle through the rest of `access`. From slice 1.1 `tests/module-deps.test.ts` checks
these dependencies against the table of §4; `src/startup-facts.ts` is a composition root that reads the facts
the start-up checks need (settings, consent text, office-suite version) for the web process and the worker.

### How the parts talk

- **Screens to modules:** server components and server actions call module functions with the signed-in
  `Actor`. Each module checks the policy (`authorize`) and then runs its writes in `withActor`, so row-level
  security sees the same person. Hiding a menu entry is a courtesy; the server checks again.
- **Modules to the log:** every state-changing function writes its entry with `appendAudit` in the same
  transaction. Account-security changes made by the authentication library are logged by database
  triggers in its transaction; the library's sign-in is logged right after the session is created, and
  the session is deleted if that fails (`docs/DEPENDENCIES.md`, "Stage 0: as installed").
- **Authentication:** Better Auth answers `/api/auth/*` (a short allowlist, everything else 404) over its
  own pool as `tema_auth`; the application never reads the `auth_*` tables. Staff must have the one-time-code
  second factor (TOTP) turned on before any staff tool works; passkeys are a further way to sign in.
  Authors join only through an access code (`/join`).
- **Worker:** the worker schedules its two audit jobs in the holding's time zone from the effective
  settings, takes an advisory lock so only one worker runs them, writes checkpoints to the witness
  directory and logs `ALERT` lines when verification fails.
- **Enqueueing pipeline jobs (slice 1.1):** one path. Code that causes a job, in the app or in a pipeline
  handler, calls `JobQueue.send`, which inserts a `tema.job_outbox` row in its own transaction; a rollback
  removes the job with the change. The payload holds IDs, hashes, integer revisions and a trigger code
  only (Zod in code, a CHECK in the database). The dispatcher, on the worker's queue handle (`tema_queue`), locks undispatched rows (`FOR UPDATE SKIP LOCKED`), inserts each job through pg-boss `send` on the
  same transaction (pg-boss's `fromKysely` adapter) and marks the rows, so a job is handed over exactly
  once or not at all. It wakes on `LISTEN tema_job_outbox` and also polls. Only the dispatcher and the
  audit run-now call pg-boss `send` (`tests/job-enqueue-boundary.test.ts`); neither `tema_app` nor
  `tema_worker` has any privilege on schema `pgboss`, which belongs to `tema_queue` (ADR 0001, amendment of
  slice 1.1).
- **Intake (slice 1.3):** the author's steps run synchronously in the author's transaction: the typed text
  becomes segments, the rules draft the card from them and ask the missing critical fields (ask, amount,
  date, company) by catalog key, never by text. The intake module reads the settings the way the database's
  triggers read them, so the module and `tema.clarifying_questions_limit` never disagree. The author's text
  is data: it is stored as segments and card texts and never enters a log line or an audit body
  (`tests/content-canary.test.ts`).
- **Registering a topic (slice 1.3):** confirmation is registration. In one transaction, as the author, the
  intake code marks the submission confirmed and calls `registerTopic`: the database numbers the topic per
  calendar year in the settings time zone (`T-YYYY-NNNNNN`, no gaps among committed numbers), checks the
  `register` transition against its own copy of the state machine, and refuses at commit a confirmed
  submission without its topic or a topic revision without its transition. `topic.registered` goes on the
  author's submission company's chain, and `scoring.score` is enqueued through the outbox. The worker's
  handler records the assessment as the system (`topic.assessed`, on the topic company's chain).
- **Languages:** catalogs are read from `locales/`; the language switch sets a cookie and, when signed in,
  the person's setting (logged as `user.locale_changed`).
- **Co-brand:** an optional read-only pack (`TEMA_COBRAND_DIR`: `cobrand.json` and PNG logos) adds a
  "Powered by <parent brand>" lockup; logos are served from `/cobrand/logo/<variant>`. The pack is
  deployment data and is never committed.

### Web routes

| Route | Who |
|---|---|
| `/`, `/sign-in`, `/join` | Public: sign-in (demo panel in demo mode), joining by access code |
| `/home` | Every signed-in person: tools of the role, or the author's welcome with consent and AI choice |
| `/account/security` | Every signed-in person: second factor, backup codes, passkeys |
| `/consent` | Every signed-in person: re-acceptance of the current consent wording, both controls again, the AI choice unchosen (slice 1.2) |
| `/submit` | Authors: the submission entry, guarded on the server (re-acceptance first); shows the live AI choice, never a second tick. The first step (slice 1.3): the person's company and the level, C1 checked, C2 only where the settings and the person's level allow it, C3 shown with its explanation and refused; the person's unfinished submissions |
| `/submit/<submissionId>` | The author of the submission: the typed text, the card review (a source chip on each prefilled field, the language chip of the original, an edit form), the clarifying questions and the confirmation, which registers the topic (slice 1.3) |
| `/cabinet`, `/cabinet/<publicId>` | Authors: their own topics with stage and assessment; the topic page shows the card (original text with its `lang`), the language of the original, "Not AI-assessed" with its reason and the stage history, and a Sources disclosure with the author's typed text and answers. Opening a topic (`topic.viewed`) and opening its sources (`topic.sources_viewed`, scope `segments:own`) are logged in the reads lane (slice 1.3). Since slice 1.4 the page shows the result: every decision made, its outcome, the reason in the reader's language and the comment, through `tema.author_topic_decisions`, never who decided; a topic returned for rework carries the card form to resubmit it, with the proposed company open to change. Since the review of slice 1.4 an escalation shows no comment (the curator's note to the top executive is not the author's) |
| `/cabinet/privacy` | Every signed-in person: own consents, AI review on or off (turning it on shows the AI notice and the AI choice's wording first), own requests and a form to file one (slice 1.2); a refused request shows its reason in the reader's language, a parent company's reason included (`tema.own_refusal_reason_names`), and the reply once it is sent; a reason whose name cannot be read is said so, never left blank (slice 1.3) |
| `/office/dictionaries`, `/office/dictionaries/<kind>/<id>` | Staff with `dictionary.read`; writes by the protocol office |
| `/office/codes` | Protocol office, curators, auditor |
| `/office/settings` | Staff with `config.read`; proposal by the protocol office, approval by a second person. Sections (slice 1.1): the settings document, AI (the switches in force from `tema.ai_switches()`), limits, retention, languages and the work calendar; collapsible for phones |
| `/office/requests`, `/office/requests/<id>` | `dsr.read` (protocol office, auditor); answer or refusal by the protocol office (`dsr.handle`). A refusal needs a dictionary reason and a reply (slice 1.3); the reasons offered are those the database accepts (`TD004`: holding-wide, or of the request's company or one of its parents), and the person can read each. The due date shows only from approved settings. Opening the list and a request is logged in the reads lane (slice 1.2) |
| `/office/routing` | The protocol office (`routingQueueCompanies`): the routing queue, topics grouped under `unassigned` or the proposed company, one company scope at a time. Opening it is logged in the reads lane (`routing.queue_viewed`, slice 1.3). Since slice 1.4 a scored topic opens its routing form, and a topic resubmitted to another company is marked "Re-routing required" |
| `/office/routing/<publicId>` | The protocol office (`topic.route`, slice 1.4): the system's proposal (company, line, curator) with its explanation from rule codes, then the choice of company and line (a GET form), department, curator and, for a card not in English while machine translation is off, the English title and summary a person writes (`TR007`). Confirming writes `topic.routed` or `topic.rerouted` and `content.canonical_written`. Opening it is logged (`topic.viewed`, view `card`) |
| `/topics` | Deciders (`decisionQueueCompanies`: curators and the top executive, slice 1.4): the decision queue, the topics on which a decision is open to the person now; escalated topics first, by due time, then by routing time; never by score. Opening it is logged (`decision.queue_viewed`, view `list`) |
| `/topics/<publicId>` | Staff who may read the topic (`tema.topic_visible_to_actor`, slice 1.4): the staff topic view. The author shows as a role and a company only (`tema.topic_author_ref`). A decider first declares a conflict of interest or "no conflict" at the conflict step, which shows the parties under "this view is logged" (`tema.conflict_parties`, read event `topic.parties_viewed`); then takes, returns for rework with a comment, rejects with a dictionary reason visible to the author and a comment (with the author's preview in the author's interface locale, `tema.topic_author_locale`, since the review of slice 1.4; before, the card's language), or, as a curator, escalates. A declared conflict blocks every later decision of that person. A non-English version without an English title and summary is marked so (review of slice 1.4; the step to add them is slice 1.14's). Opening it is logged (`topic.viewed`, view `card`) |
| `/topics/<publicId>/log` | Staff who may read the topic (slice 1.4): the log extract (`audit.topic_extract`), the decision-lane entries of the topic and its submission across every chain that carries them, with each chain's status from the last verifier run; the actor's ID only for `topic.read_log`, the role for everyone else (since the review of slice 1.4 the author's ID only for `topic.read_author_identity` as well, and no `conflict.declared` for the author). For the auditor role the topic's reads follow, the newest 500 with a notice when there are more. The extract records `audit.log_viewed` itself. Codes the catalogs do not name read as "Other action", "Other role" or "Other view" |
| `/audit` | Auditor, protocol office, top executive |
| `/manifest/<locale>` | Public: the web app manifest of one locale, built from its catalog; the root layout links the request's one (slice 1.3) |

### Deployment shape

- **One command:** `./scripts/dev-up.sh` writes `.env.compose.local` (random database passwords,
  `AUTH_SECRET`, server-action key, demo mode on) once and runs `docker compose up --build`.
- **`compose.yaml`** (project `tema`): `db` (PostgreSQL 18.7, pinned by digest, volume `db-data`); `setup`
  (one-off: bootstrap, migrate, seed; the only service given the administrator and owner URLs); `app`
  (port 3000 on 127.0.0.1 only, witness volume read-only); `worker` (witness volume read-write, 45 s stop
  grace; the application, auditor and worker role URLs only, no session secret or authentication role).
  Every secret is required: a missing one stops `docker compose`. `compose.cobrand.yaml` adds the
  read-only co-brand pack.
- **`Dockerfile`:** build stages on `node:26.15.0-trixie-slim` pinned by digest; pnpm and its native binary
  are fetched and each checked against a SHA-512 before `pnpm install --frozen-lockfile`. The `tools` target (setup and
  worker) runs as the `node` user. The `app` target is `gcr.io/distroless/nodejs26-debian13:nonroot`,
  pinned by digest: no shell or package manager, non-root user, only the standalone server, static files
  and `public/`.
- **CI** (`.github/workflows/ci.yml`, no third-party actions): lint, type-check, i18n lint, migrations on a
  PostgreSQL service with the same image, tests, seed and chain verification, dependency audit, licence
  check, build; then the end-to-end tests in Chromium.
- **Verified on GitHub:** CI job `compose-smoke` builds the images, starts the stack with
  `./scripts/dev-up.sh -d`, waits for `GET /api/health`, runs `pnpm audit:verify` inside the worker and
  removes the stack; first green on 2026-12-13 (run 49139940348). `tests/deploy-config.test.ts` checks the
  files. Not yet verified: an image built for arm64, and a compose health check on the `app` service.

### Differences from the target design

| Target (§1–11) | Stage 0 |
|---|---|
| `Witness`: write-once bucket, auditor mailbox, time-stamp authority | File-system witness only; the other two are interfaces (ADR 0007 implementation note) |
| `IdentityProvider`: holding OpenID Connect later | Local accounts; the SSO adapter returns nothing (owner question 9) |
| Dependency check in CI | Built in slice 1.1: `tests/module-deps.test.ts` (§4), run by the `check` job |
| Separate worker database role (ADR 0007, Amendments) | Built in slice 1.1: `tema_worker` is the pipeline handle, `tema_queue` runs pg-boss and the dispatcher, and the audit jobs stay on `tema_app` (`docs/plans/stage-1.md` §E.1; ADR 0001, amendment of slice 1.1) |
| Alert on verification mismatch | Written to the worker log; nobody receives it yet |
