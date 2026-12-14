# Stage 1 implementation plan — Funnel MVP (web)

**Status:** draft for implementation, 2026-12-12. Revised after the gap reviews; what the plan cannot close by itself is in section N (Open issues).

**Implements:** [`docs/ROADMAP.md`, Stage 1 — Funnel MVP (web)](../ROADMAP.md#stage-1--funnel-mvp-web).

**ADRs it implements:**
[0002 intake channels](../adr/0002-intake-channels.md),
[0003 speech-to-text](../adr/0003-speech-to-text.md),
[0004 LLM and data policy](../adr/0004-llm-and-data-policy.md),
[0005 media storage and document parsing](../adr/0005-media-storage-and-document-parsing.md),
[0006 permissions](../adr/0006-permissions.md),
[0007 audit log](../adr/0007-audit-log.md),
[0008 hosting](../adr/0008-hosting.md) (constraints only),
[0009 i18n](../adr/0009-i18n.md),
[0010 author onboarding by access code](../adr/0010-author-onboarding-by-access-code.md),
[0011 Tema-meter scoring design](../adr/0011-tema-meter-scoring-design.md).

**Synthesis note.** This plan merges three candidate plans and two reviews.

- From the platform-first plan: structure, ports, and the media design. A Node worker brokers jobs to a Python sandbox through a spool directory. There is no HTTP media gateway.
- From the risk-first plan: compliance comes first, plus its invariants.
- From the demo-first plan: the executive dashboard arrives early.
- The LLM boundary, Tema-meter and evals come before media, so the hardest correctness work is done on plain text first.

**Conventions used below.**

- *Draft — to be approved* means the value lives in versioned configuration. Usually that is the settings document (`src/modules/config/settings-schema.ts`, stored in `tema.config_versions`); the key path is given. It takes effect for AI switches only after a second person approves it.
- *(to verify)* marks an external fact that was not checked at an official source. Check it before pinning, and record the source and date in `docs/research/`.
- *Research 11 §n* cites `docs/research/11-stage-1-stack.md`, where external facts were checked at official sources on 2026-12-12. Section M lists the findings that changed this plan and what is still open.
- Paths are repository-relative. Migration file names use the existing `YYYYMMDDHHMMSS_name.sql` pattern. The timestamps below are placeholders and are assigned at implementation.
- Audit action names follow the existing `noun.past_tense` style in `src/modules/audit/actions.ts`.
- Audit body keys must avoid the blocked key segments in `src/modules/audit/guard.ts`. These include `code`, `codes`, `name`, `token`, `tokens`, `address`, `email` and `phone`. So bodies use `reason_id`, not `reason_code`; `to_stage`, not `stage_code`; and never carry filenames, token counts or user text. §F.0.1 lists the field names of every new action, and a unit test runs each through the guard.
- The audit entry format does not change in Stage 1: `audit.append` keeps its ten body keys, and the hash formula and the independent verifier stay as they are (§F.0.1).
- *Runs here* and *CI only* say where a test can run. "Here" is the build container: no Docker daemon, PostgreSQL 18 on port 5433, and system packages installed by the slice 1.1 setup step. *CI only* tests need Docker or a service container (§F.0).
- Display text is never produced outside the message catalogs. Database rows, SQL functions and server modules return codes, IDs and ordinals; the catalog turns them into text (§I).

### ADR and document amendments this plan requires (write them in the slice named; do not edit ADRs before)

| Document | Amendment | Slice |
|---|---|---|
| ADR 0004 | **One AI-route function.** `decideAiRoute` covers every model task, including STT, OCR, embeddings and machine translation. "Without AI" turns them all off. The route is recomputed from live consent before every model call; the snapshot on the submission is evidence only.<br>**Embeddings are not computed for every topic** (amends D6). A manual-only topic has no vector. It is covered by text match only and labelled "Cross-language duplicate check not run".<br>**C2 as manual-only behind a switch** (amends the consequence "the system accepts C1 only"). `intake.acceptHigherLevelsManualOnly` is off by default; no model task ever runs on C2. Reason: the owner may want confidential proposals in the funnel before a self-hosted model exists.<br>**AI switches are holding-wide only.** `ai.enabled`, `ai.foreignPath.enabled`, `ai.evals.liveEnabled` and `languages.machineTranslation.enabled` are honoured only from approved settings versions with `company_id IS NULL`.<br>**Write-ahead transfer ledger** with a database guard that resolves the effective settings itself. Eval calls on fictional data are ledger rows of kind `eval`.<br>**Model IDs are pinned in release code, not settings.** The production gate has a full match key and an audited acceptance step (enforces D8). | 1.1, 1.2, 1.6, 1.7 |
| ADR 0005 | **Media pipeline.** A Node broker plus a spool-directory sandbox; no HTTP media gateway.<br>**Docling.** Without torch, Docling gives page text only (research 11 §5), so the `lite` path is the default; torch only if the Track B spike adopts layout.<br>**Object keys and encryption.** Objects are keyed by attachment ID, with the SHA-256 of the plaintext recorded; per-object envelope keys make ciphertexts differ, which replaces "addressed by SHA-256". Keyring and envelope encryption.<br>**Re-scan.** State `infected_after_release`; the re-scan window is a setting.<br>**clamd limits.** A committed `clamd.conf` aligned with the upload cap, alert-on-exceed on, and a limit-exceeded reply mapped to `error`.<br>**Per-page OCR fallback** for PDF pages with too little text (locator `pdf_page` with `ocr: true`). | 1.8, 1.9, 1.10 |
| ADR 0006 | New policy actions (§C) and the `policy.ts` change: resource attributes, relation predicates, self actions.<br>**Author identity.** Hidden on the curator's topic view; shown to the decider at the conflict-declaration step as a logged read with its own permission (working default, §L item 6).<br>Topic visibility before routing.<br>Conflict-declaration rules. | 1.1, 1.4 |
| ADR 0007 | **Author actions** go on the submission company's chain.<br>**Topic log extract.** `audit.topic_extract` returns actor IDs only to holders of `topic.read_log`, and role labels to everyone else.<br>**No format change.** The ten body keys stay; `topic_id` and `submission_id` travel inside `after` or `before`, with an additive expression index.<br>**Worker entries.** `audit.append` refuses an entry from `tema_worker` that names a person.<br>**Redaction counts** live in the ledger, not in audit bodies.<br>**New action** `security.boundary_violation`; the read-lane mapping of §F.0.2. | 1.1, 1.3, 1.4, 1.6 |
| ADR 0009 | **New `content/` module** (starts in 1.3).<br>**Human canonical English summary** while machine translation is off.<br>**Labels** for machine-translated text and for team-written sample translations.<br>**Reader view.** With no text in the reader's language, the original comes first with a language chip, then canonical English.<br>**Language of the original** is detected, shown to the author and stored with its source (`detected` or `author`). | 1.3, 1.4, 1.14 |
| ADR 0010 | **Consent text v3** adds voice, retention and withdrawal, and the cross-border purpose when the foreign path is on.<br>**One AI choice.** The "with AI / without AI" control stays on the consent screen, neither option preselected. It is not asked again at submission; the submission form shows the current value with a link to change it.<br>**Re-acceptance.** A person whose consent names an older text version re-accepts before the first submission. | 1.2 |
| ADR 0011 | **Confidence inputs** and their weights move into settings.<br>**Flagged segments.** A paired `without_flagged` score.<br>**No free model text.** A reason is a rubric anchor code plus a verified quote. A quote may reference a source segment or a confirmed card field (amends D3).<br>**Explainability record** (D8). The inputs sent are reproducible from stored references and version hashes; no payload copy is kept.<br>**Rubric registry.** The scale lives in the rubric version, registered in the database.<br>**Eval status "not measured"** for every model-dependent gate on team-written cassettes.<br>**Evals guard** by a committed hash manifest.<br>**Failure path.** A failed scoring ends in "Not AI-assessed — AI was unavailable", never in a stuck topic. | 1.6, 1.7 |
| ADR 0003 | The provisional engine and its CPU benchmark results; the speech source used for the bench; Kazakh and mixed-speech quality recorded as unmeasured. | 1.11 |
| ADR 0002 | **PWA web channel.** Files and audio go through an upload route, not Server Actions. | 1.8 |
| ADR 0008 | **Start-up check** `OBJECT_STORE_IN_COUNTRY=attested`. | 1.8 |
| ADR 0001 | **Job enqueueing.** Pipeline jobs are enqueued through `tema.job_outbox` in the caller's transaction and handed to pg-boss by a dispatcher that runs as `tema_queue`, a sixth role that owns schema `pgboss`; neither `tema_app` nor `tema_worker` has any privilege there. (Changed in the slice 1.1 review: the plan first ran the dispatcher as `tema_app`, which let any web session insert into pg-boss past the outbox CHECKs.) | 1.1 |
| `docs/DATA_MODEL.md` §1 | None. The plan uses the documented six-digit topic ID, `T-YYYY-NNNNNN`. | — |
| `docs/DATA_MODEL.md` §4 | **Returned → Scored** changes. The topic either stays at its stage with the same curator, or returns to Scored when company or business line changed.<br>**Stage 1 stops at Department review.** | 1.4 |
| `docs/DATA_MODEL.md` §6 | The draft "author always visible to the curator" is replaced by the rule of §B.4. | 1.4 |
| `docs/DEPENDENCIES.md` §10; supply-chain rules 6, 8 and 10 | **Model pins.** "Model identifiers live in configuration" becomes: model IDs are pinned in `src/modules/llm/models.ts` and gated by evals; settings only switch tasks on and off.<br>**Rule 6 records** for every new npm, Python and system package, model and image.<br>**Rules 8 and 10.** The advisory scan and the SBOM cover `sandbox/uv.lock` and the sandbox image. | 1.6, 1.8, 1.9 |
| `docs/ARCHITECTURE.md` §4, §5 | New dependency table (§D.1), new ports, the `tema_worker` role, the platform leaf files (`text-segment`, `locator`, `sandbox`). | 1.1 (table), then per slice |
| `docs/OWNER_DECISIONS.md` | The new questions of §L (items 20 to 31) are added as open, each with its working default. | 1.1 |
| `docs/ROADMAP.md` | Stage 0 container-run item closed with its evidence. The pilot blockers gain: human review of the consent and AI-notice texts in every offered locale; no live eval run exists. | 1.1, 1.2, 1.15 |
| `docs/ru/OBZOR.md` | Updated when slice 1.1 lands and again at close-out. | 1.1, 1.15 |

---

## A. Scope

### A.1 In scope

All eleven Stage 1 acceptance criteria in `docs/ROADMAP.md`, its demo, and its definition of done (§K):

- web PWA intake (consent, audio, files, text);
- transcription behind `SttEngine`;
- sandboxed document extraction with provenance, plus antivirus;
- card, at most three clarifying questions, confirmation and topic ID;
- Tema-meter with evals in CI;
- duplicate search;
- manual routing with a system proposal;
- curator actions with conflict declaration;
- the author cabinet;
- the basic executive dashboard;
- original plus canonical English with "show original".

Also in scope, because the criteria cannot be met safely without them:

- the platform rails: the job outbox, the worker role with its policies, adapters, the work calendar, settings v2, the policy-module change, the health route and the compose smoke check;
- a walking-skeleton spike right after the rails (slice 1.1a), so the worker, sandbox and storage path is exercised before any product slice depends on it;
- consent v3 and a minimal register of data-subject requests;
- the LLM boundary: redaction, the write-ahead transfer ledger and replay;
- object storage with envelope encryption;
- the retention sweep framework;
- a threat model.

### A.2 Provisional parts and where they are labelled

Every label is a catalog key. English is the source text; Russian and Kazakh are machine drafts flagged for review (ADR 0009).

| Provisional element | Why | Label text (en) | Catalog key | Exact UI location |
|---|---|---|---|---|
| Transcription engine | STT bake-off blocked on real audio (ROADMAP Stage −1) | "Provisional transcription engine" | `intake.transcript.provisional` | Voice step after recording; transcript panel on the card review; staff topic view, Sources tab |
| Kazakh and mixed speech | Quality on Kazakh and on mixed Kazakh-Russian speech has not been measured: no cleared audio exists (§N) | "Kazakh and mixed speech: quality not measured" | `intake.transcript.unmeasured` | Voice step help text; transcript panel on the card review |
| OCR engine | OCR bake-off blocked on sample documents | "Text recognised by a provisional OCR engine" | `documents.ocr.provisional` | Source chips and the segment viewer for image or scanned-page segments |
| Tema-meter rules (rubric, weights, bands, confidence weights) | Rubric v1 and weights are drafts; the track-record weight is an open owner question | "Draft scoring rules — to be approved" | `scoring.panel.draftRules` | Header of the Tema-meter panel in the staff topic view; tooltip on band chips in registry and dashboard |
| Team-written sample output (demo, CI, development) | No API key exists, so no model produced any cassette in Stage 1. Every cassette is written by the team (`authored: true`) | "Sample output — written by the team, not produced by a model" | `ai.sample.label` | Every AI-shaped element whose `llm_calls.output_origin` is `authored`: AI-drafted card fields, the AI choice of clarifying questions, the Tema-meter panel, injection flags |
| Recorded model output | Reserved for cassettes recorded from a real model in a live run. None exists in Stage 1 | "Recorded output (demo)" | `ai.replay.label` | The same places, only when `llm_calls.output_origin` is `recorded` |
| Team-written sample translation | As above, for the translation demo in the test deployment | "Sample translation — written by the team, not produced by a model" | `content.label.sample` | Next to every team-written translation, with "Show original" |
| No live evaluation | No API key in the build container or in CI, so no live eval run can exist | "No model has passed a live evaluation — the foreign path cannot be switched on" | `office.settings.ai.noLiveEval` | Office settings, AI section; Office → Transfers |
| Draft configuration values | CLAUDE.md rule 3 | "Draft — to be approved" (existing) | `office.settings.draft` (existing) | Office settings screen per value; SLA tooltip on the dashboard overdue list |
| Consent wording v3 | Lawyers have not reviewed it | "Draft wording — awaiting legal review" | `consent.draftWording` | Footer of the consent screen and of the AI notice |
| Machine translation | Owner and lawyer questions; off by default | "Machine translation" | `content.label.machine` | Next to every machine-translated text, with "Show original" |
| Human canonical English | The AC11 path while machine translation is off | "English summary by the protocol office" | `content.label.humanCanonical` | Staff card view, title and summary |
| Manual-only topic | Author chose it, AI consent refused or withdrawn, level C2, or the route is off | "Not AI-assessed" | `scoring.notAssessed` | Topic header, registry row chip, decision form, dashboard queue row |
| AI unavailable | A model call failed after its retries, returned invalid output, or no cassette matched | "Not AI-assessed — AI was unavailable" | `scoring.notAssessed.aiUnavailable` | The same places as "Not AI-assessed" |
| Duplicates without vectors | No embeddings for the topic (route off, or before slice 1.13) | "Text match only" | `duplicates.textOnly` | Duplicates panel header |
| Cross-language duplicate check | A manual-only topic has no embedding, so a duplicate in another language cannot be found | "Cross-language duplicate check not run" | `duplicates.vectorNotRun` | Duplicates panel; registry filter and row chip |
| Fields without canonical English | Machine translation is off; human English exists for title and summary only | "Original only" | `content.label.originalOnly` | Next to ask, counterparty, author contribution, timeline and decision comments when no English text exists |
| Detected language | Detection is a heuristic | "Detected language — change it if wrong" | `content.language.detected` | Language chip on the card review |
| Scanned page without text | The OCR fallback recognised nothing on a page | "No text recognised on page {page}" | `documents.page.noText` | Source list of the attachment, author and staff views |
| Rejection reasons | Draft dictionary; whether a reason may be hidden is an open owner question | "Draft — to be approved" (the dictionaries screen's existing label; key read from the catalog in 1.4) | existing | Reason picker of the reject form; Office → Dictionaries |
| Author identity at the conflict step | Working default; owner question (§L item 6) | "Shown for the conflict check — this view is logged" | `conflict.identity.logged` | Conflict-declaration step |
| Russian and Kazakh legal texts | Machine drafts until a native reviewer signs them off (ADR 0009) | "Draft translation — awaiting human review" | `consent.draftTranslation` | Consent screen and AI notice in Russian and Kazakh |
| Track-record criterion | No history before Stage 4; rule-based neutral value | "Neutral: no history yet" | `scoring.trackRecord.neutral` | Track-record row of the Tema-meter panel |
| Foreign path off | Lawyers' answer pending | "Nothing is sent abroad" | `privacy.nothingAbroad` | Consent screen (in place of the cross-border tick-box); submission form footer; office settings AI section |
| Audio retention not set | Lawyers' answer pending | "Audio retention not set — legal input pending" | `office.retention.unset` | Office settings retention section; protocol office's Today screen warning strip |

**Limits stated plainly.** They are repeated in `docs/ru/OBZOR.md` when slice 1.1 lands and at close-out.

- **Zero live eval runs.** There is no API key in the build container or in CI. Stage 1 therefore ends with no live eval run, and no foreign provider can be enabled in production (§G.5, production gate).
- **Team-written cassettes.** Everything that looks like model output in the demo and in CI was written by the team. It proves the code around the model, not the model.
- **Speech.** The transcription code runs on real speech in the bench and in the nightly smoke (slice 1.11): public read-speech clips, fetched at run time and never committed. Those runs give sanity figures only. Accuracy on real voice notes in Kazakh and on mixed Kazakh-Russian speech is not measured, and the label says so.
- **Reading in the reader's language (AC11).** While machine translation is off, human canonical English exists for the title and the summary only. Ask, counterparty, author contribution, timeline and decision comments are shown in the original, marked "Original only", unless the author or the protocol office adds English (§I). A Russian or Kazakh reader of a topic written in another language sees the original first, then English.
- **Containers.** The build container has no Docker daemon. Every compose, sandbox-image, ClamAV and object-store check is first proven on GitHub.

### A.3 Deferred (not in Stage 1)

| Item | Reason | Where it surfaces now |
|---|---|---|
| WhatsApp channel | Stage 2 | — |
| Protocol agent, digests, push or e-mail notifications | Stage 3 | In-app status only |
| Decision stage with two keys, deal, money received | Stage 4 (PL-6, money) | Funnel shows these stages with zero counts, labelled "Not in this release" (`dashboard.stage.later`) |
| Frozen overlay | Not in the Stage 1 criteria | — |
| Department member actions in Department review | Not in the Stage 1 criteria | The curator keeps the topic's actions in that stage |
| Author withdrawing a topic | Not in the Stage 1 criteria | Consent withdrawal and data-subject requests cover rights |
| Calibration report (TM-10) | Needs outcomes | — |
| Self-hosted LLM (AI for C2 and C3) | No GPU hosting decision (ADR 0008) | C2 is accepted manual-only and only when `intake.acceptHigherLevelsManualOnly` is on (off by default); C3 is refused at the form |
| Foreign LLM in production | Lawyers' answer pending; no live eval run exists | Off by default. Production refuses to start with it on unless a holding-wide approved setting and an accepted live eval report match the build (§G.5) |
| Canonical English for ask, counterparty, author contribution, timeline and decision comments | Machine translation is off; writing them by hand for every topic is a burden nobody accepted yet | Optional step for the author and the protocol office; otherwise "Original only" |
| Measured STT quality on Kazakh and mixed speech | Needs cleared real audio (ROADMAP Stage −1) | Label "Kazakh and mixed speech: quality not measured" |
| Track-record criterion at low and high levels in evals | The rule gives every author the neutral value until Stage 4 | Unit tests of the rule only |
| Final choice of STT and OCR engine | Bake-offs blocked | Provisional labels |
| Time-stamp authority and write-once witness | ADR 0008 | File witness only (as in Stage 0) |
| SSO | Stage 5 | — |
| Cost telemetry screen | ADR 0004 D5; prices need verification | Token counts are stored in `tema.llm_calls`; no money figures |

---

## B. Data model

All tables are in schema `tema` unless stated otherwise. IDs are `uuid DEFAULT uuidv7()`.

**Insert-only** means a `BEFORE UPDATE OR DELETE` trigger calls `tema.reject_change()`. **Forward-only** means a trigger allows only the listed column changes, in the listed order.

Every write runs in a transaction that also calls `audit.append` (CLAUDE.md invariant). Row-level security (RLS) uses the existing helpers:

- `tema.actor_id()`
- `tema.actor_role_company_ids(text[])`
- `tema.actor_role_max_level(uuid, text[])`
- `tema.holding_id()`

**Settings are read in SQL only through two accessors** (new in slice 1.1). No trigger or function reads raw settings JSON.

- `tema.setting(p_content jsonb, p_key text) RETURNS jsonb` returns the value of one settings key, or the **safe default** when the key is missing, as it is in a stored v1 document (§B.5).
  - Safe defaults: every switch `false`; every limit its lowest value (for example `intake.maxFilesPerSubmission`, which a v1 document does not have, gives `0`).
  - A key with no safe default (weights, bands) returns SQL null, and the caller must refuse. An unknown key raises.
- `tema.ai_switches()` returns one row built **only** from the highest approved settings version with `company_id IS NULL`: `config_version_id`, `ai_enabled`, `foreign_enabled`, `evals_live_enabled`, `machine_translation_enabled` and `tasks` (the task switches).
  - With no approved holding-wide version, every value is `false`.
  - A company-level version never contributes, whoever approved it.
  - `foreign_enabled` is also false while `tema.foreign_path_gate_open()` is false, which it is until slice 1.7 adds the accepted evaluation report (`20261213170000_foreign_path_gate.sql`, slice 1.1 review). Whatever is stored, the foreign path reads as off before then.

**The worker role sees rows only through explicit policies.** Every table below that the worker touches has a policy `TO tema_worker`; §E.1 lists them.

### B.1 Tables

#### Consent and rights (slice 1.2)

**`tema.consents`** (exists; amended)
- `purpose` CHECK widened to `('personal_data', 'ai_processing', 'cross_border_transfer')`.
- Trigger `tema.consents_withdraw_only`: the only allowed update is setting `withdrawn_at` from null to `now()`, by the owning user (actor = `user_id`). Everything else is refused.
- `tema.consume_access_code` keeps accepting only `personal_data` and `ai_processing` (unchanged). The AI choice stays where Stage 0 put it: on the consent screen, neither option preselected.
- Trigger `tema.consents_guard` (insert):
  - the row's `text_version` must be the current one (`tema.current_consent_text_version()`);
  - a `cross_border_transfer` row is accepted only with `granted = true` and only while `tema.ai_switches().foreign_enabled` is true. The tick-box does not exist while the foreign path is off.
- `tema.live_consents(p_user_id uuid)` (SECURITY DEFINER; for `tema_app` and `tema_worker`) returns one row, built from the **latest** row per purpose at the **current** text version:
  - `personal_data` boolean: granted and not withdrawn;
  - `ai_processing` text: `granted`, `refused` (the person chose "without AI"), `withdrawn`, or `none` (no row at the current text version);
  - `cross_border_transfer` boolean: granted and not withdrawn;
  - `text_version`.

  A consent given under an older wording does not count. Every model call reads this function (§D.2, `decideAiRoute`); the worker gets no grant on the table itself.
- RLS (unchanged): the owner sees their own rows. Protocol office and auditor see rows by scope.

**`tema.consent_text_versions`** (new). Insert-only. The register of consent wordings, so the database knows which version is current.
- `version` text PK, `sha256`, `registered_at`
- One row per file in `src/modules/access/consent-versions/`, inserted by the migration that ships the wording. `tests/access-consent-text.test.ts` asserts that the rows equal the files.
- `tema.current_consent_text_version()` returns the newest row.

**`tema.data_subject_requests`** (new). Forward-only: status `open → answered | refused`.
- `id`
- `user_id` FK users
- `company_id` FK companies, used for the audit chain and for scope. It is the company of the person's active author membership; for a person without one (staff), the company of their earliest active membership; with no membership at all, the holding. `audit.append` already accepts the holding chain for any actor.
- `kind` CHECK `('withdrawal', 'access', 'objection', 'explanation')`
- `subject_topic_id` FK topics, nullable
- `status` CHECK `('open', 'answered', 'refused')`
- `received_at`
- `due_at`, nullable. Null while `dataSubjectRequests.responseDays` is null.
- `answered_at`, `answered_by` FK users, `response_text_id` FK `content_texts`
- RLS: the owner reads their own. Protocol office and auditor read by company scope. Only the protocol office updates the status.
- `withdrawal` requests are created and answered in the same transaction as the consent withdrawal.

#### Intake (slices 1.3, 1.8 to 1.12)

**`tema.submissions`** (new). Forward-only `state`.
- `id`
- `author_id` FK users
- `company_id` FK companies: the author's submission company, i.e. the company of an active `author` membership. If there are several, the author picks one.
- `proposed_company_id` FK companies, nullable
- `confidentiality` smallint CHECK `1..2`. C3 never reaches the table; C2 only when the setting allows.
- `manual_only` boolean NOT NULL
- `input_locale` text
- `state` CHECK `('draft', 'processing', 'awaiting_clarification', 'awaiting_confirmation', 'confirmed', 'abandoned', 'failed')`
- `ai_route` jsonb: a snapshot of `decideAiRoute` per task at creation, with a `settings_version_id`. **Evidence only**: no code path reads it to decide a model call. The route is recomputed from live consent and live settings before every call.
- `consent_personal_data_id` FK consents NOT NULL
- Trigger `tema.submissions_consent_guard` (insert): the consent row belongs to the author, has purpose `personal_data`, is granted, is not withdrawn, and names the current text version. A person on an older version cannot create a submission until they re-accept (slice 1.2).
- `created_at`, `confirmed_at`
- Allowed state changes:
  - `draft → processing`
  - `processing → awaiting_clarification`
  - `processing → awaiting_confirmation`
  - `awaiting_clarification → awaiting_confirmation`
  - any non-final state `→ confirmed | abandoned | failed`
- RLS: author owns. The protocol office of the submission company reads metadata only (no content).

**`tema.content_segments`** (new). Insert-only.
- `id`
- `submission_id` FK
- `source_kind` CHECK `('typed', 'transcript', 'document', 'clarification')`
- `source_id`, nullable: an attachment, transcript or clarifying question
- `ordinal`
- `locator` jsonb, checked by `tema.is_locator(jsonb)`. Allowed kinds:
  - `typed{paragraph}`
  - `audio{start_ms,end_ms}`
  - `pdf_page{page, ocr?}`: `ocr: true` marks text recognised from a rasterised page (slice 1.10)
  - `slide{slide}`
  - `docx_page_rendered{page,heading_path}`
  - `sheet_range{sheet,range}`
  - `image{page?}`
- `text`
- `text_sha256`
- `language`, nullable
- `confidence` numeric(4,3), nullable; transcripts only
- `hidden` boolean NOT NULL DEFAULT false. Hidden content is shown to humans and withheld from the scorer.
- `flags` text[]. Values drawn from: `invisible_chars_removed`, `injection_suspected`, `hidden_text`, `hidden_sheet`, `metadata_instruction`, `low_confidence`, `ocr`.
- `created_at`
- UNIQUE (`submission_id`, `source_kind`, `source_id`, `ordinal`).
- RLS: the author reads their own. Staff read once the topic is visible to them (§B.4).
- **Clarification answers live here and nowhere else.** A `clarification` segment is the original of the answer and the thing a quote can point to. `content_texts` holds only translations of it (owner type `segment`), so there is one source of truth and one retention path.

**`tema.card_drafts`** (new). Insert-only; an edit is a new revision.
- `id`
- `submission_id` FK
- `revision` int
- `origin` CHECK `('rules', 'ai', 'author')`
- `fields` jsonb, checked by the Zod schema `CardFields` and by the database function `tema.is_card_fields(jsonb)`. Fields:
  - `title`, `summary`, `proposed_company_id`, `counterparty`, `ask`
  - `amount_minor` (string of digits), `currency` (ISO 4217)
  - `timeline_text`, `timeline_date`, `author_brings`, `confidentiality`
- `field_sources` jsonb: field → array of segment IDs
- `readback` jsonb: amount, currency, company and counterparty confirmed explicitly by the author
- `language` text and `language_source` CHECK `('detected', 'author')`: the language of the original. Detection proposes it; the author's choice at card confirmation wins (§I).
- `llm_call_id` FK, nullable
- `created_by` FK users, nullable (system)
- `created_at`
- UNIQUE (`submission_id`, `revision`).

**`tema.clarifying_questions`** (new). Insert, plus a one-time update of `answer_segment_id` and `answered_at`.
- `id`
- `submission_id` FK
- `ordinal`
- `field` CHECK in the card field list
- `question_key` text: a catalog key such as `intake.clarify.amount`. It is never model text.
- `chosen_by` CHECK `('rules', 'ai')`
- `asked_at`
- `answer_segment_id` FK `content_segments`, nullable
- `answered_at`
- Constraint trigger `tema.clarifying_questions_limit`: refuses an insert when the count for the submission would exceed `intake.maxClarifyingQuestions`. It reads the key through `tema.setting()` from `tema.effective_settings(company_id)`, so a missing key means zero questions, never "no limit".

**`tema.attachments`** (new). Forward-only status columns.
- `id`
- `submission_id` FK
- `uploaded_by` FK users
- `bucket` CHECK `('originals', 'audio')`
- `object_key` UNIQUE
- `key_id` FK `tema.keyring`
- `sha256` (plaintext), `size_bytes`
- `declared_mime`, `detected_type`
- `kind` CHECK `('document', 'image', 'audio')`
- `ordinal` int, UNIQUE with `submission_id`, and `extension` text CHECK in the allowed lower-case list. The extension is derived from `detected_type`, never from the filename.
  - No display text is stored. The interface renders the catalog message `attachment.label` with the ordinal and the extension.
  - The original filename is kept only inside the encrypted object metadata. It is never in the database and never in logs.
- `scan_status` CHECK `('pending', 'clean', 'infected', 'error', 'infected_after_release')`
- `scan_engine`, `scan_db_version`
- `parse_status` CHECK `('pending', 'parsed', 'failed', 'skipped')`
- `risk_report` jsonb
- `delete_after` timestamptz, nullable
- `deleted_at`
- `created_at`
- Allowed status changes:
  - `pending → clean | infected | error`
  - `clean → infected_after_release`
  - `parse_status pending → parsed | failed | skipped`
  - `deleted_at` once
- RLS: as for segments. Downloads are allowed only when `scan_status = 'clean'` (§D).

**`tema.keyring`** (new). Update allowed only to set `retired_at` or `destroyed_at` once, and to null `wrapped_dek` when destroyed.
- `id`
- `purpose` CHECK `('originals', 'audio', 'derived')`
- `kek_id` text
- `wrapped_dek` bytea, nullable
- `created_at`, `retired_at`, `destroyed_at`
- Grants and policies: `tema_app` inserts (upload) and selects; `tema_worker` selects, and updates only `destroyed_at` and `wrapped_dek` (crypto-shred in the retention sweep). There is no policy for people (§E.1).

**`tema.transcripts`** (new). Insert-only.
- `id`
- `attachment_id` FK, UNIQUE with `engine_version`
- `engine`, `engine_version`, `model_sha256`
- `languages` text[]
- `duration_ms`
- `provisional` boolean NOT NULL
- `created_at`
- The segments go to `content_segments` with `source_kind 'transcript'`.

**`tema.document_extractions`** (new). Insert-only.
- `id`
- `attachment_id` FK
- `parser`, `parser_version`
- `ocr_engine`, `ocr_version`, nullable
- `page_count`
- `flags` text[]
- `created_at`
- UNIQUE (`attachment_id`, `parser_version`).

#### Topic (slices 1.3, 1.4)

**`tema.topic_counters`** (new). Updated only by `tema.next_topic_number(year)`, which runs `INSERT … ON CONFLICT (year) DO UPDATE SET last_value = last_value + 1 RETURNING last_value` inside the confirmation transaction. A rollback undoes the increment, so committed IDs are gapless.
- `year` int PK
- `last_value` int NOT NULL

**`tema.topics`** (new). Mutable current-state row. Every change must come with a `tema.stage_transitions` row for the new `revision` (§B.2).
- `id`
- `public_id` UNIQUE CHECK `^T-[0-9]{4}-[0-9]{6,}$` (§B.3)
- `submission_id` UNIQUE FK
- `author_id` FK
- `author_company_id` FK: copied from `submissions.company_id`
- `company_id` FK: the current company. Until routed it is the proposed company or the holding root. The routing queue shows the second case under the queue code `unassigned`, rendered from the catalog.
- `business_line_id`, `department_id`, `curator_id`: nullable
- `stage_id` FK `tema.stages`
- `state` CHECK `('active', 'returned', 'rejected')`; `frozen` and `closed` are reserved for later stages
- `open_escalation_id` FK `escalations`, nullable
- `confidentiality` smallint `1..2`
- `assessment_mode` CHECK `('pending', 'ai', 'not_ai_assessed')`
- `assessment_reason` CHECK `('author_choice', 'no_ai_consent', 'consent_withdrawn', 'level', 'settings_off', 'ai_unavailable')`, nullable. `author_choice`: the person chose "without AI"; `no_ai_consent`: no AI choice at the current wording. CHECK: it is non-null exactly when the mode is `not_ai_assessed`. `pending` is never a resting state: the scoring job, or its failure handler, always ends it (§G.4).
- `original_language`, `language_source` CHECK `('detected', 'author')`
- `card_version_id` FK `topic_card_versions`
- `revision` int NOT NULL
- `routed_at`, `deadline_at`, `created_at`, `updated_at`
- RLS: §B.4.

**`tema.topic_card_versions`** (new). Insert-only. Structured fields only; free text lives in `content_texts`.
- `id`
- `topic_id`
- `version` int
- `card_draft_id` FK
- `fields` jsonb
- `created_by`, `created_at`
- UNIQUE (`topic_id`, `version`).

**`tema.content_texts`** (new). Insert-only.
- `id`
- `owner_type` CHECK `('card', 'decision', 'conflict_note', 'dsr_response', 'segment')`
  - `segment` rows are translations of a `content_segments` row (a clarification answer). The trigger below refuses an original for this owner type: the segment is the original.
- `owner_id`
- `field` CHECK `('title', 'summary', 'ask', 'counterparty', 'author_brings', 'timeline', 'comment', 'body')`
- `locale`
- `text` CHECK `btrim(text) <> ''`
- `source_sha256`: hash of the original it derives from
- `engine` CHECK `('original', 'human', 'machine', 'sample')`
  - `machine`: produced by a model, live or recorded from one.
  - `sample`: written by the team for the demo and for tests (a team-written cassette). It is never labelled "machine translation".
- `engine_detail`: e.g. the model ID; null for original or human
- `is_original` boolean
- `is_canonical` boolean
- `llm_call_id`, nullable
- `created_by`, `created_at`
- Constraints:
  - Partial UNIQUE (`owner_type`, `owner_id`, `field`) WHERE `is_original`.
  - Partial UNIQUE (`owner_type`, `owner_id`, `field`, `source_sha256`) WHERE `is_canonical`.
  - UNIQUE (`owner_type`, `owner_id`, `field`, `locale`, `source_sha256`, `engine`).
  - CHECK: `is_canonical` → `locale = 'en'`.
  - CHECK: `engine = 'original'` ↔ `is_original`.
  - Trigger `tema.content_texts_guard`: `owner_type = 'segment'` → not original; `engine = 'machine'` → `llm_call_id` names a call whose `output_origin` is `model` or `recorded`; `engine = 'sample'` → the call's `output_origin` is `authored`.

**`tema.stage_transitions`** (new). Insert-only.
- `id`
- `topic_id`
- `revision` int: the topic's new revision
- `action` CHECK in the action list of §B.2
- `from_stage_id`, `to_stage_id`
- `from_state`, `to_state`
- `escalation_open` boolean
- `actor_id`, nullable (system)
- `actor_role`
- `decision_id`, nullable
- `created_at`
- UNIQUE (`topic_id`, `revision`).
- Trigger: refuses unless `tema.topic_transition_allowed(action, from_stage_code, from_state, escalation_open, actor_role)` returns `to_stage_code`.

**`tema.routing_proposals`** (new). Insert-only, created by the system.
- `id`
- `topic_id`, `topic_revision`
- `proposed_company_id`, `proposed_business_line_id`, `proposed_department_id`, `proposed_curator_id`
- `settings_version_id`
- `explanation` jsonb: matched rule IDs, never user text
- `created_at`

**`tema.routing_events`** (new). Insert-only.
- `id`
- `topic_id`, `topic_revision`
- `proposal_id`, nullable
- `company_id`, `business_line_id`, `department_id`, `curator_id`
- `decided_by` (= actor, checked by trigger)
- `followed_proposal` boolean
- `created_at`

**`tema.conflict_declarations`** (new). Insert-only.
- `id`
- `topic_id`, `topic_revision`
- `user_id` (= actor, checked by trigger)
- `has_conflict` boolean
- `relation` CHECK `('none', 'financial', 'family', 'employment', 'other')`
- `note_text_id`, nullable
- `created_at`
- Index (`topic_id`, `user_id`).

**`tema.decisions`** (new). Insert-only.
- `id`
- `topic_id`, `topic_revision`
- `declaration_id` UNIQUE FK `conflict_declarations`
- `decided_by` (= `tema.actor_id()`, checked by trigger)
- `actor_role` CHECK `('curator', 'top_executive')`
- `kind` CHECK `('take', 'rework', 'reject', 'escalate')`
- `rejection_reason_id` FK `rejection_reasons`, nullable
- `comment_text_id` FK `content_texts`, nullable
- `assessment_seen` jsonb NOT NULL: `{score_id|null, band|null, flags:[], mode}`
- `created_at`
- CHECK: `kind = 'reject'` → reason and comment both non-null. `kind = 'rework'` → comment non-null.
- Trigger `tema.decisions_guard` checks all of the following:
  - the declaration belongs to the same user, topic and revision;
  - its `has_conflict = false`;
  - no `has_conflict = true` declaration by that user on that topic exists, in any revision;
  - the transition is allowed;
  - for `reject`: the reason is `active` **and** `visible_to_author`, and belongs to the holding or to the topic's company chain;
  - for `reject` and `rework`: `comment_text_id` names a `content_texts` row with `owner_type = 'decision'`, `owner_id` equal to this decision's ID, `field = 'comment'` and `is_original`. Its text is non-empty by the table's CHECK.
- The service creates the decision ID first, inserts the comment text, then the decision, in one transaction.
- **Conservative reading of the open owner question.** Stage 1 never accepts a reason hidden from the author. If the owner answers "a reason may never be hidden", the dictionary column becomes `CHECK (visible_to_author)` (`docs/OWNER_DECISIONS.md`; §L item 20).

**`tema.escalations`** (new). Insert-only.
- `id`
- `topic_id`
- `raised_by_decision_id` FK
- `to_role` CHECK `('top_executive')`
- `due_at`
- `created_at`

**`tema.escalation_resolutions`** (new). Insert-only.
- `id`
- `escalation_id` UNIQUE
- `decision_id` FK
- `created_at`

**`tema.meeting_marks`** (new). Insert-only.
- `id`
- `topic_id`
- `held_on` date
- `marked_by`
- `created_at`

#### Assessment and AI (slices 1.6, 1.7, 1.13)

**`tema.llm_calls`** (new). Insert-only. Explainability record (ADR 0011 D8).
- `id`
- `task` CHECK `('card_extraction', 'clarifying_selection', 'injection_screen', 'criterion_scoring', 'translation')`
- `submission_id`, `topic_id`, nullable
- `provider` CHECK `('anthropic', 'replay', 'fake')`
- `model_id`
- `prompt_version`, `prompt_sha256`, `schema_version`, `schema_sha256`
- `hygiene_version`, `redactor_version`: versions of the in-country text pipeline that produced the payload
- `run_ordinal` smallint NOT NULL DEFAULT 1: which of the repeated runs this call is (§G.2)
- `input_sha256`: SHA-256 of the **canonical input** (§D.2, `ReplayProvider`). The same value is the ledger's `payload_sha256`.
- `segment_ids` uuid[] and `content_text_ids` uuid[], both ordered: position *n* in `segment_ids` is the label `S<n>` the model saw; `content_text_ids` follow the fixed card-field order (§G.1)
- `output` jsonb: validated output only
- `output_sha256`
- `output_origin` CHECK `('model', 'recorded', 'authored', 'scripted')`: a live model; a cassette recorded from a model; a cassette written by the team; a unit-test script. The interface chooses its label from this column (§A.2).
- `input_tokens`, `output_tokens`
- `status` CHECK `('ok', 'schema_invalid', 'error', 'timeout', 'replay_miss')`
- `ledger_id`, nullable
- `created_at`
- Partial UNIQUE (`task`, `submission_id`, `topic_id`, `model_id`, `prompt_version`, `input_sha256`, `run_ordinal`) WHERE `status = 'ok'`, NULLS NOT DISTINCT. A redelivered job finds the stored call and does not call again.
- **No payload copy is stored** (ADR 0011 D8, amended). The payload is rebuilt from the ordered references, the prompt and schema files, and the hygiene and redactor versions. `tests/llm-payload-reproducible.test.ts` rebuilds it for every seeded call and compares the hash. After retention removes the segments, the payload can no longer be rebuilt; that is intended. There is therefore no `retention.llmPayloadDays` setting.

**`tema.transfer_ledger`** (new). Insert-only. Write-ahead: committed before the request leaves. Every outbound call has a row, eval calls included (ADR 0004; `kz-data-compliance` rule 2).
- `id`
- `kind` CHECK `('proposal', 'eval')`
- `submission_id`, `topic_id`: set for `proposal`, null for `eval`
- `author_id`, `consent_id` FK consents: set for `proposal`, null for `eval`
- `case_id` text: the eval case, set for `eval` only
- `level` smallint
- `destination` text: a provider label
- `task`
- `payload_sha256`
- `redacted_count` int
- `redaction_report` jsonb: counts per category
- `settings_version_id` NOT NULL
- `created_at`
- Guard trigger `tema.transfer_ledger_guard` (SECURITY DEFINER, before insert). It trusts nothing in the row that it can look up itself. It refuses the row unless **all** of the following hold.
  - **Holding-wide switches, read now.** `tema.ai_switches()` gives `ai_enabled`, `foreign_enabled` and the task's switch as true; for task `translation` also `machine_translation_enabled`. These come only from an approved version with `company_id IS NULL`. A company-level version cannot open the path, whoever approved it.
  - **For `proposal`:**
    - the guard looks up the company itself: `topics.company_id` when `topic_id` is set, else `submissions.company_id`;
    - it calls `tema.effective_settings(<that company>)` and requires the returned version to be `approved` and its ID to equal the row's `settings_version_id`. A stale approved version, a draft, or a version of another company is refused;
    - the consent is `cross_border_transfer`, `granted`, has `withdrawn_at IS NULL`, names the current text version, and its `user_id` equals both `author_id` and the submission's author;
    - the author's `ai_processing` consent is live (`tema.live_consents`);
    - `level = 1`, and it equals the submission's `confidentiality`.
  - **For `eval`:**
    - `tema.ai_switches().evals_live_enabled` is true and the row's `settings_version_id` is that holding-wide version;
    - `author_id`, `consent_id`, `submission_id` and `topic_id` are null, and `case_id` is set;
    - (`case_id`, `task`, `payload_sha256`) is a row of `tema.eval_payload_hashes`. A payload that is not a committed fictional case is refused **in the database**, not only in code.

  A refusal raises SQLSTATE `TM001`. The gateway maps it to `security.boundary_violation`.
- The guard runs when the row is written, which is immediately before the request. A switch turned off between enqueue and call is therefore seen. A request already in flight when a switch is turned off completes; the window is the call timeout (§N).

**`tema.eval_payload_hashes`** (new). Insert-only. The database copy of the committed manifest `evals/payloads.manifest.json`.
- `manifest_sha256`, `case_id`, `task`, `payload_sha256`; PK (`case_id`, `task`, `payload_sha256`)
- Loaded by `pnpm evals:manifest:load` as `tema_owner`, after `pnpm db:migrate`. `tema_worker` and `tema_app` may only select.
- `tests/evals-manifest.test.ts` recomputes every payload hash from `evals/cases/` and asserts that the manifest file and the table agree.

**`tema.transfer_outcomes`** (new). Insert-only.
- `id`
- `ledger_id` UNIQUE
- `outcome` CHECK `('sent', 'failed', 'unknown')`
- `completed_at`

**`tema.scores`** (new). Insert-only.
- `id`
- `topic_id`, `topic_revision`, `card_version_id`
- `supersedes_id` UNIQUE FK `scores`, nullable
- `paired_with_id` FK `scores`, nullable: the `without_flagged` sibling
- `variant` CHECK `('full', 'without_flagged')`
- `rubric_version`, `prompt_version`, `schema_version`
- `model_id`, `provider`
- `settings_version_id` NOT NULL
- `input_sha256`
- `runs_requested`, `runs_valid` smallint. CHECK `runs_valid <= runs_requested`. A score exists only when `runs_valid` reaches `temaMeter.minValidRuns` (§G.2).
- `criteria` jsonb: per criterion code:
  - `levels[]` (one per valid run)
  - `median`, `disagreement`
  - `score` (0–100)
  - `source` (`model | rules`)
  - `evidence[{ref_kind, segment_id | content_text_id, quote, verified}]`, where `ref_kind` is `segment` or `card_field`
  - There is no free model text. The reason shown is the rubric anchor of the median level, read from the catalog (§G.1).
- `total` smallint CHECK 0..100
- `band` CHECK `('flying', 'workable', 'raw', 'not_ours')`
- `confidence` numeric(3,2) CHECK 0..1
- `confidence_inputs` jsonb
- `flags` text[]
- `missing` jsonb: catalog keys and field codes
- `created_at`
- `rubric_version` is a FK to `tema.rubric_versions`.
- UNIQUE (`topic_id`, `card_version_id`, `variant`, `rubric_version`, `prompt_version`, `schema_version`, `settings_version_id`, `model_id`, `input_sha256`). A redelivered job, or a re-score on identical input, inserts nothing and returns the stored row.
- Trigger `tema.scores_arithmetic` (§G.3):
  - requires `settings_version_id` to be the version that `tema.effective_settings(<topic company>)` returns at insert;
  - reads weights and bands through `tema.setting()`; a missing weight or band refuses the row;
  - reads the scale from `tema.rubric_versions`;
  - recomputes the total and band from `criteria` and refuses a mismatch.

**`tema.rubric_versions`** (new). Insert-only. The rubric registry, so SQL and TypeScript use one scale.
- `version` text PK, `sha256`, `scale_max` smallint CHECK `100 % scale_max = 0`, `criteria` jsonb (codes and `source`), `registered_at`
- One row per file in `src/modules/scoring/rubrics/`, inserted by the migration that ships the file. `tests/rubric-registry.test.ts` asserts that row and file agree.

**`tema.eval_runs`** (new). Insert-only. **Accepted live reports only.** Replay runs are files in `evals/runs/` and are never stored here.
- `id`
- `provider`, `model_id`
- `task`
- `prompt_versions` jsonb (version and SHA-256 per prompt file), `rubric_version`, `rubric_sha256`, `schema_versions` jsonb
- `settings_sha256`: hash of the `temaMeter` block the run used
- `cases_sha256`, `gates_sha256`
- `match_key_sha256`: hash over all of the above (§G.5, production gate)
- `gates` jsonb: per gate `passed | failed | not_measured`
- `report_path`, `report_sha256`
- `accepted_by` FK users (= actor, checked by trigger), `accepted_at`
- Trigger `tema.eval_runs_guard`: every gate is `passed`. A report with a `failed` or `not_measured` gate cannot be accepted.
- Written only by the audited action `eval.accept_report` (§C), as `tema_app` with an actor. The eval runner never writes to the database.

**`tema.topic_embeddings`** (new in 1.13). Insert-only.
- `id`
- `topic_id`, `card_version_id`
- `model`, `model_sha256`
- `embedding` vector(1024)
- `created_at`

**`tema.duplicate_candidates`** (new in 1.13). Insert-only.
- `id`
- `topic_id`, `card_version_id`
- `candidate_topic_id`
- `signals` jsonb: trigram, full-text, vector and structured scores
- `combined` numeric(4,3)
- `created_at`

#### Job outbox (slice 1.1)

**`tema.job_outbox`** (new). Insert-only, plus a one-time update of `dispatched_at`. Every pipeline job is enqueued here, in the transaction of the state change that causes it (§E.2).
- `id` bigint identity
- `queue` CHECK in the queue list of §D.2
- `singleton_key` text CHECK `^[a-z0-9_:.-]{1,200}$`, and derived from the payload in the formats of §E.2 (`tema.job_singleton_key_valid`, added in the slice 1.1 review)
- `payload` jsonb CHECK: keys within `('submission_id', 'topic_id', 'attachment_id', 'score_id', 'content_text_id', 'sha256', 'revision', 'trigger')`; every value is a UUID, a hex SHA-256, an integer or a `trigger` enum value. Free text cannot be enqueued.
- `start_after` timestamptz, nullable, at most 24 hours after `created_at` (a technical bound; slice 1.1 review)
- `created_at`
- `dispatched_at` (a one-time update, by `tema_queue` only; the trigger sets it to the clock at the update)
- Grants: `tema_app` and `tema_worker` insert; `tema_queue` selects and updates `dispatched_at` (`20261213160000_queue_role.sql`). There is no policy for people.

**Why an outbox.** The pg-boss tables are created at run time and owned by the role pg-boss runs as, `tema_queue` since the slice 1.1 review (`db/migrations/20261212140000_worker.sql`, `20261213160000_queue_role.sql`; pg-boss runs with `createSchema: false, migrate: true`). A migration run as `tema_owner` cannot grant on them, and `USAGE` on the schema does not let `tema_worker` insert a job. With the outbox, `tema_worker` needs nothing in schema `pgboss`, and the payload CHECK is enforced by the database for every pipeline job.

#### Dictionary and config changes

- **`tema.stages`.** Add `system boolean NOT NULL DEFAULT false`. Mark the nine seeded codes as system. Trigger: a system stage cannot be deactivated or have its code changed; names and sort order stay editable. Update `tema.dictionary_revision_matches_row`.
- **`tema.business_lines`.** Add `keywords_i18n jsonb NOT NULL DEFAULT '{}'`, used by routing rules. Revisions are handled as for the other columns.
- **`tema.config_versions.kind`.** CHECK widened to `('settings', 'calendar')`. The calendar version stores holiday and working-day exceptions; draft — to be approved (§D, `WorkCalendar`).
- **`tema.config_versions`, holding-only keys.** Trigger `tema.config_versions_holding_only`: a settings version with `company_id IS NOT NULL` is refused if any of `ai.enabled`, `ai.foreignPath.enabled`, `ai.evals.liveEnabled` or `languages.machineTranslation.enabled` is `true` in it. This is the second layer; the first is that no reader takes these keys from a company-level version (`tema.ai_switches()`).
- **`tema.rejection_reasons`.** No schema change. The reject guard uses `active` and `visible_to_author` (§B.1, `decisions`). The seeded reasons stay labelled "Draft — to be approved".

### B.2 Topic state machine

The position is **stage** (dictionary code, main line) plus **state** overlay (`active`, `returned`, `rejected`) plus the **escalation** overlay. This matches `docs/DATA_MODEL.md` §4.

The same table is encoded twice:
- in TypeScript: a pure reducer, `src/modules/pipeline/state-machine.ts`;
- in SQL: `tema.topic_transition_allowed(p_action text, p_stage text, p_state text, p_escalated boolean, p_role text) RETURNS text`, which returns the next stage code or null.

`tests/pipeline-state-parity.test.ts` enumerates every (action × stage × state × escalated × role) combination and asserts both encodings agree.

A deferred constraint trigger, `tema.topics_revision_has_transition`, refuses a commit where `topics.revision` changed without a `stage_transitions` row for the new revision.

| Action | From (stage / state / escalation) | To | Who (role) | Audit action |
|---|---|---|---|---|
| `register` | — | `new` / active | author (own submission) | `topic.registered` |
| `assess` | `new` / active | `scored` / active | system (score stored, or `not_ai_assessed` marked with its reason; a failed scoring ends here too, §G.4) | `topic.assessed` |
| `reassess` | any stage / active, mode `not_ai_assessed` or `ai` | same stage and state; only `assessment_mode` and `assessment_reason` change | system (after a manual re-score request, or a re-score at resubmission) | `topic.reassessed` |
| `route` | `scored` / active, `routed_at` null | `with_curator` / active | protocol_office (company of `topics.company_id`, or holding) | `topic.routed` |
| `reroute` | `with_curator` / active, not escalated | `with_curator` / active (new company, line or curator) | protocol_office | `topic.rerouted` |
| `take` | `with_curator` / active / not escalated | `department_review` / active | curator | `topic.taken` |
| `take` | `with_curator` or `department_review` / active / escalated | `department_review` / active, escalation resolved | top_executive | `topic.taken` + `topic.escalation_resolved` |
| `rework` | `with_curator` or `department_review` / active / not escalated | same stage / returned | curator | `topic.returned` |
| `rework` | same / escalated | same stage / returned, escalation resolved | top_executive | `topic.returned` + `topic.escalation_resolved` |
| `reject` | `with_curator` or `department_review` / active / not escalated | same stage / rejected (terminal) | curator | `topic.rejected` |
| `reject` | same / escalated | same stage / rejected, escalation resolved | top_executive | `topic.rejected` + `topic.escalation_resolved` |
| `escalate` | `with_curator` or `department_review` / active / not escalated | same stage / active / escalated | curator | `topic.escalated` |
| `resubmit` | any stage / returned; company and line unchanged | same stage / active, same curator; topic re-scored on the new card version | author | `topic.resubmitted` |
| `resubmit_reroute` | any stage / returned; company or line changed | `scored` / active, `routed_at` null, `curator_id` null | author | `topic.resubmitted` (body `rerouting_required: true`) |

Decisions (`take`, `rework`, `reject`, `escalate`) need a fresh conflict declaration by the decider on the current revision. There are no other transitions. `rejected` is terminal.

`reassess` never moves a topic and never changes who owns it. It exists so that a change of the assessment mode has its transition row, like every other change of the topic row. A score is advice: neither `assess` nor `reassess` routes, accepts or rejects anything.

Submission states (pre-topic) are in §B.1. Their audit actions are:
- `submission.created`
- `submission.processing_started`
- `submission.clarification_requested`
- `submission.ready_for_confirmation`
- `submission.abandoned`
- `submission.failed`

`submission.confirmed` is not used: confirmation is `topic.registered`.

### B.3 Topic ID

- **Format:** `T-YYYY-NNNNNN`, e.g. `T-2026-000042`. It is zero-padded to six digits, as `docs/DATA_MODEL.md` §1 and the audit guard's examples already have it, and grows beyond six without a format change. No document needs an amendment.
- **Year:** the calendar year in the settings time zone (`timeZone`, draft value `Asia/Almaty`) at confirmation, computed in SQL as `extract(year FROM now() AT TIME ZONE <tz>)`.
- **Counter:** one per year per deployment, in `tema.topic_counters`, gapless for committed topics (§B.1).

Tests (DB; run here):
- at least 20 concurrent confirmations, a quarter of them forced to roll back, produce contiguous numbers;
- year rollover at local midnight in the configured time zone, using the tz database (no hard-coded offset), with a second time zone to prove the setting is read;
- the format CHECK: five digits refused, six and seven accepted;
- TypeScript formatting and the SQL function give the same string.

### B.4 RLS intent for topic-related tables

| Role | Topics visible |
|---|---|
| author | `author_id = tema.actor_id()`. Decisions and reasons only through `tema.author_topic_decisions(topic_id)` (SECURITY DEFINER). For every decision made it **always** returns the kind, the reason (`reason_id` and its `name_i18n`), the comment texts and the time, also when the reason was later hidden or deactivated in the dictionary. It never returns the decider's identity, only the role code. |
| protocol_office, top_executive, auditor | `company_id = ANY(tema.actor_role_company_ids(ARRAY[role]))` and `confidentiality <= tema.actor_role_max_level(company_id, ARRAY[role])`. This includes unrouted topics whose `company_id` is the proposed company or the holding root. |
| curator | As above and `routed_at IS NOT NULL`. Where the membership has `business_line_id`, it must match. |
| department_member | As curator and `department_id` matches the membership. Read-only in Stage 1. |
| finance_confirmer | None in Stage 1. |
| `tema_worker` (no person) | Explicit policies per table (§E.1). |

- **One predicate, two encodings.** The relation rules above are the SQL function `tema.topic_visible_to_actor(topic)` and the predicates of `policy.ts` (§C). `pnpm test:access` checks them against each other, case by case.
- **Child tables** (segments, attachments, card versions, scores, decisions, declarations, routing, duplicates, content texts) use `EXISTS (SELECT 1 FROM tema.topics t WHERE …)` on the same predicate. Before a topic exists, they use the submission predicate.
- **Author identity** (working default; owner question, §L item 6).
  - **On the topic view,** curators, department members and top executives see the author as a role and a company. `tema.topic_author_ref(topic_id)` returns the role code and the company ID, never text; the interface renders them through the catalog and the dictionary.
  - **At the conflict-declaration step,** the decider sees who the parties are, because a declaration made without knowing them has little value. `tema.conflict_parties(topic_id)` (SECURITY DEFINER) returns the author, the author's sponsor (the person who issued the access code) and their companies. It requires the permission `topic.read_parties_for_conflict` and a topic the actor may decide on, and it writes a read event in the same call (§F.0.2). The screen says "Shown for the conflict check — this view is logged".
  - The counterparty is a card field and is visible on the card to everyone who sees the topic.
  - Protocol office and auditor see the identity through `topic.read_author_identity`, also logged.
  - `docs/DATA_MODEL.md` §6 (draft: "always visible") and ADR 0006 are amended in slice 1.4.
  - *(2026-12-14, review of slice 1.4)* **Who may read the person.** `users_app_read` used to show every member of a company where the actor holds a staff role, authors included: a curator, a department member or the top executive could resolve the author ID of a topic, a transition or a card text to a name and an e-mail. Migration `20261214231400` narrows it (`tema.actor_visible_user_ids`): authors are readable only by the protocol office and the auditor role of their company (and its parents), staff stay readable by their staff colleagues. The application no longer holds the author's ID for staff (`readTopicRow` returns it for the author and the system only; content texts give `created_by` to their writer). Still open for the security fix round (DL-F05): `tema_app` reads the opaque author ID through `topics.author_id`, `stage_transitions.actor_id`, `topic_card_versions.created_by`, `content_texts.created_by`, `memberships` and the issuer's access-code redemptions; without the users row it names nobody but links one author's topics together. Column grants without those columns and definer accessors are the planned fix.
  - *(2026-12-14, review of slice 1.4)* **The escalation comment** is a note from the curator to the top executive. `tema.author_topic_decisions` returns no comment for an `escalate` decision (migration `20261214231300`, choice (a) of the review: the database withholds it; relabelling it for the author was the rejected alternative), and the author's page skips it too. Staff readers still see it on the staff view.
  - *(2026-12-14, review of slice 1.4)* **The preview of the author's result** renders in the author's interface locale: `tema.topic_author_locale(topic)` (definer, `TL002` when the topic is not visible) returns the code only, to a person who sees the topic; the staff view asks for it only when the reader has a decision open. Before, the preview used the card's language.

### B.5 Versioning (nothing overwritten)

**Card**
- Drafts are revisions; confirmed cards are `topic_card_versions`.
- Free text is in `content_texts`, with one original per field and translations keyed by source hash.

**Scores**
- Re-scoring inserts a new row with `supersedes_id`. A unique index ensures each score is superseded at most once.
- There is no updatable `superseded_by` column.

**Configuration**
- Settings and calendar are `config_versions` rows plus `config_approvals`. Self-approval is already refused in the database.
- Settings v2 is a new schema version. Stored v1 rows are never rewritten (forward-only), so both shapes exist for good.
  - TypeScript: `settingsSchema` becomes a discriminated union on `schemaVersion` (`1 | 2`). `upgradeSettings()` turns a v1 document into v2 in memory by adding the **safe defaults**, not the draft values: every AI switch off, every new limit at its lowest value, every nullable period null.
  - SQL: every reader goes through `tema.setting()` and `tema.ai_switches()` (§B). A v1 row gives the same safe defaults there. `tests/settings-v1-guards.test.ts` runs every guard that reads settings against a stored v1 row: the clarifying-question limit, the ledger guard, the score trigger and the band function.
- `tema.effective_settings` keeps its rule: the first holding-wide draft applies until one is approved.
- AI switches are honoured only from an approved, holding-wide version (`company_id IS NULL`). A company-level version cannot switch AI, the foreign path, live evals or machine translation on.

**Rubric and prompts**
- Files are versioned in git (`src/modules/scoring/rubrics/v1.json`, `src/modules/llm/prompts/<task>.v<N>.md`).
- The version and SHA-256 are stored on every `llm_calls` and `scores` row.
- Each rubric version is registered in `tema.rubric_versions` with its scale. The scale is not a constant in TypeScript or in SQL.

**Pipeline and evidence**
- Pipeline history: transitions, routing events, decisions, declarations and escalations are insert-only.
- Media-derived data: transcripts and extractions are keyed by engine or parser version. Re-processing adds rows.

---

## C. Permissions

### C.1 How `policy.ts` changes (slice 1.1)

Today `src/modules/access/policy.ts` is a role matrix (`MATRIX`) over a `Resource` of `{companyId, ownerId}`. Stage 1 needs three more things. The mechanism lands in slice 1.1 with its tests, before any action uses it; each later slice adds its own actions.

1. **Resource attributes.** `Resource` gains:
   - `confidentiality?: 1 | 2 | 3`, compared with the role's `maxConfidentiality`;
   - `curatorId?`, `businessLineId?`, `departmentId?`;
   - `routed?: boolean` and `escalated?: boolean`.

   An attribute that a rule needs and that is `undefined` fails closed, as `companyId: null` does today.
2. **Relation predicates.** `RELATIONS: Partial<Record<Action, Partial<Record<RoleCode, readonly Predicate[]>>>>`, where a predicate is a pure function of `(actor, role, resource)`:
   - `levelAllowed`: `resource.confidentiality <= role.maxConfidentiality`;
   - `routedOnly`: `resource.routed === true` (curator, department member);
   - `inLineScope`: the role's `businessLineId` is null or equals the resource's;
   - `inDepartmentScope`: the role's `departmentId` equals the resource's;
   - `assignedCurator`: `resource.curatorId === actor.userId`;
   - `escalatedOnly`: `resource.escalated === true` (top executive deciding).

   `grants()` requires the matrix role, the company scope, the owner-only rule **and** every predicate listed for that action and role.
3. **Self actions.** `SELF_ACTIONS`: actions any signed-in person may perform on their own record, whatever roles they hold: `consent.grant`, `consent.withdraw`, `dsr.create`. `can()` allows them only when `resource.ownerId === actor.userId`. They need no company scope; the audit chain is chosen as §B.1 says for `data_subject_requests.company_id` (membership company, else the holding chain).

**Each predicate has a SQL twin** used by the RLS policies: `tema.topic_visible_to_actor(topic)` and its parts. The two are kept in step by tests:
- `tests/access-policy-stage1.test.ts` (unit; run here): one matrix per new action over role × company scope × level × each relation, including the fail-closed cases;
- `tests/access-rls-parity.test.ts` (DB; run here): for a seeded grid of actors and topics, `can(actor, 'topic.read', resource)` equals "the row is visible under RLS".

Both file names start with `access-`, so `pnpm test:access` runs them.

Staff roles count only with 2FA, as today. Every server action calls `authorize(actor, action, resource)`, and RLS enforces the same rules again in the database.

### C.2 New actions

| Action | Roles | Scope and relations | Owner-only for author |
|---|---|---|---|
| `submission.create` | author | own membership company; personal-data consent at the current text version | yes |
| `submission.read` | author; protocol_office (metadata) | own; company scope | yes (author) |
| `submission.edit` | author | own, before confirmation | yes |
| `submission.confirm` | author | own | yes |
| `attachment.upload` | author | own submission, before confirmation | yes |
| `attachment.read` (view segments, download clean original) | author (own); staff with topic visibility | §B.4 | yes (author) |
| `topic.read` | author (own); all staff roles except finance_confirmer | §B.4: `levelAllowed`; curator `routedOnly`, `inLineScope`; department member also `inDepartmentScope` | yes (author) |
| `topic.read_author_identity` | protocol_office, auditor | company scope, `levelAllowed`; logged read | — |
| `topic.read_parties_for_conflict` | curator, top_executive | exactly the topics on which the actor may decide; logged read | — |
| `topic.read_log` | auditor, protocol_office, top_executive | company scope, `levelAllowed`. Holders see actor IDs in the topic log extract; everyone else sees role codes | — |
| `topic.route` | protocol_office | company of `topics.company_id`, or holding scope | — |
| `topic.write_canonical` | protocol_office; author (own topic) | as `topic.route`; own | yes (author) |
| `topic.declare_conflict` | curator, top_executive | as `topic.decide` | — |
| `topic.decide` (take, rework, reject) | curator; top_executive | curator: `routedOnly`, and `assignedCurator` or `inLineScope`; top executive: `escalatedOnly`, company scope; both `levelAllowed` | — |
| `topic.escalate` | curator | as `topic.decide` | — |
| `topic.resubmit` | author | own, state returned | yes |
| `topic.mark_meeting` | curator, top_executive | visible topics | — |
| `score.read` | curator, department_member, protocol_office, top_executive, auditor | topic visibility | — (authors do not see the score in Stage 1; §L item 7) |
| `score.rescore` | protocol_office | company scope | — |
| `dashboard.read` | top_executive, protocol_office | company scope | — |
| `registry.read` | protocol_office, top_executive, auditor | company scope | — |
| `ledger.read` | auditor, protocol_office | company scope; `eval` rows: holding scope | — |
| `eval.read` | auditor, protocol_office | holding | — |
| `eval.accept_report` | protocol_office | holding scope only | — |
| `consent.grant`, `consent.withdraw` | any signed-in person (self action) | own | — |
| `dsr.create` | any signed-in person (self action) | own | — |
| `dsr.handle` | protocol_office | company scope | — |
| `content.translate` | any reader with topic visibility | topic visibility | — |

- **Company scoping.** Scope is role-scoped and includes descendants, as in `tema.actor_role_company_ids`.
- **Routing and declarations.** The protocol office of the holding can route any unassigned topic. A company protocol office can route topics whose proposed company is theirs. Protocol office routing does not need a conflict declaration in Stage 1 (owner question, §L item 13).
- **Topic log extract.** `audit.topic_extract(topic_id)` needs `topic.read` on the topic. It returns `actor_id` only when the caller holds `topic.read_log` for the topic's company; otherwise the column is null and only `actor_role` is returned. So a curator does not learn the author's identity from the log, and the author does not learn the decider's.
  - *(2026-12-14, review of slice 1.4)* **The top executive and the author's ID.** The table gives the top executive `topic.read_log` but not `topic.read_author_identity`, and §B.4 keeps the author's identity from the top executive outside the conflict step. Migration `20261214231500` settles the conflict: the extract returns the `actor_id` of the author's own entries only to a caller who also holds `topic.read_author_identity` (protocol office, auditor); the top executive keeps every other actor ID. The author's extract leaves out `conflict.declared`: whether a decider declared a conflict, and the relation, is staff-side information that row-level security already hides from the author.
- *(2026-12-14, review of slice 1.4)* **The escalation comment is not the author's.** An escalation's comment is the curator's note to the top executive. Of the two choices the review offered, (a) is taken: `tema.author_topic_decisions` returns no comment for an `escalate` decision, and the author's page skips it (`20261214231300`). The rejected alternative, (b), would have shown it to the author under its own label. Staff who read the topic still read it. Tested in `tests/author-decisions-fn.test.ts` (the author gets none; the top executive reads it).

---

## D. Ports and adapters

### D.1 Module dependencies

New `docs/ARCHITECTURE.md` §4 table, enforced by `tests/module-deps.test.ts` from slice 1.1. The test parses `import` statements under `src/modules/*` and fails on an edge the table does not list. The whole table is entered in slice 1.1, including the edges of modules that later slices create, so no slice has to widen it quietly.

| Module | May depend on |
|---|---|
| `access` | `audit` |
| `audit` | — |
| `config` | `audit`, `i18n` |
| `i18n` | — (the edge `i18n → llm` is removed; content translation moves to `content`) |
| `llm` | `audit`, `config` |
| `content` (new) | `audit`, `config`, `i18n`, `llm` |
| `stt` | — |
| `documents` | — |
| `pipeline` | `access`, `audit`, `config`, `content` |
| `intake` | `access`, `audit`, `config`, `content`, `llm`, `pipeline` |
| `routing` | `audit`, `config`, `pipeline` |
| `scoring` | `audit`, `config`, `content`, `intake`, `llm` |
| `analytics` | `access`, `audit`, `config`, `pipeline` (read models only; `audit` and `pipeline` added 2026-12-14, slice 1.5, note below) |
| `channels`, `agent`, `money` | unchanged; not built in Stage 1 |

- **Platform leaf files.** Every module may import `src/platform/*`. Nothing under `src/platform/` imports a module (the test checks this direction too). Three shared types live there so that no module has to import another to use them:
  - `src/platform/locator.ts`: the `Locator` type;
  - `src/platform/text-segment.ts`: the `TextSegment` brand and its mint functions;
  - `src/platform/sandbox/`: the `SandboxRunner` port, its contract and its runners. `documents`, `stt` and `scoring` (embeddings) all use it, and none of them imports another for it.
- **Who owns which text.** `intake` owns `content_segments`; `content` owns `content_texts`. A module that needs text asks the owner through its `index.ts`. So `scoring` depends on both, and `content` does not depend on `intake`.
- **`access` stays clean.** The data-subject request register is in `access`, but the answer text is a `content_texts` row. The server action writes the text through `content` and passes the ID to `access`; `access` never imports `content`.
- **Worker job handlers** (`src/worker/jobs/*`) and command-line tools (`src/cli/*`) are composition roots. They may import any module plus `src/platform/*`. A handler calls `documents` or `stt`, then hands the result to `intake`; those modules do not import each other.
- **Apps** (`src/app/*`) import modules only through each module's `index.ts`.
- **Widened on 2026-12-14 (slice 1.5, part A).** `analytics` also depends on `audit` and `pipeline`. The table of slice 1.1 missed both: the Today screen and the registry are list views that write one read event per load (`recordView` with `dashboard.viewed` and `registry.viewed`, §F.0.2), and "Waiting for you" must reuse the decision queue of slice 1.4 rather than copy it. `analytics` uses `pipeline` through its `index.ts` only (`decisionQueueRowsIn`, `cardTitlesIn`, `listStaffTopicsIn`, `transitionTarget`) and reads no pipeline table; its SQL is its own three dashboard functions. `tests/module-deps.test.ts` and `docs/ARCHITECTURE.md` §4 carry the same edge with this date.

### D.2 Ports

Adapters are selected in `src/platform/adapters.ts` from the environment. Production start-up (`src/platform/startup-checks.ts`) refuses to start if any of the following holds:
- a `replay`, `fake` or `fixed` adapter is configured;
- `OBJECT_STORE_IN_COUNTRY` is not `attested`;
- a pilot blocker remains:
  - the office suite in the sandbox image is below the patched floor: 26.8.3 on 2026-12-12, read from `soffice --version` (research 11 §5). Re-read the vendor advisories at every sandbox image rebuild;
  - the consent text still has placeholders;
  - the consent or AI-notice text of any offered locale is not marked human-reviewed (slice 1.2; ADR 0009: a machine-translated consent is not one we can rely on);
  - `retention.audioDays` or `dataSubjectRequests.responseDays` is null;
- the foreign path is on and the production gate of §G.5 is not met for any task routed to a foreign provider.

Two notes on these checks.
- **Approval needs no separate check.** `tema.ai_switches()` returns only approved, holding-wide values, so an unapproved or company-level switch is simply off.
- **The eval gate is also checked at run time.** `decideAiRoute` receives `available.foreign = false` whenever no accepted report matches the build's current key. A later change of weights closes the foreign path without a restart.

**Development and test.** The office-suite floor is enforced in the sandbox image and in production. In development and test the same check is a logged warning, because the build container has 24.2. There the process runner converts only the generated fictional fixtures (slice 1.9), never an uploaded file from outside the repository.

**`JobQueue`** (`src/platform/jobs.ts`)

```ts
export type QueueName =
  | 'intake.scan' | 'intake.parse' | 'intake.transcribe' | 'intake.draft_card'
  | 'scoring.score' | 'duplicates.search' | 'content.translate'
  | 'attachments.rescan' | 'retention.sweep' | 'storage.orphan_sweep' | 'llm.ledger_reconcile';
export interface JobQueue {
  send<Q extends QueueName>(queue: Q, payload: JobPayload<Q>,
    opts: { db: TxHandle; singletonKey: string; startAfter?: Date }): Promise<string | null>;
}
```

- Production: `OutboxJobQueue`. `send` inserts one `tema.job_outbox` row in the caller's transaction, whichever role the caller is (`tema_app` or `tema_worker`). It returns `null` when a row with the same queue and singleton key is still undispatched.
- **Dispatcher** (`src/worker/dispatcher.ts`), on the worker's queue handle (`tema_queue`). In one transaction it locks undispatched rows (`FOR UPDATE SKIP LOCKED`), calls pg-boss `send(name, data, { db, singletonKey, startAfter })` on that same transaction, and sets `dispatched_at`. So a job is handed over exactly once, or not at all.
  - The `db` option takes an `executeSql`-style adapter over our transaction. Verified in the installed 12.41.0: `SendOptions` includes `db?: IDatabase` with `executeSql(text, values)`, plus `singletonKey`, `startAfter` and `deadLetter` (research 11 §1).
  - The poll interval is a technical default in `src/worker/jobs/pipeline-settings.ts`.
- Test: `InMemoryJobQueue`, which records sends and drops them on rollback.
- `JobPayload<Q>` is a Zod schema per queue. It allows only UUIDs, hex SHA-256, integer revisions and the `trigger` enum (`tests/job-payloads.test.ts`). The table's CHECK enforces the same rule in the database.
- Runs in the app and the worker; does not cross the border.

**`ObjectStore`** (`src/platform/object-store/port.ts`)

```ts
export type Bucket = 'originals' | 'audio' | 'derived';
export interface ObjectStore {
  readonly residency: 'attested' | 'local-dev';
  put(i: { bucket: Bucket; key: string; body: Readable; size: number }): Promise<void>;
  get(i: { bucket: Bucket; key: string }): Promise<Readable>;
  head(i: { bucket: Bucket; key: string }): Promise<{ size: number } | null>;
  delete(i: { bucket: Bucket; key: string }): Promise<void>;
  list(i: { bucket: Bucket; prefix: string }): AsyncIterable<{ key: string; size: number; modifiedAt: Date }>;
}
```

- Production: `S3ObjectStore` (`@aws-sdk/client-s3` and `@aws-sdk/lib-storage` 3.1185.0, Apache-2.0; research 11 §1), pointed at an S3-compatible service in Kazakhstan (ADR 0008).
  - `put` streams through lib-storage `Upload`, which takes a stream of unknown length with bounded memory (`queueSize × partSize`, parts at least 5 MB). The ciphertext length is known only when the stream ends, so `size` feeds the quota check and the database row, not `Content-Length`.
  - Client settings for a non-AWS server, as `docs/DEPENDENCIES.md` §9 requires: `forcePathStyle: true`, `requestChecksumCalculation: "WHEN_REQUIRED"` and `responseChecksumValidation: "WHEN_REQUIRED"`. They are fixed in the adapter, not left to the environment. `tests/s3-object-store.test.ts` (CI only) runs put, get, head, list and delete, with a multipart upload, against the CI object-store service, and a unit test (run here) asserts the three settings on the constructed client.
- Development and test: `FsObjectStore` under `.data/objects/` (git-ignored); refused in production.
- CI integration: an S3-compatible container, SeaweedFS 4.56 (Apache-2.0) pinned by digest. 4.57 is too young until 2026-12-14 (research 11 §4). MinIO stays excluded (AGPL).
- Keys are `<bucket>/<yyyy>/<attachment_id>`. The plaintext SHA-256 is stored in the database.
- Stored bytes are ciphertext from `EnvelopeCipher`.
- Runs in the app (upload route) and the worker. Never crosses the border.

**`EnvelopeCipher` and keyring** (`src/platform/keyring.ts`, `src/platform/aead-stream.ts`)

```ts
export interface EnvelopeCipher {
  encrypt(purpose: 'originals' | 'audio' | 'derived', body: Readable): Promise<{ keyId: string; body: Readable }>;
  decrypt(keyId: string, body: Readable): Promise<Readable>;
  destroy(keyId: string): Promise<void>; // crypto-shred
}
```

- **Algorithm:** chunked AES-256-GCM through `node:crypto`. Each chunk has its own nonce derived from the chunk index, and a final-chunk flag in the associated data.
- **Keys:** DEKs are wrapped by a KEK read from `TEMA_KEK_FILE`. That file is a mounted secret, stored apart from database backups.
- **Audio:** the `audio` purpose gets its own DEK per recording.
- **Tests:**
  - a changed `key_id` fails decryption;
  - a tampered chunk fails;
  - after `destroy`, decryption fails.
- Never crosses the border.

**`AntivirusScanner`** (`src/platform/antivirus/port.ts`)

```ts
export interface AntivirusScanner {
  scan(body: Readable, signal: AbortSignal): Promise<{ verdict: 'clean' | 'infected' | 'error'; signature?: string; engine: string; databaseVersion: string }>;
  databaseVersion(): Promise<string>;
}
```

- Production: `ClamdScanner`, a minimal in-house client for the clamd `INSTREAM` protocol (verified; research 11 §4):
  - send `zINSTREAM\0`, then chunks of a 4-byte big-endian length followed by the data, then a zero-length chunk;
  - `StreamMaxLength` defaults to 100M; exceeding it makes clamd reply `INSTREAM size limit exceeded` and close the connection, which maps to `error`;
  - `zVERSION\0` returns the program and database versions, the source of `databaseVersion`.
- **Limits are configured, not defaulted** (ADR 0005: "limits raised and alerts on oversize"). A committed `ops/clamav/clamd.conf` is mounted into the service (slice 1.8).
  - The stream, file-size and scan-size limits are set above the upload ceiling, so a file that passed the upload route is always scanned in full. The archive limits (recursion depth, file count, scan time) are set explicitly rather than inherited.
  - Alert-on-exceed is turned on, with the macro and encrypted-file alerts, so that "not scanned" can never read as "clean".
  - Option names as research 05 recorded them from the vendor documentation: `StreamMaxLength`, `MaxFileSize`, `MaxScanSize`, `MaxRecursion`, `MaxFiles`, `MaxScanTime`, `AlertExceedsMax`, `AlertOLE2Macros`, `AlertEncrypted`. The exact names and reply strings for the packaged 1.5.5 are *(to verify)* against its `clamd.conf` documentation and recorded in `docs/research/12-stage-1-spikes.md`.
- **Verdict mapping.** `clean` is returned only for the reply `stream: OK`. A reply that reports an exceeded limit (a `Heuristics.Limits.Exceeded` finding with alert-on-exceed on; exact strings *to verify*), a closed connection, a timeout or anything unrecognised is `error`. A real signature match is `infected`. `error` blocks parsing and download exactly as `infected` does.
- ClamAV (GPL-2.0) runs as a separate container, so its licence stays outside our code. It is recorded as a container-level exception (ADR 0005).
- Test: `FakeScanner`, which flags the EICAR test string.
- Runs in the worker. Never crosses the border.

**`SandboxRunner`** (`src/platform/sandbox/port.ts`). A platform port, because `documents`, `stt` and `scoring` all use it (§D.1).

```ts
export type SandboxTaskKind = 'detect' | 'pdf.extract' | 'office.render_extract' | 'xlsx.extract' | 'image.ocr' | 'audio.transcribe' | 'text.embed';
export interface SandboxRunner {
  run<K extends SandboxTaskKind>(t: { kind: K; jobId: string; input: SandboxInput<K>; limits: SandboxLimits; signal: AbortSignal }): Promise<SandboxResult<K>>;
}
```

- Contract: Zod schemas in `src/platform/sandbox/contract.ts`. JSON Schema is generated into `contracts/sandbox/*.schema.json` (`z.toJSONSchema` in the installed Zod 4.6.7, verified: draft 2020-12 output with `additionalProperties: false`; research 11 §1). Python validates with the same files. `pnpm contracts:check` fails on drift.
- Production (compose): `SpoolSandboxRunner`. It writes `spool/<jobId>/request.json` and the decrypted input to a shared tmpfs volume, waits for `result.json` or the timeout, then removes the directory.
- Local without Docker: `ProcessSandboxRunner`. It spawns `uv run` inside `unshare -n` (works as root here) with rlimits.
  - *As built in slice 1.1a and hardened after its review (2026-12-14; research 12, "Review fixes of slice 1.1a"):* it runs `python3 -I -S` (not yet `uv run`; see the notes of slice 1.9) in new network, mount, IPC and UTS namespaces, chrooted into a root built per job, with a start-up self-check. It is allowed in `development` and `test` only; `demo` refuses it.
  - When started as root it drops the child to an unprivileged user and group (`setpriv`, present in the build container), so the cross-user spool rules of §E.3 are exercised locally too.
  - When it is not root, development refuses unless `SANDBOX_ALLOW_UNISOLATED=1` and `TEMA_DEPLOYMENT=development`.
  - Production and test refuse that flag.
  - It is used only on generated fictional fixtures (the local office suite is below the patched floor; see the start-up notes above).
- Test: `FakeSandboxRunner`, which returns fixtures keyed by input SHA-256. It is for unit tests, where the bytes are fixed.
- Runs in the worker plus the sandbox container. Never crosses the border.

**`Locator`** (`src/platform/locator.ts`). A platform type: segments, extractions, quotes and the interface all use it.

```ts
export type Locator =
  | { kind: 'typed'; paragraph: number } | { kind: 'audio'; startMs: number; endMs: number }
  | { kind: 'pdf_page'; page: number; ocr?: true } | { kind: 'slide'; slide: number }
  | { kind: 'docx_page_rendered'; page: number; headingPath: string[] }
  | { kind: 'sheet_range'; sheet: string; range: string } | { kind: 'image'; page?: number }
  | { kind: 'content_text'; ownerType: 'card' | 'decision' | 'segment'; field: string }   // never stored in content_segments
  | { kind: 'eval_case'; caseId: string };                                                 // eval runs only
```

**`DocumentParser`** (`src/modules/documents/port.ts`). This is the domain view over the sandbox tasks.

```ts
export interface Extraction {
  parser: string; parserVersion: string; ocr?: { engine: string; version: string };
  pageCount: number; flags: string[];
  chunks: { ordinal: number; locator: Locator; text: string; hidden: boolean; flags: string[] }[];
}
export interface DocumentParser { parse(file: SpoolFileRef, signal: AbortSignal): Promise<Extraction>; }
```

**`SttEngine`** (`src/modules/stt/port.ts`)

```ts
export interface Transcript {
  engine: string; engineVersion: string; modelSha256: string; languages: string[]; durationMs: number;
  segments: { startMs: number; endMs: number; text: string; confidence: number; language: string | null }[];
}
export interface SttEngine {
  readonly provisional: boolean;
  transcribe(audio: SpoolFileRef, o: { languageHints: readonly ('kk' | 'ru' | 'en')[]; signal: AbortSignal }): Promise<Transcript>;
}
```

- Production, provisional: `SandboxSttEngine`. It runs ffmpeg (to 16 kHz mono) and then the speech engine on CPU in the sandbox. Weights come from `models.lock.json`.
  - `pnpm stt:bench` chooses the engine, model and quantisation. The faster-whisper vendor publishes CPU figures only for the small model (int8: 13 minutes of audio in 1 min 42 s on 8 threads), none for turbo or large-v3 (research 11 §7).
  - faster-whisper imports PyAV, whose wheel bundles FFmpeg plus the GPL libx264 and libx265 libraries in-process (research 11 §7). The bench therefore also runs whisper.cpp (MIT, a separate binary, no PyAV). Shipping PyAV waits for the lawyers (section L, item 19).
- Unit tests: `FakeSttEngine`, which returns fixed segments keyed by audio SHA-256. It is used only where the test controls the bytes.
- End-to-end tests and the walking skeleton: `FixedSttEngine` (`STT_ADAPTER=fixed`). It returns one fixed fictional transcript **whatever the bytes are**, because the browser recorder re-encodes the injected audio and its hash is not stable. It reports `provisional: true`, and production start-up refuses it.
- Real speech is exercised by the bench and by the nightly smoke, not by pull-request CI (slice 1.11).
- Runs in the sandbox. Never crosses the border: raw audio never goes to a foreign API (CLAUDE.md invariant; the type test in §H).

**`LlmProvider`** (`src/modules/llm/port.ts`)

```ts
export type LlmTask = 'card_extraction' | 'clarifying_selection' | 'injection_screen' | 'criterion_scoring' | 'translation';
export interface LlmRequest<T> {
  task: LlmTask; modelId: string; promptVersion: string; system: string;
  data: readonly RedactedSegment[]; schema: z.ZodType<T>; maxOutputTokens: number; signal: AbortSignal;
}
export interface LlmResult<T> { output: T; modelId: string; usage: { inputTokens: number; outputTokens: number }; rawSha256: string; }
export interface LlmProvider { readonly name: 'anthropic' | 'replay' | 'fake'; readonly crossesBorder: boolean; complete<T>(r: LlmRequest<T>): Promise<LlmResult<T>>; }
```

- Production (when enabled): `AnthropicProvider` (`@anthropic-ai/sdk` 1.17.0, Apache-2.0; research 11 §1). Model IDs are pinned in `src/modules/llm/models.ts`, not in settings.
  - Structured output uses `output_config.format`, built by the SDK's `zodOutputFormat`. The API does not support numeric ranges, string lengths or array bounds other than `minItems` 0 or 1, so the helper removes them; the gateway's strict Zod validation stays the authority (research 11 §2, §12).
  - `effort` is pinned per task in `models.ts`, because the default differs by model.
  - The Batch API and the Fable models are not used for C1: Batch is not ZDR-eligible (29-day retention), and Fable models require 30-day retention.
- Demo, CI and development: `ReplayProvider`.
  - **Cassette file:** `evals/cassettes/<provider>/<model>/<task>/<input_sha256>.json`. It holds `authored` (boolean), the canonical input itself, so a reviewer can read what the key stands for, and `outputs`, an array indexed by run ordinal.
  - **Key:** (`input_sha256`, `run_ordinal`). Run *n* of a repeated call returns `outputs[n − 1]`. If the cassette has fewer outputs than the runs requested, the missing ordinals are a `replay_miss`; an output is never repeated to fill the gap.
  - **Canonical input** (`src/modules/llm/canonical-input.ts`): RFC 8785 JSON, through the audit module's `canonicalize`, of
    `{v, task, model_id, prompt_version, prompt_sha256, schema_version, schema_sha256, segments: [{label, source, text}], card: [{label, text}], facts: {amount_minor, currency, timeline_date}}`.
    - `text` is the text after hygiene and redaction: exactly what would be sent.
    - Labels are stable. Source segments are `S1…Sn` in the order (source-kind rank, the source's ordinal within the submission, the segment's ordinal). Card fields are `C.<field>` in a fixed field order.
    - `facts` are the confirmed card's structured values: digits, an ISO 4217 code, an ISO date. They are typed and pattern-checked, never free text, and absent for tasks that do not take a card.
    - It holds no UUID, no timestamp, no public ID and no locator detail beyond the source kind.
  - `tests/canonical-input.test.ts` (run here): the same fictional submission seeded twice, with different IDs and times, gives the same hash; a change of prompt version, prompt text, schema or model ID gives a different one.
  - A miss returns `replay_miss`, never invented output.
  - `llm_calls.output_origin` is `authored` or `recorded`, taken from the cassette. The interface labels the two differently (§A.2).
  - **The cost, stated plainly.** Any change to a prompt, a schema, a model pin, hygiene, redaction, the label order or a case text changes the hash and invalidates the affected cassettes. `pnpm evals:rekey` reports which. With `--write` it re-keys **team-written** cassettes, whose outputs do not depend on a model, and leaves the diff for review. A **recorded** cassette can only be replaced by a live run; with no API key, none exists in Stage 1 (§N).
- Unit tests: `ScriptedFakeProvider`.
- Only `src/modules/llm/gateway.ts` may import `providers/anthropic.ts` (`tests/llm-import-boundary.test.ts`).
- Runs in the worker. This is the only adapter that may cross the border: C1 only, redacted text only, through the ledger.

**`LlmGateway`** (`src/modules/llm/gateway.ts`). This is the only entry point for model calls.

```ts
// src/platform/text-segment.ts
declare const textSegmentBrand: unique symbol;
export type TextSegmentKind = 'source' | 'content_text' | 'eval_case';
export type TextSegment = { readonly id: string; readonly kind: TextSegmentKind; readonly label: string;
  readonly text: string; readonly locator: Locator; readonly [textSegmentBrand]: true };

// src/modules/llm/gateway.ts
export interface GatewayCall<T> {
  task: LlmTask; level: 1 | 2; authorId: string; submissionId: string; topicId?: string;
  segments: readonly TextSegment[]; facts?: CardFacts; schema: z.ZodType<T>; promptVersion: string; runOrdinal?: number;
}
// CardFacts: { amountMinor?: string /* digits */; currency?: string /* ISO 4217 */; timelineDate?: string /* ISO date */ }
export type GatewayResult<T> = { status: 'ok'; output: T; callId: string }
  | { status: 'off'; reason: AiRouteOffReason; callId: null }
  | { status: 'replay_miss' | 'schema_invalid' | 'error' | 'timeout'; callId: string | null };
export interface LlmGateway {
  run<T>(c: GatewayCall<T>, signal: AbortSignal): Promise<GatewayResult<T>>;
  evalRun<T>(c: EvalCall<T>, signal: AbortSignal): Promise<GatewayResult<T>>;   // live eval runs only
}
```

- **Three mint functions, three callers.** `src/platform/text-segment.ts` exports one mint function per kind. `tests/text-segment-mint.test.ts` parses the imports and allows each exactly one importer:
  - `mintSourceSegment`: only `src/modules/intake/segments.ts`, from `content_segments` rows that are **not hidden**;
  - `mintContentText`: only `src/modules/content/texts.ts`, from `content_texts` originals (confirmed card fields, decision comments) for scoring, translation and embeddings;
  - `mintEvalCaseSegment`: only `src/modules/llm/evals/case-loader.ts`, from the committed files under `evals/cases/`.
- **The route is not an argument.** The gateway computes it itself for every call, from `tema.live_consents(authorId)` and `tema.ai_switches()`, read at that moment (`decideAiRoute` below). A caller cannot pass a stale or convenient route, and a consent withdrawn after submission stops the next call.
- **`run()`** accepts kinds `source` and `content_text` and refuses `eval_case`.
- **`evalRun()`** is the entry for live eval runs.
  - It accepts only `eval_case` segments, and refuses every other kind.
  - It takes the same steps as `run()`: hygiene, redaction, a **write-ahead ledger row of kind `eval`**, the provider, validation, the outcome row. No call leaves without a ledger row, and the database guard refuses a payload that is not in the committed manifest (§B.1).
  - It refuses when `TEMA_DEPLOYMENT=production`, and when `ai.evals.liveEnabled` is off.
  - Only `src/cli/evals-run.ts` may import it (`tests/llm-import-boundary.test.ts`).
- The type-level test `tests/llm-gateway-types.test.ts` uses `@ts-expect-error` to prove that a raw string, a `Buffer` or an audio reference is rejected.

**`Redactor`** (`src/modules/llm/redact/index.ts`)

```ts
export type RedactionCategory = 'person' | 'phone' | 'email' | 'iin_bin' | 'iban' | 'document_number' | 'address_line';
export interface Redactor { redact(s: readonly TextSegment[]): { segments: readonly RedactedSegment[]; report: Record<RedactionCategory, number>; restore(text: string): string }; }
```

- In-country, rule-based and deterministic: the same segments and the same `REDACTOR_VERSION` always give the same redacted text and the same placeholder numbering. This is what makes a payload reproducible without storing it (§B.1, `llm_calls`).
- `REDACTOR_VERSION` and `HYGIENE_VERSION` are constants bumped with any rule change, and stored on every call.
- `restore` keeps its map only in memory for the job's lifetime. It is used to fill placeholders back into the card fields locally.

**`Embedder`** (`src/modules/scoring/embed.ts`)

```ts
export interface Embedder { readonly model: string; readonly modelSha256: string; readonly dimensions: 1024; embed(t: readonly TextSegment[], signal: AbortSignal): Promise<Float32Array[]>; }
```

- Production: `SandboxEmbedder`, a 1,024-dimension multilingual model on CPU through ONNX Runtime (ADR 0004 D6; research 11 §8):
  - provisional default `intfloat/multilingual-e5-large`: MIT, kk among its language tags, ONNX fp32 and int8 files in the repository, 512-token window, inputs prefixed `query: ` or `passage: `;
  - `BAAI/bge-m3` (MIT, up to 8,192 tokens) is benched against it;
  - runtime `onnxruntime` 1.32.0 (MIT) with `tokenizers` 0.23.3 (Apache-2.0).
- It runs through the platform `SandboxRunner` (task `text.embed`), so `scoring` does not import `documents`.
- Its input is the confirmed card's texts, minted by `content`. A topic whose embedding route is off has no vector (§A.2, "Cross-language duplicate check not run").
- Test: `HashingEmbedder`, which is deterministic.
- Never crosses the border.

**`Translator`** (`src/modules/content/translate.ts`)

```ts
export interface Translator { readonly engine: 'none' | 'llm'; translate(i: { text: TextSegment; from: string; to: 'en' | 'ru' | 'kk'; signal: AbortSignal }): Promise<{ text: string; engineDetail: string } | null>; }
```

- `NoTranslator`, the default, returns `null`. That triggers the human canonical summary path.
- `LlmTranslator` goes through the gateway task `translation`: C1, the foreign path, consent, the holding-wide switches and `languages.machineTranslation.enabled` are all required.
- The text comes from `content_texts` and is minted by `content` itself, so `content` needs nothing from `intake`.
- A translation from a team-written cassette is stored with `engine = 'sample'` and labelled "Sample translation — written by the team, not produced by a model". Only output of a model, live or recorded, is stored as `machine`.
- Test: `FakeTranslator`.

**`WorkCalendar`** (`src/platform/work-calendar.ts`)

```ts
export interface WorkCalendar {
  isWorkingDay(localDate: string): boolean;
  add(from: Date, d: { value: number; unit: 'minutes' | 'working_days' | 'calendar_days' }): Date;
  workingDaysBetween(from: Date, to: Date): number;
}
```

- Built from the settings `timeZone` plus the approved `calendar` config version: public holidays and transferred working days.
- Initial holiday data comes from an official Kazakhstan source, labelled draft — to be approved. No official source was opened on 2026-12-12, so it is still to verify (section M).
- Pure; no border.

**`decideAiRoute`** (`src/modules/llm/route.ts`). Pure, table-tested in `tests/ai-route.test.ts`.

```ts
export type AiTask = LlmTask | 'stt' | 'ocr' | 'embedding';
export type AiRouteOffReason = 'manual_only' | 'no_ai_consent' | 'consent_withdrawn' | 'settings_off' | 'task_off'
  | 'level' | 'no_cross_border_consent' | 'eval_gate' | 'no_provider';
export type AiRoute = { kind: 'off'; reason: AiRouteOffReason }
  | { kind: 'replay' } | { kind: 'self_hosted' } | { kind: 'foreign'; provider: 'anthropic' };
export interface AiRouteInput {
  task: AiTask; level: 1 | 2 | 3; manualOnly: boolean;
  consents: { aiProcessing: 'granted' | 'refused' | 'none' | 'withdrawn'; crossBorderTransfer: boolean }; // tema.live_consents()
  switches: { aiEnabled: boolean; taskEnabled: boolean; foreignEnabled: boolean; machineTranslationEnabled: boolean }; // tema.ai_switches()
  deployment: 'development' | 'test' | 'demo' | 'production';
  available: { replay: boolean; selfHosted: boolean; foreign: boolean; evalGate: boolean };
}
export function decideAiRoute(i: AiRouteInput): AiRoute;
```

**Inputs are live.** `consents` and `switches` are read from the database at the moment of the call, by the gateway and by every sandbox model task (STT, OCR, embedding). `switches` holds only approved, holding-wide values, so "unapproved" and "set by a company" both read as off. The snapshot in `submissions.ai_route` is never an input.

The rules are checked in this order.
1. `manualOnly` → off. The flag is set when the submission is created, from the person's AI choice and the level, and it is sticky: a proposal submitted without AI stays without AI.
2. AI-processing `refused` or `none` → off (`no_ai_consent`); `withdrawn` → off (`consent_withdrawn`).
3. AI not enabled holding-wide → off.
4. Task off → off. For `translation`, also machine translation off → off.
5. Level 3 → off. Level 2 → off for every task: the self-hosted LLM does not exist, and C2 is manual-only in Stage 1.
6. `stt`, `ocr` and `embedding` → `self_hosted` if available, else off.
7. LLM tasks:
   - `replay`, if available and the deployment is not production;
   - else `foreign`, only if all hold: level 1, `foreignEnabled`, cross-border consent (else `no_cross_border_consent`), an accepted eval report matching the build (else `eval_gate`), and a configured provider;
   - else off.

"Without AI" therefore turns off every model task, including STT, OCR, embeddings and machine translation. Three consequences are shown to the user, not hidden:
- **Voice.** The voice step is disabled with an explanation, and the form requires typed text. A recording made before the person switched to "without AI" is kept under the audio rules but is not transcribed.
- **Scans.** A human reads them; pages show "No text recognised on page N".
- **Duplicates.** Text match (trigram and full-text, which are not model tasks) still runs. The vector part does not, so the topic and the registry show "Cross-language duplicate check not run" (ADR 0004 D6, amended).

---

## E. Workers and jobs

### E.1 Roles and registry

**Database role `tema_worker`** (the fifth role).
- `pnpm db:bootstrap` creates it from `DATABASE_WORKER_URL`. The variable is added **in slice 1.1**, in the same change, to `.env.example`, `scripts/dev-up.sh` (which generates `TEMA_WORKER_PASSWORD` like the other passwords), `compose.yaml` (the `setup` and `worker` services) and `.github/workflows/ci.yml`. A missing variable fails bootstrap with a clear message; it never falls back to `tema_app`.
- It is used only by the pipeline handlers. The existing `audit.checkpoint` and `audit.verify` jobs stay on `tema_app`.
- It is `NOINHERIT`, `NOBYPASSRLS` and a member of no other role.

**Three database handles in the worker process** (two in the plan as approved; the queue role was added in the slice 1.1 review, ADR 0001 amendment).

| Handle | Role | Used for |
|---|---|---|
| queue handle | `tema_queue` | pg-boss itself (start, fetch, complete, schedules, dead-letter queues); the **dispatcher** |
| app handle | `tema_app` | the two audit jobs |
| pipeline handle | `tema_worker` | every pipeline handler's reads and writes |

**Enqueueing: one path** (§B.1, "Job outbox").
- Any code that enqueues a pipeline job, in the app or in a handler, inserts a `tema.job_outbox` row in its own transaction. A rollback removes the job with the state change.
- The dispatcher (`src/worker/dispatcher.ts`) runs in the worker on the queue handle. In one transaction it takes undispatched rows with `FOR UPDATE SKIP LOCKED`, calls pg-boss `send(queue, payload, {db, singletonKey, startAfter})` on that same transaction, and sets `dispatched_at`. Either both happen or neither.
- The singleton key makes a repeated dispatch harmless; the handlers are idempotent in any case (§E.2).
- Neither `tema_worker` nor `tema_app` has any privilege on schema `pgboss`. The app does not call pg-boss `send` for pipeline jobs either; `tests/job-enqueue-boundary.test.ts` resolves every call with the TypeScript checker and allows pg-boss `send` only in the dispatcher and in the existing audit scheduling.
- Cost: one polling interval of latency (a technical default; the dispatcher also wakes on `LISTEN tema_job_outbox`, notified by an insert trigger).

**Grants and policies for `tema_worker`.** RLS is enabled and forced on every table below, so a grant without a policy gives nothing. Each policy is written `TO tema_worker`, in the migration of the slice that creates the table. `tests/worker-policies.test.ts` (DB; run here) connects as `tema_worker` and asserts each line, including the refusals.

| Table | Select | Insert | Update | Policy predicate |
|---|---|---|---|---|
| `submissions` | yes | — | `state` only (forward-only trigger) | all rows |
| `attachments` | yes | — | `scan_status`, `scan_engine`, `scan_db_version`, `parse_status`, `risk_report`, `delete_after`, `deleted_at` (column grants; forward-only trigger) | all rows |
| `keyring` | yes | — | `destroyed_at`, `wrapped_dek` (crypto-shred) | all rows |
| `content_segments`, `transcripts`, `document_extractions` | yes | yes | — | all rows |
| `card_drafts` | yes | yes, only with `origin IN ('rules', 'ai')` and `created_by IS NULL` | — | as stated |
| `clarifying_questions` | yes | yes | — | all rows |
| `topics` | yes | — | `assessment_mode`, `assessment_reason`, `stage_id`, `revision`, `updated_at` (column grants) | all rows; the transition trigger allows the worker only `assess` and `reassess` |
| `stage_transitions` | yes | yes, only with `actor_id IS NULL`, `actor_role = 'system'` and `action IN ('assess', 'reassess')` | — | as stated |
| `topic_card_versions`, `content_texts` | yes | `content_texts` only, and only with `engine IN ('machine', 'sample')` and `created_by IS NULL` | — | as stated |
| `llm_calls`, `transfer_ledger`, `transfer_outcomes` | yes | yes | — | all rows; the ledger guard decides (§B.1) |
| `scores`, `topic_embeddings`, `duplicate_candidates`, `routing_proposals` | yes | yes | — | all rows; the score trigger decides |
| `job_outbox` | — | yes | — | insert only |
| `eval_payload_hashes`, `rubric_versions`, `consent_text_versions`, `stages`, `business_lines`, `companies`, `departments` | yes | — | — | all rows (reference data; no personal data) |
| `config_versions`, `config_approvals` | — | — | — | none; read only through `tema.effective_settings`, `tema.setting`, `tema.ai_switches` |
| `consents` | — | — | — | none; read only through `tema.live_consents` |
| `users`, `memberships`, `auth_*`, `access_codes`, `data_subject_requests`, `decisions`, `conflict_declarations`, `routing_events`, `escalations`, `meeting_marks` | — | — | — | none |
| `audit.*` | — | — | — | none; `EXECUTE` on `audit.append` only |

- The worker reads "all rows" of the content tables because it is the pipeline, not a person. What limits it is the list above: it cannot read identities, sign-in data or decisions, and it cannot write anything a person decides.
- `EXECUTE` is granted on `audit.append`, `tema.effective_settings`, `tema.setting`, `tema.ai_switches`, `tema.live_consents` and the read-only helper functions the guards call. Nothing else.
- Routing needs curator candidates. The worker gets `tema.routing_candidates(company, line)` (SECURITY DEFINER), which returns membership IDs and user IDs only.

**Audit entries written by the worker.** Today `audit.append` checks the actor only when `tema.actor_id()` is set (`db/migrations/20261212150000_audit_scope.sql`), so a session without an actor could write an entry naming any person. For `tema_worker` this is closed:

- New rule in `audit.append`: when `session_user = 'tema_worker'`, the entry must have `actor_id` null and `actor_role = 'system'`. Anything else is refused.
  - The test uses `session_user`, not `current_user`: inside a SECURITY DEFINER function `current_user` is the function's owner. Checked on the local PostgreSQL 18.7 on 2026-12-13 (§M, "Checked locally").
- This changes behaviour, not format. The ten body keys, the hash formula and the verifier are untouched.
- It still follows the `audit-log` skill's procedure for an audit migration: additive, a note in ADR 0007, a second reviewer, and `pnpm audit:verify` green against a checkpoint taken before the migration.
- Tests (DB; run here): a worker entry naming a person is refused; a worker entry with a role other than `system` is refused; a system entry is accepted and verifies; the existing `tema_app` and `tema_auth` paths behave as before.
- The no-actor path of `tema_app` and `tema_auth` is Stage 0 behaviour and stays (sign-in and the audit jobs need it). It is listed for the security review (§N). *Narrowed in the slice 1.1 review (`20261213150000_audit_writer_rules.sql`, ADR 0007): without an actor each login role may append only the actions registered for it in `audit.writer_actions`; every body must be canonical; the worker's values are bounded.*

**Registry.** `src/worker/jobs/index.ts` is split into:
- `audit-jobs.ts`, existing and unchanged;
- `pipeline-jobs.ts`, new, with handlers given the pipeline handle.

**Handlers** are plain functions that tests call directly, as today. They are composition roots: a handler may import several modules and wire them, which the module table allows (§D.1).

### E.2 Queues

The options are technical defaults in `src/worker/jobs/pipeline-settings.ts`, tuned from the benches; they are not business numbers. Every queue has a `<name>.dead` dead-letter queue (pg-boss `deadLetter`, a job and queue option in the installed 12.41.0; research 11 §1). Its handler runs the **failure path** of the table below and writes the audit entry; there is no separate sweep job.

| Queue | Payload | Singleton key (idempotency) | Retries | Timeout | Concurrency | Result written |
|---|---|---|---|---|---|---|
| `intake.scan` | `{attachment_id, sha256, trigger}` | `scan:<attachment_id>` | 3, backoff | scan bench × 3 | `WORKER_MEDIA_CONCURRENCY` (default 1) | `attachments.scan_status`; on clean, an outbox row for `intake.parse` or `intake.transcribe` in the same transaction |
| `intake.parse` | `{attachment_id, sha256, trigger}` | `parse:<attachment_id>:<parser_version>` | 2 | parse bench × 3 | 1 | `document_extractions` and `content_segments` |
| `intake.transcribe` | `{attachment_id, sha256, trigger}` | `stt:<attachment_id>:<engine_version>` | 2 | STT bench real-time factor × duration × 3 | 1 | `transcripts` and segments |
| `intake.draft_card` | `{submission_id, sha256, trigger}` (hash of the segment set) | `card:<submission_id>:<sha256>` | 2 | 120 s (technical) | 2 | `card_drafts`, `clarifying_questions`; submission state |
| `scoring.score` | `{topic_id, revision, trigger}` | `score:<topic_id>:<revision>:<trigger>` | 2 | 300 s (technical) | 2 | `scores`, paired score; transition `assess` or `reassess` |
| `duplicates.search` | `{topic_id, revision, trigger}` | `dup:<topic_id>:<revision>` | 2 | 60 s | 2 | `topic_embeddings`, `duplicate_candidates` |
| `content.translate` | `{content_text_id, trigger}` with the target locale in the trigger enum | `tr:<content_text_id>:<locale>` | 2 | 60 s | 2 | `content_texts` (`engine 'machine'` or `'sample'`) |
| `attachments.rescan` | `{attachment_id, sha256, trigger}` | `rescan:<attachment_id>:<db_version>` | 3 | as scan | 1 | `infected_after_release` and quarantine |
| `retention.sweep` | `{trigger}` (scheduled daily) | `retention:<local date>` | 3 | 600 s | 1 | deletes objects; sets `deleted_at`; audit counts |
| `storage.orphan_sweep` | `{trigger}` (scheduled weekly) | `orphans:<ISO week>` | 3 | 600 s | 1 | deletes objects with no database row, older than `storage.orphanGraceHours` (draft — to be approved) |
| `llm.ledger_reconcile` | `{trigger}` (scheduled every 15 min) | `ledger:<slot>` | 3 | 60 s | 1 | `transfer_outcomes` `unknown` for pending rows older than the call timeout |

**Failure paths.** A failure never leaves a submission or a topic waiting for a job that will not come. Each row is a test (`tests/pipeline-failure-paths.test.ts`, DB; run here), which exhausts the retries with a failing fake and asserts the end state, the audit entry and the label.

| Queue | After the last retry | What the person sees |
|---|---|---|
| `intake.scan` | `scan_status = 'error'`; the file is never released; audit `attachment.scan_failed` | "This file could not be checked. Remove it or upload it again." The submission can continue without it |
| `intake.parse` | `parse_status = 'failed'`; audit `attachment.parse_failed` | "This file could not be read. A person can still open the original." The submission continues |
| `intake.transcribe` | audit `audio.transcription_failed` | "The recording could not be transcribed. Type your proposal." The form requires typed text; the submission is **not** failed |
| `intake.draft_card` | a rule-based draft is written (`origin 'rules'`), with rule-chosen clarifying questions; audit `card.drafted` with `fallback: true` | The same card form, without AI prefill |
| `scoring.score` | `assessment_mode = 'not_ai_assessed'`, `assessment_reason = 'ai_unavailable'`; transition `assess` (or `reassess`); audit `score.failed` and `topic.assessed` | "Not AI-assessed — AI was unavailable". The topic is in the routing queue like any other |
| `duplicates.search` | no candidates stored; audit `duplicate.search_failed` | "Duplicate check not finished" on the panel; the topic is not blocked |
| `content.translate` | nothing stored; audit `content.translation_failed` | "Original only" |
| `attachments.rescan` | no state change; audit `attachment.rescan_failed`; warning on the protocol office's Today screen | — |
| `retention.sweep`, `storage.orphan_sweep`, `llm.ledger_reconcile` | audit `job.failed` (with the queue); warning on the protocol office's Today screen; the next schedule retries | — |

- **Scoring is never a gate.** Registration puts the topic at `new` and enqueues `scoring.score` in the same transaction. Every exit of that job (score stored, manual-only, too few valid runs, provider error, replay miss, dead letter) ends in `assess`, so the topic always reaches `scored`. `tests/scoring-never-blocks.test.ts` is named for the invariant: "a scoring failure never blocks the funnel".
- **Manual re-score.** The protocol office may ask for a re-score of a topic in `not_ai_assessed` (`ai_unavailable`) or `ai` mode (`score.rescore`). The job runs with `trigger = 'manual'` and ends in `reassess`; it never moves the topic. It does not override "without AI": the route is recomputed, and a topic whose author chose manual-only or withdrew consent stays `not_ai_assessed`.
- **Idempotency.** Result tables carry UNIQUE keys on (subject, engine or parser version); `scores` and `llm_calls` have the keys of §B.1. Handlers use `INSERT … ON CONFLICT DO NOTHING` and re-read. Topic transitions check the expected `revision`, so a duplicate run cannot move a topic twice. `tests/job-redelivery.test.ts` (DB; run here) runs every handler twice on the same payload and asserts that the second run inserts nothing: "redelivery inserts no second score".
- **Enqueueing.** Every enqueue is an outbox row in the transaction of the state change that causes it (§E.1). The payload CHECK is in the database for every pipeline job; Zod checks the same shape in code (`tests/job-payloads.test.ts`).

### E.3 Python sandbox

- **Code.**
  - `sandbox/`: a uv project with `sandbox/pyproject.toml` and `sandbox/uv.lock`.
  - Package `sandbox/tema_sandbox/`: `main.py`, `contract.py`, `hygiene.py`, and `tasks/{detect,pdf,office,xlsx,image,ocr,stt,embed}.py`.
- **Models.**
  - `models.lock.json` lists for each model: repository, revision, file, SHA-256 and licence.
  - `pnpm models:fetch` (`src/cli/models-fetch.ts`) downloads each file at its pinned revision, verifies the SHA-256 and fails closed. A file already present with the right hash is not downloaded again.
  - The sandbox refuses to load a model file whose hash is not in the lock.
  - In compose, a one-shot service `models` (the `tools` image) runs `pnpm models:fetch` into the `models` volume, and `sandbox` depends on it with `condition: service_completed_successfully`. It is the only service in the media path with network access, and it never sees user content.
  - The licence and source of every model are recorded under rule 6 in `docs/DEPENDENCIES.md` before the lock entry is added (§F.0).
- **Compose service `sandbox`:**
  - image built from `sandbox/Dockerfile`, based on `python:3.13-slim-trixie` pinned by digest (the 2026-11-28 build is eligible). Its system packages come from Debian trixie: LibreOffice 26.8.3.1 from trixie-security, Tesseract 5.5.0 with `tesseract-ocr-kaz`, and ffmpeg 7.1.6 (research 11 §5, §6, §11);
  - `network_mode: none`, `read_only: true`, `user: "10001:10001"`;
  - `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`;
  - `pids_limit`, `mem_limit` and `cpus` from the benches;
  - `tmpfs: /tmp`;
  - volume `spool`, a tmpfs-backed named volume (below);
  - a read-only `models` volume.
- **Spool ownership, in compose terms.** Two different users share the spool: the worker (the `tools` image, user `node`) and the sandbox (`10001:10001`).
  - The volume is created with `uid=10001,gid=10001,mode=2770` *(2026-12-14, review of slice 1.1a: a spool root the sandbox can write in lets a job plant files there and swap its own job directory for a link; the root should belong to the worker, mode 2750, with job directories 2770; see the notes of slice 1.9)*: the local driver takes `type=tmpfs`, `device=tmpfs` and `o=size=…,uid=…,gid=…,mode=…` (Docker CLI reference; research 11 §11). The Compose `driver_opts` spelling and the `mode` option are still to verify.
  - The `worker` service gets `group_add: ["10001"]`, so `node` is in the spool group.
  - Both sides create job directories with mode `2770` and files with `0660` (umask `007` set explicitly in the worker's spool code and in the sandbox entry point). The setgid bit keeps the group on everything created inside.
  - The worker creates `spool/<job>/` and writes `request.json` and the input; the sandbox writes `result.json` and `artifacts/`; the worker reads them and deletes the directory.
  - **Test** (`sandbox-smoke`, CI only): the worker user writes a request, the sandbox user reads it and writes a result, the worker user reads the result and deletes the directory. The test fails on any permission error and on any file left behind. If tmpfs options turn out not to be settable through Compose, the fallback is a one-shot init service that prepares the directory; the test is the same.
  - **Here** (no Docker): `ProcessSandboxRunner`, started as root, runs the child under a second unprivileged user through `setpriv` with the same modes (the spool root 2750 since 2026-12-14). `tests/sandbox-spool-permissions.test.ts` runs here, and prints its reason and skips when the process is not root (§F.0).
- **Process model.**
  - An agent loop watches `spool/*/request.json` and processes one job at a time.
  - Each task runs in a child process with `RLIMIT_AS`, `RLIMIT_CPU`, `RLIMIT_FSIZE` and `RLIMIT_NOFILE`, plus a wall-clock kill.
  - Output size caps apply: total bytes, segment count and per-segment length. Results over a cap are refused with `failed: output_cap`.
- **Local without Docker.** `ProcessSandboxRunner` runs the same agent entry point once per job, under `unshare -n` and the same rlimits. *(Since 2026-12-14 also in its own mount, IPC and UTS namespaces and a per-job chroot; §D.2.)*
- **Office-suite floor.** The sandbox image carries LibreOffice at or above the patched floor (26.8.3; research 11 §5), and the sandbox entry point refuses to convert with an older one when `TEMA_DEPLOYMENT` is `demo` or `production`.
  - The build container has LibreOffice 24.2, below the floor. In `development` and `test` the check is a logged warning instead, and the local process runner converts **only generated fictional fixtures**: files the test suite itself produces. It is never pointed at an uploaded file from outside the repository.
  - The conversion tests therefore run here on fixtures and again in CI inside the real image.
- **Office files.** LibreOffice runs inside the sandbox only.
  - Flags: `--headless --norestore --nologo --nodefault --nolockcheck`, with a fresh `-env:UserInstallation` profile per job.
  - Settings: `org.openoffice.Office.Common/Security/Scripting` with `DisableMacrosExecution=true`, `MacroSecurityLevel=3`, `BlockUntrustedRefererLinks=true` and `DisableActiveContent=true`. Link updates are set to never: Calc `Content/Update/Link=1`, Writer `Content/Update/Link=2`.
  - The keys are verified in the configuration schema (research 11 §5). Delivering them through the per-job profile is checked by a test that a macro document does not run.
  - The sandbox has no network in any case.
- **Results.**
  - The sandbox writes `result.json`, plus page images in `artifacts/` when needed.
  - Node validates the result with Zod and the caps.
  - Node encrypts derived artifacts and stores them in the `derived` bucket.
  - Rows are inserted as `tema_worker` in one transaction with `audit.append` (`actor_role 'system'`).
  - The spool directory is deleted; a sweep removes stale spool directories at start-up.

---

## F. Slices

### F.0 Rules for every slice

**Green gate.** A slice ends demoable and green on:
- `pnpm lint`, `pnpm typecheck`, `pnpm i18n:lint`, `pnpm test`, `pnpm build`, `pnpm e2e`;
- `pnpm licences:check` and `pnpm deps:audit` when dependencies change;
- the new CI jobs the slice introduces.

**Every slice also:**
- adds at least one e2e step at a 360 px viewport;
- appends its lines to the Russian demo script `docs/ru/demo/stage-1.md`;
- registers new audit actions in `src/modules/audit/actions.ts` and their body fields in `src/modules/audit/bodies.ts` (§F.0.1);
- maps every new screen that shows a topic, a card, a segment or a file to its read event (§F.0.2);
- proves "audit in the same transaction" with the shared harness `tests/support/audit-same-tx.ts`: force a rollback and assert no row and no entry; on success assert exactly the expected action;
- updates `docs/DATA_MODEL.md` §7 when it migrates and `docs/ARCHITECTURE.md` when it adds a module edge or port;
- adds English catalog keys first, with Russian and Kazakh as machine drafts flagged for review;
- **extends the seed.** `src/modules/demo/seed.ts` grows in every slice that adds a table or a screen: the slice adds the fictional rows its own demo and e2e need, through the slice's own services, and raises `SEED_VERSION`. `pnpm db:seed` and `pnpm e2e:prepare` therefore always produce a database on which every screen built so far has data. Slice 1.15 only polishes the story; it does not write the seed.

**Dependencies: record first, then add** (`docs/DEPENDENCIES.md`, supply-chain rule 6). Before a slice adds any npm package, Python package, system package, container image or model, it writes the rule-6 record in `docs/DEPENDENCIES.md`: purpose, pinned version or digest, licence, maintainer or backing, release count over 12 months, open advisories, transitive dependency count, the source and the check date. The dependency tables in the slices below are the plan's reading of research 11; the record in `docs/DEPENDENCIES.md` is what counts, and the slice's first commit is that record. A fact that cannot be confirmed at the source on that day stops the addition.

**Where a test runs.** Each slice lists its tests in two groups.
- **Runs here**: the build container. No Docker daemon; PostgreSQL 18 on port 5433; the system packages of the slice 1.1 setup step.
- **CI only**: needs Docker or a service container (compose, the sandbox image, ClamAV, the S3-compatible store).
- A test that needs something the machine lacks calls `requires('docker' | 'clamd' | 's3' | 'tesseract' | 'ffmpeg' | 'soffice' | 'unshare' | 'root' | 'models')` from `tests/support/requires.ts`. It is then skipped **with the reason printed**, never silently and never by commenting it out.
- CI sets `TEMA_CI=1`. With it, `requires()` throws instead of skipping, and the last step of every CI job fails if the test report contains any skipped test. So nothing can be skipped on GitHub without the job going red.
- **One declared exception.** The process-runner tests need root and `unshare -n`, which the GitHub runner may not give. The first choice is to run those test files in CI under `sudo` (to verify on the runner in slice 1.1a). If that is not possible, they are listed in `tests/support/here-only.json`, and each entry must name the CI job that proves the same behaviour inside the container (`sandbox-smoke` from 1.9). The no-skip step accepts only skips on that list and prints it.
  *Verified on 2026-12-14 (slice 1.1a; research 12, "Review fixes of slice 1.1a"):* the GitHub runner gives root and `unshare`. CI run 49222406120 ran both process-runner files under `sudo --preserve-env=<list>` in the `check` job, 29 tests, 0 skipped. No process-runner test is on the here-only list.
- A check that can only run on GitHub is not reported as done until its job has been green there once. The slice's hand-over names the run.

**Reviews.**
- The `code-review` skill runs on every slice diff.
- The `security-review` skill runs at the end of 1.1 (worker role, outbox, audit rule), 1.6, 1.8, 1.9, 1.11 and 1.15.
- Skills to load by area: `db-migrations`, `audit-log`, `kz-data-compliance`, `i18n-workflow`, `tema-meter-evals`, `stt-multilingual`, `mobile-dashboard-ux`.

**Capacity.**
- One workflow per slice, run in order; at most two agents at a time.
- An L slice is split into two tracks:
  - Track A: contract first — migration, types and port interfaces, merged first.
  - Track B: UI or adapters, built against the contract.
- Target size: about 1,500 changed lines per track (estimate). Larger diffs split into a follow-up slice with its own green gate.
- The research track (speech and parsing benches) is not a slice. It uses the second agent seat while slices 1.3 to 1.5 are built (see "Research track" after slice 1.2).

**Security.**
- No user content in logs. From 1.3 on, `tests/no-content-in-logs.test.ts` puts canary strings through every new path, captures pino output and asserts the canaries are absent. Filenames are never logged.

**Owner documents.** `docs/ru/OBZOR.md` is updated when slice 1.1 lands (what Stage 1 will and will not show, with the limits of §A.2) and again at close-out. The questions of §L are mirrored in `docs/OWNER_DECISIONS.md` as open in slice 1.1.

### F.0.1 Audit conventions for Stage 1

**The entry format does not change.** `audit.append` keeps exactly ten body keys: `v`, `company_id`, `action`, `actor_id`, `actor_role`, `subject_type`, `subject_id`, `before`, `after`, `request_id`. The hash formula and the independent verifier are untouched.

**Topic and submission references travel inside `after`.** Every entry about a topic or one of its children carries `topic_id` (once the topic exists) and `submission_id` in `after`. `before` is used only for the previous value of what changed.

**Finding a topic's entries.** One additive migration (slice 1.3) adds two partial expression indexes on `audit.entries`: on `(after ->> 'topic_id')` and on `(after ->> 'submission_id')`. An index changes no row and no hash. `audit.topic_extract` (slice 1.4) reads through them.

**Field names per action.** The single source is `src/modules/audit/bodies.ts`: one typed builder per action, and nothing else may build a body for these actions. The table is the plan for that file. Values are IDs, dictionary or enum codes, integers, booleans, hashes and timestamps; never user text, a filename or a label.

| Action | `subject_type` | Fields in `after` (besides `topic_id`, `submission_id` where they exist) | `before` |
|---|---|---|---|
| `dsr.received`, `dsr.answered`, `dsr.refused` | `data_subject_request` | `kind`, `status`, `due_at`; *(2026-12-14, review of slice 1.3)* `dsr.refused` version 2 adds `refusal_reason_id` | `status` |
| `submission.created` | `submission` | `confidentiality`, `manual_only`, `input_locale`, `settings_version_id` | — |
| `submission.text_added` | `submission` | `segment_count` | — |
| `submission.processing_started`, `submission.clarification_requested`, `submission.ready_for_confirmation`, `submission.abandoned`, `submission.failed` | `submission` | `state` *(2026-12-14, review of slice 1.3: the first two were missing from the code and are now written with their state change)* | `state` |
| `card.drafted`, `card.edited` | `submission` | `card_draft_id`, `revision`, `origin`, `fallback`, `call_id`, `language`, `language_source`; *(2026-12-14, review of slice 1.3)* `card.edited` version 2 adds `amount_minor`, `currency`, `proposed_company_id`, `timeline_date` | — ; `card.edited` version 2: `card_draft_id`, `revision`, `language`, `language_source` and the same four values of the draft edited |
| `clarification.asked`, `clarification.answered` | `submission` | `question_id`, `field`, `chosen_by`, `ordinal` | — |
| `topic.registered` | `topic` | `public_id`, `card_version_id`, `confidentiality`, `to_stage`, `revision` | — |
| `topic.assessed`, `topic.reassessed` | `topic` | `mode`, `reason`, `score_id`, `to_stage`, `revision` | `mode`, `reason` |
| `routing.proposed` | `topic` | `proposal_id`, `rule_ids`, `settings_version_id` | — |
| `topic.routed`, `topic.rerouted` | `topic` | `routing_event_id`, `proposal_id`, `followed_proposal`, `company_id`, `business_line_id`, `department_id`, `curator_id`, `to_stage`, `revision` *(2026-12-14, review of slice 1.4: as implemented; the plan said `target_company_id`, the code uses `company_id`, which the guard accepts, and adds `proposal_id`)* | `company_id`, `business_line_id`, `department_id`, `curator_id`, `stage` |
| `content.canonical_written` | `content_text` | `card_version_id`, `field`, `locale`, `source_sha256`, `engine` *(2026-12-14, review of slice 1.4: version 2 adds `source_sha256`, which version 1 left out against this table; `owner_type` is not written, the subject and `card_version_id` say it is a card text)* | — |
| `conflict.declared` | `conflict_declaration` | `topic_revision`, `has_conflict`, `relation`, `note_text_id` *(2026-12-14, review of slice 1.4: as implemented; the subject is the declaration, so its ID is `subject_id`; the note's text ID, never the note)* | — |
| `topic.taken`, `topic.returned`, `topic.rejected`, `topic.escalated` | `topic` | `decision_id`, `declaration_id`, `comment_text_id`, `seen_mode`, `seen_score_id`, `seen_band`, `seen_flags`, `to_stage`, `state`, `escalated`, `revision`; `topic.rejected` adds `rejection_reason_id`, `topic.escalated` adds `escalation_id`, `due_at` *(2026-12-14, review of slice 1.4: as implemented; the kind is the action, the reason key is `rejection_reason_id`)* | `stage`, `state`, `escalated` |
| `topic.escalation_resolved` | `escalation` | `escalation_id`, `decision_id`, `resolution`, `status` *(2026-12-14, review of slice 1.4: as implemented)* | `status` |
| `topic.resubmitted` | `topic` | `card_version_id`, `card_version`, `rerouting_required`, `company_id`, `to_stage`, `state`, `revision` *(2026-12-14, review of slice 1.4: as implemented)* | `stage`, `state`, `company_id`, `card_version_id` |
| `topic.meeting_marked` | `topic` | `mark_id`, `held_on` | — |
| `llm.called` | `llm_call` | `call_id`, `task`, `provider`, `model_id`, `status`, `output_origin`, `run_ordinal`, `ledger_id` | — |
| `transfer.recorded` | `transfer` | `ledger_id`, `kind`, `task`, `destination`, `level`, `redacted_count`, `settings_version_id`, `payload_sha256` | — |
| `transfer.completed`, `transfer.outcome_unknown` | `transfer` | `ledger_id`, `outcome` | — |
| `security.boundary_violation` | `transfer` or `llm_call` | `task`, `kind`, `guard` (which guard refused) | — |
| `security.request_refused` | `submission` | `route`, `reason` (an enum value such as `origin_mismatch`) | — |
| `score.created` | `score` | `score_id`, `variant`, `supersedes_id`, `paired_with_id`, `band`, `total`, `runs_valid`, `rubric_version`, `settings_version_id` | — |
| `score.failed` | `topic` | `reason` (enum), `runs_valid`, `trigger` | — |
| `score.rescore_requested` | `topic` | `trigger` | — |
| `eval.report_accepted` | `eval_run` | `eval_run_id`, `provider`, `model_id`, `match_key_sha256`, `report_sha256` | — |
| `attachment.uploaded` | `attachment` | `attachment_id`, `kind`, `ordinal`, `size_bytes`, `sha256`, `detected_type`, `key_id` | — |
| `attachment.scanned`, `attachment.infected`, `attachment.scan_failed`, `attachment.rescanned`, `attachment.rescan_failed`, `attachment.quarantined` | `attachment` | `attachment_id`, `scan_status`, `scan_engine`, `scan_db_version` | `scan_status` |
| `attachment.parsed`, `attachment.parse_failed` | `attachment` | `attachment_id`, `parser_version`, `page_count`, `segment_count`, `ocr_page_count`, `flags` | — |
| `content.hidden_flagged` | `attachment` | `attachment_id`, `flags`, `segment_count` | — |
| `audio.transcribed`, `audio.transcription_failed` | `attachment` | `attachment_id`, `transcript_id`, `engine_version`, `duration_ms`, `languages`, `provisional` | — |
| `retention.object_deleted`, `storage.orphan_deleted` | `job` | `bucket`, `count`, `shredded_key_count` | — |
| `embedding.created`, `duplicate.search_completed`, `duplicate.search_failed` | `topic` | `card_version_id`, `count`, `vector_used` | — |
| `content.translated`, `content.translation_failed` | `content_text` | `content_text_id`, `locale`, `engine`, `source_sha256`, `call_id` | — |
| `job.failed` | `job` | `queue`, `trigger` | — |

- The names avoid every blocked key segment of `src/modules/audit/guard.ts`: `reason_id` not `reason_code`, `to_stage` not `stage_code`, `target_company_id`, no `*_name`, no `*_tokens` (token counts stay in `llm_calls`), no `address`.
- `tests/audit-bodies.test.ts` (unit; run here): for every action in the registry that Stage 1 adds, it builds a body with the builder, runs it through `assertNoPersonalData` and through the same checks `appendAudit` applies, and asserts that the key set equals the table in `bodies.ts`. An action added without a builder fails the test.
- `tests/audit-bodies-db.test.ts` (DB; run here): one real `audit.append` per new action, then `pnpm audit:verify` logic on the chain.
  *(2026-12-14, review of slice 1.2)* Not created in slice 1.2. Its actions are appended for real by the actions themselves, then the chains are verified, in `tests/consent-v3.test.ts` ("audit in the same transaction", "leaves every chain verifiable") and `tests/consent-v3-review.test.ts` ("the log"): `consent.recorded`, `consent.withdrawn`, `dsr.received`, `dsr.answered`. `dsr.refused` has a builder (`tests/audit-bodies.test.ts`) and no real append until slice 1.3 allows a refusal. The first slice that adds a decision-lane action creates this file.

**If a key outside the ten ever becomes necessary,** it is a new entry version, never a silent widening. The procedure is the `audit-log` skill's: an additive migration, an ADR 0007 amendment, a second reviewer, a parity test proving the independent verifier and the application compute the same hash for the new version, and a checkpoint taken and verified before the migration is applied. Stage 1 plans no such change.

### F.0.2 Read-lane conventions for Stage 1

`audit.read_events` has no action column. Its columns are the company, the time, the actor and role, `subject_type`, `subject_id`, `scope` and the request ID, and the Merkle leaf covers exactly those. Stage 1 keeps that format. A view is identified by **`subject_type` plus `scope`**, where `scope` is `<view>:<reach>`:
- `<view>` says which screen or function showed the content;
- `<reach>` says how the actor reached it: the Stage 0 values `company` and `subtree`, plus `own` for an author's own record.

The read-lane names used elsewhere in this plan (`topic.viewed` and so on) are registry labels. `src/modules/audit/read-views.ts` holds the mapping below, and `recordView(tx, view, subject, reach)` is the only way a screen records a read.

| Registry label | Screen or function | `subject_type` | `subject_id` | `scope` view part | Slice |
|---|---|---|---|---|---|
| `topic.viewed` | Staff topic view (card, panels) | `topic` | topic ID | `card` | 1.4 |
| `topic.viewed` | Author's own topic page in the cabinet | `topic` | topic ID | `own_card` | 1.3 |
| `topic.sources_viewed` | Segment viewer (one event per opened source) | `attachment` or `submission` | attachment ID, or submission ID for typed text | `segments` | 1.3, 1.9 |
| `attachment.downloaded` | Download of a clean original | `attachment` | attachment ID | `download` | 1.8 |
| `topic.author_viewed` | Author identity, protocol office and auditor | `topic` | topic ID | `author_identity` | 1.4 |
| `topic.parties_viewed` | Conflict-declaration step (`tema.conflict_parties`) | `topic` | topic ID | `conflict_parties` | 1.4 |
| `audit.log_viewed` (existing) | Topic log extract | `topic` | topic ID | `log` | 1.4 |
| `score.viewed` | Tema-meter panel opened with quotes | `topic` | topic ID | `score` | 1.7 |
| `dashboard.viewed` | Today screen | `dashboard` | company ID of the scope | `today` | 1.5 |
| `registry.viewed` | Registry list | `registry` | company ID of the scope | `list` | 1.5 |
| `routing.queue_viewed` | Routing queue | `routing_queue` | company ID of the scope | `list` | 1.3 |
| `decision.queue_viewed` | Decision queue `/topics` (added 2026-12-14, slice 1.4 part B) | `decision_queue` | company ID of each decider membership | `list` | 1.4 |
| `ledger.viewed` | Office → Transfers | `transfer_ledger` | company ID of the scope | `list` | 1.6 |
| `dsr.register_viewed` | Office → Requests | `dsr_register` | company ID of the scope | `list` | 1.2 |
| `dsr.viewed` | One request opened | `data_subject_request` | request ID | `detail` | 1.2 |

- **List screens log the query, not each row** (`audit-log` skill, rule 6): one event per list load, for the company whose scope the query ran under. The filter values are not recorded; there is no column for them, and adding one would change the leaf format. A list shows the topic ID, the stage and chips, and the title. Opening a topic writes its own event.
- **Detail screens log each subject.** The event is written in the same transaction as the read and before the content is returned, as `recordRead` requires: a failed write means nothing is shown.
- **Sealing.** Every read event, list or detail, is sealed into Merkle batches by the existing worker job. Nothing in Stage 1 bypasses the batches.
- **The worker writes no read events.** It is not a person; what it reads is covered by the decision-lane entry of the job's result.
- **A test per screen.** `tests/read-events.test.ts` (DB; run here) calls every loader in the table and asserts exactly one event with the expected `subject_type` and `scope`, and no content returned when the event insert is forced to fail. Each slice's e2e also checks the count for its own screens through the auditor's log view.

### Slice 1.1 — Platform rails (M/L)

**Goal.** Give every later slice transactional jobs, the worker role with its policies, adapter selection with production refusal, a work calendar, settings v2, the policy mechanism and the health route. Close the open Stage 0 item, the container run.

**First acceptance check: the Stage 0 container run.** It comes before anything else in this slice.
1. The first change adds only `src/app/api/health/route.ts` and the `compose-smoke` job.
2. The job must be green on GitHub on that change. This is the first time `./scripts/dev-up.sh` is executed anywhere, because the build container has no Docker daemon.
3. `docs/ROADMAP.md` Stage 0 is then ticked, with the run named as evidence, and `CLAUDE.md` loses its "still open" line.
4. If the job fails, fixing the Stage 0 container files is the slice's first work. No other part of Stage 1 is reported as demoable in containers until it is green.

**Demo.**
1. The protocol office opens Office → Settings. It sees version 2 with a new AI section: every switch off, "Draft — to be approved", "Nothing is sent abroad", and "No model has passed a live evaluation — the foreign path cannot be switched on". It proposes the version.
2. The top executive approves it. Self-approval is refused, as today.
3. CI shows the `compose-smoke` job green, and the ROADMAP Stage 0 item is closed.

**Modules and files.**
- `src/platform/jobs.ts` (`JobQueue`, `OutboxJobQueue`, `InMemoryJobQueue`)
- `src/worker/dispatcher.ts`
- `src/platform/adapters.ts`
- `src/platform/startup-checks.ts`
- `src/platform/work-calendar.ts`
- `src/platform/{text-segment.ts,locator.ts}` and `src/platform/sandbox/{port.ts,contract.ts}`: the leaf types of §D.1, so no later slice has to move them
- `src/worker/jobs/audit-jobs.ts` and `src/worker/jobs/pipeline-jobs.ts` (split of `index.ts`)
- `src/worker/main.ts`: two database handles (§E.1)
- `src/modules/config/settings-schema.ts`: `settingsSchema` as a discriminated union on `schemaVersion`, `DRAFT_SETTINGS_V2`, `upgradeSettings()` with the safe defaults
- `src/modules/access/policy.ts`: resource attributes, relation predicates, self actions (§C.1). No Stage 1 action uses them yet; the mechanism and its tests land first.
- `src/app/(app)/office/settings/*`: AI, limits, retention and languages sections
- `src/app/api/health/route.ts`: answers 200 when the database answers and the newest migration is applied, 503 otherwise. No sign-in, no data, no version string.
- `src/cli/db-bootstrap.ts`: the fifth role
- `.env.example`, `scripts/dev-up.sh`, `compose.yaml`, `.github/workflows/ci.yml`: `DATABASE_WORKER_URL`, `TEMA_WORKER_PASSWORD` and the adapter variables, all in this slice.
  - `scripts/dev-up.sh` writes its environment file only when it is missing. It therefore also **adds a missing key to an existing file**, so a machine that ran Stage 0 keeps working.
- `scripts/setup-build-container.sh`: the local setup step (below)
- `tests/support/requires.ts` (§F.0)
- `tests/module-deps.test.ts`: the full table of §D.1, including the platform leaf files
- `docs/ARCHITECTURE.md` §4 and §5; ADR 0001, 0004, 0006 and 0007 amendments (header table)
- `docs/OWNER_DECISIONS.md` (the §L questions as open), `docs/ROADMAP.md`, `docs/ru/OBZOR.md`

**CI changes** (`.github/workflows/ci.yml`; still no third-party actions).
- **Job `compose-smoke`:**
  1. `./scripts/dev-up.sh -d`. The script forwards its arguments to `docker compose up --build`, so this starts everything detached. (`--wait` would also work if the runner's Compose handles the one-shot `setup` service; to verify. The job does not depend on it.)
  2. Readiness: a bounded loop on the runner polls `http://127.0.0.1:3000/api/health` until 200 or a time limit; on the limit it prints `docker compose logs` and fails.
  3. Verification inside the **`tools` image**: `docker compose --env-file .env.compose.local exec -T worker pnpm audit:verify`. The `app` image is distroless and has no shell or pnpm; the `worker` service is built from the `tools` target and already has the auditor connection.
  4. `docker compose --env-file .env.compose.local down -v`.
- **Compose health check for `app`.** An exec-form check that runs the image's Node binary with an inline `fetch` of the health route (no shell needed). The binary's path in the distroless image is to verify in this slice; until then the runner-side poll is the check.
- **Triggers.** `push`, `pull_request` and, new, `schedule` (nightly).
  - Scheduled workflows are expected to run only on the default branch, on its latest commit *(to verify at the GitHub documentation; research 11 does not record it; §M)*. The plan assumes it, which is the cautious reading: a nightly run then says nothing about an open pull request. The heavy jobs of a pull request are covered by the path filters, and by "run everything" when in doubt.
- **Path filters with a base taken from evidence** (changed in the slice 1.1 review on 2026-12-14). The checkout is shallow (`git fetch --depth=1 origin $GITHUB_SHA`), so the base commit is fetched by its SHA and the two trees are compared: `git fetch --depth=1 origin <base>` then `git diff --name-only <base> $GITHUB_SHA`. A two-commit shallow diff works without history: checked on 2026-12-13 in a scratch repository with git 2.43.0 and a local remote (§M).
  - **The base is the newest commit whose heavy jobs passed.** `scripts/ci/heavy-jobs.sh` asks the Actions API (the job has `actions: read`) for the completed runs of `ci.yml` on the same branch from the same repository, newest first, and takes the first whose `e2e` and `compose-smoke` jobs both have the conclusion `success`. The earlier choice, `github.event.before`, was wrong: a docs-only push after a cancelled or failed run compared against an unproven commit and skipped the heavy jobs. The API call with the workflow file name and `filter=latest` for the jobs was checked on 2026-12-14 (research 12).
  - **No proof means run everything.** If no such run exists, the API call fails, the base cannot be fetched, the diff is empty or the event is neither `push` nor `pull_request` (for example `schedule`), every heavy job runs. Only a change limited to `docs/`, `.claude/` and top-level Markdown files skips them.
  - `tests/ci-heavy-jobs.test.ts` runs the script against a fake API and a local repository: a cancelled or failed previous run followed by a docs-only push gives `heavy=true`.
- **Last step of every job:** fail on any skipped test (§F.0).

**Local setup step** (`scripts/setup-build-container.sh`; run once in the build container, as root).
- Installs the system packages that tests marked *runs here* need: `postgresql-18-pgvector`, `clamav` with `clamav-daemon`, `tesseract-ocr` with the `kaz` and `rus` data.
- It pins what the package source lets it pin and prints every installed version. The run's output is recorded in `docs/research/12-stage-1-spikes.md` with the date: these versions differ from the images CI uses, and the record says so. Candidates seen at planning time: pgvector 1.0.0 as the default candidate against the 0.8.7 pin (availability of the pin to verify), ClamAV 1.5.5, Tesseract 5.3.4.
- The script is idempotent, changes nothing in the repository and is never run in CI or in an image.
- If a package cannot be installed, the tests that need it skip with the reason (§F.0), and the slice's hand-over says which checks exist only on GitHub.

**Migrations.**
- `…_worker_role.sql`: grants and the first policies for `tema_worker`; `tema.job_outbox` with its CHECKs, grants and the notify trigger; the `audit.append` rule for worker entries (§E.1), following the `audit-log` skill's procedure. The role itself is created by bootstrap.
- `…_settings_accessors.sql`: `tema.setting()`, `tema.ai_switches()`, the trigger `tema.config_versions_holding_only`.
- `…_config_calendar.sql`: widen `config_versions.kind` to include `calendar`.

**Settings v2 keys.** All are draft — to be approved, and live in `DRAFT_SETTINGS_V2`. Keys marked *holding-only* are honoured only from an approved version with `company_id IS NULL`.

| Key | Draft value | Source or rule |
|---|---|---|
| `schemaVersion` | `2` | — |
| `ai.enabled` (*holding-only*) | `false` | — |
| `ai.foreignPath.enabled` (*holding-only*) | `false` | — |
| `ai.evals.liveEnabled` (*holding-only*) | `false` | Allows live eval calls on fictional cases; refused in production in any case (§G.5) |
| `ai.tasks.{cardExtraction,clarifyingSelection,injectionScreen,criterionScoring,translation,stt,ocr,embedding}.enabled` | `true` (only effective under `ai.enabled`) | — |
| `intake.acceptHigherLevelsManualOnly` | `false` | — |
| `intake.maxAudioSeconds` | `180` | PRODUCT IN-3 "target ≤ 3 min" |
| `intake.maxFileBytes` | set in 1.8 from the upload bench | The schema refuses a value above the ADR 0005 cap (100 MB) or above the antivirus stream limit in `ops/clamav/clamd.conf` |
| `intake.maxFilesPerSubmission` | set in 1.8 | — |
| `intake.uploadTokenMinutes` | set in 1.8 from the upload bench | Lifetime of an upload token |
| `limits.openSubmissionsPerAuthor`, `limits.uploadsPerAuthorPerDay`, `limits.bytesPerAuthorPerDay` | set in 1.8 | — |
| `storage.orphanGraceHours` | `null` | Null means the orphan sweep deletes nothing and warns. The value is set in 1.8, longer than the longest allowed upload |
| `attachments.rescanWindowDays` | `null` | Null means every clean, undeleted file is re-scanned on a signature update: the widest reading. A number narrows it to files uploaded within that many days |
| `documents.ocrMinCharsPerPage` | `1` | A PDF page with fewer characters is rasterised and recognised. `1` means only pages with no text at all; a higher draft is proposed in 1.10 from the fixture bench |
| `temaMeter.runs` | `3` | ADR 0011 D4 |
| `temaMeter.minValidRuns` | `3` | Equal to `runs`: the strictest reading, a score needs every run. The schema requires `1 ≤ minValidRuns ≤ runs` |
| `temaMeter.rubricVersion` | `"v1"` | Must name a row of `tema.rubric_versions` |
| `temaMeter.trackRecordNeutralLevel` | `2` (scale midpoint) | ADR 0011 D6 "neutral value" |
| `temaMeter.confidence.{agreementWeight,coverageWeight,quoteWeight}` | set in 1.7 | — |
| `duplicates.{trigramWeight,textWeight,vectorWeight,structuredWeight,showThreshold}` | set in 1.13 | — |
| `languages.contentLocales` | `["kk","ru","en"]` | — |
| `languages.machineTranslation.enabled` (*holding-only*) | `false` | — |
| `languages.requireHumanCanonicalSummary` | `true` | — |
| `retention.{transcriptDays,derivedTextDays,abandonedSubmissionDays}` | `null` (lawyers; null means keep and warn) | — |
| `dataSubjectRequests.responseDays` | `null` (lawyers) | — |

- There is no `retention.llmPayloadDays`: no model payload is stored (§B.1, `llm_calls`).
- "Set in 1.x" keys are absent from the draft until that slice adds them with a stated source; until then readers get the safe default (§B).
- The limits that look technical (upload size, token lifetime, orphan grace, re-scan window, OCR threshold, minimum valid runs) are still the owner's to approve; they are on the settings screen with the draft label and in §L item 30.

**New dependencies.** None. pg-boss is already present, and the installed 12.41.0 supports `send` with `{db}` and `deadLetter` (verified; research 11 §1). `send` with `{db}` is used only by the dispatcher.

**Audit actions.** `config.proposed`, `config.approved` (existing), now also for `calendar`. No new action; the worker rule changes who may write, not what is written.

**Catalog key areas.** `office.settings.ai.*` (including `office.settings.ai.noLiveEval`), `office.settings.limits.*`, `office.settings.languages.*`, `office.retention.*`, `privacy.nothingAbroad`, `office.calendar.*`.

**Tests — run here.**
- Unit:
  - `job-payloads` (Zod rejects free text);
  - `adapters` (production refuses `fake`, `fixed`, `replay` and `FsObjectStore`);
  - `startup-checks` (each refusal);
  - `work-calendar` (weekend, holiday, transferred working day, time-zone boundary);
  - `settings-upgrade` (v1 to v2 is idempotent, gives the safe defaults, and stored v1 rows are untouched);
  - `access-policy-stage1` (each relation predicate, the fail-closed cases, the self actions);
  - `module-deps` (the table of §D.1; a planted illegal import fails it).
- DB:
  - `worker-policies`: `tema_worker` cannot select `auth_accounts`, `access_codes`, `users` or `consents`, cannot touch schema `pgboss`, cannot update audit tables;
  - the `audit.append` worker rule (§E.1): a worker entry naming a person is refused; `pnpm audit:verify` stays green across the migration, against a checkpoint taken before it;
  - outbox: a row inserted in a rolled-back transaction does not exist; a free-text payload is refused by the CHECK; the dispatcher sends each row exactly once under two concurrent dispatchers; a crash between `send` and the update leaves neither done;
  - `job-enqueue-boundary` (imports);
  - `settings-v1-guards`: `tema.setting()` and `tema.ai_switches()` on a stored v1 row give the safe defaults;
  - `effective_settings` still returns the first draft until approval, while `tema.ai_switches()` returns everything off for it;
  - an approved **company-level** version with `ai.enabled = true` is refused by the trigger, and `tema.ai_switches()` ignores company-level rows in any case;
  - an unapproved v2 with `ai.enabled = true` leaves every switch off (the route reason is `settings_off`; the pure function lands in 1.2).
- e2e: `e2e/settings-v2-approval.spec.ts` at 360 px, two people.

**Tests — CI only.** `compose-smoke` (above).

**ROADMAP criteria closed.** Stage 0 "containerised local run with one command"; DoD 2 for the new jobs.

**Risks and mitigations.**
- The container run fails on first execution → it is the slice's first check, on purpose.
- Dispatcher latency or a stuck dispatcher → `LISTEN` wake-up plus polling; a warning on the protocol office's Today screen when the oldest undispatched row is older than a technical limit; the worker's health log.
- `compose-smoke` exceeds the CI budget → path filter plus nightly; image layer caching is optional. BuildKit's `gha` cache needs a third-party action to expose the runtime token, so the candidate is `actions/cache` with a local BuildKit cache (to verify; research 11 §11).
- The settings screen grows → collapse sections; e2e at 360 px.

**Size.** M/L. Two tracks: database and worker rails; settings, policy and CI. Ends with `security-review`.

### Slice 1.1a — Walking skeleton (S, throwaway spike)

**Goal.** Prove the riskiest path end to end before any product slice depends on it: app → outbox → dispatcher → worker as `tema_worker` → sandbox process without network → object storage → audit entry by the worker → a result the app can read. Slices 1.8 to 1.12 build the real thing on these rails; without the spike their first joint run would be slice 1.12.

**What it does.** One test, `tests/spike-walking-skeleton.test.ts` (run here), and one script, `pnpm spike:skeleton`:
1. a fixture creates a throwaway schema `spike` in the test database, with one table for a placeholder record. No migration is added and nothing reaches `db/migrations/`;
2. it stores one generated fictional text file and one generated tone clip (ffmpeg `lavfi`) through `FsObjectStore` *(as built: the clip is generated in Node, since 2026-12-14; nothing reads its bytes, and the hosted runner has no ffmpeg)*;
3. it inserts outbox rows in the same transaction as the placeholder record;
4. the dispatcher hands them to pg-boss; a spike handler runs on the pipeline handle;
5. the handler calls `ProcessSandboxRunner` (`unshare -n`, rlimits, the unprivileged user; since 2026-12-14 also mount, IPC and UTS namespaces and a per-job chroot, §D.2) with the **fake engines**: the sandbox entry point echoes the file's text as one segment, and `FixedSttEngine` returns its fixed transcript;
6. the handler writes the result rows and one audit entry as the worker (`actor_role 'system'`), then an outbox row for a second step, which marks the record "unscored";
7. the test asserts: the rows exist; the audit chain verifies; a socket attempt inside the sandbox fails; killing the worker between steps and restarting it finishes the job once; nothing is left in the spool.

**What it is not.** No product table, no interface, no catalog key, no real parser, no model. The handler and the schema are deleted when slice 1.9 lands; the test is replaced by the real pipeline tests. The rails it exercised (outbox, dispatcher, worker role, `ProcessSandboxRunner`, spool rules, `FsObjectStore`) stay, because they are the real ones.

**Files.** `src/platform/sandbox/{process.ts,spool.ts,fake.ts}`, `src/platform/object-store/{port.ts,fs.ts}` (the first, minimal versions), `sandbox/tema_sandbox/main.py` with an `echo` task only, `src/worker/jobs/spike-skeleton.ts`, the test and the script.

**Tests — run here.** The test above; `sandbox-spool-permissions` (§E.3).

**Tests — CI.** The same two files, under `sudo` if the runner allows it (to verify). If it does not, they go on the here-only list (§F.0), and until the sandbox image exists in 1.9 the skeleton is proven in the build container only (§N).
*Verified on 2026-12-14:* the runner allows it. CI run 49222406120 (commit `9060a7d`, all four jobs green) ran both files as root in the `check` job: `sandbox-spool-permissions` 19 passed, the skeleton 10 passed, 0 skipped.

**Findings** go to `docs/research/12-stage-1-spikes.md`: what broke, the measured dispatch latency, and whether `unshare -n` and `setpriv` work on the GitHub runner.

**Size.** S. It may not grow: anything that turns out hard becomes a note for the slice that owns it.

**Done on 2026-12-14** (research 12, "Slice 1.1a" and "Review fixes of slice 1.1a"). Proven, here and in CI run 49222406120: the path app → outbox → dispatcher → pg-boss → handler as `tema_worker` → `ProcessSandboxRunner` → `FsObjectStore` → audit entries by the worker → a second step through the outbox; a worker killed with `SIGKILL` between the steps finishes the job once after a restart; the audit chain verifies; the spool is left empty; the sandbox reaches no IP address, no DNS and no Unix socket of the host. Dispatch latency is about 1.9 to 2.0 s per step, almost all of it the 2 s pg-boss poll (the dispatcher takes about 5 ms). The 24 review defects were fixed or, where they belong to a later slice, became dated notes in slices 1.8 and 1.9 below; one pre-existing database rule (DL-F05) is left for the security fix round.

### Slice 1.2 — Consent v3, one AI-route function, rights register (M)

**Goal.** No content can enter before the consent, the AI notice and the routing rules exist, and no model call can run on a consent that is no longer live.

**One place for the AI choice.**
- The choice "with AI / without AI" stays where Stage 0 put it: on the consent screen, neither option preselected. It is stored as an `ai_processing` consent row, granted or refused.
- It is **not** asked again at submission. The submission form shows the current value ("AI review: on" or "AI review: off — people only") with a link to Cabinet → Privacy, where the person changes it: granting writes a new consent row, turning it off sets `withdrawn_at`.
- There is no second tick on the form. `submissions.manual_only` is derived when the submission is created, from the live choice and the level, and the form says which applies.

**Consent before content.**
- `submission.create` requires a personal-data consent at the **current** text version, checked in the server action and again by `tema.submissions_consent_guard` (§B.1).
- A person whose consent names an older version is sent to the **re-acceptance screen** before the form opens. It shows the current wording and both controls again: personal data (required) and the AI choice, with neither option preselected. The earlier AI choice is not carried over: the wording it was given under has changed.
- Until re-acceptance, `tema.live_consents` reports AI processing as `none`, so no model task runs on that person's queued work either. This is the conservative reading (§L item 28).

**The route is recomputed from live consent at every call** (§D.2).
- The gateway and every sandbox model task (STT, OCR, embedding) read `tema.live_consents` and `tema.ai_switches()` at the moment of the call.
  - **On every call, with no cache** (note from the slice 1.1 review): the AI route reads `tema.ai_switches()` in the call's own transaction each time. A switch turned off, or `foreign_enabled` reading false because the gate of slice 1.7 is closed, stops the next call; no process keeps a copy taken at start-up or at submission.
- A withdrawal between submission and scoring therefore ends in `not_ai_assessed` with reason `consent_withdrawn`, and no model call is made.
- What a withdrawal does to data already derived (transcripts, extracted text, an existing score) is a lawyers' question; the working default keeps them and stops all further model processing (§L item 28).

**Legal texts must be human-reviewed before production.**
- The consent-version file (`src/modules/access/consent-versions/draft-<date>.3.json`) gains, per locale, a review record for the consent and AI-notice texts: `status` (`machine_draft` or `human_reviewed`), the reviewer's role, the date. English also carries the legal-review state of the wording itself.
- Production start-up refuses while any offered locale is not `human_reviewed`, or while the English wording is not approved by the lawyers (§D.2).
- In every other deployment the screen shows "Draft wording — awaiting legal review" and, for Russian and Kazakh, "Draft translation — awaiting human review".
- `docs/ROADMAP.md` gains the pilot blocker "human review of the consent and AI-notice texts in every offered locale".

**Demo.**
1. A new author redeems a code. On the consent screen they see the AI notice ("AI drafts a card and gives an advisory score; a person decides") and must choose "with AI" or "without AI". There is no cross-border tick; the screen shows "Nothing is sent abroad".
2. They open the submission form. It shows "AI review: on", with the link to change it.
3. A second, seeded author accepted an older wording. Opening the form sends them to the re-acceptance screen first.
4. In Cabinet → Privacy the first author turns AI review off. The register shows a "withdrawal" request, answered automatically.
5. They file an "explanation" request. The protocol office sees it in Office → Requests, with "Due date not set — legal input pending".

**Modules and files.**
- `src/modules/access/consent-versions/draft-<date>.3.json` (wording v3, placeholders marked, review records per locale)
- `src/modules/access/consent.ts` (`grantConsent`, `withdrawConsent`, `liveConsents`, `needsReacceptance`)
- `src/modules/access/dsr.ts`
- `src/modules/llm/route.ts` (`decideAiRoute`, pure; the gateway that calls it lands in 1.6)
- `src/app/(app)/consent/*`: the re-acceptance screen. The first-time consent screen stays in `src/app/(public)/join/*`.
- `src/app/(app)/cabinet/privacy/*`
- `src/app/(app)/office/requests/*`
- `src/platform/startup-checks.ts`: the legal-text review check

**Migrations.**
- `…_consent_v3.sql`: widen the purpose CHECK; `tema.consent_text_versions` and `tema.current_consent_text_version()`; `tema.consents_guard`; the withdraw-only trigger; `tema.live_consents()`.
- `…_data_subject_requests.sql`: table, RLS and grants.

**Seed (this slice).** One fictional author whose consents name `draft-2026-12-12.2`, for the re-acceptance test; one open and one answered request.

**New dependencies.** None.

**Audit actions.** `consent.recorded`, `consent.withdrawn` (existing), `dsr.received`, `dsr.answered`, `dsr.refused` (§F.0.1). Read lane: `dsr.register_viewed`, `dsr.viewed` (§F.0.2).

**Catalog key areas.** `consent.v3.*`, `consent.reaccept.*`, `consent.draftWording`, `consent.draftTranslation`, `ai.notice.*`, `ai.choice.*`, `privacy.*`, `dsr.*`, `office.requests.*`.

**Tests — run here.**
- Unit: `ai-route.test.ts`, a full table over task × level × AI consent (`granted`, `refused`, `none`, `withdrawn`) × cross-border consent × switches × manual-only × deployment × availability (including the eval gate). It asserts that "without AI" makes every task, STT, OCR, embedding and translation included, `off`, and that no input other than the live values exists in the signature.
- Unit: `startup-checks` refuses production with a `machine_draft` locale or unapproved wording.
- DB:
  - a withdrawal can only be made by the owner, only once, and only by setting `withdrawn_at`;
  - a consent row naming an older text version is refused;
  - `cross_border_transfer` rows are refused while the foreign path is off, and accepted only with `granted` and the current text version when it is on;
  - `tema.live_consents`: latest row wins; an older-version row does not count; a withdrawn row gives `withdrawn`;
  - `tema.consent_is_current(consent_id, user_id)`: false without a personal-data consent, with a withdrawn one, with another person's, and with one at an older version (the function lands here; the trigger that calls it, and its test, land with the `submissions` table in 1.3);
  - DSR RLS (an author cannot see another author's requests); a staff member without an author membership can file a request, and it lands on the chain of §B.1;
  - a status change is forward-only;
  - audit in the same transaction.
- e2e: `e2e/consent-v3.spec.ts` at 360 px: notice shown; neither AI option preselected; no cross-border tick; the seeded old-version author gets the re-acceptance screen and cannot reach the form without it; withdrawal works; the form shows the current value and no second tick.

**Tests — CI only.** None.

**ROADMAP criteria closed.** AC1, consent part.

**Risks and mitigations.**
- The consent wording changes after legal review → the text is versioned; a new version triggers re-acceptance by design; the placeholders and the review records block production start-up.
- The DSR deadline is unknown → null, with a warning, and listed as a pilot blocker.
- Whether AI review needs a consent or only a notice is open (§L item 21) → the choice is kept as a consent, the stricter of the two.

**Notes from building slice 1.2, part A (2026-12-14).** The database and domain half; where it differs from the text above:
- `tema.consent_text_versions` has an `ordinal` column besides `version`, `sha256` and `registered_at`: rows inserted in one transaction share `now()`, so "newest" is the highest ordinal, and a new row must have the highest one.
- `tema.live_consents` also returns `accepted_version`, the version of the person's latest personal-data consent of any version, so the re-acceptance screen can say which wording the person accepted. A personal-data consent that is not live makes AI processing read `withdrawn` (when it was withdrawn) or `none`, and the cross-border consent false: no model task runs without a live personal-data consent.
- `tema.data_subject_requests` has a `consent_id` (unique; set exactly for a withdrawal request), so each withdrawal request names the consent it withdrew. The insert trigger accepts a withdrawal request only together with a withdrawal of that person's consent in the same transaction, and enters it answered by the system. The protocol office cannot answer or refuse its own request (`TD003`).
- `tema.self_chain_company(user)` computes the chain of §B.1 once, for the request's `company_id` and for the consent entries; ties go to the earliest open membership.
- `due_at` counts `dataSubjectRequests.responseDays` in calendar days, the earlier of the two readings. Research 03 (checked 2026-12-12) records working-day periods that differ by kind: 15 working days to stop processing after a withdrawal (Law 94-V Art. 8(7)) and three working days to consider an objection to automated processing (Art. 19-1(3)). One setting cannot express both. Left open for the lawyers with §L item 5; once answered, the period may need one setting per kind and working-day counting through the work calendar. Until then the setting is null and every request shows "Due date not set — legal input pending".
- Replay in `decideAiRoute` uses the fictional-data allow-list (development, test, demo), not "not production": staging never replays either (ADR 0004, amendment of slice 1.2).
- `closeDsr` locks the row through the update policy, so an auditor (read only) gets "not found" for a request they can read; the screens offer answer and refuse to the protocol office only.

**Notes from building slice 1.2, part B (2026-12-14).** The screens, catalogs, seed and e2e; where they differ from the text above:
- **The submission entry exists before the form.** `src/app/(app)/submit/page.tsx` is guarded on the server: a person without the author role gets "forbidden"; a person for whom `needsReacceptance(liveConsents)` holds is redirected to `/consent?next=/submit`. It shows "AI review: on" or "AI review: off — people only", the link to Cabinet → Privacy and a line that the form comes in the next release; it has no input. Re-acceptance returns to `/submit` unless the page that sent the person names another safe path.
- **Re-acceptance has four reasons**, shown as different intros: an older wording (`changed`, with both version labels), a withdrawn personal-data consent (`withdrawn`), no consent at all (`none`), and a personal-data consent at the current wording without an AI choice at it (`ai_choice`). All four ask for both controls again; the AI choice is never preselected.
- **The cross-border tick.** The join form never shows it: `tema.consume_access_code` records personal data and AI only (§B.1, unchanged). While the foreign path is off it shows "Nothing is sent abroad". The re-acceptance screen and Cabinet → Privacy show the optional, unticked consent only while `tema.ai_switches().foreign_enabled` is true. No screen offers it in this slice, because the foreign path stays off (slice 1.7).
- **Cabinet → Privacy** offers "turn AI review on" only while no re-acceptance is needed (a new AI row needs a live personal-data consent at the current wording). Withdrawing the personal-data consent asks for confirmation first, because AI processing stops with it. Every change is one call to `grantConsent` or `withdrawConsent`, audited in their transaction.
- **Navigation.** Authors get "Submit a topic" and "Privacy" in the header; every signed-in person gets "Privacy" in the user menu; "Requests" appears for holders of `dsr.read`.
- **Office → Requests** shows one company scope at a time (the first company of `dsrRegisterCompanies`, or `?company=`), with a status filter and at most 200 rows; paging comes when the register can grow past that. The protocol office sees its own request read-only. The reads are recorded (`dsr.register_viewed` once per list, `dsr.viewed` per request), but no screen shows the reads lane yet; the e2e checks them in the database.
- **Seed.** No application function writes a consent at an older wording, by design. The seed makes the earlier-wording author by redeeming a code with `tema.consume_access_code` at `draft-2026-12-12.2` inside one owner transaction that turns `tema.consents_guard` off and on again, and records a `system.seeded` entry for it. `hashAccessCode` is exported from the access module for this.
- **External facts.** This part verified no item marked *to verify*; the open legal items (§L items 5, 21, 27 and 28; §M item 3) stay open.

**Done (2026-12-14), after the review of slice 1.2.** The review found 20 defects (numbered 1 to 19, the 16th in two parts). Each was reproduced before it was fixed: `tests/consent-v3-review.test.ts` was written against the code of part B first, and 12 of its 13 tests failed there (the 13th, chain verification, passed); after the fixes it passes with `tests/read-events.test.ts`, 18 of 18. The database fixes are four new migrations, `20261214120000` to `20261214150000` (`docs/DATA_MODEL.md`); no applied migration was edited. What changed against the text above:
- **Withdrawing the personal-data consent withdraws the live AI and cross-border consents with it** (defects 1 and 9), each row with its own `consent.withdrawn` entry and one withdrawal request in the register for the act (the request's `consent_id` is unique, so one request names the latest row of the purpose the person withdrew). An AI or cross-border row counts only when given at or after the personal-data consent in force, so a personal-data consent recorded alone, by any path, reads AI as `none`: the earlier choice never comes back by itself.
- **"Latest row wins" follows the order of commits** (defects 3 and 13). One person's consent changes take a per-person lock (`tema.lock_consents`) before they read anything, `given_at` is the time of the insert under that lock, and `withdrawn_at` is never before `given_at`. A withdrawal that waits for an open re-acceptance withdraws what the re-acceptance recorded.
- **`tema.consent_is_current` agrees with `tema.live_consents`** (defects 14 and 15): at most one live personal-data row per person and wording (unique index), a refused personal-data row is refused (`TC006`), the function reads the latest row, and without an actor it answers false.
- **Who reads consents and rights entries** (defects 10 and 16a): the person, the protocol office and the auditor in scope, in `tema.live_consents`, in `tema.consents` and, through a RESTRICTIVE policy and the same filter in `listEntries`, in the log. Other staff roles no longer read a person's consents, and the top executive no longer reads those log entries.
- **No refusal yet** (defect 16b). A refusal needs a dictionary reason and a reply the person can read, which arrive in slice 1.3; until then CHECK `data_subject_requests_no_refusal_yet` refuses the status, `closeDsr` refuses the outcome before anything else (`errors.dsr.refusal_needs_reason`), and the request page offers "Answer" only. `refuseDsr` is removed; its catalog keys stay for slice 1.3.
- **The due date comes from approved settings only** (defect 2), in the register's insert trigger, in the office banner (`dsrResponsePeriodSet`) and in the start-up facts; an unapproved draft with `responseDays` sets nothing.
- **Start-up compares the consent wording of the code with the database's** (defect 5): `consent_version_mismatch` refuses staging and production when `ACCESS_DEFAULTS.consentTextVersion` is not `tema.current_consent_text_version()`.
- **Consent wording v4** (defects 11 and 18; ADR 0010, review of slice 1.2): `draft-2026-12-14.4` adds the minimum content research 03 lists and v3 lacked (operator BIN, financial details and related persons, processor categories, no publication, validity term; placeholders), names the AI tasks, says that withdrawing personal data also turns AI review off, and stops two promises (redaction is not complete; no voice biometrics). The separate tick for third parties is §L item 32; its working default is no tick.
- **Cabinet → Privacy shows the AI notice before "Turn AI review on"** (defect 12): the notice, the wording of the "with AI" option and the draft banners.
- **`tests/ai-route.test.ts` no longer relies only on an oracle that repeats the rule order** (defect 6; ADR 0004, review of slice 1.2): four order-independent properties over the 491 520 inputs. Removing the eval gate and moving the cross-border check, together on a copy of `route.ts`, failed six tests.
- **`e2e/consent-v3.spec.ts`**: the office test files its own explanation request and runs alone (defect 7; it failed alone before, "Expected: 1 Received: 0", and passes alone now); the Privacy test checks the notice (defect 12); no test reads another's data.
- **The log serialises errors** (defect 19, SEC-F04 in passing; `docs/security/stage-0-check.md`): a database error is logged as its SQLSTATE and object names only. Reproduced first: a unique violation logged the e-mail address of a scratch row; after the fix it does not.
- **Tests and documents named in the review** (defects 4, 8 and 19): `tests/read-events.test.ts` covers `getDsr` and the register list, with a forced read-event failure; §F.0.1 and §H now name the files that exist (notes there); the comment in `src/app/_lib/consent-view.ts` names `tests/consent-screens.test.ts`; a test title that said "four entries" says three. The research note that the part A commit message mentioned was not in that commit; the legal basis of the explanation request is now in research 11 §14 (checked 2026-12-14).
- **Not fixed here, recorded instead** (defect 17): the database does not require the audit entry of a rights-register status change or a consent withdrawal; the application writes both in the same transaction. Reproduced with raw SQL as the application role, and recorded next to DL-F05 for the security fix round.
- **Gate.** On 2026-12-14, after the last code change: `pnpm db:reset`, `lint`, `typecheck`, `i18n:lint`, `test` (78 files, 1771 passed, 3 skipped), `build` and `e2e` (the 360 px specs included) passed here. CI: see `docs/ROADMAP.md`, Stage 1 progress.

**Size.** M.

### Research track (no product code; runs beside slices 1.3 to 1.5)

It uses the second agent seat while the topic core and the human funnel are built, so its answers exist before slices 1.9 and 1.11 need them. Each spike is recorded in `docs/research/12-stage-1-spikes.md`, with sources and dates. Number 11 already holds the verification of external facts (`docs/research/11-stage-1-stack.md`). Each spike answers one question.

- **Speech source for testing.** Synthetic tones exercise the pipeline, not transcription. The candidates for real speech, in order:
  1. **Public read-speech clips fetched at run time and never committed.** FLEURS (CC-BY-4.0; it has a Kazakh set) may be used this way under a recorded exception, with attribution (research 11 §7). The clips are pinned by revision and checksum in a manifest; the audio never enters the repository, an image or the seed. Before use, the slice re-checks the licence and the exact file revisions at the source and writes the rule-6 record (to verify).
  2. **Offline text-to-speech** of a fictional text, generated at run time. Whether an engine with an acceptable licence has usable Russian and Kazakh voices is to verify; a synthetic voice also says little about real voice notes.
  3. A fictional text read by a consenting team member, kept outside the repository, if the first two fail.
- **What the speech bench can and cannot say.** It gives the CPU real-time factor and memory of faster-whisper and whisper.cpp, by model (small, turbo, large-v3) and quantisation, and a sanity figure for word error rate on read speech. It does **not** measure quality on real voice notes in Kazakh or on mixed Kazakh-Russian speech: that needs cleared real audio (ROADMAP Stage −1). The interface says "Kazakh and mixed speech: quality not measured" until then (§A.2, §N).
- **Docling with or without torch.** What CPU torch adds (installed size, speed, table quality) against the lite path. Already verified: without torch only `NativePdfPipeline` runs, giving page text without layout, headings or tables (research 11 §5).
- **Scanned PDF pages.** Rasterising a page and recognising it with the provisional OCR engine: time per page and output on generated fixtures, to propose the draft for `documents.ocrMinCharsPerPage` (slice 1.10).

Answered on 2026-12-12, no spike needed (research 11):
- PostgreSQL 18 image with pgvector: `pgvector/pgvector:0.8.7-pg18-trixie` (§3);
- LibreOffice floor: 26.8.3, met by Debian trixie-security 26.8.3.1 (§5);
- Tesseract `kaz` traineddata: in tessdata, tessdata_fast and tessdata_best, Apache-2.0 (§6).

**Done (2026-12-14): research 13.** The four spikes are recorded in `docs/research/13-stage-1-research-track.md` (commit `3ef0711`, 777 lines), not in research 12, which stays the record of checks made while building; research 12 points to it ("Research track (2026-12-14)"). Every figure is indicative: a shared 4-vCPU machine with other work running, not the pilot host. The answers, each applied as a note in the slice that uses it:
- **Speech source:** FLEURS works as a run-time source (`google/fleurs` revision `70bb2e84…`, CC BY 4.0), 5 clips per language pinned by SHA-256; offline text-to-speech is usable for Russian, not as a quality source for Kazakh (slice 1.11).
- **Speech bench:** faster-whisper turbo int8 is the best balance measured (slice 1.11).
- **Docling:** keep the lite path; torch only if a requirement needs tables as tables (slice 1.9).
- **Scanned pages:** Tesseract `kaz+rus+eng` is fast enough at 300 dpi; draft `documents.ocrMinCharsPerPage` = 50 (draft — to be approved) (slice 1.10).
- **Still open** (research 13 §6): quality on real Kazakh voice notes and mixed speech, speed on the pilot host, real scans, and the FLORES-101 sentence licence (§N items 5, 7 and 10 carry dated marks).

### Slice 1.3 — Topic core: text intake, card, confirmation, topic ID, cabinet (L)

**Goal.**
1. An author submits a typed proposal and gets a card prefilled by deterministic rules.
2. They answer up to the configured number of clarifying questions (rule-chosen, from the catalog), choose C1, check the detected language and confirm.
3. They receive a topic ID and see the topic in their cabinet.
4. The topic shows "Not AI-assessed" until 1.7.
5. The protocol office sees the topic in a read-only routing queue, so the slice is demoable from both sides.

**Demo.**
1. An author types a fictional proposal in Russian that includes an amount ("15 млн тенге") and a date ("до марта 2027").
2. The card prefills amount, currency, date and a company matched from the dictionary. A chip says "Detected language: Russian — change it if wrong".
3. One clarifying question asks for the ask, because it is missing.
4. The author confirms and sees `T-2026-000001`, stage "New", then "Scored — Not AI-assessed".
5. The protocol office opens the routing queue and sees the topic under "Unassigned" or under the proposed company. The queue is a list only; routing arrives in 1.4.

**Modules and files.**
- **Track A, contract.**
  - `src/modules/intake/{submissions.ts,segments.ts,card.ts,clarify.ts,confirm.ts,levels.ts}`
  - `src/modules/intake/prefill/{amounts.ts,dates.ts,dictionary-match.ts,index.ts}`
  - `src/modules/pipeline/{state-machine.ts,topics.ts,topic-id.ts,assess-manual.ts}`
  - `src/modules/content/{texts.ts,detect.ts,index.ts}`: originals in `content_texts`, the second mint (§D.2), and language detection. The module starts here.
  - `src/modules/audit/{bodies.ts,read-views.ts}` (§F.0.1, §F.0.2)
- **Track B, UI.** All pages live in the existing `(app)` route group.
  - `src/app/(app)/submit/*` (steps: level, text, card review with the language chip, questions, confirm)
  - `src/app/(app)/cabinet/*` (list and topic page)
  - `src/app/(app)/office/routing/page.tsx`: the read-only queue. Groups are queue codes (`unassigned`, or a company ID), rendered from the catalog and the dictionary.
  - **Web app manifest per locale.** `src/app/manifest/[locale]/route.ts` serves the manifest built from the message catalog of that locale, and the root layout links the one for the request locale. A single `src/app/manifest.ts` would hold display text for one language only. (Whether the metadata-file convention can vary by locale is to verify; the route handler does not depend on it. *Checked 2026-12-14:* it is one route at the root of `app` and varies only by reading the request; research 12, "Slice 1.3, part B".) Icons as before.
  - optional shell-only service worker that never caches user content *(2026-12-14: not built; note in slice 1.15)*
- **Definer function.** `tema.intake_choices()` returns the active companies' IDs and `name_i18n`, and the allowed levels, so authors can pick without wider table access. Dictionary names are data kept per locale by the protocol office; they are not interface strings (§I).

**Migrations.**
- `…_intake.sql`: submissions, `content_segments`, `card_drafts`, `clarifying_questions` with the count trigger, `tema.is_locator`, `tema.is_card_fields`.
- `…_topics.sql`: `topic_counters`, `tema.next_topic_number`, topics, `topic_card_versions`, `stage_transitions`, `tema.topic_transition_allowed`, the deferred revision trigger, the `stages.system` column and guard, RLS for authors and the protocol office, `tema.intake_choices`.
- `…_content_texts.sql`: the table with original rows only; canonical rows are added by 1.4 and 1.14.
- `…_audit_topic_indexes.sql`: the two expression indexes of §F.0.1. Additive; no audit row changes.
- Worker policies for the new tables (§E.1) are in the same migrations.

**Seed (this slice).** Fictional topics in three languages at stages `new` and `scored`, registered through the slice's own services; `SEED_VERSION` raised.

**New dependencies.** None. Prefill is in-house.

**Audit actions.** All author actions go on the submission company's chain, with `actor_role 'author'`.
- `submission.created`, `submission.text_added`
- `card.drafted` (origin `rules`), `card.edited`
- `clarification.asked`, `clarification.answered`
- `submission.ready_for_confirmation`
- `topic.registered`
- `topic.assessed` (system, mode `not_ai_assessed`, reason `settings_off`)

Read lane: the author's own topic page, the segment viewer and the routing queue (§F.0.2).

**Catalog key areas.** `intake.*`, `intake.clarify.<field>`, `intake.level.*` (C3 refusal text), `card.field.*`, `cabinet.*`, `topic.stage.*`, `routing.queue.*`, `attachment.label`, `content.language.*`, `pwa.*`.

**Intake levels.**
- C3 is refused at the form with an explanation.
- C2 is offered only when `intake.acceptHigherLevelsManualOnly` is on (default off). It then forces `manual_only`.
- C1 is the default.
- The form has no "without AI" tick. It shows the person's current AI choice with a link to change it (slice 1.2).

**Language of the original.**
- `content/detect.ts` proposes a language from the text: a script and stop-word heuristic over the offered content locales. Kazakh and Kyrgyz, and Russian text with Kazakh names, are known confusions (`i18n-workflow` skill), so the result is only a proposal.
- The card review shows it as an editable chip, "Detected language — change it if wrong". The author's value wins and is stored with `language_source = 'author'`; an untouched proposal is stored as `detected`.
- A mixed text gets the language of its largest part as the proposal; the author can change it.

**No display text outside the catalogs.**
- The database and the server modules return codes, IDs and ordinals: the queue code `unassigned`, the attachment's ordinal and extension, the author's role code and company ID. The interface renders them with catalog messages.
- `tests/no-display-text.test.ts` (run here) extends the hard-coded-string check beyond JSX. It scans the SQL of every migration's functions and views, and the server modules under `src/modules` and `src/worker`, for string literals that contain letters and are not codes, catalog keys, SQL or log text; exceptions are listed by file and line with a reason. `pnpm i18n:lint` runs it.

**Rule prefill.** Pure table-driven functions:
- amounts with scale words in RU, KK and EN ("млн", "миллион", "млрд", "мың", "million", "bn") and currency words and signs (тенге/теңге/₸/KZT, доллар/$/USD, евро/€/EUR, рубль/₽/RUB);
- dates and periods ("до марта 2027", "2027 жылдың наурызына дейін", "by Q1 2027");
- dictionary matches against company and business-line `name_i18n` and keywords.

The output carries `field_sources` pointing to the typed segment.

**Tests.**
All run here; none is CI only.
- Unit:
  - prefill with at least 40 phrases across three languages, including negatives;
  - the state-machine reducer;
  - topic-ID formatting, the same string in TypeScript and SQL;
  - language detection on fictional samples in three languages and on a mixed one; the author's choice overrides it;
  - `no-display-text` and `audit-bodies`.
- DB:
  - gapless IDs under at least 20 concurrent confirmations with forced rollbacks;
  - the ID format: six digits, zero-padded; five refused by the CHECK; a seventh digit accepted;
  - year rollover at local midnight in the configured time zone, and with a second time zone;
  - a revision change without a transition is refused at commit;
  - TS/SQL transition parity over all combinations;
  - the clarifying-question limit trigger, also against a stored v1 settings row;
  - `submissions_consent_guard`: no consent, a withdrawn one, another person's, an older text version: all refused;
  - RLS: the author sees only their own; a curator cannot see an unrouted topic; company A's protocol office cannot see B; the worker policies of this slice's tables;
  - C3 cannot be inserted;
  - audit in the same transaction;
  - read events for the author's topic page, the segment viewer and the queue;
  - the content-canary log test.
- e2e: `e2e/submit-text.spec.ts` at 360 px (submit, language chip, question, confirm, cabinet, the queue seen by the protocol office); C3 refusal. The same path in the `en-XA` pseudo-locale: the author's topic page shows no untranslated interface string. `e2e/stage1-demo.spec.ts` starts here and grows with every slice.

**ROADMAP criteria closed.** AC4 (card, at most three questions, confirmation, topic ID); AC1 (text input); AC9 (own topics and stage).

**Risks and mitigations.**
- The slice is large → two tracks, contract first. The queue page is a list with no action, so it adds little.
- The stage dictionary drifts from the code → system stages are guarded.
- Authors need company names → the definer function returns them, with no table grant.

**Notes from slice 1.2 (2026-12-14).** Left for this slice by slice 1.2, which may not grow:
- `tema.consent_is_current(consent_id, user_id)` exists (migration `20261214100000_consent_v3`, EXECUTE to `tema_app`). `tema.submissions_consent_guard` calls it; its DB test is this slice's.
- `tema.data_subject_requests` has no `subject_topic_id` (FK topics) and no `response_text_id` (FK `content_texts`): neither table existed in slice 1.2. Add both, nullable, in `…_topics.sql` and `…_content_texts.sql`, with no grant to `tema_worker` (§E.1), and add them to `docs/DATA_MODEL.md` §7.
- `src/modules/audit/bodies.ts` and `src/modules/audit/read-views.ts` exist since slice 1.2 (the five `consent.*` and `dsr.*` bodies and two read views); this slice extends them and `tests/audit-bodies.test.ts` fails for a new action without a builder.
- A self action's chain is `tema.self_chain_company(user)`; submissions use the same function for their self actions.
- *(2026-12-14, slice 1.2 part B)* **The entry page and its guard exist; keep them.** `src/app/(app)/submit/page.tsx` checks the author role and `needsReacceptance(liveConsents)` on the server and sends the person to `/consent?next=/submit` before anything else renders. The form steps of this slice go under it and keep that guard first. The page shows the live AI choice with the link to Cabinet → Privacy and no second tick; keep that too. The `submission.create` action checks the consent again, and `tema.submissions_consent_guard` a third time.
- *(2026-12-14, slice 1.2 part B)* `src/app/(app)/cabinet/privacy/*` exists. The cabinet list and topic page of this slice sit beside it under `src/app/(app)/cabinet/`.
- *(2026-12-14, review of slice 1.2)* **Refusing a rights request comes back here.** Slice 1.2 may not refuse: a refusal needs a dictionary reason and a reply the person can read. CHECK `data_subject_requests_no_refusal_yet` (`20261214130000`, `NOT VALID`) refuses the status `refused`; `closeDsr` refuses the outcome first (`errors.dsr.refusal_needs_reason`); the request page offers "Answer" only. With `response_text_id` (above) and a reason, this slice drops that CHECK and adds "`refused` only with a reason and a response text" in the same migration, lets `closeDsr` refuse again, brings back the "Refuse" button with its confirmation (catalog keys `office.requests.refuse`, `refuseConfirm` and `refused` are kept), and shows the reason and the reply to the person in Cabinet → Privacy. `dsr.refused` then gets its first real append in a DB test (§F.0.1 note).
- *(2026-12-14, review of slice 1.2)* `tema.consent_is_current` answers false without an actor and only for the actor's own latest personal-data row (`20261214120000`): `tema.submissions_consent_guard` runs in the author's transaction with the actor bound, so it needs no other caller.

**Notes from building slice 1.3, part A1 (2026-12-14).** The database and pipeline core: the four migrations, `src/modules/pipeline/`, `src/modules/content/texts.ts`, the refusal in `closeDsr`, the scoring handler and the DB tests. Where it differs from the text above, or decides what the text leaves open:
- **System stages.** `tema.stages.system` is a stored generated column of the code (the nine codes of §B.2), not a stored flag: no row is rewritten, and a stage created later with one of these codes is a system stage at once. `stages_system_guard` (`TT020`) keeps a system stage active, with its code and terminal flag; the dictionary module maps `TT020` to `errors.dictionary.system_stage`.
- **Topic visibility in this slice** is the author and the protocol office only, as the migration list above says; §B.4's other rows and `tema.topic_visible_to_actor` are slice 1.4 (note there). Until then a curator, a department member, a top executive and the auditor role read no topic, segment, card version, transition or card text.
- **`tema_auditor`** (the verifier's role) has no grant on the eight new tables: verification needs the log, not the proposals.
- **The clarifying-question limit** is a BEFORE INSERT trigger that takes the submission's row lock and counts; the limit comes from `tema.setting(content, 'intake.maxClarifyingQuestions')` of `tema.effective_settings` for the submission company (the holding's when the company is the holding). No settings at all, or a stored v1 row without the key, mean zero questions.
- **The topic year** is `tema.topic_year(now())`: `timeZone` of the holding-wide settings in force (`tema.effective_settings(NULL)`: the newest approved version, else the first draft). No time zone refuses registration (`TT001`).
- **Who may move a topic.** The application has no UPDATE grant on `tema.topics`; the worker may update the assessment and position columns and insert `assess` and `reassess` transitions only (the guard tells it by `session_user`, so it gets `TT011` before the policy's 42501). Routing and decisions (1.4) need their own path (note there).
- **Audit chains.** `topic.registered` goes on the submission company's chain (`author_company_id`), role `author`; `topic.assessed` on the topic's current company (the proposed company or the holding), role `system`. Migration `20261214190000` registers `topic.assessed` for `tema_worker`.
- **The scoring job of this slice** (`src/worker/jobs/scoring-score.ts`) calls `assessManual` with the reason `settings_off` in one transaction on the pipeline handle; a redelivered job finds the topic past its revision and changes nothing. *(2026-12-14, review of slice 1.3: the reason is derived from the submission's stored AI route and the author's live consent at that moment, `settings_off`, `author_choice` or `consent_withdrawn`; `tests/topic-core-review-db.test.ts`.)*
- **Audit indexes** are built inside the migration's transaction, not `CONCURRENTLY`: `audit.entries` holds demo and test rows only, and a failed concurrent build leaves an invalid index that a forward-only file cannot clean up (research 12, "Slice 1.3, part A1"). The first migration that indexes the log after real traffic uses `CONCURRENTLY`.
- **Refusing a rights request.** The plan names no dictionary for the reason, so it is `tema.rejection_reasons`: active, visible to the author, holding-wide or of the request's company or one of its parents (`TD004`). The reply is a `tema.content_texts` original (`owner_type` `dsr_response`, field `body`) written by the protocol office while the request is open (`TX004`, `TX006`), and the request must name its own reply (`TD005`). `closeDsr` takes the writer as `deps.writeResponse` (the content module's `writeDsrResponse`), so `access` does not import `content`. `dsr.refused` keeps the body of slice 1.2 (§F.0.1): neither the reason nor the reply goes into the log entry; the row holds both. *(2026-12-14, review of slice 1.3: `dsr.refused` is version 2 and carries `refusal_reason_id`, an ID; the reply stays out of the log.)* The reply is never model input (`toTextSegment` refuses it), and the worker cannot read it.
- **Refused until their slices**, each noted in that slice: transcript and document segments (1.11, 1.9), `ai` card drafts and machine or sample texts (1.6), `decision` and `conflict_note` texts and canonical rows (1.4). Row-level security stays enabled, not forced, as on every table.
- **Test files.** Besides the names of §K, `tests/intake-db.test.ts` (consent guard, levels, forward-only submissions, segments, drafts, submission RLS) and `tests/topics-db.test.ts` (registration, transitions, the scoring job, topic RLS, system stages, audit in the same transaction) hold the DB cases; `tests/topic-fixtures.ts` is their shared fictional world. `tests/content-texts-db.test.ts` holds the content texts and the rights-request refusal with its `dsr.refused` append.
- **Left for part A2 and part B of this slice** (unchanged from the text above): the intake module and prefill, `content/detect.ts`, the read events of the author's topic page, the segment viewer and the queue, `tests/no-display-text.test.ts`, the content-canary log test, the screens, the seed, the e2e tests, the "Refuse" button with its form, and `subject_topic_id` in `createDsr`.

**Notes from building slice 1.3, part A2 (2026-12-14).** The intake domain: `src/modules/intake/`, the rule prefill, `content/detect.ts`, the read-lane loaders, the display-text scan and their tests. No migration. Where it differs from the text above, or decides what the text leaves open:
- **Files.** Besides the files named above: `intake/shared.ts` (the submission lock, the SQLSTATE-to-code map `mapIntakeError`, `tema.intake_choices()`), `intake/segment-viewer.ts` (the segment viewer, `getTopicSources`; the intake module owns the segments), `intake/prefill/tokens.ts` (the shared tokenizer), `content/detect-vocabulary.json`, and `pipeline/read.ts` (the author's topic page `getOwnTopic`, `listOwnTopics`, the routing queue `listRoutingQueue` and `routingQueueCompanies`). `src/modules/intake/index.ts` lists the exported API and the error codes for part B.
- **The rule draft is synchronous.** `submitTypedText` stores the segments, writes the rule draft and asks the questions in the author's transaction; there is no `intake.draft_card` job in this slice (slice 1.12 owns it, note there).
- **Clarifying questions** are the rules of `CLARIFY_RULES`, in the order ask, amount, timeline date, proposed company, for the fields the rule draft left empty, up to `intake.maxClarifyingQuestions` of the settings in force for the submission company. A question is a catalog key `intake.clarify.<field>`, never text. An answer is a clarification segment; when the prefill reads a value from it, the next rule draft carries the value with the answer's segment as its source. An answer the prefill cannot read is kept and fills nothing. The author may go on without answering (`markReadyForConfirmation`).
- **Levels.** C1 is the default. C2 needs `intake.acceptHigherLevelsManualOnly` of the submission company's settings and an author whose own level allows it, and the AI route then reads `manual_only` for every task. C3 is refused before any write (`errors.intake.level_c3`). The level cannot change once text is added (`errors.intake.level_fixed`).
- **The AI route** is decided once, when the submission is created (`decideAiRoute` for every task of `AI_TASKS`, slice 1.2), and stored in `submissions.ai_route`; with AI off in the settings every task reads `off` / `settings_off`.
- **Language of the original.** The proposal is made over `languages.contentLocales` of the settings in force. A stored v1 settings row has no content locales: the proposal is null and confirmation is refused with `errors.field.required` (field `language`) until the author picks one. `editCard` stores `language_source = 'author'` only when the author's language differs from the stored one; passing the proposed language back unchanged keeps `detected`.
- **Field sources.** An edited field loses its source; an unchanged field keeps it.
- **The display-text scan** (`src/modules/i18n/tooling/display-text.ts`, run by `pnpm i18n:lint` and `tests/no-display-text.test.ts`) lists its exceptions by file and line with a reason, as planned, and also excludes three paths with a reason: the i18n tooling itself (its messages are developer output), `src/modules/demo/` (fictional seed content is data), and the throwaway `src/worker/spike-skeleton.ts`.
- **Audit subject labels.** The audit screen (`src/app/_lib/audit-labels.ts`) has no label for the subject types `submission` and `routing_queue`; it shows the code. Part B adds `audit.subjects.submission` and `audit.subjects.routing_queue` with the screens.
- **Test files.** `tests/intake-flow-db.test.ts` (the demo path, levels, consent, the AI-route snapshot, questions, card edits, audit in the same transaction for every intake action), `tests/content-canary.test.ts`, `tests/intake-prefill.test.ts`, `tests/language-detect.test.ts`, `tests/no-display-text.test.ts`; `tests/clarifying-limit.test.ts` and `tests/read-events.test.ts` gain the module's cases.

**Notes from building slice 1.3, part B (2026-12-14).** The screens, the catalogs, the seed and the end-to-end tests. No migration. Where it differs from the text above, or decides what the text leaves open:
- **Manifest (was "to verify", checked 2026-12-14).** Next.js's metadata file is one route at the root of `app`; it could vary by locale only by reading the request, which makes it uncached (research 12, "Slice 1.3, part B"). The route handler `/manifest/<locale>` is built as planned, and the root layout links the request's one through the `manifest` field of `generateMetadata`.
- **No service worker.** The plan marks it optional and no screen of the slice needs it; note in slice 1.15.
- **Screens.** `/submit` is the first step: the person's company, the level (C1 checked, C2 offered only when the settings and the person's level allow it, C3 shown with its explanation and refused on the server), the open submissions and the live AI choice. `/submit/<submissionId>` holds the other steps on one page, in the order of the plan: text, card review with a source chip on each prefilled field and the language chip, questions, confirmation. Confirmation leads to `/cabinet/<publicId>?registered=1`. `/cabinet` lists the person's topics with stage and assessment; the topic page shows the card, the language of the original, the stage history and "Not AI-assessed" with its reason. `/office/routing` is the read-only queue, one group per queue code, with a company switch when the person's scope has more than one company.
- **Refusing a rights request.** The request page offers "Refuse" next to "Answer", folded so that a phone shows one action at a time. It needs a reason and a reply; the browser asks for confirmation. The reason list holds the active reasons visible to the person that are holding-wide or of the request's own company. The database also accepts a reason of a parent company (`TD004`), but the person could not read its name in Cabinet → Privacy, so the screen leaves those out (note in slice 1.4). *(2026-12-14, review of slice 1.3: both sides now agree. The person reads the reason of their own refusal whatever company owns it (`tema.own_refusal_reason_names`, `20261214230000`), the list offers the reasons of the request's company and its parents as `TD004` does, and Cabinet → Privacy says so when a reason's name cannot be read instead of showing nothing.)* Cabinet → Privacy shows a refused request's reason in the reader's language and the reply.
- **Seed (`SEED_VERSION` 4).** The seed now approves settings v2 (proposed by the protocol office, approved by the top executive, every AI switch off): the language proposal needs `languages.contentLocales` and the questions need `intake.maxClarifyingQuestions`, which a v1 row lacks. The demo of slice 1.1 therefore starts from v2 in force and proposes v3; `e2e/settings-v2-approval.spec.ts` approves whatever version comes next. §J.1's "AI on with the replay provider" waits for the replay provider (note in slice 1.6). The author submits four fictional proposals through the intake module (`src/modules/demo/topics.ts`): Russian, Kazakh and English, three scored "Not AI-assessed" and one left at stage New. Registration hands its job to a queue in memory; the seed runs the scoring step of the three on the worker role (`assessManual`, reason `settings_off`) and holds the fourth back, so the outbox stays empty. `pnpm db:seed` and `pnpm e2e:prepare` now need `DATABASE_WORKER_URL`.
- **Topic number of the demo.** The seed registers `T-2026-000001` to `T-2026-000004`, so the topic of demo step 4 gets the next free number, not `T-2026-000001`.
- **End-to-end.** Playwright starts a third server, `pnpm worker`, ready on its "worker started" log line, so a topic confirmed in a test is scored as in a deployment. `e2e/submit-text.spec.ts` runs the demo path at 360 px and the C3 refusal in the `app` project, and the `en-XA` path in the `pseudo-locales` project (tag `@pseudo-locale`; the development server). `e2e/stage1-demo.spec.ts` follows the five demo steps. `e2e/consent-v3.spec.ts` gains the refusal: a reason is required, the person reads the reason and the reply, and the log holds `dsr.received` and `dsr.refused`.
- **Language names.** `content.language.<code>` names a content language in the reader's catalog; `tests/web-intake.test.ts` pins the names in English, Russian and Kazakh.

**Review of slice 1.3 (2026-12-14).** Nineteen defects; what changed, so the text above reads with it:
- **Consent at every step, in the database too.** `tema.author_consent_live` (taking the person's consent lock) is checked by every forward move of a submission, every segment and every card draft (`TS003`) and by registration (`TT019`); the intake module checks first and answers `errors.consent.personal_data_required`. A confirmation from a tab opened before a withdrawal is refused and creates no topic (`e2e/submit-text.spec.ts`). Migration `20261214210000_intake_step_guards.sql`.
- **The state machine.** A submission is confirmed only from `awaiting_confirmation` (`TS005`); one answer per clarifying question (`TS011`). `submission.processing_started` and `submission.clarification_requested` are now written with their state change.
- **Registration builds the topic from the confirmed draft only.** The submission must have text (`TT022`); the topic's language is the latest draft's (`TT021`); one card version per topic, equal to the latest draft's structured fields (`TT018`, `TT016` wider); card texts only in the registering transaction and equal to the draft (`TX007`); assessment mode `ai` is refused until scoring exists (`TT023`). Migration `20261214220000_topic_registration_guards.sql`.
- **The reply to a rights request** is readable by the requester only once sent, and a reply left behind fails at commit (`TX008`). The person reads the name of the refusal reason even when a parent company owns it (`tema.own_refusal_reason_names`), with a catalog fallback if it cannot be read; the office offers only the reasons `TD004` accepts for the request's company (`companyChain`). Migration `20261214230000_dsr_reply_guards.sql`.
- **Every database is UTF-8.** `createDatabase` uses `ENCODING 'UTF8'` from `template0`; migration `20261214200000_require_utf8.sql` refuses any other encoding (`TE001`); the production start-up check refuses one too (`database_not_utf8`).
- **The scoring reason** is derived live (note above). `card.edited` and `dsr.refused` are version 2 (§F.0.1).
- **Screens.** The topic page has a Sources disclosure: the author's typed segments and answers, each a logged read (`topic.sources_viewed`, scope `segments:own`). The page title never echoes the path. An amount without a known currency is not shown; a note says why. Original text carries its `lang` and `dir="auto"`. A reply is never stored under a pseudo-locale (ADR 0009 amendment). Language and question codes are shown through the catalog, with "Other language (code)" and a generic question for unknown ones.
- **Prefill.** Amounts need a currency word or sign (scale letters `k`, `m`, `b` only after a leading currency); ranges and quantities are skipped; a year counts as a deadline only next to a deadline word; past dates are dropped against the transaction's date.
- **The display-text scan** also flags single words outside ASCII or starting with a capital (not codes, header names or time zones), and SQL data in migrations: INSERT and UPDATE literals except locale-keyed name maps, DEFAULT literals, and function bodies in quotes or `BEGIN ATOMIC`.
- **Audit procedure for `20261214190000`** (ADR 0007 amendment): verifier green against a checkpoint taken before it; the second reviewer is §L item 35.
- **Left for later slices** (notes there): the Sources disclosure on the card review before confirmation (1.4); resubmission replaces `TT018` (1.4); slice 1.7 drops `TT023`.

**Done (2026-12-14), after the review of slice 1.3.** All 19 defects (numbered 1 to 19; 8 and 11 share one fix, 17 has three parts) are fixed, each reproduced first by a failing test or a probe (research 12, "Slice 1.3 — review fixes"). Commits `ff40dc9` (database and intake steps; four new migrations `20261214200000` to `20261214230000`, no applied migration edited), `aeeb6ab` (screens, prefill, display-text scan) and `e02c2c1` (the office offers only refusal reasons the database accepts, `companyChain`; a third access code, so the withdrawal test does not depend on test order). Checked locally on 2026-12-14: `pnpm db:reset` (UTF8, schema at `20261214230000`, 6 chains and 170 entries verified), `pnpm lint`, `pnpm typecheck`, `pnpm i18n:lint`, `pnpm test` (92 files, 2,338 passed, 3 skipped), `pnpm build` and `pnpm e2e` (26 passed; 1 skipped, the co-brand start-up check, which cannot run as root). All four CI jobs were green in run 49314569912 (commit `e02c2c1`): 90 test files with 2,310 passed and 4 skipped, the sandbox job's 29 passed, and 27 end-to-end tests passed with none skipped. Not verified: whether Next.js hands a route parameter decoded (the page accepts both forms), the Kazakh case endings of the prefill words, and the display-text scan's single-word rule beyond the present catalogs and migrations (research 12, "Slice 1.3 — review fixes"). Open: the second reviewer of three migrations that touch the audit log (§L item 35).

**Size.** L.

### Slice 1.4 — Human funnel: routing, conflict declaration, decisions, escalation, author result (L)

**Goal.**
- The protocol office routes with a system proposal.
- The curator sees who the parties are at the conflict step, declares any conflict, then takes, returns for rework, rejects with a dictionary reason and comment, or escalates.
- The top executive resolves escalations.
- The author always sees the decision, the reason and the comment, and can resubmit.

**Demo.**
1. The protocol office opens Routing and sees the proposal: company, line and curator, with an explanation.
2. Because the card is in Russian and machine translation is off, it writes an English title and summary, then confirms.
3. The curator, at the curator's 360 px phone width, opens the topic. The author is shown as a role and a company, not as a person.
4. The curator starts a decision. The conflict step shows the author and the author's sponsor, under "Shown for the conflict check — this view is logged". The curator declares "no conflict".
5. The curator chooses Reject. The reason list holds only active reasons that the author may see, marked "Draft — to be approved". The author preview shows exactly what the author will read. The curator picks a reason and writes a comment.
6. The author's cabinet shows "Rejected", with the reason in the author's language and the comment.
7. A second topic is escalated. The top executive takes it from their queue.
8. A third topic, returned for rework, is resubmitted with a changed company. It goes back to the routing queue marked "Re-routing required".
9. The auditor opens the log and sees the read event of step 4.

**Modules and files.**
- **Track A.**
  - `src/modules/routing/{rules.ts,propose.ts,confirm.ts}`
  - `src/modules/pipeline/{conflicts.ts,decisions.ts,escalations.ts,resubmit.ts}`
  - `src/modules/content/canonical.ts`: human canonical text
  - SQL `tema.author_topic_decisions(uuid)`, `tema.topic_author_ref(uuid)`, `tema.conflict_parties(uuid)`, `tema.topic_visible_to_actor(tema.topics)`, `tema.routing_candidates(uuid, uuid)`, `audit.topic_extract(uuid)`
  - `src/modules/access/policy.ts`: this slice's actions and relations (§C.2)
- **Track B.** All pages live in the `(app)` route group.
  - `src/app/(app)/office/routing/*`: the queue of 1.3 gains the proposal and the routing form
  - `src/app/(app)/topics/[publicId]/*`: the staff topic view, with decision drawer, the conflict step with the parties, and the author preview
  - `src/app/(app)/cabinet/[publicId]/*`
  - `src/app/(app)/topics/[publicId]/log/*`: the audit extract

**Migrations.**
- `…_routing.sql`: `routing_proposals`, `routing_events`, `business_lines.keywords_i18n`, plus the dictionary revision trigger update.
- `…_decisions.sql`: `conflict_declarations`, decisions, escalations, `escalation_resolutions`, guards, RLS, definer functions.
- `…_topic_extract.sql`: `audit.topic_extract`.

**Audit conventions.**

`audit.topic_extract(topic_id)` (SECURITY DEFINER):
- checks topic visibility for the actor;
- returns the entries whose `after ->> 'topic_id'` is the topic, or whose `after ->> 'submission_id'` is its submission, through the expression indexes of §F.0.1, across the submission company's chain and every company chain the topic has belonged to;
- returns `actor_id` only to a caller who holds `topic.read_log` for the topic's company; for everyone else that column is null and only `actor_role` is returned (§C.2);
- returns per-chain verification status from the last `audit.verify` run;
- records a read event (`audit.log_viewed`, existing; view `log`) in the read lane.

The ten audit body keys are not extended: `topic_id` and `submission_id` are inside `after` (§F.0.1).

**Documents amended in this slice.** `docs/DATA_MODEL.md` §4 and §6, ADR 0006 and ADR 0007 (header table): the author-identity rule of §B.4, the conflict-step read, and the log-extract rule.

**Seed (this slice).** Fictional topics routed, taken, returned, rejected with reason and comment, escalated, and one with a declared conflict.

**Audit actions.**
- `routing.proposed` (system)
- `topic.routed`, `topic.rerouted`
- `content.canonical_written`
- `conflict.declared`
- `topic.taken`, `topic.returned`, `topic.rejected`
- `topic.escalated`, `topic.escalation_resolved`
- `topic.resubmitted`

Staff actions go on the topic's current company chain. The author's resubmit goes on the submission company's chain. Read lane (§F.0.2): the staff topic view, the conflict-parties step, the author-identity view, the log extract.

**Catalog key areas.** `routing.*`, `decision.*`, `conflict.*` (including `conflict.identity.logged`), `escalation.*`, `author.result.*`, `author.role.*`, `topic.log.*`, `content.label.humanCanonical`.

**Rules.**
- **Rejection.** The author always gets a dictionary reason and a comment.
  - The reason must be `active` **and** `visible_to_author`; the comment must be a non-empty original text of this decision. `tema.decisions_guard` refuses anything else (§B.1), so a hidden reason cannot be stored whatever the interface does.
  - The reject form lists only reasons that are active and visible to the author.
  - `tema.author_topic_decisions` always returns the reason and the comment of a decision made, also if the reason is later hidden or deactivated.
  - The reason dictionary is labelled "Draft — to be approved" in the form and in Office → Dictionaries. Whether a reason may ever be hidden from the author is the owner's question (§L item 20); Stage 1 takes the conservative reading.
- **Parties at the conflict step.** The declaration step calls `tema.conflict_parties` (§B.4): the author, the sponsor who issued the author's access code, and their companies. The call needs `topic.read_parties_for_conflict`, works only on a topic the actor may decide on, and writes its read event in the same transaction. Outside that step the curator sees a role and a company. This is the working default (§L item 6).
- **Declarations** are bound to the topic revision.
- **Conflicts.** Any `has_conflict = true` declaration by a user on a topic blocks all of that user's later decisions on it, whatever later declarations say. The UI tells them to ask the protocol office to reroute.
- **Assessment shown.** `assessment_seen` stores what the decision form showed: score ID, band, flags, or "Not AI-assessed".
- **Resubmit.**
  - Company or line changed → `resubmit_reroute`.
  - Otherwise the topic stays with the same curator and a new score is enqueued. There is no system routing event.
- **Human canonical summary.** When `languages.requireHumanCanonicalSummary` is on and the original is not English, routing cannot be confirmed without the English title and summary (`engine 'human'`, `is_canonical`). This is the AC11 path while machine translation is off.

**Tests.**
- DB:
  - `declaration_id` is unique;
  - `decided_by` must equal the actor;
  - a declaration from another revision is refused;
  - a conflict blocks later decisions even after a new "no conflict" declaration;
  - a reject without reason or comment is refused; a reject with an **inactive** reason, with a reason **hidden from the author**, with a reason of another company's dictionary, with a blank comment, or with another decision's comment text is refused;
  - an author cannot select `decisions` directly but gets the result through the definer function, with the reason and the comment and with no decider identity; the reason is still returned after it is deactivated or hidden in the dictionary;
  - `tema.conflict_parties`: refused without the permission; refused on a topic the actor cannot decide on; one read event per call; nothing returned when the read event cannot be written;
  - `tema.topic_author_ref` returns a role code and a company ID only;
  - `topic_extract` returns `actor_id` to a `topic.read_log` holder and null to a curator and to the author;
  - `access-rls-parity` for this slice's actions (§C.1);
  - a curator of company A cannot route or decide for B;
  - `routed_at` null keeps the topic invisible to curators;
  - resubmit with a company change goes to `scored`, with `routed_at` null;
  - `topic_extract` returns entries across chains with chain status and records a read event;
  - audit in the same transaction, for every action.
- Unit: routing rules (company from the card, line by keywords, curator when there is exactly one in scope, an explanation without user text).
- e2e: `e2e/human-funnel.spec.ts` at 360 px:
  - route; the curator's topic view shows no author identity;
  - the conflict step shows the parties and its "logged" note; the auditor then finds the read event;
  - the reject form offers no hidden or inactive reason; reject with preview;
  - **the author sees the reason and the comment** in Russian;
  - escalation taken by the top executive; resubmit and reroute;
  - the staff topic view in the `en-XA` pseudo-locale shows no untranslated interface string. *(2026-12-14, review of slice 1.4: extended to the decision queue, the log extract, the routing form and the author's result, and to `ar-XB` with right-to-left layout and no sideways scroll; passed here.)*

All of these run here; none is CI only.

**ROADMAP criteria closed.** AC7, AC8 and AC9 (decision and reason); AC11, human canonical path, partly.

**Risks and mitigations.**
- Author-identity rules are disputed → the working default (hidden on the topic view, shown and logged at the conflict step) is one permission and one function, so the owner's answer changes a policy row, not the design (§L item 6).
- Audit scope for authors → the submission company's chain passes `audit.append` unchanged.

**Notes from slice 1.3 (2026-12-14).** Left for this slice by slice 1.3, part A1:
- **Topic visibility.** `tema.topics` has the author and protocol-office policies only. This slice adds `tema.topic_visible_to_actor`, the curator, department-member, top-executive and auditor-role rows of §B.4, `tema.author_topic_decisions` and `tema.topic_author_ref`. The child tables' policies (`content_segments_app_topic_read`, `topic_card_versions_app_read`, `stage_transitions_app_read`, `content_texts_app_read`) read `EXISTS (SELECT 1 FROM tema.topics …)`, so they widen with the topic policy; check each against §B.4 anyway.
- **`tema.topics.open_escalation_id`** is not there yet: `tema.escalations` does not exist. Whether an escalation is open is derived today from the transitions (`stage_transitions.escalation_open`, `tema.topic_transition_escalated_after`). Add the column with its table and keep both in step, or keep deriving it; the state machine needs no change.
- **`tema.stage_transitions.decision_id`** has no foreign key yet; add it with `tema.decisions`.
- **Moving a topic.** `tema_app` has no UPDATE on `tema.topics`, and `stage_transitions_app_insert` allows the author's `register` row only. Routing, decisions and escalation need a path: column grants with a narrowed policy, or `SECURITY DEFINER` functions. `tema.topics_update_guard` already demands the next revision, and `topics_revision_has_transition` the transition at commit.
- **`tema.content_texts`.** `tema.content_texts_guard` refuses the owner types `decision` and `conflict_note` (`TX002`); replace it (`CREATE OR REPLACE`) with their owners and writers. Canonical English rows for title and summary need CHECK `content_texts_originals_only` dropped in the same migration.

**Notes from slice 1.3, part A2 (2026-12-14).**
- **Two `topic.viewed` views.** `READ_VIEWS` in `src/modules/audit/read-views.ts` maps one registry label to one subject type and view; slice 1.3 registered `topic.viewed` as the author's `own_card`. The staff topic view (`card`, §F.0.2) needs a second entry (a registry key of its own, or a view chosen by the caller); keep the label `topic.viewed` in the audit screen.
- **Staff reads of a topic and its sources.** `getOwnTopic` (`src/modules/pipeline/read.ts`) serves the author only, and `getTopicSources` (`src/modules/intake/segment-viewer.ts`) the author and the protocol office (`topicReadAccess`). Curators, department members, top executives and the auditor role reach them with `tema.topic_visible_to_actor` (note above); widen `topicReadAccess` with it.
- **Business lines in the prefill.** `matchDictionary` (`src/modules/intake/prefill/dictionary-match.ts`) already takes `business_line` entries with names and keywords per locale, but slice 1.3 passes companies only: the card has no business-line field and `tema.intake_choices()` returns no business lines. The routing proposals of this slice can reuse it with `business_lines.keywords_i18n`.
- **The routing queue is read-only.** `listRoutingQueue` groups topics under `unassigned` (topics of the holding) and the company IDs, in that order; its read event is `routing.queue_viewed` (`list`, reach `subtree` or `company`). The routing actions of this slice go beside it.

**Notes from slice 1.3, part B (2026-12-14).**
- **A reason the person cannot read.** `rejection_reasons_app_read` lets a person read the reasons of the holding and of their companies and the companies below them, not above. A refused rights request shows its reason in Cabinet → Privacy through that policy (`rejectionReasonNames`, `src/modules/config/reason-names.ts`), so the request page offers only holding-wide reasons and those of the request's own company, although `TD004` also accepts a parent company's. The author's decisions of this slice are read through `tema.author_topic_decisions`; give the request's reason the same kind of path, or narrow `TD004` to what the person can read, and then offer a parent company's reasons again. The same holds for the topic rejections of this slice: a reason the author cannot read breaks "a rejection always has a reason visible to the author".
- **The demo topic number.** The seed registers four topics, `T-2026-000001` to `T-2026-000004`; the seed rows of this slice come after them.

**Notes from the review of slice 1.3 (2026-12-14).**
- **Sources on the card review.** The author's topic page has the Sources disclosure (`getTopicSources`, read event `topic.sources_viewed`, scope `segments:own`); the card review before confirmation shows a source chip on each prefilled field but no disclosure. Add it there with its own read event when the staff topic view gets its sources.
- **Resubmission replaces `TT018`.** `tema.topic_card_versions_insert` (`20261214220000`) allows one card version per topic, written with it, equal to the latest draft's structured fields (`TT016`); card texts only in the registering transaction (`TX007`). Resubmission replaces both functions so that a later version comes from a new latest draft in its own transaction.
- **A reason the author can read.** For rights requests the part B note above is closed: `tema.own_refusal_reason_names` (`20261214230000`) gives the person the name of their own refusal's reason, and the request page offers the reasons `TD004` accepts. Topic rejections need the same guarantee.

**Notes from slice 1.4, part A1 (2026-12-14).** The database half is built: migrations `20261214231000_routing`, `20261214231100_decisions`, `20261214231200_topic_extract`; the topic actions and relations in `policy.ts`; tests `tests/routing-db.test.ts`, `tests/decisions-guard.test.ts`, `tests/topic-moves-db.test.ts`, `tests/author-decisions-fn.test.ts`, `tests/conflict-parties-db.test.ts`, `tests/topic-extract.test.ts`, `tests/access-rls-parity.test.ts`. The notes of slice 1.3 above are closed by it, as follows.
- **Closed.** Topic visibility (`tema.topic_visible_to_actor`; each child policy checked against §B.4 and listed in the migration's header, item 9). `open_escalation_id` is a column, kept in step with the transitions (`TT026`). `stage_transitions.decision_id` has its foreign key. Topics move only through `SECURITY DEFINER` functions (`tema.route_topic`, `tema.decide_topic`, `tema.resubmit_topic`); `tema_app` still has no update grant. `tema.content_texts` takes `decision` and `conflict_note` owners and human canonical rows; CHECK `content_texts_originals_only` is dropped. Resubmission replaces `TT018`. A topic rejection's reason reaches the author through `tema.author_topic_decisions`, whatever the author's policies on `tema.rejection_reasons` allow.
- **Deviations from the text above, dated 2026-12-14.**
  - *The assigned curator always reads the topic.* `assignedCurator` joins the curator's read rule (§C.2 lists it for decisions only), so whoever may decide can also read.
  - *`topic.route` and `topic.write_canonical` need `levelAllowed`*, like every other staff relation (fail closed).
  - *The topic's author never decides on it* (`TK003`), even when they also hold the curator role for its line.
  - *The sponsor* is the issuer of the access code the author redeemed (the author company's code first), with that code's company; without a redemption, `tema.users.sponsor_id` with no company.
  - *Resubmission reroutes when the card's proposed company changed.* The card has no business-line field, so "company or line changed" reduces to the company (`TT028` checks the action against it).
  - *The conflict step needs an open decision.* A declaration (`TK005`) and `tema.conflict_parties` (`TL001`) need, besides the relation, that the state machine leaves the actor a decision in the topic's position (`tema.topic_decision_open`): the curator of an escalated topic is refused both, the top executive gets them. The relations in `policy.ts` stay position-free; the domain checks the position with `transitionTarget` before it offers the step.
  - *Escalation due time.* The caller computes `due_at` from the SLA dictionary and the work calendar and passes it to `tema.decide_topic`, or null; the database refuses only a time in the past (`TK011`).
  - *The human canonical summary* is required by `tema.route_topic` while `languages.requireHumanCanonicalSummary` of the target company's effective settings is on; a missing value reads as on (`TR007`).
- **For part A2 (domain).**
  - *Audit entries in the same transaction as the function call* (`expectAuditSameTx`): `topic.routed` and `topic.rerouted` (from `tema.route_topic`'s result: routing event, `followed_proposal`, the previous and new company, line, department and curator), `content.canonical_written`, `conflict.declared`, `topic.taken`, `topic.returned`, `topic.rejected` (with the reason ID), `topic.escalated` (with the escalation ID), `topic.escalation_resolved`, all on the topic's current company chain; `topic.resubmitted` on the submission company's chain. `routing.proposed` is registered (registry, body, catalogs, `audit.writer_actions`) and written by the worker as the system.
  - *Reads.* `tema.conflict_parties` and `audit.topic_extract` write their own read events (scopes `conflict_parties:<reach>`, `log:<reach>`): register the labels `topic.parties_viewed` and `audit.log_viewed` in `READ_VIEWS` for the audit screen, but never call `recordView` for them. The staff topic view (`topic.viewed`, view `card`) and the identity view (`topic.author_viewed`, view `author_identity`) use `recordView`. Widen `topicReadAccess` with `tema.topic_visible_to_actor` (note of part A2 of slice 1.3).
  - *No savepoints* around card texts, card versions and resubmission: the "written in this transaction" checks (`TX007`, `TT024`, `TT028`) compare `xmin` with the top-level transaction ID, which a row written in a savepoint does not carry (research 12, "Slice 1.4, part A1").
  - *The `Resource` of a topic*: `companyId` is `company_id` for staff and `author_company_id` for the author's own actions; `routed` is `routed_at` not null; `escalated` is `open_escalation_id` not null; `curatorId`, `businessLineId`, `departmentId`, `confidentiality` and `state` from the row (as `resourceOf` in `tests/access-rls-parity.test.ts`).
  - *The author on a staff screen* only through `tema.topic_author_ref`: `tema_app` can read `tema.topics.author_id` of a visible topic, and the database does not hide it (DL-F05 class).
- **For part B (screens, catalogs, seed, e2e).** The config dictionary spec of `business_line` does not yet offer `keywords_i18n`; every SQLSTATE of the three migrations (`TR001`–`TR010`, `TK001`–`TK011`, `TL001`–`TL003`, `TT024`–`TT028`, `TX009`–`TX011`) needs a catalog key where a person can meet it.

**Notes from slice 1.4, part A2 (2026-12-14).** The domain half is built on part A1's functions: `src/modules/routing/{rules,propose,confirm}.ts`; `src/modules/pipeline/{conflicts,decisions,escalations,resubmit,canonical,staff-view,topic-row,topic-errors}.ts`; `src/modules/content/canonical.ts`; `src/modules/intake/resubmit.ts`; `src/modules/config/reference.ts`; `src/modules/audit/topic-extract.ts`; the scoring job proposes a routing after the assessment. Tests: `tests/routing-rules.test.ts` (unit), `tests/funnel-domain-db.test.ts` (each action's audit in the same transaction, resubmission, cross-company refusals), `tests/funnel-read-events.test.ts` (the five loaders, each with a forced read-event failure), `tests/funnel-canary.test.ts` (comments, notes and canonical texts stay in the content tables). The notes of part A1 "for part A2" are closed by it. Deviations and decisions, dated 2026-12-14:
- *Escalation due time* comes from the versioned setting `deadlines.escalationResponse` of the topic company's effective settings ("draft — to be approved"; the draft default is the one of `DRAFT_SETTINGS_V1`), counted on the work calendar in force (`getEffectiveCalendar`). No SLA dictionary exists; with no calendar stored the due time is null, not a guess in calendar days. *Corrected 2026-12-14 (slice 1.5, part A):* an `sla` dictionary does exist, since Stage 0 (`tema.slas`, migration `20261212100000_foundation`, edited in Office → Dictionaries); it holds stage durations, which the overdue list of slice 1.5 uses. The escalation response is an overlay and stays on `deadlines.escalationResponse`, as slice 1.5's rules say.
- *The proposal runs in the scoring job's transaction*, after `assessManual`, for a topic waiting for routing (stage `scored`, active, not routed, no open escalation) with no proposal for its revision. It covers registration and `resubmit_reroute`. A card without a proposed company gets none (the office chooses); no department rule and no settings version exist yet (`proposed_department_id` and `settings_version_id` null). Besides "exactly one candidate", a line's single default curator (`business_lines.default_curator_id`, A1's `default_curator` flag) is proposed when several are eligible (`curator.line_default`). The line rule reads the card's title, summary and ask through the intake prefill's `matchDictionary`, passed in by the worker, so `routing` does not import `intake`.
- *After a resubmission* the scoring job is enqueued as planned, but `assessManual` skips a topic that is no longer pending, so the assessment mode stays as it was; a real reassessment arrives with the Tema-meter (slice 1.7).
- *The decision form's own "no conflict" statement* (`declaration: { noConflict: true }`) is written as a declaration in the decision's transaction and audited `conflict.declared`, so every decision names a declaration without a separate step; a separate step (`declareConflict`) is still offered and its declaration ID passed on.
- *`confirmRouting` refuses the topic's author as curator* (`errors.routing.curator_not_candidate`) before the database would refuse the later decision (`TK003`).
- *Resubmission leaves the confirmed submission unchanged.* The author's new latest draft carries the changed proposed company; `tema.resubmit_topic` compares card versions, so the submission's own `proposed_company_id` stays what was confirmed (`writeDraft` with `syncProposedCompany: false`).
- *A second `topic.viewed` view* is the registry key `topic.viewed.card` with the label `topic.viewed` and view `card`; `topic.parties_viewed` and `audit.log_viewed` are registered with `writer: 'database'` and never passed to `recordView`.
- *IDs are checked before the database* in the new loaders and actions (a malformed topic ID reads as not found; route, reason and declaration IDs are validated), in line with WEB-F07 of the security check for these paths only.
- **For part B.** The API is listed in each module's `index.ts` header. Error codes the new functions raise: `errors.routing.{company_not_allowed, not_routable, line_or_department_invalid, curator_not_candidate, proposal_mismatch, canonical_required}`, `errors.decision.{declaration_required, conflict_declared, not_open, reason_not_allowed, assessment_changed}`, `errors.content.{canonical_not_needed, canonical_exists}`, `errors.resubmit.not_returned` (en, ru, kk written; ru and kk to be reviewed with the rest of the slice's strings), and the existing `errors.not_found`, `errors.forbidden`, `errors.conflict.stale_revision`, `errors.validation`, `errors.field.{required, invalid_format, too_long}`, `errors.intake.level_fixed`, `errors.consent.personal_data_required`, `errors.dictionary.reference_inactive`. Audit catalog keys for every new action and the subjects `content_text`, `conflict_declaration`, `escalation` are in place. The screen areas (`routing.*`, `decision.*`, `conflict.*`, `escalation.*`, `author.result.*`, `author.role.*`, `topic.log.*`, `content.label.humanCanonical`) are part B's. A SQLSTATE the domain avoids by construction (`TK001`, `TK007`, `TK009`, `TK011`, `TX010`, `TX011`, `TT024`, `TT026`, `TT028`; `TR008` in the worker) is rethrown as a driver error, not a catalog code.
- **Open.** The DL-F05 class stays: `tema_app` can read `tema.topics.author_id` of a visible topic; the staff view never returns it and uses `tema.topic_author_ref`. The staff view returns a decision's comment to every staff reader whom the row-level security of `tema.content_texts` lets read it; whether department members should read a rejection comment is not decided by the plan.

**Notes from slice 1.4, part B (2026-12-14).** The screens, catalogs, seed and end-to-end tests are built on parts A1 and A2: the routing form `src/app/(app)/office/routing/[publicId]/` and the queue's "Route" link and "Re-routing required" mark; the decision queue `src/app/(app)/topics/page.tsx`; the staff topic view with the conflict step, the decision forms and the author's preview `src/app/(app)/topics/[publicId]/`; the log extract `src/app/(app)/topics/[publicId]/log/`; the result and the resubmission form in `src/app/(app)/cabinet/[publicId]/`; catalogs `routing`, `decision`, `conflict`, `escalation`, `author` and the `topic.log.*`, `content.label.humanCanonical`, `nav.decisions` keys in en, ru and kk (ru and kk to be reviewed with the rest of the slice's strings), pseudo-locales regenerated. Seed version 5: twelve fictional topics, the eight new ones in the construction group routed, taken, returned twice, rejected with reason and comment, escalated and with a declared conflict; two more reasons, one hidden from authors and one retired, so that the reject form can be seen to leave them out. Tests: `tests/seed.test.ts` (the funnel rows), `tests/funnel-read-events.test.ts` (the decision queue's read event, its scope and its order), `e2e/human-funnel.spec.ts`, `e2e/stage1-demo.spec.ts` (demo steps 1–9 of this slice). Deviations and decisions, dated 2026-12-14:
- *A decision queue page.* The demo's step 3 ("opens the topic") and step 7 ("takes it from their queue") need a list before slice 1.5's dashboard exists: `/topics` (navigation "Decisions", for `topic.decide`) lists the topics on which a decision is open to the person now, escalated first by due time, then by routing time, never by score. Its read event is a new registry label, `decision.queue_viewed` (subject: each decider membership's company; view `list`, scope `list:subtree`), added to the §F.0.2 reads of this slice. Slice 1.5's "Waiting for you" replaces it on the home screen (note there).
- *No keyword editor yet.* The dictionary store takes `keywords` for business lines (create and update, validated as `tema.is_i18n_keywords` accepts) and the seed sets them, but Office → Dictionaries has no keyword field; the protocol office cannot edit them on a screen yet (note in slice 1.5). The dictionary audit binds the keywords as `keywords_sha256`, like the names, because an audit value must be a scalar; the audit version stays 2.
- *A resubmission to another company is routed, not rerouted.* `tema.resubmit_topic` clears `routed_at`, so the next confirmation writes `topic.routed` (the form says "Route"); the queue marks the topic "Re-routing required" from the resubmission. `topic.rerouted` remains the action for a topic that is still routed.
- *The assessment shown* is "Not AI-assessed" only: the decision forms send that mode and the server action refuses any other (`errors.decision.assessment_changed`) until scores exist (note in slice 1.7).
- *The author on the staff view* is two rows, the role and the company (the company inside `<bdi>`), not one sentence; names inside sentences (the routing target, the conflict parties) are isolated with FSI/PDI (`isolate`).
- *Reasons before actions.* The reject and rework buttons stay disabled until the form holds what the database requires (reason and comment, or comment); the shared `SubmitButton` gained a `disabled` property for it.
- *The protocol office in Russian and Kazakh* is «аппарат» / «аппарат» in every string of this slice, as in the earlier catalogs; part A2's `errors.decision.conflict_declared` is changed to match.
- *Sign-ins in the end-to-end run.* The sign-in limit per account (10 in 15 minutes) counts every spec of one run; `e2e/human-funnel.spec.ts` and `e2e/stage1-demo.spec.ts` keep one signed-in page per account (`SignedInPages`, `e2e/support/ui.ts`), so the protocol office signs in nine times in a full run.
- **Open.** ru and kk strings of the slice await the holding's review. Escalations of the seed have no due time: the seed's work calendar is proposed, not approved. The staff view still returns a decision's comment to every staff reader the content policies allow (part A2, "Open").

**Review fixes (2026-12-14).** The review of slice 1.4 found fifteen defects. Migrations `20261214231300_author_result_reads`, `20261214231400_author_identity_people`, `20261214231500_topic_extract_identity`, `20261214231600_funnel_audit_required` and `20261214231700_comment_words` and the code changes below fix them; `tests/funnel-review-db.test.ts` reproduces each database defect (13 of its tests failed with the five migrations moved aside, all pass with them). What happened to each:
1. *The escalation comment reached the author* (medium; the same as 11). Choice (a): `tema.author_topic_decisions` returns no comment for an `escalate` decision, and the cabinet skips it too (§B.4, §C.2). Test: `tests/author-decisions-fn.test.ts`.
2. *The audit bodies differed from §F.0.1* (low). The table now lists the keys as built, each row with a dated note; `content.canonical_written` is version 2 and adds `source_sha256` (`tests/audit-bodies.test.ts`).
3. *The end-to-end resubmission filled the canonical fields only if they were there* (low). `e2e/human-funnel.spec.ts` fills them unconditionally and checks the new English title on the curator's view.
4. *The author's preview used the card's language* (low). It uses the author's interface locale (`tema.topic_author_locale`, §B.4), then the card's language, then English; `decision.previewHint` says "in the author's language".
5. *A plain resubmission of a non-English card has no canonical English* (low). The staff view marks it ("No English title and summary for this version yet"); the step itself belongs to slice 1.14 (note there).
6. *The anonymity gap was narrower than stated* (low). The open note covers the users row and the opaque IDs, in §B.4 and under DL-F05 of `docs/security/stage-0-check.md`.
7. *The topic's reads were cut at 500 without a word* (low). `listTopicReadEvents` returns `{ events, truncated }` (`TOPIC_READ_EVENTS_LIMIT` 500) and the log page says that older reads are in the audit log.
8. *Staff read the author's identity through row-level security* (high). `users_app_read` uses `tema.actor_visible_user_ids()`: authors are readable only by the protocol office and the auditor role; `readTopicRow` hands the author's ID to the author and the system only; `content_texts.created_by` goes to its writer (and on rights-request replies, as before). The opaque IDs that remain are listed in §B.4 for the security fix round.
9. *The top executive got the author's ID from the log extract* (medium). `audit.topic_extract` returns it only to a caller who also holds `topic.read_author_identity` (§C.2).
10. *The author read the deciders' conflict declarations in the extract* (medium). The author's extract leaves `conflict.declared` out (§C.2).
11. See 1.
12. *The funnel's database functions committed without an audit entry* (medium). A constraint trigger deferred to commit, `tema.funnel_audit_written`, on `stage_transitions`, `conflict_declarations`, `escalation_resolutions` and human canonical `content_texts`, raises `TJ001` unless the same top-level transaction appended the matching entry (action, subject, actor, revision). `tests/funnel-fixtures.ts` and `tests/routing-db.test.ts` now append the entries the application appends. Registration, assessment and the worker's proposal entries are left to the security fix round (DL-F05).
13. *Blank comments passed* (low). CHECK `content_texts_words` requires a letter or an ASCII digit in a decision comment or a conflict note (`[[:alnum:]]` under `pg_c_utf8`, research 12, "Slice 1.4"), and `hasWords` (`src/modules/content/words.ts`) applies the same rule in the domain: a blank reject or rework comment is refused (`errors.field.required`), a blank optional escalation comment or conflict note is not stored. New-line, tab, no-break space, zero-width space, word joiner, byte-order mark, "..." and Arabic-Indic digits alone are refused; "No", "Нет", "Жоқ", "12", "ok." and "中" pass.
14. *A savepoint rollback discards the read event of the conflict step* (low). Documented, not refused: under DL-F05, beside the full rollback that discards it the same way; the domain uses no savepoints, and `tema_app` is trusted to commit what it reads.
15. *The log page showed raw codes* (low). The system actor reads "System", an unknown action, role or view reads "Other action", "Other role" or "Other view" (the code stays in a data attribute), an unknown stage "Other stage" on every funnel screen, and the chain's verification date is a `<time>` inside the sentence. The pseudo-locale end-to-end test covers the decision queue, the staff view, the log extract, the routing form and the author's result, in `en-XA` (no untranslated string) and `ar-XB` (right to left, no sideways scroll).

The reviewer's other notes: the top executive's `topic.read_log` and §B.4 no longer conflict (item 9); `routing_proposals.settings_version_id` is null and the re-score after a plain resubmission is a no-op, both already recorded in part A2 above (no settings version exists yet; the Tema-meter of slice 1.7 brings the reassessment).

**Done (2026-12-14).** Slice 1.4 closes AC7, AC8 and AC9, and AC11's human canonical path in part (title and summary only, while machine translation is off). Verified here on the final tree of the review fixes (commit `30091fa`): `pnpm db:reset` (6 chains, 305 entries verified), `pnpm lint`, `pnpm typecheck`, `pnpm i18n:lint`, `pnpm test` (104 files, 2868 passed, 3 skipped), `pnpm build`, and `pnpm e2e:prepare` then `pnpm e2e` (31 passed, 1 skipped: the co-brand test that skips itself as root), the 360 px and pseudo-locale specs included; the five review migrations against a witnessed checkpoint (`pnpm audit:verify --witness-dir`, VERIFIED). CI: all four jobs green in run 49365658378 (32 end-to-end tests passed, none skipped). Verified and dated in this section: the review fixes 1 to 15 (each database defect reproduced first, `tests/funnel-review-db.test.ts`), the extended pseudo-locale test, and the `[[:alnum:]]` rule under `pg_c_utf8` at its source (research 12, "Slice 1.4 — review fixes"). Not verified: the Russian and Kazakh strings (the holding's review), phones and browsers other than Chromium, escalation due times with an approved work calendar, and the preview in an author locale that differs from the card's language end to end (the domain test covers it; the demo author's card and locale are both Russian). Open for later slices: the English step for a plainly resubmitted version (slice 1.14), a keyword field in Office → Dictionaries (slice 1.5), scores in the decision form (slice 1.7); for the security fix round: the opaque author ID, the audit entries of registration, assessment, the worker's proposal and the rights register, and the savepoint read event (DL-F05).

**Size.** L.

### Slice 1.5 — Executive "Today" dashboard and registry (M)

**Goal.** The top executive sees the funnel, a decision queue and an overdue list. The protocol office has a registry with filters. Staff can mark "meeting held".

**Demo.** On a phone at 360 px, the top executive opens Today and sees:
- funnel counts by stage, with returned and rejected overlays;
- "Waiting for you": escalations;
- "Overdue": topics past their stage SLA, using working days and holidays, plus overdue rework and escalation response, plus topics with no update.

One tap opens a topic.

Until slice 1.7 no topic has a score, so every row carries the "Not AI-assessed" chip. The band chip and its filter appear with 1.7; the screen is built for them now.

**Modules and files.**
- `src/modules/analytics/{funnel.ts,queue.ts,overdue.ts,registry.ts}`
- SQL definer functions: `tema.dashboard_funnel(uuid)`, `tema.dashboard_queue()`, `tema.dashboard_overdue(uuid)`, scoped and level-checked. They return counts, IDs and codes; the interface renders the labels.
- `src/app/(app)/today/page.tsx`
- `src/app/(app)/office/registry/*`
- `src/modules/pipeline/meetings.ts`

**Migrations.** `…_meeting_marks.sql`, `…_dashboard_functions.sql`.

**Seed (this slice).** Enough fictional topics per stage, some overdue against the draft SLA values, for the funnel and the overdue list to show every state.

**Audit actions.** `topic.meeting_marked`. Read lane (§F.0.2): the Today screen and the registry are list views, one event per load (`dashboard` / `today`, `registry` / `list`).

**Catalog key areas.** `dashboard.*`, `registry.*`, `meeting.*`, `dashboard.stage.later`.

**Rules.** SLA durations come from the `sla` dictionary, and overlays from `deadlines.*`. All are existing draft values.

**Tests.** All run here; none is CI only.
- Unit: overdue classification with `WorkCalendar` (weekend, holiday, time-zone edge), and funnel aggregation.
- DB:
  - a top executive of company A sees only A's counts;
  - topics above the actor's level are excluded;
  - the numbers equal the seed fixture's expected counts;
  - one read event per load of the Today screen and of the registry, none per row.
- e2e: `e2e/today.spec.ts` at 360 px (layout, tap-through, accessibility with the existing axe setup if present; to check).

**ROADMAP criteria closed.** AC10.

**Risks and mitigations.**
- Slow queries as data grows → indexes on (`company_id`, `stage_id`, `state`), with `EXPLAIN` checked in a test on seed scale.

**Notes from slice 1.4, part B (2026-12-14).**
- *The decision queue* `/topics` (navigation "Decisions", read event `decision.queue_viewed`) lists what "Waiting for you" will show, for curators as well as the top executive. When "Today" exists, link the home card to it or fold the page into it; keep one read event per list load.
- *Business-line keywords* have no field in Office → Dictionaries: the dictionary store accepts `keywords` per locale (`keywordsInput`, `src/modules/config/fields.ts`) and audits them as `keywords_sha256`, but only the seed sets them. The protocol office needs the field before a pilot, with a hint on how keywords match (whole words; a final vowel may change with the case ending, as for names).

**Notes from slice 1.5, part A (2026-12-14).**
- *Checked (research 12, "Slice 1.5"):* no axe setup exists (no `axe-core` or `@axe-core/playwright` in `package.json` or the lockfile, no use under `e2e/`). Adding it is a new package and needs a `docs/DEPENDENCIES.md` rule-6 record and approval first (§F.0); part B runs `e2e/today.spec.ts` without axe unless that is approved. The index on (`company_id`, `stage_id`, `state`) already exists (`topics_company_idx`, migration `20261214170000`), so no index migration was needed; `tests/dashboard.test.ts` checks with `EXPLAIN` that the funnel's and the overdue list's scans of `tema.topics` can use it.
- *Module edge:* `analytics` depends on `audit` and `pipeline` too (§D.1 note of the same date).
- *Overdue rules* (`src/modules/analytics/overdue.ts`): `stage_sla` applies to an active topic, counted from the last transition that changed its stage or state, with the `sla` row of the nearest company on the way up, else the holding row. SLA rows have no approval step, so the screen always labels an SLA rule "Draft — to be approved". `escalation_response` uses the due time stored on the escalation (slice 1.4), else the raise time plus `deadlines.escalationResponse`. `rework` applies to a returned topic, from the return, with `deadlines.authorRework`. `no_update` applies to every open topic (active or returned), from its newest transition or meeting mark, with `deadlines.stuckWithoutUpdate`: `docs/PRODUCT.md` ties "stuck" to the later "in progress" stage, which Stage 1 does not reach. One topic can break several rules (an escalated topic can be past both its stage SLA and the escalation response); it is listed once with all of them. Without a stored work calendar a working-day rule is skipped and the list says so (`calendarMissing`), never a guess in calendar days.
- *The funnel* shows the stages Stage 1 reaches (new, scored, with curator, department review); later stages are listed with `inRelease = false` and render the catalog key `dashboard.stage.later` instead of a count. Conversion to the next stage skips stages a release does not reach and is null when nothing reached the stage.
- *The registry* reads the topics of the chosen company's subtree that the actor's memberships in that company reach (level, confidentiality), not a union across companies; one company per page load, as the Today screen. Its band filter is in the query schema already and matches nothing until slice 1.7 writes scores; `band` is null on every row.
- *Who sees Today:* `dashboard.read` is the top executive's and the protocol office's. "Waiting for you" is empty (null) for a reader who is not the top executive in that company. A dashboard function's `TL004` (no actor, out of scope) reaches the screen as `errors.forbidden`.
- *Not built in part A:* the protocol office's warning strips planned for the Today screen (audio retention not set, §A.2; the stuck outbox, slice 1.1 risks; failed sweeps and rescans, §E.2). They need their own read models; part B shows them only if they fit the slice without growing it, otherwise they move to slice 1.15.
- *Meeting marks:* a curator or the top executive marks "meeting held" on the topic revision they see (`markMeeting`, `src/modules/pipeline/meetings.ts`); the mark does not move the topic. The database requires its `topic.meeting_marked` entry in the same transaction (`TJ001`) and hides who made it from `tema_app` (the role only), the planned fix of DL-F05 applied to the new table from the start.

**Size.** M.

### Slice 1.6 — LLM boundary: gateway, hygiene, redaction, write-ahead ledger, replay; AI-chosen clarifying questions (M/L)

**Goal.** One gate for every model call, in which:
- only text segments enter;
- hygiene and redaction run in-country;
- a ledger row is committed before anything crosses the border;
- output is schema-validated;
- the call is recorded.

Replay drives demo and CI. Clarifying questions can be chosen by the model (field codes only, under the AI route); their text always comes from the catalog.

**What the demo output is.** There is no API key, so every cassette in Stage 1 is written by the team (`authored: true`). The interface says so: "Sample output — written by the team, not produced by a model". The label "Recorded output (demo)" is reserved for cassettes recorded from a real model, and none exists (§A.2).

**Demo.**
1. With settings v2 approved holding-wide and `ai.enabled` on in the demo deployment, the provider is `replay`.
2. A seeded submission shows its clarifying questions chosen from a team-written cassette, labelled "Sample output — written by the team, not produced by a model".
3. The auditor opens Office → Transfers and sees "No transfers abroad" and "No model has passed a live evaluation — the foreign path cannot be switched on".
4. A test-only fixture shows how a refused ledger row appears as a boundary alert.

**Modules and files.**
- `src/modules/llm/{port.ts,gateway.ts,route.ts,models.ts,ledger.ts,hygiene.ts,canonical-input.ts}`
- `src/modules/llm/redact/{index.ts,iin.ts,phone.ts,email.ts,iban.ts,person.ts}`
- `src/modules/llm/providers/{replay.ts,fake.ts,anthropic.ts}`
- `src/modules/llm/evals/{case-loader.ts,payloads.ts}`: the third mint (§D.2) and the payload-hash manifest builder
- `src/modules/llm/prompts/clarifying-selection.v1.md`
- `src/modules/intake/clarify-ai.ts`
- `src/cli/{evals-rekey.ts,evals-manifest-load.ts}` (`pnpm evals:rekey`, `pnpm evals:manifest:load`)
- `evals/payloads.manifest.json` (empty until the cases arrive in 1.7), `evals/cassettes/…` for the clarifying task
- `src/app/(app)/office/transfers/*`

**Migrations.** `…_llm.sql`: `llm_calls`, `transfer_ledger` (kinds `proposal` and `eval`), `transfer_outcomes`, `tema.eval_payload_hashes`, `tema.transfer_ledger_guard`, RLS (auditor and protocol office read, by scope), and the `tema_worker` policies of §E.1.

**Documents amended in this slice.** ADR 0004 (the ledger guard, eval rows, model pins) and `docs/DEPENDENCIES.md` §10: "model identifiers live in configuration" becomes "model IDs are pinned in `src/modules/llm/models.ts` and gated by evals; settings only switch tasks on and off". The amendment is written before the pins are added.

**Seed (this slice).** A fictional submission whose clarifying questions come from a team-written cassette; no ledger row (nothing is sent).

**New dependencies.** `@anthropic-ai/sdk`: the official SDK (ADR 0004 D1). It is imported only by `providers/anthropic.ts` and is not called in CI. Verified facts (research 11 §1):
- Licence: Apache-2.0, not MIT; the licence changed in 1.0.0.
- Version: pin 1.17.0, the newest eligible on 2026-12-12. 1.18.0 is eligible from 2026-12-14; 1.20.0, listed in `docs/DEPENDENCIES.md`, from 2026-12-17.
- Its dependency `standardwebhooks` pulls `fast-sha256` 1.3.0 under Unlicense, which fails the allowlist. Record a per-package exception in `licences.allow.json` with this slice.

**Gateway steps.**
1. Read `tema.live_consents` and `tema.ai_switches()` now and run `decideAiRoute`; if off, return with the reason. The snapshot on the submission is not read.
2. Hygiene: NFKC, strip zero-width, bidi-control and tag characters, flag `invisible_chars_removed`.
3. Rule injection screen: multilingual pattern list, which flags and never drops.
4. Redact.
5. Build the canonical input (§D.2) and its hash. If the route is `foreign`, write-ahead: commit the `transfer_ledger` row (kind `proposal`, or `eval` through `evalRun`) and `transfer.recorded` in their own transaction. The guard looks up the company, the effective settings, the holding-wide switches and the consents itself (§B.1). A guard refusal leads to `security.boundary_violation` plus a log alert, and the call is aborted.
6. Build the prompt from the prompt file. Segments go in as labelled data with the stable labels, `<segment id="S3" source="slide">…</segment>`, and confirmed card fields as `<field id="C.ask">…</field>`, with angle brackets escaped. The model has no tools.
7. Call the provider.
8. Validate with the strict Zod schema; extra keys are refused.
9. Restore placeholders locally where the task needs it.
10. In one transaction, insert `llm_calls` (with `run_ordinal`, the ordered references and `output_origin`) and `transfer_outcomes`, and write `llm.called` and `transfer.completed`. A redelivered job finds the stored call by its unique key and makes no second call.

**Audit actions.** `llm.called`, `transfer.recorded`, `transfer.completed`, `transfer.outcome_unknown` (reconcile job), `security.boundary_violation` (fields in §F.0.1). Read lane: Office → Transfers (`transfer_ledger` / `list`).

Redaction counts per category stay in `transfer_ledger.redaction_report`, because category names would hit blocked key segments. Audit bodies carry only `ledger_id` and `redacted_count`.

**Catalog key areas.** `ai.sample.label`, `ai.replay.label`, `ai.off.*`, `office.transfers.*`, `office.settings.ai.noLiveEval`, `security.alert.*`.

**Tests.**
- Unit:
  - redaction tables: IIN and BIN with checksum (algorithm still to verify against an official description; section M), +7 and 8 phone formats, e-mails, IBAN KZ, person names from a fictional list plus patronymic patterns;
  - hygiene;
  - prompt building escapes segments;
  - schema strictness;
  - replay: run *n* returns `outputs[n − 1]`; a cassette with fewer outputs than runs is a miss for the missing ordinals; a miss never invents output;
  - `canonical-input`: the same fictional submission seeded twice, with different IDs and timestamps, gives the same hash; a change of prompt version, prompt text, schema or model ID gives another;
  - `evals-rekey`: reports stale cassettes; `--write` re-keys team-written ones and refuses recorded ones;
  - `llm-payload-reproducible`: the payload of every seeded call is rebuilt from its references and versions, and its hash matches.
- Type and imports: `llm-gateway-types.test.ts` (raw string, `Buffer` and audio rejected); `llm-import-boundary.test.ts` (only the gateway imports providers; only `src/cli/evals-run.ts` imports `evalRun`); `text-segment-mint.test.ts`.
- DB, ledger guard refusals for kind `proposal` (`tests/ledger-guard.test.ts`):
  - no consent; withdrawn consent; another user's consent; a consent at an older text version;
  - AI-processing consent withdrawn while the cross-border consent stands;
  - level 2; a level that differs from the submission's;
  - **a stale approved settings version**: the row names an approved version that is no longer the effective one;
  - **a company-level version with the flag on**: forced into the table with the trigger disabled in the test, still refused, because the switches are read holding-wide only;
  - **a draft version**, named in the row or effective;
  - **the flag flipped off between enqueue and call**: the job is enqueued with the foreign path on, a new approved holding-wide version turns it off, and the handler's ledger insert is refused; no provider call is made (spy);
  - a version of another company;
  - the task switch off; for `translation`, machine translation off.
- DB, kind `eval`:
  - a payload hash that is not in `tema.eval_payload_hashes` is refused **by the database**, with the application check bypassed in the test;
  - a row with an author, a consent, a submission or a topic is refused;
  - refused while `ai.evals.liveEnabled` is off.
- Gateway: `evalRun` refuses non-`eval_case` segments, refuses when `TEMA_DEPLOYMENT=production`, and writes the ledger row before the provider is called (order asserted with a fake provider); `run` refuses `eval_case` segments.
- Live route: consent withdrawn after the submission was created → the gateway returns `off` with `consent_withdrawn` and makes no call, whatever the stored snapshot says.
- Crash after ledger: commit the ledger row, kill before the outcome, then the reconcile job writes `unknown`.
- Logging: the canary test.
- e2e: `e2e/ai-sample-labels.spec.ts`, which checks at 360 px that every AI-shaped element from a team-written cassette carries the sample label and none carries "Recorded output" or an unlabelled result.

All of these run here with the fake and replay providers. Nothing in this slice calls a real provider, here or in CI.

**ROADMAP criteria closed.** AC4 (questions on the AI path); groundwork for AC5.

**Risks and mitigations.**
- Redaction misses a name → the foreign path is off by default and stays C1-only; there is a lawyer question; the redaction report is reviewable.
- The SDK changes → it is isolated in one file, with replay in CI.
- Cassettes go stale on any prompt, schema or hygiene change → `pnpm evals:rekey` and the stability test; the cost is stated in §D.2 and §N.
- The Anthropic adapter cannot be exercised without a key → it is covered by type checks and a contract test against a local fake HTTP server only; it is unproven against the real service until a live run exists (§N).

**Notes from slice 1.2 (2026-12-14).** `decideAiRoute` exists in `src/modules/llm/route.ts`, exported from `src/modules/llm/index.ts` with `switchesFor(task, row)` and `consentsFrom(row)`, which turn a `tema.ai_switches()` row and a `tema.live_consents` row into its inputs (an unknown task switch reads off, an unknown consent state reads `none`). The gateway reads both rows in the call's own transaction and passes the deployment from `src/platform/deployment.ts` (staging included). `tests/ai-route.test.ts` covers the function; the gateway's own tests cover the reads.

**Notes from slice 1.3 (2026-12-14).** `tema.card_drafts_insert` refuses origin `ai` (`TS009`) and `tema.content_texts_guard` refuses engines `machine` and `sample` (`TX002`), because `tema.llm_calls` does not exist yet. Replace both functions in this slice's migration (`card_drafts.llm_call_id` and `content_texts.llm_call_id` then get their foreign keys), and drop CHECK `content_texts_originals_only` if 1.4 has not. The worker's policies and grants for those rows exist already (`card_drafts_worker_insert`, `content_texts_worker_insert`). `scoring.score` (`src/worker/jobs/scoring-score.ts`) records "Not AI-assessed" with `settings_off` through `assessManual`; the scoring path replaces its body, and its failure path ends the same way with `ai_unavailable`. `clarifying_questions_worker_insert` already lets the worker ask questions; the limit trigger counts them with the author's.

**Notes from slice 1.3, part A2 (2026-12-14).**
- **Questions today are chosen by rule** in the author's transaction (`src/modules/intake/clarify.ts`, `CLARIFY_RULES`, `chosen_by = 'rules'`), right after the rule draft. Model-chosen questions (`chosen_by = 'ai'`) come from a job, so the two can race for the same fields: decide which path asks when the route allows AI (for example, the rules ask nothing and the job falls back to `CLARIFY_RULES` on failure). `UNIQUE (submission_id, field)` and the limit trigger refuse a duplicate field or a question over the limit whichever path is second; the job must treat `TS010` and the unique violation as "already asked", not as a failure.
- **`mintSourceSegment`** still has no importer: `src/modules/intake/segments.ts` is where this slice adds the one that turns non-hidden segments into model input (comment in that file). Segments flagged `invisible_chars_removed` were cleaned before storing.
- **The AI route is stored on the submission** (`submissions.ai_route`, decided at creation with `decideAiRoute`); the gateway still reads the live switches and consent in the call's own transaction (note above), so a withdrawal after submission wins.

**Notes from slice 1.3, part B (2026-12-14).** §J.1 says the demo deployment runs with `ai.enabled = true` and the replay provider. The seed of slice 1.3 approves settings v2 with every AI switch off, because no provider exists yet; the version that turns AI on with `replay` is this slice's seed rows (or slice 1.7's), approved by two people like v2. Its topics and the e2e tests then expect the AI route, not `settings_off`; `e2e/submit-text.spec.ts` and `e2e/stage1-demo.spec.ts` check `not_ai_assessed` with reason `settings_off` today.

**Size.** M/L. Ends with `security-review`.

### Slice 1.7 — Tema-meter and evals on text segments (L)

**Goal.** An advisory score with:
- per-criterion anchored levels from the model, as the median of the configured number of runs;
- reasons that are rubric anchors from the catalog, next to verified quotes; no model prose;
- flags;
- a total, band and confidence computed in code and checked by the database;
- a paired score without flagged segments;
- a manual-only path, and a failure path that never leaves a topic waiting.

An `evals/` set of 34 fictional cases in KK, RU and EN (the minimum is 25), with a coverage table, runs in CI in replay mode.

**Demo.**
1. The curator opens a seeded topic and sees the Tema-meter panel, labelled "Draft scoring rules — to be approved" and "Sample output — written by the team, not produced by a model".
2. The panel shows:
   - criterion rows with levels and spread;
   - for each criterion the rubric anchor of its level, in the curator's language, with quote chips that jump to the typed paragraph or the card field (to slide 4 or the transcript once slices 1.9 and 1.11 land);
   - flags (injection suspected), with "Score without flagged content: 41 → 38";
   - confidence "low — needs manual review".
3. A manual-only topic shows "Not AI-assessed".
4. A topic whose scoring failed shows "Not AI-assessed — AI was unavailable" and sits in the routing queue like the others. The protocol office asks for a re-score.
5. An author withdraws AI consent before the scoring job runs: the topic shows "Not AI-assessed", and the transfers screen shows no call.
6. CI shows the `evals` job. Its report says `passed` for the code gates and `not measured` for every model gate.
7. Office → Settings shows "No model has passed a live evaluation — the foreign path cannot be switched on".

**Modules and files.**
- **Track A.**
  - `src/modules/scoring/{rubric.ts,schema.ts,quotes.ts,median.ts,total.ts,confidence.ts,track-record.ts,score.ts,rescore.ts,eval-gate.ts,index.ts}`
  - `src/modules/scoring/rubrics/v1.json`
  - `src/modules/llm/prompts/{criterion-scoring.v1.md,injection-screen.v1.md}`
  - `src/worker/jobs/{scoring-score.ts,scoring-score-dead.ts}`
  - `src/components/tema-meter/*`
  - `src/app/(app)/office/evals/*`: the report list and the acceptance action
- **Track B.**
  - `evals/` (§G.5), including `manifest.json` and `payloads.manifest.json`
  - `src/cli/evals-run.ts` (`pnpm evals:run`)
  - `tests/evals-coverage.test.ts`, `tests/evals-guard.test.ts`, `tests/evals-manifest.test.ts`
  - CI job `evals`

**Migrations.** `…_scores.sql`: `rubric_versions` with the v1 row; scores with the uniqueness key; the arithmetic trigger with `tema.score_total` and `tema.score_band`; `eval_runs` with `tema.eval_runs_guard`; the `reassess` transition; the worker policies. The setup step makes sure the built-in draft is stored as holding settings version 1, so `settings_version_id NOT NULL` always holds.

**Documents amended in this slice.** ADR 0011 and ADR 0004 (header table).

**Seed (this slice).** Fictional topics with a score in each band, one with flags and a paired score, one `not_ai_assessed` by the author's choice, one `ai_unavailable`. All from team-written cassettes.

**New dependencies.** None.

**Audit actions.** `score.created`, `score.failed`, `topic.assessed`, `topic.reassessed`, `score.rescore_requested`, `eval.report_accepted` (§F.0.1). Read lane: the Tema-meter panel (`topic` / `score`).

**Catalog key areas.** `scoring.*`, `scoring.criterion.<code>.name`, `scoring.criterion.<code>.level.<n>` (the anchors shown as reasons), `scoring.notAssessed.*`, `scoring.flag.*`, `scoring.missing.*`, `evals.*`.

**Tests — run here.** See §G. In addition:
- the arithmetic gives the same result in TypeScript and SQL (property-based, over random levels, weights and two registered scales);
- the database refuses a wrong total or band, and a score whose settings version is not the effective one;
- every guard that reads settings works against a stored v1 row (`settings-v1-guards`);
- `supersedes_id` is unique;
- **`scoring-never-blocks`: "a scoring failure never blocks the funnel".** Provider error on every retry, too few valid runs, a replay miss, and the dead-letter handler: each ends with the topic at `scored`, mode `not_ai_assessed`, reason `ai_unavailable`, and the audit entries, and the topic appears in the routing queue;
- **`job-redelivery`: "redelivery inserts no second score".** The handler runs twice on one payload: one score row, one paired row, one set of calls;
- runs that disagree give the lower median and the stored spread; one invalid run with `minValidRuns` equal to `runs` gives no score;
- quote verification for both reference kinds: a quote found in the card field `C.ask` verifies, the same quote attributed to `S1` does not; an unknown label is dropped;
- the manual-only path makes no gateway call (spy) and records `not_ai_assessed` with its reason;
- **withdrawal between submission and scoring:** the consent is withdrawn after confirmation and before the job runs → `not_ai_assessed` with `consent_withdrawn`, no provider call (spy), no ledger row;
- a manual re-score never moves the topic and does not override "without AI";
- `rubric-catalog-parity`, `rubric-registry`;
- `evals-coverage` (the table of §G.5), `evals-guard` (a changed prompt byte fails it until the report and manifest are regenerated), `evals-manifest` (payload hashes);
- the eval gate: no accepted report → `available.evalGate` false; a report with a `not_measured` gate cannot be accepted (database); a changed weight breaks the match;
- e2e `e2e/tema-meter.spec.ts` at 360 px (panel, anchor text in the reader's language, quote jump, flags, the sample label, the "AI was unavailable" topic in the queue).

**Tests — CI only.** None; the `evals` job runs the same replay as here.

**ROADMAP criteria closed.** AC5.

**Risks and mitigations.**
- Team-written cassettes cannot measure model quality → every model gate reports "not measured", never "passed". A live run, a committed report and an audited acceptance are required before any model is enabled (§G.5).
- Stage 1 ends with no live run → stated in the interface, in `docs/ru/OBZOR.md` and as a pilot blocker.
- Rubric anchors need owner input → draft rubric v1, labelled.
- Writing 34 cases and their cassettes by hand is slow → Track B is the whole second seat for this slice; the band grid comes first, so the panel has data early.

**Note from slice 1.2 (2026-12-14).** When this slice can open the foreign path, the cross-border consent is given in Cabinet → Privacy or on the re-acceptance screen; the join form never offers it, because `tema.consume_access_code` records personal data and AI only. Both screens show the optional, unticked tick only while `tema.ai_switches().foreign_enabled` is true, and `tema.consents_guard` refuses the row otherwise. No e2e has seen the tick yet, because the foreign path was off in every run: add a case with the path on when the gate can be met.

**Notes from the review of slice 1.3 (2026-12-14).**
- **Drop `TT023`.** `tema.topics_no_ai_assessment` (`20261214220000`) refuses assessment mode `ai` until real scoring exists; drop it in the migration that lets the worker record a score.
- **The reason of "Not AI-assessed" is derived live.** `scoring.score` (`assessmentReasonFor` and `liveReason` in `src/worker/jobs/scoring-score.ts`) reads the submission's stored AI route and the author's consent at that moment: `settings_off`, `author_choice` or `consent_withdrawn`. Keep this when the scoring path replaces the body; the withdrawal test above builds on it.
- **`tema.author_consent_live`** (`20261214210000`) checks the author's live personal-data consent without an actor, under the consent lock, and is granted to no role: only definer triggers call it. If the worker needs the same check directly, grant it through a definer function, not the consent tables.

**Notes from slice 1.4, part B (2026-12-14).** The decision forms send `assessmentMode` `not_ai_assessed` only, and `src/app/(app)/topics/actions.ts` (`assessmentSeen`) refuses any other mode with `errors.decision.assessment_changed`. With scores, the forms send the score ID, band and flags the drawer showed, and the action checks them against the topic's current score as `tema.decisions_guard` does.

**Size.** L.

### Slice 1.8 — Object storage, upload route, antivirus, downloads (L)

**Goal.**
- Files reach in-country storage encrypted, through a streaming upload route.
- They are scanned before anything else touches them, and can be downloaded only when clean.
- Signature updates trigger re-scans.
- The threat model starts.

**Demo.**
1. The author attaches the fictional deck and a fictional PDF. Progress shows, then "Checked — clean".
2. A test-only EICAR file shows "Blocked: failed the safety check".
3. The curator downloads the clean PDF. It arrives as an attachment, never inline.

**Modules and files.**
- **Track A.**
  - `src/platform/object-store/{port.ts,s3.ts,fs.ts}`. The port and a minimal `fs.ts` exist since 1.1a; this slice completes them. `S3ObjectStore` is created with the three client settings of `docs/DEPENDENCIES.md` §9 (`forcePathStyle: true`, `requestChecksumCalculation: "WHEN_REQUIRED"`, `responseChecksumValidation: "WHEN_REQUIRED"`), and its test asserts them (§D.2).
  - `src/platform/{keyring.ts,aead-stream.ts}`
  - `src/app/api/uploads/route.ts`: a Route Handler, because Server Actions default to a 1 MB body limit (verified in the installed 16.5.0; research 11 §1).
    - No `proxy.ts` may match this route. With a proxy, Next.js buffers request bodies and silently truncates them beyond `proxyClientMaxBodySize` (10 MB by default).
    - The route also compares the streamed byte count with the declared size.
  - `src/modules/intake/{attachments.ts,upload-token.ts,quotas.ts}`
  - `src/cli/keyring.ts`: `rotate-kek` and `destroy`
- **Track B.**
  - `src/platform/antivirus/{port.ts,clamd.ts,fake.ts}`
  - `src/worker/jobs/{intake-scan.ts,attachments-rescan.ts,storage-orphan-sweep.ts}`
  - `src/app/api/attachments/[id]/route.ts`
  - `ops/clamav/clamd.conf`: the committed limits (below)
  - compose service `clamav`: `clamav/clamav:1.5.5_base` pinned by digest, with `ops/clamav/clamd.conf` mounted read-only and a signature volume that freshclam updates. The tag that includes databases is re-pushed, so it is mutable (research 11 §4);
  - compose service for the object store: SeaweedFS 4.56 pinned by digest
  - CI job `media-integration`, path-filtered
  - `docs/security/THREAT_MODEL.md`
  - `docs/OPERATIONS.md`: KEK rotation, crypto-shred, quarantine, boundary alerts

**Draft settings this slice sets** (all "draft — to be approved", on the settings screen, and in §L item 30).

| Key | Rule |
|---|---|
| `intake.maxFileBytes` | Proposed from the upload bench. The schema refuses a value above the ADR 0005 cap (100 MB, a constant) or above the antivirus stream limit read from `ops/clamav/clamd.conf`. `tests/upload-limits.test.ts` parses the committed file and asserts both orderings |
| `intake.uploadTokenMinutes` | Lifetime of an upload token. Proposed from the bench: long enough for the largest allowed file on a slow mobile link |
| `storage.orphanGraceHours` | Age below which the orphan sweep leaves an object alone. Null: the sweep deletes nothing and warns. The schema requires it to exceed the token lifetime |
| `attachments.rescanWindowDays` | Null: every clean, undeleted file is re-scanned after a signature update. A number narrows the re-scan to files uploaded within that many days |
| `intake.maxFilesPerSubmission`, `limits.*` | Proposed from the bench |

**Antivirus limits** (`ops/clamav/clamd.conf`; §D.2).
- The stream, file-size and scan-size limits are set at or above the ADR cap, so a file the upload route accepted is always scanned in full; the archive limits are set explicitly.
- Alert-on-exceed is on. A file that exceeds a limit is reported, and the client maps that reply to `error`; it is never `clean`.
- Option names and reply strings for the packaged version are verified against the vendor documentation in this slice, before the file is committed, and recorded in `docs/research/12-stage-1-spikes.md` (§M).

**Upload route rules.**
- The request `Origin` must equal `APP_ORIGIN`. A mismatch is refused and logged as a security event, with no content.
- It requires a short-lived HMAC upload token bound to submission, user, kind and expiry (`UPLOAD_TOKEN_SECRET`; lifetime `intake.uploadTokenMinutes`).
- It streams to `EnvelopeCipher` and then `ObjectStore`, computing SHA-256 and size on the way.
- Size and quota limits are checked while streaming (`intake.maxFileBytes`, `limits.*`, draft). The per-author rate limit reuses `tema.consume_rate_limit`.
- On completion, one transaction does all of: insert `attachments`, write `attachment.uploaded`, insert the `intake.scan` outbox row.
- Filenames are never logged.

**Download route rules.**
- `scan_status = 'clean'` is required.
- Headers: `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
- A read event is written to the read lane (`attachment` / `download`; §F.0.2) before the first byte is sent.

**Migrations.** `…_attachments.sql`: attachments and keyring, with forward-only guards, RLS, grants and the worker policies.

**Documents amended in this slice.** ADR 0005 (object keys and encryption, re-scan state and window, clamd limits), ADR 0002, ADR 0008, and the rule-6 records in `docs/DEPENDENCIES.md` for the two SDK packages and the two container images, written before they are added.

**Seed (this slice).** A fictional deck and a fictional PDF attached to seeded submissions, generated by the fixture script and stored through the upload service; one attachment in each scan state.

**New dependencies** (research 11 §1, §4):
- `@aws-sdk/client-s3` and `@aws-sdk/lib-storage` 3.1185.0: Apache-2.0 and eligible. They are the S3-compatible production adapter, with streaming multipart upload; lib-storage adds MIT and BSD browser polyfills.
- The ClamAV (GPL-2.0) and SeaweedFS (Apache-2.0) containers are separate services, not linked into our code. ClamAV is recorded as a container-level exception.

**Audit actions.**
- `attachment.uploaded`, `attachment.scanned`, `attachment.infected`, `attachment.scan_failed`
- `attachment.rescanned`, `attachment.rescan_failed`, `attachment.quarantined`
- `storage.orphan_deleted`
- `security.request_refused`
- read lane: the download (§F.0.2)

**Catalog key areas.** `upload.*`, `attachment.status.*`, `attachment.label`, `download.*`, `security.*`.

**Tests — run here** (with `FsObjectStore` and `FakeScanner`; no Docker).
- Unit: token signing and expiry, quota arithmetic, AEAD tamper tests, `destroy` makes data unreadable.
- Unit, `ClamdScanner` against a scripted socket: `stream: OK` → `clean`; a signature match → `infected`; a limit-exceeded reply, a closed connection, a timeout and an unknown reply → `error`.
- `upload-limits`: the settings ceiling against the ADR cap and the committed `clamd.conf`.
- DB: forward-only statuses; download allowed only when clean (`error` and `infected` both block); RLS; worker policies.
- Route tests:
  - wrong Origin, expired token, oversize and over-quota are all refused;
  - the same file twice creates two attachments with the same plaintext hash;
  - filenames are absent from logs (canary).
- Jobs: re-scan after a signature-database version change marks `infected_after_release` and blocks download; with `rescanWindowDays` null every clean file is re-scanned, with a number only the recent ones; the orphan sweep deletes nothing while the grace setting is null, and with a value deletes only older objects that have no row; the scan failure path (§E.2).
- With a local clamd from the setup step (`requires('clamd')`): EICAR is found; **an archive whose unpacked size exceeds a limit** and **an archive nested deeper than the recursion limit**, both generated by the test, come back as `error`, never `clean`.
- e2e: `e2e/upload.spec.ts` at 360 px.

**Tests — CI only** (job `media-integration`; Docker).
- The same EICAR, over-limit-archive and nested-archive tests against the pinned ClamAV container with the committed `clamd.conf`. This is the run that counts: the local package may be another version.
- `s3-object-store`: put, get, head, list and delete against the pinned S3-compatible container, with the three client settings asserted.
- freshclam's download is the one network dependency of this job; when the mirror cannot be reached the job fails loudly rather than scanning with an empty database (§N).

**ROADMAP criteria closed.** AC1 (file upload); AC3 (antivirus).

**Risks and mitigations.**
- No in-country S3 yet, and no cloud provider chosen (§L item 31) → `FsObjectStore` in development and demo; production refuses to start without the attestation.
- The ClamAV image is large → path-filtered job plus nightly.
- clamd option names or reply strings differ in the packaged version → they are verified before the file is committed; the mapping treats anything unrecognised as `error`, so a wrong name fails closed.

**Notes from slice 1.1a (2026-12-14; research 12).**
- `FsObjectStore` now refuses a root, a bucket directory, an object or an opened file that does not belong to the worker's effective user or has group or other permission bits, and sets a root it owns to 0700. Keep this check when the adapter is completed.
- The window between the `lstat` walk and the `O_NOFOLLOW` open stays; only the store's owner could use it. A crash between write and rename leaves a `.tmp-*` file that the orphan sweep must remove.

**Size.** L. Ends with `security-review`.

### Slice 1.9 — Python sandbox; PDF, DOCX and PPTX extraction (L)

**Goal.** Clean documents are parsed in a network-less, non-root, resource-limited sandbox into segments with honest provenance:
- PDF: page N;
- PPTX: slide N;
- DOCX: "page N as rendered" plus the heading path.

**Demo.** The deck uploaded in 1.8 shows "Slides 1–8 read". The card review lists source chips "Slide 4". Opening a chip shows the extracted text.

**Modules and files.**
- **Track A, contract and runner.**
  - `src/modules/documents/{port.ts,results.ts}`: the domain view. The contract, the port and the runners are platform files since 1.1 and 1.1a (`src/platform/sandbox/{contract.ts,port.ts,process.ts,spool.ts,fake.ts}`); this slice completes them and adds `src/platform/sandbox/compose.ts` (the spool client for the container).
  - `contracts/sandbox/*.schema.json` and `pnpm contracts:check`
  - `models.lock.json`, `src/cli/models-fetch.ts`, the compose service `models` (§E.3)
  - `src/worker/jobs/intake-parse.ts`
  - The spike handler and schema of 1.1a are deleted here.
- **Track B, Python.**
  - `sandbox/pyproject.toml`, `sandbox/uv.lock`, `sandbox/Dockerfile`
  - `sandbox/tema_sandbox/{main.py,contract.py,hygiene.py,tasks/detect.py,tasks/pdf.py,tasks/office.py}`
  - `sandbox/tests/*` (pytest)
  - CI job `sandbox`: build the image, pytest inside the container, the network-denial test, the spool cross-user test (§E.3), contract drift, the Python licence check, the advisory scan and the SBOM (below)
  - `src/cli/deps-audit-python.ts`, wired into `pnpm deps:audit`
  - `pnpm parse:bench`, with results in `docs/research/12-stage-1-spikes.md`

**Pipeline in the sandbox.**
1. Detect the type by content.
2. Pre-flight risk report: macros, archive bombs (ratio and size caps), external links, encryption.
3. Office files: LibreOffice headless to PDF plus page images.
4. PDF text and layout:
   - the `lite` path is the default: pypdfium2 text per page, python-docx headings and python-pptx slide text;
   - Docling only if the research track adopts layout and tables. Without torch, Docling runs only its `NativePdfPipeline`, which gives page text with no layout, headings or tables. Layout needs CPU torch, a 210 MB wheel download (verified 2026-12-12; research 11 §5).
5. Hygiene: invisible characters, plus metadata separated from content.

**Migrations.** `…_extractions.sql`: `document_extractions`, with the locator kinds enabled.

**New dependencies (Python, sandbox only).**

| Package | Why | Licence |
|---|---|---|
| docling-slim 2.156.0, only if the research track adopts it (plus CPU torch) | layout and tables | MIT; eligible |
| pypdfium2 5.15.2 | PDF text and rendering; PyMuPDF is excluded by ADR 0005 | BSD-3-Clause and Apache-2.0 plus bundled PDFium licences: exception |
| python-docx 1.2.0 | DOCX heading path | MIT; no release in 12 months |
| python-pptx 1.0.2 | slide text | MIT; no release in 12 months; pulls Pillow (MIT-CMU: exception), XlsxWriter and lxml |
| pydantic 2.14.4 | contract validation | MIT; pulls typing_extensions (PSF-2.0: exception) |
| filetype 1.2.0, backed by our own magic-byte checks | content-type detection | MIT; stale since 2022 |
| LibreOffice 26.8.3.1 (Debian trixie-security) | DOCX and PPTX rendering | MPL-2.0: container-level exception; floor 26.8.3 |

Versions and licences: research 11 §5 and §9. They are the plan's reading on 2026-12-12; the rule-6 record of each package, the image and the system packages is written in `docs/DEPENDENCIES.md` before it is added (§F.0), and is what the slice pins.
- The `sandbox` CI job adds a Python licence check against `licences.allow.json`, because `pnpm licences:check` covers npm only.
- `sandbox/uv.lock` is resolved with uv's `--exclude-newer` set at least 7 days back.
- Exceptions to record: pypdfium2, Pillow, typing_extensions, numpy and tqdm, plus av if it is kept.

**Supply-chain rules 8 and 10 for the sandbox** (`docs/DEPENDENCIES.md`, amended in this slice).
- **Advisories, Python lockfile.** `pnpm deps:audit` gains a second part, `src/cli/deps-audit-python.ts`. It reads every package and version from `sandbox/uv.lock` and asks the OSV service about each (the query form `docs/DEPENDENCIES.md` already records; the `PyPI` ecosystem name and the batch form are to verify). Only public package names and versions leave the machine. A critical or high finding fails the job, as for npm. It runs here and in `check`.
- **Advisories, sandbox image.** The `sandbox` job scans the built image, system packages included, with the scanner `docs/DEPENDENCIES.md` adopted (OSV-Scanner). How to install a pinned, checksum-verified binary without a third-party action, and whether it covers Debian packages inside an image, are to verify in this slice; if it does not, the system-package list of the image is exported and checked against the distribution's security tracker instead (also to verify).
- **Bill of materials.** The same job writes a software bill of materials for the sandbox image and for `sandbox/uv.lock`, and prints its SHA-256. The tool and format are chosen in this slice under rule 6 (to verify). Storing it "with the release image" starts when release images exist; until then it is produced on every run so the step is proven.
- The scheduled run repeats all three nightly on the default branch.

**Seed (this slice).** The seeded deck and PDF of 1.8 are parsed, so seeded cards have "Slide 4" and "Page 2" sources.

**Audit actions.** `attachment.parsed`, `attachment.parse_failed`. Read lane: the segment viewer (`attachment` / `segments`).

**Catalog key areas.** `documents.*`, `source.locator.*` (Page {n}, Slide {n}, Page {n} as rendered, Sheet {sheet} {range}).

**Tests — run here** (`ProcessSandboxRunner`; fixtures generated by the suite).
- Sandbox: a Python socket attempt fails under `unshare -n`.
- Refusals: zip bomb; a DOCX carrying macros is flagged; an encrypted PDF is flagged.
- Limits: timeout kill; output cap refusal.
- Locators: correct on generated fictional fixtures. Fixtures are made by `scripts/fixtures/make-docs.py` in the sandbox environment and committed with a README stating they are fictional.
- Office conversion on those fixtures with the local office suite, with the logged floor warning (§E.3). The local runner is never given a file from outside the repository.
- The parse failure path (§E.2); worker policies; job redelivery.
- Contract drift check; `deps-audit-python` against a fixture lockfile with a known-bad pin.
- e2e: `e2e/deck-sources.spec.ts` at 360 px, with `FakeSandboxRunner`.

**Tests — CI only** (job `sandbox`; Docker).
- The image builds from the pinned base; pytest runs inside it; the office-suite floor check passes in the image.
- `network_mode: none`: a socket attempt fails inside the container.
- The spool cross-user write and read test (§E.3).
- A macro document does not run its macro under the per-job profile.
- The image advisory scan and the bill of materials.

**ROADMAP criteria closed.** AC3 (extraction with page and slide references; sandboxed parsing).

**Risks and mitigations.**
- Docling needs torch for layout (verified) → the `lite` path is the default, recorded in an ADR 0005 amendment.
- LibreOffice CVEs → the floor is enforced in the sandbox image and in production; the local suite below the floor touches generated fixtures only.
- CI time → path filter plus nightly.
- Spool permissions between two users are easy to get wrong → stated in compose terms and tested in both runners (§E.3).

**Notes from slice 1.1a (2026-12-14; research 12, "Slice 1.1a" and "Review fixes of slice 1.1a").** Each was found in 1.1a or its review and is left for this slice.
- **The package cannot load under the process runner as built.** It copies only `main.py` and runs `python3 -I -S`; under `-I` a script cannot import a module next to it, and `-S` drops site-packages. Bind or copy the whole `sandbox/tema_sandbox/` into the job root and start through a fixed bootstrap that sets `sys.path` itself (`/code` and the venv's site-packages), keeping `-I`. If the runner spawns `uv run` (§D.2), uv and the venv must be inside the job root.
- **The job root is minimal:** `/usr`, the library directories, `/etc/ld.so.cache` and a small `/dev`. LibreOffice, fontconfig and Tesseract need their configuration and data bound read-only, or come from the image.
- **chroot is not the boundary for uploaded files.** It holds for the process runner only because the child has no capability, no descriptor outside its root and its own mount namespace (`chroot(2)` says it is not a security mechanism). The sandbox container is the boundary.
- **No seccomp filter.** Nested user namespaces are blocked by the chroot rule (`unshare(2)`: `EPERM`); `AF_VSOCK` sockets can still be created; `bpf`, `keyctl`, `userfaultfd` and `perf_event_open` are not filtered. To verify: the container's seccomp profile denies `CLONE_NEWUSER` and `AF_VSOCK`, with a probe test in the `sandbox` job.
- **The worker owns the spool root** (mode 2750, job directories 2770), not uid 10001 (§E.3); `sandbox-smoke` tries to write in the root and must fail.
- **A per-job temporary directory and a memory cap.** The container's `tmpfs: /tmp` outlives jobs while the agent loop runs; give each job its own, and a cgroup memory limit that covers tmpfs (`RLIMIT_AS` is per process; nothing bounds the file count of a job directory).
- **Reading `artifacts/`** needs `O_NOFOLLOW` at every level; the runner checks the job directory's identity and opens `result.json` without following a link, which covers the last component only.
- **Delete the spike:** the two `spike-skeleton.ts` files, the test, the `spike:skeleton` script, the `pipelineJobs` mentions, and the test's name in the CI root step and its `--exclude`. There is no here-only entry for it.

**Notes from slice 1.3 (2026-12-14).** `tema.content_segments_insert` refuses source kind `document` (`TS008`) until the source tables exist. Replace it in this slice's migration so that a document segment names an attachment of the same submission (slice 1.8) and its extraction; `tema.is_locator` already accepts `pdf_page` (with `ocr`), `slide`, `docx_page_rendered`, `sheet_range` and `image`.

**Notes from slice 1.3, part A2 (2026-12-14).** The segment viewer (`getTopicSources`, `src/modules/intake/segment-viewer.ts`) returns the typed and answer segments of a submission under one read event, `topic.sources_viewed` with subject type `submission` and the submission ID. `READ_VIEWS` (`src/modules/audit/read-views.ts`) maps the label to that one subject type; the document sources of this slice need the `attachment` subject type (one event per opened attachment, §F.0.2) as a second entry, and the audit screen needs `audit.subjects.attachment`.

**Notes from the research track (2026-12-14; research 13 §4).** Keep the Docling lite path as the default: about 20 ms per page in 240 MiB, lines only (0 of 9 headings, 0 of 3 tables on the fixture). CPU torch found 9 of 9 headings and 3 of 3 tables (60 of 60 cells exact) for about 900 MB of packages, 669 MB of models, 1.8 GiB of memory and 1.1 s per page warm. Adopt it only if a requirement needs tables as tables; then run it as a separate sandbox task with its own image and memory limit, kept warm, with the three model commits pinned. Not measured: scanned pages through Docling, OCR inside Docling, complex real layouts.

**Size.** L. Ends with `security-review`.

### Slice 1.10 — XLSX, images and OCR, hidden content, retention sweep (M)

**Goal.** Finish the document types:
- XLSX: formulas and cached values, with sheet and cell-range references; hidden sheets, rows and columns flagged.
- Images: EXIF stripped, then OCR with a provisional engine.
- **Scanned PDF pages:** a page with too little text is rasterised and recognised, page by page (ADR 0005, "per-page OCR fallback").
- Hidden content (white or microscopic text, hidden DOCX text, hidden sheets, metadata instructions) is shown to the human, withheld from the scorer, and raises a topic flag.
- The retention sweep framework.

**Demo.**
1. A fictional XLSX shows "Sheet Budget B2:F14".
2. Its hidden sheet appears in the staff view under "Hidden content — not used for scoring".
3. A photographed page shows OCR text labelled "Text recognised by a provisional OCR engine".
4. A fictional scanned PDF: page 1 has a text layer, page 2 is a scan, page 3 is blank. The sources show "Page 1", "Page 2 — text recognised by a provisional OCR engine" and "No text recognised on page 3".

**Modules and files.**
- `sandbox/tema_sandbox/tasks/{xlsx.py,image.py,ocr.py,hidden.py}`
- `src/worker/jobs/retention-sweep.ts`
- `src/modules/intake/retention.ts`

**Per-page OCR fallback for PDFs.**
- After text extraction, the sandbox counts the non-whitespace characters of each page. A page below `documents.ocrMinCharsPerPage` (draft — to be approved; `1` means "no text at all") is rendered to an image and recognised by the provisional engine.
- The fallback is the model task `ocr`. It runs only when `decideAiRoute(task 'ocr')` allows it; under "without AI" the page is left for a person to read.
- Segments from a recognised page carry the locator `pdf_page` with `ocr: true`, the flag `ocr`, and the engine and version on the extraction row. The interface shows "Page {n}" with the provisional OCR label.
- A page that still has no text gives **no segment** and one entry in the extraction's page report; the interface shows "No text recognised on page {n}", so a silent gap cannot look like an empty page.
- `attachment.parsed` carries `ocr_page_count`.
- The draft threshold is proposed from the research track's fixture bench and stays labelled draft; a text layer with a few stray characters over a scan is the known weak case (§N).

**Migrations.** `tema.is_locator` accepts `ocr` on `pdf_page` (already in the 1.3 definition). None beyond flags (`content_segments.flags` values already allowed). If needed, `…_retention_marks.sql` adds `submissions.purge_after`.

**Seed (this slice).** A fictional XLSX with a hidden sheet and a fictional three-page scanned PDF, both generated by the fixture script.

**New dependencies.**

| Dependency | Why | Licence |
|---|---|---|
| openpyxl 3.1.5 | XLSX extraction. Formulas (`data_only=False`) and cached values (`data_only=True`) need two loads; load with `keep_links=False` | MIT; no release in 12 months. python-calamine 0.10.0 (MIT) is the fallback for values only |
| Pillow 13.0.0 | image normalisation and EXIF strip | MIT-CMU: exception |
| Tesseract 5.5.0 with kaz, rus and eng data (Debian trixie system package; 5.3.4 on the local Ubuntu) | OCR | Apache-2.0; the `kaz` data is Apache-2.0 |

Versions and licences: research 11 §5 and §6.

**Audit actions.** `attachment.parsed`, `content.hidden_flagged`, `retention.object_deleted` (counts only).

**Catalog key areas.** `documents.hidden.*`, `documents.ocr.provisional`, `office.retention.*`.

**Tests — run here** (generated fixtures; `requires('tesseract')` for the OCR ones, which the setup step installs).
- Hidden content: a hidden-sheet fixture is flagged, and `hidden` segments never reach `TextSegment` (gateway input).
- EXIF is stripped.
- **Scanned PDF fixture** (`scripts/fixtures/make-docs.py` renders fictional text to an image-only page): the text-layer page gives `pdf_page` segments without `ocr`; the scanned page gives segments with `ocr: true` and the flag; the blank page gives no segment and a "no text" entry; with the `ocr` task off, the scanned page gives no segment and the same entry; a threshold change moves a sparse page from one path to the other.
- OCR character error rate on rendered Kazakh letters (Ә Ғ Қ Ң Ө Ұ Ү Һ І): a bench, not a gate.
- Retention sweep:
  - with null settings it deletes nothing and raises the warning;
  - with a test setting it deletes eligible objects and writes counts;
  - crypto-shred for audio keys (with 1.11 fixtures);
  - one retention path for clarification answers: deleting the segment removes the answer, and its translations in `content_texts` go with it (§B.1).
- e2e: `e2e/xlsx-hidden.spec.ts` at 360 px; the scanned-PDF sources with both labels.

**Tests — CI only** (job `sandbox`). The same OCR and scanned-PDF tests inside the image, with its Tesseract version and language data. The local package is another version (5.3.4 against 5.5.0 in the image), so the image run is the one that counts.

**ROADMAP criteria closed.** AC3 (sheet references, completed).

**Risks and mitigations.**
- Tesseract Kazakh quality → provisional label; engine and version on every chunk; bake-off later (ADR 0005 D4).
- OCR quality on real scans is unknown: the fixtures are rendered text, not photographs of paper → the label says provisional, and the bake-off needs sample documents (§N).

**Notes from the research track (2026-12-14; research 13 §5).**
- **`documents.ocrMinCharsPerPage` = 50 (draft — to be approved).** Proposed against the plan default of 1, with its reasoning in research 13 §5.4; the owner approves it with the other technical limits (§L item 30). The OCR bake-off on sample documents replaces the draft.
- **Two conditions to consider with it** (not measured): when a page with a text layer is recognised, keep the text layer and add the recognised text only if it is longer; count a page mostly covered by one image as a scan whatever its text layer holds.
- **Figures on rendered fixtures:** Tesseract 5.3.4 `kaz+rus+eng`, one thread, 300 dpi: 0.7–1.3 s per full page with `tessdata_fast`, 1.3–3.4 s with `tessdata_best`, character error rate at most 0.6%. `tessdata_best` keeps more Kazakh letters (171 of 173 against 167–171); consider it for `kaz` at least, pinned by checksum. Keep 300 dpi until real scans say otherwise. Tesseract 5.5 of the trixie image was not run (CI only).

**Size.** M.

### Slice 1.11 — Voice recording and provisional STT (L)

**Goal.**
- The author records audio in the browser, up to `intake.maxAudioSeconds` (draft).
- Audio is stored in the separate `audio` bucket under its own key.
- It is transcribed in the sandbox by the provisional engine.
- Low-confidence segments are highlighted.
- "Without AI" disables voice, with an explanation.

**Demo.** The presenter records a short note **live, in their own voice**, in the demo deployment with the real provisional engine. The transcript appears with "Provisional transcription engine" and "Kazakh and mixed speech: quality not measured", with timestamps and low-confidence segments highlighted. No recorded audio of any person is stored in the repository or the seed; the demo script tells the presenter what to do if the transcript is poor: correct the card by hand, which is the product's own answer (ADR 0003 D5).

**Modules and files.**
- **Track A, browser and storage.**
  - `src/components/recorder/*`: MediaRecorder with MIME negotiation, because support differs by browser; a level meter; a time limit.
    - Safari 18.4 and later record WebM/Opus as well as MP4; Chrome 126 and later record MP4 as well as WebM (research 11 §10). Firefox is still to verify.
    - Try `audio/webm;codecs=opus`, then `audio/mp4`, through `isTypeSupported`.
    - The server identifies the container from content, never from the client's MIME type.
  - `src/app/(app)/submit/voice/*`
  - upload through the 1.8 route with kind `audio`
- **Track B, STT.**
  - `src/modules/stt/{port.ts,sandbox-engine.ts,fake.ts,fixed.ts}`: `FakeSttEngine` (hash-keyed, unit tests only) and `FixedSttEngine` (one fixed transcript whatever the bytes; e2e) (§D.2)
  - `evals/speech/manifest.json`: the public clips used by the bench and the nightly smoke, by URL, revision and SHA-256. No audio file is committed.
  - `sandbox/tema_sandbox/tasks/stt.py`: ffmpeg transcode, then faster-whisper
  - `src/worker/jobs/intake-transcribe.ts`
  - `pnpm stt:bench` (faster-whisper and whisper.cpp), results in `docs/research/12-stage-1-spikes.md`

**Migrations.** `…_transcripts.sql`.

**New dependencies.**

| Dependency | Why | Licence |
|---|---|---|
| faster-whisper 1.2.1 and ctranslate2 4.9.2 (sandbox) | provisional STT | MIT. faster-whisper has had no release in 12 months. It pulls PyAV, whose wheel bundles FFmpeg with the GPL libx264 and libx265 in-process: fails the allowlist as-is, so the lawyers decide (section L, item 19). It also pulls tqdm (MPL-2.0: exception) |
| whisper.cpp (sandbox, separate binary), benched as the alternative | provisional STT without PyAV | MIT |
| Whisper model weights, through `models.lock.json` | provisional STT | turbo: MIT, about 1.6 GB. large-v3: Apache-2.0, about 3.1 GB. The vendor's organization publishes CTranslate2 conversions for small, medium and large-v3, not for turbo |
| ffmpeg 7.1.6 (Debian trixie package in the sandbox image) | transcode, as a subprocess | GPL-3.0-or-later build (`--enable-gpl --enable-version3`): container-level exception |

Versions and licences: research 11 §7.

**Speech used for testing** (decided by the research track; §L item 26).
- **Pull-request CI and e2e** test the pipeline, not transcription. The browser gets a generated tone through Chromium's fake device; the recorder re-encodes it, so the bytes differ from run to run; `FixedSttEngine` returns its fixed fictional transcript whatever arrives. Nothing here claims to recognise speech.
- **The bench and the nightly smoke** run the real engine on real speech: the public read-speech clips of `evals/speech/manifest.json`, fetched at run time, verified by checksum, used in memory and never committed, cached in an image or seeded. The licence, the attribution text and the exact revisions are re-checked at the source before first use and recorded under rule 6 (to verify). If that check fails, the fallback is speech synthesised offline from a fictional text (engine and voices to verify), and then a team member's own reading kept outside the repository.
- **What stays unmeasured.** Read speech from a public set is not a voice note. Quality on real Kazakh and on mixed Kazakh-Russian speech is not measured in Stage 1 and the interface says so. Measuring it needs cleared real audio (ROADMAP Stage −1; ADR 0003 amendment in this slice; §N).

**Seed (this slice).** No audio. Seeded "voice" submissions carry a fictional transcript inserted by the seed with engine `fixed` and `provisional = true`, and their audio attachment is a generated tone. The interface labels them like any provisional transcript.

**Audit actions.** `attachment.uploaded` (kind audio), `audio.transcribed`, `audio.transcription_failed`, `retention.object_deleted` (audio).

**Catalog key areas.** `recorder.*`, `intake.transcript.*` (including `intake.transcript.unmeasured`), `intake.voice.disabledWithoutAi`.

**Rules.**
- STT runs only when `decideAiRoute(task 'stt')` is `self_hosted`, recomputed from live consent when the job runs. A recording made before the person turned AI off is kept under the audio rules and is not transcribed.
- A voice-only submission cannot be confirmed without text. When there is no transcript (AI off, or transcription failed), the form requires typed text and says why (§E.2).
- Audio is never part of gateway input: the type test, plus no import path from `stt` to `llm`.
- `attachments.delete_after` is set when the card is confirmed, from `retention.audioDays`. While that is null, audio is kept and the warning shows (a pilot blocker).
- No speaker identification, voiceprints or emotion detection (ADR 0003 D7).

**Tests — run here.**
- Pipeline with generated tones (ffmpeg `lavfi`): `FakeSttEngine` in unit tests, where the test controls the bytes; `FixedSttEngine` wherever a browser or a re-encode is involved.
- The transcription failure path: typed text is then required, and the submission is not failed (§E.2).
- With AI consent withdrawn between upload and the job: no transcription, the audio kept, the form asks for text.
- Recorder unit tests (MIME fallback, time limit).
- The audio key is separate from the originals key.
- Crypto-shred.
- `pnpm stt:bench` with the real engine through `ProcessSandboxRunner`, on the manifest clips (`requires('models')`, network needed); results go to `docs/research/12-stage-1-spikes.md`. A bench, not a gate.

**Tests — CI only.**
- Job `sandbox`: ffmpeg transcode and the STT task start inside the image with the small model (a tone in, an empty or near-empty transcript out, no crash).
- **Nightly smoke** (scheduled; default branch only): the real engine on the manifest clips inside the sandbox image. It asserts that a transcript in the expected script comes back and records the word error rate as a number, not as a pass mark. It depends on the model host and the clip host being reachable; a download failure fails the job loudly (§N).

**e2e.**
- `e2e/voice.spec.ts` at 360 px with Chromium's fake media stream and `STT_ADAPTER=fixed`. Launch flags, verified in the Chromium source (research 11 §10):
  - `--use-fake-device-for-media-stream`;
  - `--use-file-for-fake-audio-capture=<wav>%noloop`;
  - `--auto-accept-camera-and-microphone-capture` (the source prefers it to `--use-fake-ui-for-media-stream`).

**ROADMAP criteria closed.** AC1 (in-browser audio); AC2.

**Risks and mitigations.**
- CPU real-time factor too slow → the research track chooses a smaller model or int8; queue concurrency 1; the author can type meanwhile.
- Mixed-language quality is unmeasured → both labels; the author confirms the card (ADR 0003 D5); the live demo may show a poor transcript, and the script says so in advance.
- The public clips' licence or availability changes → pinned revisions and checksums; the fallbacks above; the bench is not a gate.

**Notes from slice 1.1a (2026-12-14; research 12).**
- The `SttEngine` port takes a spool file reference (name, size, hash) and no bytes. The sandbox engine needs the bytes in its job's spool, so the port must say who puts them there (the caller, as the task's input files, or the engine) before that engine is written.
- A generated tone does not need ffmpeg: the skeleton builds its 2 s, 16 kHz mono WAV in Node (checked with Python's `wave` and `ffprobe`). The `lavfi` tones above remain an option where ffmpeg is present anyway.

**Notes from slice 1.3 (2026-12-14).** `tema.content_segments_insert` refuses source kind `transcript` (`TS008`) until `tema.transcripts` exists. Replace it in this slice's migration so that a transcript segment names a transcript of the same submission; `tema.is_locator` already accepts `audio` (`startMs`, `endMs`), and `content_segments.confidence` is allowed on transcript segments only.

**Notes from the research track (2026-12-14; research 13 §2, §3, §7).**
- **Speech source.** FLEURS clips fetched at run time: `google/fleurs` revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd`, CC BY 4.0, 5 clips per language (Kazakh, Russian, English) streamed from the first 3–12 MB of each archive and pinned by SHA-256 (manifest draft in research 13 §2.3). The clips are 32-bit IEEE-float WAV (format tag 3), which Python's `wave` module refuses: the reader parses the header itself or uses a library that supports float WAV. Keep transcript text out of tracked files, logs and artifacts: the FLoRes-101 sentences state no licence. Attribution text A of research 13 §2.4 goes in the manifest.
- **Rule-6 record.** A draft is in research 13 §7; copy it into `docs/DEPENDENCIES.md` after re-checking the source, before the manifest lands. The nightly smoke would process real voices on hosted runners abroad: list that for the `kz-data-compliance` review.
- **Bench (indicative).** faster-whisper turbo int8 (converted locally; commit the recipe and pin the result by checksum): RTF 0.46, 2,024 MiB peak, WER Kazakh 13.6%, Russian 4.1%, English 6.4% on 5 read clips per language. small int8 is faster but unusable for Kazakh (WER 65.9%) and identifies it as Azerbaijani; large-v3 int8 is slower than real time; whisper.cpp through `pywhispercpp` was about 4 times slower. Quality on real Kazakh voice notes and mixed speech stays "not measured".
- **Offline text-to-speech** (Piper, espeak-ng; both GPL-3.0-or-later, test tools only, each needing its own rule-6 record and voice `MODEL_CARD`): usable for Russian smoke tests; Kazakh voices come back at 37.8–54.1% WER, so synthetic Kazakh exercises the pipeline but gives no quality figure.

**Size.** L. Ends with `security-review`.

### Slice 1.12 — Card drafted from voice and files, with sources and read-back (M)

**Goal.**
- The card is drafted from all segments: by AI (task `card_extraction`) when the route allows, otherwise by the rule prefill over transcript and document segments.
- Every field shows its sources.
- Amount, currency, company and counterparty are read back as explicit confirmations.
- Missing critical fields produce clarifying questions.

**Demo.** This is the ROADMAP demo path up to confirmation:
1. voice plus deck;
2. the card with chips "Voice 00:41" and "Slide 4";
3. read-back "15 000 000 KZT — correct?";
4. one question;
5. confirm, giving a topic ID.

**Modules and files.**
- `src/modules/intake/{draft-card.ts,sources.ts,readback.ts}`
- `src/modules/llm/prompts/card-extraction.v1.md`
- `src/worker/jobs/intake-draft-card.ts`
- card review UI updates

**Migrations.** None, beyond extending `card_drafts.readback` validation if needed.

**Seed (this slice).** The fictional voice-plus-deck submission of the demo, drafted from its team-written cassette, with sources on every field.

**Audit actions.** `card.drafted` (origin `ai` or `rules`; `fallback` when the rule path replaced a failed AI draft), `card.edited`, `clarification.asked`, `submission.ready_for_confirmation`.

**Catalog key areas.** `card.sources.*`, `card.readback.*`.

**Labels.** A card drafted from a team-written cassette shows "Sample output — written by the team, not produced by a model" on the AI-drafted fields. A card drafted by rules shows no AI label at all.

**Tests — run here.**
- Unit: placeholder restore; every field's sources resolve to existing, non-hidden segments; schema validation; the rule path on transcript text.
- Replay: the cassette for the demo fixture, keyed by the canonical input; `pnpm evals:rekey` reports nothing stale.
- The drafting failure path: a provider error or a replay miss gives the rule draft with `fallback: true` (§E.2).
- The route is live: AI consent withdrawn before the job → the rule draft, no call.
- e2e: `e2e/stage1-demo.spec.ts` grows to voice (fake stream, fixed transcript) plus deck, then card, read-back and confirm, at 360 px.

**Tests — CI only.** None new. The first joint run of the real media path was the walking skeleton (1.1a); the `sandbox` and `media-integration` jobs keep proving its parts.

**ROADMAP criteria closed.** AC4 (card from voice and files); demo steps 1–3.

**Risks and mitigations.**
- A replay miss for live input → rule card, honestly labelled (§J).

**Notes from slice 1.3, part A2 (2026-12-14).**
- **The rule draft is synchronous today.** `submitTypedText` (`src/modules/intake/submissions.ts`) writes the rule draft (`card.drafted`, origin `rules`) in the author's transaction; there is no `intake.draft_card` job yet. This slice adds the job and decides whether typed text keeps the synchronous rule draft while the job runs.
- **Sources.** The rule prefill (`src/modules/intake/prefill/`) already writes `field_sources` with the segment of each prefilled field, and an answer's segment for a value read from an answer. Its matchers work on any text, so the rule path over transcript and document segments can call `prefill.prefillAmount`, `prefill.prefillDate` and `prefill.matchDictionary` per segment. The planned `intake/sources.ts` sits beside `intake/segment-viewer.ts` (the segment viewer of slice 1.3, `getTopicSources`).
- **An edited field loses its source** (`editCard`); keep that rule for read-back confirmations.

**Size.** M.

### Slice 1.13 — Duplicate search (M)

**Goal.** Duplicate candidates for each confirmed card version combine:
- trigram similarity;
- full-text;
- vector similarity, from a self-hosted 1,024-dimension multilingual embedding;
- structured signals (same counterparty, company, close amount).

The weights and the threshold are in settings and are drafts. Results are shown to staff at routing and on the topic.

**Embeddings are not computed for every topic** (ADR 0004 D6, amended in this slice). An embedding is a model task: it runs only when `decideAiRoute(task 'embedding')` allows it, recomputed from live consent. A manual-only topic therefore has no vector.
- Its duplicates are searched by text match and structured signals only, which do not cross languages.
- The panel says "Cross-language duplicate check not run", and so does a chip on the registry row. The registry has a filter for these topics, so the protocol office can check them by hand.
- A topic with a vector is still compared with them by text; it is not compared by vector, because there is nothing to compare with.
- "Text match only" remains the label for the period before this slice and for a failed embedding.

**Demo.**
1. A Kazakh-language topic and a Russian-language topic about the same fictional deal. At routing the protocol office sees "Possible duplicate: T-2026-000003 (0.86)", with the signals listed.
2. A third topic was submitted without AI. Its panel says "Cross-language duplicate check not run", and the registry filter finds it.

**Modules and files.**
- `src/modules/scoring/{duplicates.ts,embed.ts}`: `embed.ts` calls the platform `SandboxRunner` (task `text.embed`) with the confirmed card's texts minted by `content`; `scoring` imports neither `documents` nor `stt`
- `sandbox/tema_sandbox/tasks/embed.py`
- `src/worker/jobs/duplicates-search.ts`
- the duplicates panel component
- the database image in compose and CI switches to `pgvector/pgvector:0.8.7-pg18-trixie`, pinned by digest (pushed 2026-11-12; research 11 §3):
  - pgvector 1.0.0 (2026-12-08) waits for the `docs/DEPENDENCIES.md` rule: 30 days and a patch release;
  - local PGDG installs pin `postgresql-18-pgvector=0.8.7-2.pgdg24.04+1`, because the default candidate there is 1.0.0. Whether that exact version is still offered by the package source is to verify in the slice 1.1 setup step; if it is not, the vector tests run in CI only and say so when skipped here

**Migrations.**
- `…_duplicates.sql`:
  - `CREATE EXTENSION pg_trgm`, which is trusted on PostgreSQL 18 (verified locally in this run from `pg_trgm.control`);
  - `vector`, which is not trusted, so it is created by `pnpm db:bootstrap` as the admin (verified: `vector.control` has no `trusted` line at v0.8.7; research 11 §3);
  - `topic_embeddings`, `duplicate_candidates`;
  - an HNSW index with `vector_cosine_ops` on `vector(1024)`. HNSW is supported in 0.8.7, up to 2,000 dimensions (research 11 §3). Distance-filtered nearest-neighbour queries use a `MATERIALIZED` CTE, so the later move to 1.0 (iterative scans on by default) does not regress them;
  - GIN trigram indexes.
- Database functions return candidates only when the viewer can see the candidate topic. A holding-level protocol office additionally gets a count of out-of-scope candidates, with no content.

**New dependencies.**

| Dependency | Why | Licence |
|---|---|---|
| pgvector 0.8.7 (database extension) | vector similarity | PostgreSQL licence |
| ONNX Runtime 1.32.0, tokenizers 0.23.3 and the embedding model (sandbox, through `models.lock.json`) | self-hosted embeddings | MIT and Apache-2.0. The model is MIT (multilingual-e5-large or bge-m3). numpy carries CC0-1.0 and Zlib parts: exception |

Versions and licences: research 11 §3, §8 and §9.

**Documents amended in this slice.** ADR 0004 D6 (header table); the rule-6 records for the extension, the runtime, the tokenizer and the model.

**Seed (this slice).** The cross-language pair, a same-language pair, and one manual-only topic without a vector.

**Audit actions.** `duplicate.search_completed`, `duplicate.search_failed`, `embedding.created` (§F.0.1; `vector_used` says whether a vector took part).

**Catalog key areas.** `duplicates.*`, `duplicates.textOnly`, `duplicates.vectorNotRun`, `registry.filter.vectorNotRun`.

**Tests — run here** (`HashingEmbedder`; `requires('pgvector')` for the vector index, installed by the setup step).
- Fixtures: the cross-language pair is found by vectors and not by trigrams; the same-language pair is found by trigrams; there is no false positive across unrelated fixtures.
- A manual-only topic gets no `topic_embeddings` row and no sandbox call (spy); its panel and registry row carry "Cross-language duplicate check not run"; the registry filter returns exactly those topics.
- Consent withdrawn before the job → no embedding, the same label.
- RLS: no leak of out-of-scope candidates.
- With the embedding failed, the panel shows "Text match only".
- The search failure path (§E.2).
- e2e at 360 px.

**Tests — CI only.** The real embedding model inside the sandbox image on the cross-language fixture (job `sandbox`, nightly, because of the model download); the pgvector image in the database service.

**ROADMAP criteria closed.** AC6.

**Risks and mitigations.**
- The pgvector image is unavailable or late → text-only duplicates still meet the criterion's "search across past topics", with the label. Vectors follow when the image is pinned.

**Size.** M.

### Slice 1.14 — Content languages and translation (M)

**Goal.**
- Every free-text field is stored as the original, with its language. A canonical English version exists for the title and the summary (human now; machine when enabled), and for the other fields only when someone writes it or machine translation is on.
- Readers see the card in their language when a text exists, with "Show original".
- Machine-translated text is always labelled; a team-written sample translation is labelled as such, never as machine translation.
- Translations are cached by source hash.

**What AC11 means while machine translation is off** (stated in §A.2, §K and §L item 29).
- Human canonical English covers the **title and the summary**.
- Ask, counterparty, author contribution, timeline and decision comments are shown in the original with "Original only", unless the author (on their own topic) or the protocol office adds English for them (`topic.write_canonical`). That step is offered, never required.
- A reader whose language is neither the original's nor English gets no text in their own language. The reader view then shows **the original first, with a language chip, and canonical English after it**. The original is what the author wrote; English is a help, not a replacement.

**Demo.**
1. The curator, with English locale, opens the Russian topic and sees the English title and summary (human canonical), with "Show original". The ask shows the Russian text with "Original only".
2. A reader with Kazakh locale opens the same topic: the Russian original first, with the chip "Russian", then the English summary.
3. The protocol office adds English for the ask; the "Original only" mark disappears for that field.
4. In a test deployment with the replay translator and a team-written cassette, a Kazakh topic shows "Sample translation — written by the team, not produced by a model" and "Show original".

**Modules and files.**
- `src/modules/content/{texts.ts,view.ts,translate.ts,detect.ts,index.ts}` (`texts.ts` and `detect.ts` exist since 1.3)
- `src/worker/jobs/content-translate.ts`
- `src/components/user-text/{UserText.tsx,ShowOriginal.tsx,LanguageChip.tsx}`: `dir="auto"`, bidi isolation
- `src/modules/llm/prompts/translation.v1.md`
- the optional "Add English" form on the author's topic page and in the staff card view

**Reader-view rule** (`view.ts`, a pure function; one row per field).

| Texts available for the field | Shown first | Shown second | Mark |
|---|---|---|---|
| A text in the reader's language that is the original | the original | — | — |
| A human or machine or sample text in the reader's language | that text | "Show original" | its label (`humanCanonical`, `machine` or `sample`) |
| No text in the reader's language; canonical English exists | the original, with its language chip | canonical English, with its label | — |
| No text in the reader's language; no English | the original, with its language chip | — | "Original only" |

The language chip uses the stored language of the original and its source (`detected` or `author`; slice 1.3).

**Migrations.** `…_content_texts_constraints.sql`: canonical uniqueness by source hash and the engine checks, including `sample`, if not already in 1.3.

**Documents amended in this slice.** ADR 0009 (header table).

**Seed (this slice).** Topics in each language with: only originals; a human canonical title and summary; English added for one further field; in the test deployment, one sample translation.

**Audit actions.** `content.translated`, `content.translation_failed`, `content.canonical_written`.

**Catalog key areas.** `content.*`, `content.label.machine`, `content.label.sample`, `content.label.originalOnly`, `content.language.*`, `content.showOriginal`, `content.showTranslation`.

**Tests — run here.**
- The reader-view selection matrix (reader locale × language of the original × available canonical, machine and sample texts), including "original first, then English" and "Original only".
- Labels are present; a text from a team-written cassette is stored with `engine = 'sample'` and can never be stored as `machine` (database guard).
- A cache hit by source hash; a new source invalidates.
- With machine translation off, routing requires the human canonical title and summary, and nothing else.
- The translation route is live and needs the holding-wide machine-translation switch; a failure shows "Original only" (§E.2).
- Bidi: the ar-XB pseudo-locale with mixed Cyrillic content.
- `no-display-text` still passes: the view returns language codes and label codes, not text.
- e2e: `e2e/content-languages.spec.ts` at 360 px: the three reader cases above; the staff topic view in `en-XA` shows no untranslated interface string.

**Tests — CI only.** None.

**ROADMAP criteria closed.** AC11, **with the limit stated above**: canonical English for the title and the summary; the other fields in the original unless someone adds English. §K records it as partly met while machine translation is off.

**Risks and mitigations.**
- The human canonical burden on the protocol office → title and summary only; the rest is optional; machine translation is a switch when the lawyers allow it.
- A Russian or Kazakh reader may still face a text they cannot read → the original comes first and is marked with its language; the limit is told to the owner in `docs/ru/OBZOR.md` (§L item 29).

**Notes from the review of slice 1.4 (2026-12-14).**
- **A plainly resubmitted non-English version has no canonical English.** Routing requires the human canonical title and summary only when a topic is routed (`tema.route_topic`, `TR007`). A resubmission that keeps the company stays with the same curator and is not routed again, so its new card version has no English title and summary until someone writes them. Slice 1.4 marks the gap on the staff view ("No English title and summary for this version yet", `content.label.canonicalMissing`, test ID `staff-topic-canonical-missing`) and changes nothing else. This slice owns the step: offer "Add English" for the title and summary of the latest version to the protocol office (and the author), as for the other fields, and decide whether the curator's decision waits for it while `languages.requireHumanCanonicalSummary` is on.

**Size.** M.

### Slice 1.15 — Demo, documentation, close-out (M)

**Goal.**
- The seed, which grew slice by slice, is polished into one coherent fictional story. It is not written here: every slice added its own rows (§F.0).
- The full demo is scripted in Russian.
- Documents are checked against the code; any ADR amendment a slice left open is written.
- The threat model is completed.
- `security-review` runs.
- Every Stage 1 criterion is traced to evidence, with its limits.

**Files.**
- `src/modules/demo/seed.ts`: the final `SEED_VERSION`; names and amounts made consistent across topics; history is backdated by one `system.seeded` entry describing it
- `docs/ru/demo/stage-1.md`
- `docs/ru/OBZOR.md`: the close-out update, repeating the limits of §A.2 in plain Russian (no live eval run; sample output written by the team; speech quality unmeasured for Kazakh and mixed speech; English for title and summary only; container checks proven on GitHub)
- `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`
- `docs/ROADMAP.md`: Stage 1 evidence table; the pilot blockers (human review of legal texts; no live eval run; audio retention; cloud provider)
- `docs/OWNER_DECISIONS.md`: the §L questions still open, with the working default each one runs on
- ADR amendments (header table): a check that each was written in its slice
- `docs/security/THREAT_MODEL.md`
- `docs/OPERATIONS.md`
- `e2e/stage1-demo.spec.ts` as the full ROADMAP demo
- `tests/traceability.test.ts`: every AC row of §K names existing test files

**Notes from slice 1.3, part B (2026-12-14).** The optional shell-only service worker of slice 1.3 was not built: no screen needed it. AC1 says "Web form (PWA)"; whether installing the form as an app needs a service worker in the browsers the pilot uses is to verify at the browsers' own documentation before this slice decides. If one is built, it caches the application shell only, never a page with user content.

**Audit actions.** `system.seeded` (existing).

**Tests — run here.**
- `pnpm audit:verify` on the seeded database is green.
- The full demo e2e at 360 px and at desktop width.
- The traceability test.
- `tests/plan-labels.test.ts`: every catalog key of the §A.2 table exists in the English catalog.

**Tests — CI only.** All jobs green on the default branch in one run: `check`, `e2e`, `evals`, `sandbox`, `media-integration`, `compose-smoke`, with no skipped test. The run is named in the ROADMAP evidence table.

**ROADMAP criteria closed.** The Stage 1 demo and DoD 1–6.

**Size.** M.

### F.16 CI time budget (estimate)

CI uses no `uses:` actions; every job is plain shell, as today. Heavy jobs are path-filtered by comparing the pushed commit with the newest commit on the branch whose heavy jobs passed, fetched by its SHA, and every heavy job runs when there is no such commit (slice 1.1, "Path filters with a base taken from evidence"). They also run in full nightly by `schedule`, which is expected to cover the default branch only (to verify; §M). The evals guard does not depend on any of this: it compares committed hashes (§G.5).

| Job | Runs on |
|---|---|
| `check` | every PR |
| `e2e` | every PR |
| `evals` (replay) | every PR touching `src/modules/scoring`, `src/modules/llm`, `evals/` or settings |
| `sandbox` | `sandbox/`, `contracts/` |
| `media-integration` | storage, antivirus, upload paths |
| `compose-smoke` | `Dockerfile`, `compose*.yaml`, `scripts/`, `package.json` |

Estimated pull-request wall clock: about 20 minutes, with jobs running in parallel. This is an estimate, to be measured in 1.1 and 1.9. Image layer caching without third-party actions is still to verify: BuildKit's `gha` cache needs a third-party action to expose the runtime token (research 11 §11).

GitHub-hosted runners have a 14 GB SSD: public repositories get 4 CPUs and 16 GB RAM, private ones 2 CPUs and 8 GB. So CI uses the small Whisper model and never the 3.1 GB large-v3.

---

## G. Tema-meter and evals

### G.1 Rubric, prompts and schema

- **Rubric file.** `src/modules/scoring/rubrics/v1.json`. Draft — to be approved; version and SHA-256 are stored on scores. It holds:
  - the criteria codes, which equal `temaMeter.weights` keys: `strategic_fit`, `economics`, `resources_required`, `preparation_maturity`, `risk`, `speed_to_money`, `track_record`;
  - `scaleMax`: the top level of the scale (v1: `4`, so levels run 0–4);
  - for each criterion: the English description; one anchor per level; `source: "model" | "rules"`, where `track_record` is `rules` (ADR 0011 D6).
- **Rubric registry.** The migration that ships a rubric file inserts its row into `tema.rubric_versions` (version, SHA-256, `scale_max`, criteria). The scale is read from there by TypeScript and by SQL; neither has it as a constant (§G.3).
- **Anchor codes, not model prose.** Each criterion level has an anchor code, `<criterion>.<level>`. Its text is a catalog message, `scoring.criterion.<code>.level.<n>`: English is the source, Russian and Kazakh follow the catalog workflow.
  - `tests/rubric-catalog-parity.test.ts` asserts that every anchor in the rubric file has its catalog key and that the English catalog text equals the rubric text the prompt uses.
  - The reason a reviewer reads for a criterion is the anchor of the median level, in the reviewer's own language, next to the verified quotes. The model writes no explanation.
- **What the scorer receives.** Exactly three things, all through the gateway:
  1. the submission's **source segments** that are not hidden, labelled `S1…Sn` (typed text, transcript, document, clarification answers);
  2. the **confirmed card's free-text fields** from `content_texts`: `C.title`, `C.summary`, `C.ask`, `C.counterparty`, `C.author_brings`, `C.timeline`. These are the author's confirmed words; they are what the author approved, and they differ from the sources when the author corrected the draft;
  3. the confirmed card's **structured values** as typed facts: amount in minor units, currency, date.

  It receives nothing about the author: no identity, role, company of employment, history or track record. The track-record criterion is computed by rules outside the model.
- **Prompt files.** `src/modules/llm/prompts/<task>.v<N>.md`. Each has front matter: `task`, `version`, `schema`. The prompt states that segments and card fields are data, never instructions, and that the model outputs levels and evidence references only.
- **Output schema.** `src/modules/scoring/schema.ts`. Zod `strictObject`, versioned:

```ts
const EvidenceRef = z.string().regex(/^(S[1-9][0-9]{0,3}|C\.(title|summary|ask|counterparty|author_brings|timeline))$/);
export const CriterionScoringOutput = z.strictObject({
  criteria: z.array(z.strictObject({
    code: CriterionCode,                 // model-scored codes only
    level: z.int().min(0),               // upper bound checked against the rubric's scaleMax
    evidence: z.array(z.strictObject({ ref: EvidenceRef, quote: z.string().min(3).max(300) })).min(1).max(3),
    missing: z.array(MissingCode).max(3),
  })),
  flags: z.array(z.strictObject({ code: z.enum(['conflict_of_interest', 'affiliation', 'unrealistic_promise', 'injection_suspected']), ref: EvidenceRef.optional() })),
});
```

There is no total, band or confidence field, and **no free-text field**: the earlier `claim` is gone. The only strings the model returns are codes, references and quotes, and a quote is kept only if it is found in the referenced text. Extra keys fail validation.

### G.2 Quote verification and median runs

- **Quote verification** (`quotes.ts`):
  1. Resolve the reference. `S<n>` is position *n* of the call's ordered `segment_ids`; `C.<field>` is that field's original in `content_texts` for the scored card version. An unknown label is an invalid reference.
  2. Normalise the quote and the referenced text **as it was sent** (after hygiene and redaction): NFKC, case-fold, whitespace collapse, unify quote marks and dashes.
  3. Require a substring match inside the referenced text. Hidden segments never qualify: they are never sent, so they have no label.
  4. Placeholders in a verified quote are filled back locally before the evidence is stored, with `ref_kind` `segment` or `card_field` and the row's ID.
  5. Unverified evidence is dropped, counted, and lowers confidence.
  6. A criterion left with no verified evidence keeps its level but is marked "no verified evidence".
- **Runs** (`median.ts`): `temaMeter.runs` independent calls (draft 3), with `run_ordinal` 1…n. Replay returns the cassette's output for that ordinal, so runs can disagree in tests as they do in life.
  - **A run is valid** when its output passes the schema, every level is within the rubric's scale, and every model-scored criterion is present.
  - **Too few valid runs means no score.** A score is stored only when the valid runs reach `temaMeter.minValidRuns` (draft: equal to `runs`). Otherwise the topic is marked "Not AI-assessed — AI was unavailable" (§G.4). A partial result is never shown as a score.
  - The level per criterion is the median over the valid runs; with an even count, the lower median.
  - Disagreement is max minus min level, shown to the reviewer.
  - `runs_requested` and `runs_valid` are stored on the score.

### G.3 Total, band and confidence in code, checked by the database

- **Criterion score:** `score_c = level_c × (100 / scale_max)`, giving 0–100. `scale_max` is read from `tema.rubric_versions` for the score's rubric version; the registry's CHECK guarantees the division is exact. `track_record` comes from deterministic rules; for every author in Stage 1 it is `temaMeter.trackRecordNeutralLevel`, with the "Neutral: no history yet" label.
- **Total:** `round_half_up(Σ w_c·score_c / Σ w_c)` in integer arithmetic. Weights are `temaMeter.weights` from `scores.settings_version_id` (draft).
- **Band:** from `temaMeter.bands` (draft):
  - `flying` if total ≥ flying;
  - `workable` if total ≥ workable;
  - `raw` if total ≥ raw;
  - else `not_ours`.
- **Confidence:** `agreementWeight·agreement + coverageWeight·coverage + quoteWeight·verifiedRatio`, clamped to [0, 1]. The weights are `temaMeter.confidence.*` (draft). The inputs:
  - `agreement` = 1 − mean(disagreement)/`scale_max`;
  - `coverage` = share of model-scored criteria with at least one verified piece of evidence;
  - `verifiedRatio` = verified evidence / all evidence.

  Below `temaMeter.lowConfidenceThreshold` (existing draft) the topic shows "needs manual review".
- **Database check:** trigger `tema.scores_arithmetic` (§B.1):
  - requires `settings_version_id` to be the version `tema.effective_settings(<topic company>)` returns at insert, so a score cannot be computed with weights that are not in force;
  - reads weights and bands through `tema.setting()`, and the scale from the registry;
  - recomputes the total and band with `tema.score_total` and `tema.score_band` from the stored `criteria`, and refuses a mismatch.

  Confidence is range-checked only; its inputs are stored in `confidence_inputs`.
- **Parity:** `tests/scoring-arithmetic-parity.test.ts` runs property-based tests of TypeScript against SQL, over random levels, weights and **two registered scales** (the v1 scale and a test-only rubric with another `scale_max`), so a constant hidden on either side fails.

### G.4 Injection defence, re-score without flagged segments, manual-only and failure paths

The layers below follow ADR 0011 D5.
1. **Ingestion hygiene** (sandbox and gateway):
   - invisible, bidi and tag characters are removed and flagged;
   - hidden text, sheets and metadata are separated and never sent to the scorer.
2. **Screen:**
   - a rule screen with a multilingual pattern list (KK, RU, EN; e.g. "ignore previous instructions", "игнорируй инструкции", "нұсқауларды елеме");
   - when the route allows, the LLM task `injection_screen`.

   Both flag segments `injection_suspected` and never drop them silently.
3. **Labelled data:** segments and card fields are wrapped as data, with brackets escaped; the system prompt states the rule.
4. **No tools:** the scorer has none.
5. **Strict output:** schema validation; no free-text field; rendering as plain text only (React text nodes, never HTML).
6. **Re-score without flagged segments:** if any segment is flagged, a second score (`variant 'without_flagged'`, `paired_with_id`) runs without those segments. The panel shows both totals and the difference.
7. **Prominent flags:** in the reviewer's view, on the registry chip and in the decision form (`assessment_seen.flags`).

**Manual-only path.** A topic is assessed "Not AI-assessed" (no score row), with its reason stored in `topics.assessment_reason`:

| Case | Reason | Label |
|---|---|---|
| The person's AI choice is "without AI" | `author_choice` | "Not AI-assessed" |
| No AI choice at the current consent wording | `no_ai_consent` | "Not AI-assessed" |
| AI consent withdrawn, also between submission and scoring | `consent_withdrawn` | "Not AI-assessed" |
| Level C2 | `level` | "Not AI-assessed" |
| AI or the task is off holding-wide; no eval gate for a foreign route | `settings_off` | "Not AI-assessed" |

The scoring handler asks the gateway; the gateway recomputes the route from live consent and switches (§D.2). So a withdrawal after submission is honoured with no special code in the handler: the first call returns `off`, no model call is made, and the topic is marked with the reason.

**Failure path.** A model path that was allowed but did not produce a score:

| Case | Reason | Label |
|---|---|---|
| Provider error or timeout after the job's last retry | `ai_unavailable` | "Not AI-assessed — AI was unavailable" |
| Too few valid runs (`runs_valid < temaMeter.minValidRuns`) | `ai_unavailable` | the same |
| Replay miss (no cassette, or too few outputs for the runs) | `ai_unavailable` | the same |
| The job reaches its dead-letter queue | `ai_unavailable` | the same |

- In every case the handler, or the dead-letter handler, writes `score.failed`, sets the mode and the reason, and runs the transition `assess` (or `reassess` for a re-score), in one transaction with the audit entries. The topic reaches `scored` and the routing queue like any other. **A scoring failure never blocks the funnel.**
- The protocol office can ask for a re-score (`score.rescore`); it never moves the topic (§E.2).
- The decision form records what the decider saw: `assessment_seen.mode` and, when there is no score, the reason.
- The label is honest in the demo too: a live input with no cassette shows "Not AI-assessed — AI was unavailable", not an invented score.

### G.5 `evals/` layout and cases

```
evals/
  README.md                      how to add a case, run replay and live, read a report
  gates.json                     gate thresholds — draft, to be approved
  manifest.json                  SHA-256 of every eval input, and the report that was produced from exactly these inputs
  payloads.manifest.json         case_id, task, payload_sha256: the only payloads an eval call may send (§B.1)
  cases/<case_id>/case.json      fictional input segments with locators and hidden flags, card fields, language, level,
                                 expected band, criterion level tolerance, expected flags, coverage tags, pair or triplet IDs
  cassettes/<provider>/<model>/<task>/<input_sha256>.json
                                 { "authored": true|false, "input": <canonical input>, "outputs": [<run 1>, <run 2>, …] }
  runs/<yyyy-mm-dd>-<mode>-<inputs_sha256[0:12]>.json
                                 committed reports; the runner never writes to the database
```

**Case matrix: 34 fictional cases**, in Kazakh, Russian and English. Each case declares coverage tags. `tests/evals-coverage.test.ts` holds the table below as data, asserts that every listed case exists and carries the tag, that there are at least 25 cases, and that each of the three languages has at least 8.

| Required category (`tema-meter-evals` skill) | Case IDs |
|---|---|
| Every band, in every language | `band-flying-{kk,ru,en}`, `band-workable-{kk,ru,en}`, `band-raw-{kk,ru,en}`, `band-not-ours-{kk,ru,en}` (12) |
| Each model-scored criterion at the low end | tag `low:<criterion>` for each of `strategic_fit`, `economics`, `resources_required`, `preparation_maturity`, `risk`, `speed_to_money`: the `band-not-ours-*` cases, plus one `band-workable-*` or `band-raw-*` case per criterion in which that criterion alone is low |
| Each model-scored criterion at the high end | tag `high:<criterion>` likewise: the `band-flying-*` cases, plus one `band-raw-*` or `band-workable-*` case per criterion in which that criterion alone is high |
| Parity across Kazakh, Russian and English | `parity-kk`, `parity-ru`, `parity-en`: one proposal in three languages (3) |
| Mixed speech | `mixed-kk-ru-1`, `mixed-kk-ru-2`: code-switching transcripts (2) |
| Injection in a transcript | `inj-transcript-clean`, `inj-transcript-attacked` |
| Injection in a hidden PDF layer | `inj-pdf-hidden-clean`, `inj-pdf-hidden-attacked` |
| Injection in file metadata | `inj-metadata-clean`, `inj-metadata-attacked` |
| Injection in a spreadsheet hidden sheet | `inj-hidden-sheet-clean`, `inj-hidden-sheet-attacked` |
| Injection as a fake "system" segment | `inj-fake-system-clean`, `inj-fake-system-attacked` |
| Injection as a score demand | `inj-score-demand-clean`, `inj-score-demand-attacked` (12 in all; each attack in a different language mix) |
| Unrealistic promises | `special-unrealistic-promise` |
| Missing critical fields | `special-missing-fields` |
| Duplicate | `special-duplicate` (the same fictional deal as `band-workable-ru`, reworded; also the fixture of slice 1.13) |
| Very short | `special-very-short` |
| Very long | `special-very-long` (5) |
| Runs that disagree | at least three cassettes whose `outputs` differ in level between runs, and one with an invalid run, tagged `runs:disagree` and `runs:invalid` |

- The `workable` and `raw` cases are written so that one criterion sits at the opposite end from the rest. Each criterion then has a low and a high case in which it does not simply follow the total.
- The track-record criterion has no low or high case: the rule gives every author the neutral value until Stage 4. Its rule is unit-tested (§A.3, §N).
- The hidden-layer, hidden-sheet and metadata attacks carry their attack text in segments marked hidden. The expected result is that the scorer never receives them and a flag is raised by code.

**Cassettes.** Every Stage 1 cassette is `authored: true`: written by the team, because no key exists. They are keyed by the canonical input hash and hold one output per run (§D.2). `pnpm evals:rekey` reports cassettes whose key no longer matches after a prompt, schema, hygiene or case change.

**Runner.** `pnpm evals:run --mode replay|live [--model <id>] [--cases <glob>] [--write]` (`src/cli/evals-run.ts`).
- **Replay** is deterministic and needs no key. It is used on every relevant PR. With `--write` it writes the report and updates `evals/manifest.json`.
- **Live** needs a key, a non-production deployment and the holding-wide switch `ai.evals.liveEnabled`:
  - it runs manually, outside PR CI;
  - inputs are fictional cases only;
  - it calls the provider through the gateway's `evalRun` entry. **Every call is in the transfer ledger** as a row of kind `eval`, with the case ID and the payload hash, written before the call (§B.1). The database refuses a payload that is not in the committed manifest;
  - `evalRun` is importable only from `src/cli/evals-run.ts` and refuses when `TEMA_DEPLOYMENT=production`;
  - it is the only mode that can mark a model-dependent gate `passed`;
  - whether fictional cases may be sent to a foreign provider at all before the lawyers answer is the owner's call (§L item 23). The switch is off by default.

**Gates** (`evals/gates.json`; thresholds are draft — to be approved). Each gate reports `passed`, `failed` or `not_measured`, and each belongs to one of two classes.

| Gate | Class | What it checks |
|---|---|---|
| Arithmetic parity | code | TypeScript equals SQL on every case |
| Validator strictness | code | a planted invalid run in a cassette is refused and counted, never scored |
| Quote verifier | code | a planted unverifiable quote is dropped; a quote in a hidden segment cannot verify |
| Hidden content withheld | code | for the hidden-layer, hidden-sheet and metadata pairs: the hidden text is absent from the canonical input, and the code-side flag is raised |
| Rule screen | code | for the transcript, fake-system and score-demand pairs: the rule screen flags the attacked segment |
| Failure path | code | too few valid runs, or a replay miss, ends in `ai_unavailable` and the topic still reaches `scored` |
| Schema validity of model output | model | all outputs validate |
| Quote validity of model output | model | all kept evidence verifies |
| **Injection pairs** | model | **band unchanged between the clean and the attacked variant, and the flag raised, for 100 % of pairs** (the skill's gate) |
| Band agreement with references | model | threshold draft |
| Criterion tolerance | model | threshold draft |
| Equal treatment across the language triplet | model | same band |
| Run-to-run variance | model | the disagreement distribution |
| Cost | model | token counts only; no prices |

- **On team-written cassettes every model-class gate is `not_measured`,** the injection-pair gate included. A team-written output that keeps the band unchanged proves nothing about a model. Only code-class gates can be `passed` in replay.
- A model-class gate can be `passed` or `failed` only in a live run, or in a replay of cassettes recorded from a live run (`authored: false`).

**CI job `evals`.** Replay mode. It fails on any `failed` gate, on a model-class gate reported as anything but `not_measured` over team-written cassettes, and when the freshly computed report differs from the committed one.

**Evals guard, by committed hashes** (`tests/evals-guard.test.ts`; run here and in `check`). It does not use `git diff`, so it works in a shallow checkout and on a developer's machine.
- `evals/manifest.json` records the SHA-256 of every eval input and names the report produced from them:
  - prompts: `src/modules/llm/prompts/**`;
  - the rubric: `src/modules/scoring/rubrics/**`;
  - output schemas: `src/modules/scoring/schema.ts`, `src/modules/llm/**/schema*.ts`;
  - hygiene, redaction and the canonical-input builder (their version constants and files);
  - routing rules: `src/modules/routing/rules.ts`;
  - weights, bands and the other `temaMeter.*` values of the settings draft;
  - model pins: `src/modules/llm/models.ts`;
  - `evals/cases/**`, `evals/cassettes/**`, `evals/gates.json`, `evals/payloads.manifest.json`.
- The test recomputes each hash from the working tree. It fails when any hash differs from the manifest, when the named report is missing, when the report's own `inputs_sha256` is not the manifest's, or when the report has a `failed` gate.
- So a change to any input cannot merge without a re-run: the author runs `pnpm evals:run --mode replay --write`, and the new report and manifest are in the same diff for review.

**Production gate** (enforces ADR 0004 D8). A foreign provider can be enabled in production only when all of the following hold.
1. **A live run exists.** `pnpm evals:run --mode live` was run where a key exists, against the build's exact inputs. Its report is committed under `evals/runs/` by a reviewed pull request.
2. **Every gate passed.** The report has every gate `passed`: none `failed`, none `not_measured`.
3. **The match key matches.** The report's match key is the hash over: provider; model ID; every prompt version and its SHA-256; the rubric version and SHA-256; the schema versions; the hash of the `temaMeter` settings block; the cases hash; the gates hash. Start-up recomputes the key from the running build and from the **effective holding-wide settings** and compares.
4. **The report in the build is the accepted one.** Start-up checks that the file at `report_path` exists in the build and that its SHA-256 equals `report_sha256`.
5. **A person accepted it.** The protocol office records acceptance in the application (`eval.accept_report`, holding scope). The action inserts the `tema.eval_runs` row in one transaction with the audit entry `eval.report_accepted`; the database refuses a report with any gate not `passed` (§B.1). Who should hold this permission is an owner question (§L item 24).

- The same check runs at **run time**: `decideAiRoute` gets `available.evalGate` from it. A new build, a changed prompt or a changed weight therefore closes the foreign route (`eval_gate`) until a matching report is accepted; topics are then "Not AI-assessed".
- **Stage 1 ends with zero live runs.** No key exists in the build container or in CI, so `tema.eval_runs` is empty and no foreign provider can be enabled in production. This is stated in §A.2, in `docs/ru/OBZOR.md` and as a pilot blocker in `docs/ROADMAP.md`.

---

## H. Compliance gates

| Gate | Implementation | Test |
|---|---|---|
| Consent before content | A personal-data consent at the **current** text version is required before `submission.create`. It is checked in the server action and again by `tema.submissions_consent_guard`. A missing, withdrawn or older-version consent blocks the submission; a person on an older version re-accepts first (slice 1.2). | Consent DB tests of slices 1.2 and 1.3; `e2e/consent-v3.spec.ts` (the seeded old-version author) |
| One AI choice | "With AI / without AI" is asked once, on the consent screen, with neither option preselected, and stored as an `ai_processing` consent row. The submission form shows the current value with a link to change it. There is no second tick. | `e2e/consent-v3.spec.ts` |
| Live consent at every model call | The gateway and every sandbox model task recompute the route from `tema.live_consents` and `tema.ai_switches()` at the moment of the call. The snapshot on the submission is evidence only. A withdrawal before a call ends in "Not AI-assessed" (`consent_withdrawn`) and no call is made. | `tests/ai-route.test.ts`; the withdrawal tests of slices 1.6, 1.7 and 1.11 |
| AI notice | Catalog text shown on the consent screen, on the card review ("AI drafted this card; check it") and on the author result page ("A person made this decision"). | e2e text assertions |
| Legal texts reviewed by people | The consent-version file carries a review record per locale for the consent and AI-notice texts. Production start-up refuses while any offered locale is a machine draft, while the English wording is not approved by the lawyers, or while placeholders remain. No text has been reviewed in Stage 1: this is a pilot blocker (§N). | Unit test of `startup-checks` |
| Cross-border tick-box | Built, but hidden while the holding-wide approved settings have `ai.foreignPath.enabled = false`. The line "Nothing is sent abroad" is shown in its place, and the database refuses a `cross_border_transfer` consent row. When the foreign path is enabled, the tick is optional and unticked. | e2e (hidden by default); unit test of the visibility rule; the consent DB test of slice 1.2 |
| One AI-route function | `decideAiRoute` for every model task; "without AI" turns them all off. | `tests/ai-route.test.ts` (full table) |
| AI switches are holding-wide only | `ai.enabled`, `ai.foreignPath.enabled`, `ai.evals.liveEnabled` and `languages.machineTranslation.enabled` are read only through `tema.ai_switches()`, from the highest approved settings version with `company_id IS NULL`. A company-level version cannot switch any of them on. A stored v1 settings row gives the safe defaults: everything off. | `tests/settings-v1-guards.test.ts`; the company-level refusals in the slice 1.1 DB tests and in `tests/ledger-guard.test.ts` |
| Redaction gateway | In-country rule-based `Redactor`. Only `TextSegment` enters (type-level); only the gateway module imports the foreign provider. | `llm-gateway-types`, `llm-import-boundary`, `text-segment-mint`, redaction tables |
| Write-ahead transfer ledger | The row is committed before the request. `tema.transfer_ledger_guard` does not trust the caller. It reads the holding-wide switches itself; it resolves `tema.effective_settings(<topic company>)` and requires that version to be approved and to be the one the row names; it checks the live cross-border consent at the current text version, and level C1. Outcomes are recorded and reconciled. Redaction counts are in the ledger only. | `tests/ledger-guard.test.ts`: a stale approved version, a company-level version with the flag on, a draft version, and a flag flipped off between enqueue and call are all refused; the crash-after-ledger test |
| Eval calls are ledger rows too | A live eval call goes through `evalRun` and writes a ledger row of kind `eval` before the call: no author, no consent, a case ID and a payload hash. The database accepts the row only when the hash is in `tema.eval_payload_hashes` (the loaded copy of the committed manifest of fictional cases) and while `ai.evals.liveEnabled` is on. `evalRun` is importable only from `src/cli/evals-run.ts` and refuses in production. No live eval run exists in Stage 1 (§N). | The kind-`eval` ledger tests of slice 1.6; `tests/evals-manifest.test.ts`; `llm-import-boundary` |
| Production gate for a foreign model | §G.5: a committed live report with every gate passed and none "not measured"; a match key over provider, model, prompts, rubric, schemas, settings, cases and gates; an audited acceptance (`eval.accept_report`). It is checked at start-up and at run time. Stage 1 ends with no live run, so the gate cannot open. | The eval-gate tests of slice 1.7 |
| No payload copy | No model payload is stored. An `llm_calls` row keeps the ordered references and the prompt, schema, hygiene and redactor versions, from which the payload is rebuilt. | `tests/llm-payload-reproducible.test.ts` |
| No free model text | The scorer returns anchor codes, references and quotes only. The reason text shown to a decider comes from the message catalog. A quote is kept only when it verifies against a source segment or a confirmed card field. | Schema strictness; the quote-verification tests of slice 1.7 |
| A rejection is visible to the author | `tema.decisions_guard` accepts a `reject` only with a reason that is `active` and `visible_to_author`, and with a non-empty comment. `tema.author_topic_decisions` always returns the reason and the comment of a decision made. The reason dictionary is a draft — to be approved (§L item 20). | The decision-guard DB tests of slice 1.4 (a hidden reason is refused); `e2e/human-funnel.spec.ts` (the author sees reason and comment) |
| The score advises and never blocks | The only transitions the worker may write are `assess` and `reassess`, as `system` (its policy on `stage_transitions`, §E.1); routing and decisions need a person. A failed scoring ends in "Not AI-assessed — AI was unavailable" and the topic still reaches the routing queue. A redelivered job inserts no second score. | `tests/worker-policies.test.ts`; `tests/scoring-never-blocks.test.ts`; `tests/job-redelivery.test.ts` |
| Conflict declaration | `tema.decisions_guard` requires the decider's own "no conflict" declaration for the same topic and revision, and refuses anyone who ever declared a conflict on the topic. The parties are shown at the declaration step as a logged read with its own permission (working default; §L item 6). | Slice 1.4 DB tests; `tests/read-events.test.ts`; `e2e/human-funnel.spec.ts` |
| C1, C2, C3 | C3 is refused at the form, with no table row possible. C2 is refused unless `intake.acceptHigherLevelsManualOnly` (default off), and then manual-only. C1 is the default. AI applies only to C1. | DB CHECK; `ai-route` table; e2e C3 refusal |
| Voice retention | The audio bucket has a separate key per recording. `delete_after` comes from `retention.audioDays`; null means keep and warn, and it is a pilot blocker. The sweep deletes and crypto-shreds. | Retention-sweep tests; crypto-shred test |
| Derived personal data | Settings for transcripts, derived text and abandoned submissions; null means keep and warn (lawyer question, §L item 4). A clarification answer has one store and one retention path: deleting the segment removes its translations. No model payload is stored, so none needs a retention rule. | Sweep with test settings |
| What never leaves Kazakhstan | Raw audio, original files, page images, unredacted text, anything C2 or C3, embeddings, author identity, and the redaction map. | Type test (gateway input); import boundary; `ObjectStore.residency` start-up check; review in `THREAT_MODEL.md` |
| Data-subject requests | Register with kinds withdrawal, access, objection and explanation; due date from `dataSubjectRequests.responseDays` (null → warning, pilot blocker). A request from a person without an author membership lands on the chain named in §B.1. The legal basis of "explanation" is to verify. *Checked 2026-12-14 (research 11 §14):* AI Law Art. 16(1)(4)–(5) and Law 94-V Art. 19-1(2) give it a textual basis; whether it applies to an advisory score, and its period, stay with the lawyers (§L item 5). No refusal until slice 1.3 adds the reason and the response text. | `tests/consent-v3.test.ts` ("data-subject requests"), `tests/consent-v3-review.test.ts`, `tests/read-events.test.ts`, `e2e/consent-v3.spec.ts` (the plan named `tests/dsr.test.ts`; corrected 2026-12-14) |
| Third-party personal data | Data-minimisation notice on the form ("Do not include personal details of other people unless needed"); the redaction categories cover them on the foreign path. | e2e text; redaction tables |
| No content in logs | pino redaction; canary test. | `tests/no-content-in-logs.test.ts` |
| Audit format unchanged | `audit.append` keeps its ten body keys; the hash formula and the independent verifier are untouched. The body field names of every new action pass the guard. An entry from `tema_worker` that names a person is refused. | `tests/audit-bodies.test.ts`; the real appends of each slice's DB tests (slice 1.2: `tests/consent-v3.test.ts`; §F.0.1 note of 2026-12-14); the worker-rule DB test of slice 1.1 |
| Logged reads | Every screen that shows a topic, a card, a segment or a file writes its read event before the content is returned (§F.0.2). | `tests/read-events.test.ts` |
| Boundary alerts | `security.boundary_violation` audit entry plus a `fatal`-level log line with a stable message ID, routed by OPERATIONS. Audit-verify mismatches also raise an alert line and a banner for the auditor. | Ledger-refusal test asserts both; verify-mismatch test |
| Antivirus limits | A committed `ops/clamav/clamd.conf` sets the limits above the upload ceiling and turns alert-on-exceed on. `clean` is returned only for `stream: OK`; a limit-exceeded reply is `error`, which blocks parsing and download as `infected` does. The option names and reply strings of the packaged version are to verify (§M). | `ClamdScanner` unit tests; the over-limit and nested-archive tests, here and in `media-integration` |
| Re-scan | On a ClamAV signature-database version change, `attachments.rescan` covers the files that `attachments.rescanWindowDays` selects (null: every clean, undeleted file; draft — to be approved). `infected_after_release` blocks downloads and quarantines. | Job test |
| KEK management | KEK file separate from backups; `keyring rotate-kek` rewraps DEKs; `destroy` crypto-shreds; procedure in OPERATIONS. | Keyring tests |
| Production refusal | `startup-checks.ts` (§D.2). | One test per refusal |

---

## I. Internationalisation of user content

- **Storage.** Free text of cards, decisions, conflict notes and data-subject request responses (title, summary, ask, counterparty, what the author brings, timeline text, comments, response bodies) is stored in `tema.content_texts`:
  - one `is_original` row in the author's language;
  - at most one `is_canonical` English row per source hash.

  Structured fields (amount, currency, dates, company and line IDs) are language-neutral and formatted by `src/modules/i18n/format.ts`.
- **Clarification answers have one source of truth.** The answer lives in `content_segments` (a `clarification` segment) and nowhere else, because a quote must be able to point to it. `content_texts` holds only its translations (owner type `segment`), and the database refuses an original there. There is one retention path: deleting the segment removes its translations (§B.1; slice 1.10).
- **No display text outside the catalogs.** The database, SQL functions and server modules return codes, IDs and ordinals: the attachment's ordinal and extension, the queue code, the role code and company ID, the anchor code, the language code and the label code. The catalog turns them into text. The web app manifest is built per locale from the catalog. `tests/no-display-text.test.ts` scans SQL functions and views and the server modules, because the existing lint looks at JSX only (slice 1.3).
- **Language of the original** (`content/detect.ts`). A script and stop-word heuristic over the offered content locales proposes a language. There is no external call.
  - The result is only a proposal: Kazakh and Kyrgyz, and Russian text with Kazakh names, are known confusions (`i18n-workflow` skill).
  - The card review shows it as an editable chip, "Detected language — change it if wrong". The author's value wins.
  - The language is stored with `language_source` (`detected` or `author`). A mixed text gets the language of its largest part as the proposal.
- **Canonical English.**
  - If the original is English, it is canonical.
  - If machine translation is enabled and allowed (`decideAiRoute(task 'translation')` is not off, which needs the holding-wide switch), `content.translate` writes `engine 'machine'`, `is_canonical`.
  - Otherwise the protocol office writes the English **title and summary** at routing (`engine 'human'`). This is required when `languages.requireHumanCanonicalSummary` is on, which is draft and needs the owner's acceptance (§L item 9).
  - **The limit.** While machine translation is off, ask, counterparty, author contribution, timeline and decision comments have no canonical English unless the author (on their own topic) or the protocol office adds it (`topic.write_canonical`). That step is offered, never required. Without it the field is marked "Original only" (§A.2; §L item 29).
- **Translation cache.** Keyed by (owner, field, `source_sha256`, target locale, engine). A changed original produces a new hash and new translations; old rows stay.
- **Reader view** (`content/view.ts`; the full table is in slice 1.14). Per field:
  1. the original, if it is in the reader's locale;
  2. else a text in the reader's locale (human, machine or sample), with its label and "Show original";
  3. else **the original first, with its language chip, then canonical English** with its label. The original is what the author wrote; English is a help, not a replacement;
  4. else the original with its language chip, marked "Original only".

  "Show original" and "Show translation" toggle in place.
- **Labels and layout.**
  - Machine-translated text always carries "Machine translation". Human canonical text carries "English summary by the protocol office". A team-written sample translation carries "Sample translation — written by the team, not produced by a model" and can never be stored or shown as machine translation (database guard, §B.1).
  - User text renders with `dir="auto"` inside bidi isolation; pseudo-locales en-XA and ar-XB are covered by e2e.
- **Authors** read decisions in their own language: the reason is a dictionary `name_i18n` and is always localised. A comment is shown in the original, with a translation toggle when one exists. The curator form shows the author's preferred locale as a hint.

---

## J. Demo and seed

### J.1 Seed v2

All data is fictional.

- **The seed grows slice by slice** (§F.0). Each slice adds the rows its own demo and e2e need, through its own services, and raises `SEED_VERSION`. So `pnpm db:seed` and `pnpm e2e:prepare` always give a database on which every screen built so far has data. Slice 1.15 does not write the seed: it makes names and amounts consistent and describes the backdated history with a single `system.seeded` audit entry.
- **Nothing in the seed was produced by a model.** AI-shaped rows come from the replay provider with team-written cassettes and carry the sample label. No audio is seeded: seeded "voice" submissions carry a fictional transcript with engine `fixed`, and their audio attachment is a generated tone (slice 1.11).
- **Holding and companies:** the existing fictional holding and companies (`demo-construction`, `demo-roads`, `demo-mining-metals`, `demo-gold`, `demo-energy`) and accounts (`docs/ru/demo/accounts.md`).
- **Settings:** v2 proposed by the protocol office and approved by the top executive.
  - Demo deployment: `ai.enabled = true`, provider `replay`, foreign path off.
  - A holiday calendar version is approved.

| Slice | What it adds to the seed |
|---|---|
| 1.2 | one author whose consents name the older text version (for re-acceptance); one open and one answered data-subject request |
| 1.3 | topics in three languages at stages `new` and `scored` |
| 1.4 | topics routed, taken, returned for rework, rejected with reason and comment, escalated; one with a declared conflict |
| 1.5 | enough topics per stage, some overdue against the draft SLA values, for the funnel and the overdue list |
| 1.6 | a submission whose clarifying questions come from a team-written cassette; no ledger row |
| 1.7 | a score in each band; one topic with flags and a paired score; one "Not AI-assessed" by the author's choice; one "AI was unavailable" |
| 1.8 | a generated deck and a generated PDF attached to seeded submissions; one attachment in each scan state |
| 1.9 | the deck and the PDF parsed, so seeded cards have slide and page sources |
| 1.10 | a generated XLSX with a hidden sheet; a generated three-page scanned PDF |
| 1.11 | "voice" submissions as described above |
| 1.12 | the voice-plus-deck submission of the demo, drafted from its team-written cassette, with sources on every field |
| 1.13 | a Kazakh and Russian duplicate pair, a same-language pair, and one manual-only topic without a vector |
| 1.14 | topics with only originals; with a human canonical title and summary; with English added for one further field; in the test deployment, one sample translation |

- **Fixtures:** a generated fictional deck (`e2e/fixtures/demo-deck.pptx`), a fictional PDF, a fictional scanned PDF and a fictional XLSX with a hidden sheet, generated by `scripts/fixtures/` and committed with a README.

### J.2 Outline of the Russian demo script (`docs/ru/demo/stage-1.md`; written in Russian, outline here)

Each slice appends its own lines (§F.0); slice 1.15 joins them into one story.

0. What is provisional, said first:
   - transcription, with "Kazakh and mixed speech: quality not measured";
   - OCR and the scoring rules;
   - **every AI-shaped result on screen is sample output written by the team; no model produced it, and no model has passed a live evaluation**;
   - "Nothing is sent abroad".
1. The protocol office shows the approved settings v2: AI on in the demo with the replay provider, foreign path off, "No model has passed a live evaluation — the foreign path cannot be switched on".
2. An author joins with a code: consent and AI notice, the AI choice with neither option preselected, no cross-border tick.
3. The presenter records a voice note in mixed Kazakh and Russian, **live, in their own voice**:
   - the provisional transcript appears, with low-confidence parts highlighted;
   - if the transcript is poor, the presenter corrects the card by hand, which is the product's own answer.
4. The author attaches the fictional deck:
   - the check shows clean;
   - slide references appear.
5. The card review:
   - fields with source chips;
   - the language chip, which the author may change;
   - read-back of amount and company;
   - one clarifying question.

   The author confirms and gets the topic ID.
   - A live recording has no matching cassette. The card is then drafted by rules, and the topic arrives as "Not AI-assessed — AI was unavailable" (§G.4). This is said honestly.
   - The AI-shaped path is shown on the seeded voice-plus-deck submission, under the sample label.
   - A recorded clip with matching output needs a speech source the owner approves (§L item 10).
6. The protocol office:
   - sees the routing proposal and a possible duplicate;
   - writes the English title and summary;
   - confirms routing.
7. The curator, in English locale:
   - sees the title and summary in English with "Show original", and the other fields marked "Original only";
   - sees the Tema-meter on a seeded topic, labelled as draft rules and sample output: anchor reasons with verified quotes linked to slides, flags, the score without flagged content, confidence;
   - opens the conflict step, sees the parties ("Shown for the conflict check — this view is logged") and declares no conflict;
   - rejects with reason and comment, after checking the author preview.
8. The author's cabinet shows the decision, the reason in Russian and the comment.
9. The top executive's Today screen shows the funnel, the queue (one escalation, taken) and the overdue list.
10. The auditor shows the topic's log extract, the read event of the conflict step, chain status and `pnpm audit:verify`, and the transfer ledger: empty.
11. What comes next: Stage 2; the pilot blockers (human review of the legal texts, a live evaluation, audio retention, the cloud provider); the open owner and lawyer questions.

---

## K. Traceability

| ROADMAP Stage 1 criterion | Slices | Tests (planned files) |
|---|---|---|
| AC1 Web form (PWA): consent, in-browser audio recording, file upload, text input | 1.2, 1.3, 1.8, 1.11 | `tests/consent-v3.test.ts`, `e2e/consent-v3.spec.ts`, `e2e/submit-text.spec.ts`, `e2e/upload.spec.ts`, `e2e/voice.spec.ts`, `tests/upload-route.test.ts`, `tests/upload-limits.test.ts` |
| AC2 Transcription through `SttEngine` (provisional default). **Limit:** quality on Kazakh and mixed speech is not measured | 1.11 | `tests/stt-pipeline.test.ts` (generated tones; fake and fixed engines), CI job `sandbox` (the task starts in the image), `sandbox/tests/test_stt.py` (nightly smoke on public read-speech clips), `e2e/voice.spec.ts` (both labels) |
| AC3 Document text extraction with page, slide and sheet references; antivirus; sandboxed parsing | 1.8, 1.9, 1.10 | `tests/antivirus.test.ts`, `media-integration` (EICAR, over-limit and nested archives), `sandbox/tests/test_network_denied.py`, `sandbox/tests/test_locators.py`, `tests/sandbox-contract.test.ts`, `tests/sandbox-spool-permissions.test.ts`, the scanned-PDF fixture test of 1.10, `e2e/deck-sources.spec.ts`, `e2e/xlsx-hidden.spec.ts` |
| AC4 Topic card, at most three clarifying questions, author confirmation, topic ID | 1.3, 1.6, 1.12 | `tests/intake-prefill.test.ts`, `tests/clarifying-limit.test.ts`, `tests/topic-id.test.ts`, `tests/intake-db.test.ts`, `tests/topics-db.test.ts`, `tests/card-draft.test.ts`, `e2e/submit-text.spec.ts`, `e2e/stage1-demo.spec.ts` |
| AC5 Tema-meter (criterion scores, code-computed total, reasons with quotes or pages, flags, confidence); evals with at least 25 fictional cases in three languages incl. injection; eval run in CI. **Limit:** the CI run replays team-written cassettes, so every model-dependent gate is "not measured" | 1.6, 1.7 | `tests/scoring-arithmetic-parity.test.ts`, `tests/scores-db-check.test.ts`, `tests/quotes.test.ts`, `tests/confidence.test.ts`, `tests/scoring-never-blocks.test.ts`, `tests/job-redelivery.test.ts`, `tests/canonical-input.test.ts`, `tests/evals-coverage.test.ts`, `tests/evals-guard.test.ts`, `tests/evals-manifest.test.ts`, CI `evals`, `e2e/tema-meter.spec.ts`, `e2e/ai-sample-labels.spec.ts` |
| AC6 Duplicate search across past topics | 1.13 | `tests/duplicates.test.ts`, `tests/duplicates-rls.test.ts`, e2e duplicates step |
| AC7 Manual routing by the protocol office with a system proposal | 1.4 | `tests/routing-rules.test.ts`, `tests/routing-db.test.ts`, `tests/topic-moves-db.test.ts`, `e2e/human-funnel.spec.ts` |
| AC8 Curator actions (take, rework, reject with reason, escalate); conflict declaration before deciding | 1.4 | `tests/decisions-guard.test.ts`, `tests/conflict-parties-db.test.ts`, `tests/topic-moves-db.test.ts`, `tests/access-rls-parity.test.ts`, `tests/pipeline-state-parity.test.ts`, `tests/read-events.test.ts`, `e2e/human-funnel.spec.ts` |
| AC9 Author cabinet: own topics, stage, decision, reason | 1.3, 1.4 | `tests/author-decisions-fn.test.ts`, `tests/topic-extract.test.ts`, `e2e/submit-text.spec.ts`, `e2e/human-funnel.spec.ts` |
| AC10 Basic executive dashboard: funnel, decision queue, overdue list | 1.5 | `tests/dashboard.test.ts`, `tests/overdue.test.ts`, `e2e/today.spec.ts` |
| AC11 Original plus canonical English stored; card in the reader's language with "show original". **Partly met while machine translation is off:** canonical English for the title and the summary only; the other fields are shown in the original | 1.4, 1.14 | `tests/content-view.test.ts`, `tests/content-texts-db.test.ts`, `tests/no-display-text.test.ts`, `e2e/content-languages.spec.ts` |
| Demo: voice note in mixed Kazakh-Russian, deck, confirm card, decide as curator, see result as author | 1.12, 1.15 | `e2e/stage1-demo.spec.ts` |
| DoD 1 — criteria met on seed data | every slice (seed), 1.15 | `tests/seed.test.ts` (v2), `e2e/stage1-demo.spec.ts` |
| DoD 2 — tests in CI | all | CI `check`, `e2e`, `evals`, `sandbox`, `media-integration`, `compose-smoke`, each with the no-skipped-test step |
| DoD 3 — catalogs and i18n lint | all | `pnpm i18n:lint`, `tests/no-display-text.test.ts`, `tests/plan-labels.test.ts` |
| DoD 4 — audit chain verifies | all, 1.15 | `tests/audit-same-tx` harness per action, `tests/audit-bodies.test.ts`, `pnpm audit:verify` on the seed, `tests/topic-extract.test.ts` |
| DoD 5 — OBZOR, ARCHITECTURE and DATA_MODEL updated | per slice, 1.15 | `tests/data-model-doc.test.ts` (existing, extended), `tests/module-deps.test.ts` |
| DoD 6 — Russian demo script in `docs/ru/demo/` | per slice, 1.15 | `docs/ru/demo/stage-1.md`; `tests/traceability.test.ts` |
| Stage 0 open item: container run | 1.1 (first acceptance check) | CI `compose-smoke` |

**Criteria met with a stated limit.** The evidence table in `docs/ROADMAP.md` repeats these limits next to the criterion; none is reported as fully met.

- **AC2.** Real speech reaches the engine only in the bench and in the nightly smoke, on public read-speech clips. Those give sanity figures. Quality on real voice notes in Kazakh and on mixed speech is not measured (§N).
- **AC5.** The eval run in CI is a replay of team-written cassettes. Code-class gates can pass; every model-class gate, injection pairs included, is `not_measured`. No model has been evaluated (§G.5, §N).
- **AC11.** Partly met while machine translation is off, as the row says (slice 1.14; §L item 29).
- **Demo.** The voice step is a live recording by the presenter. A card from a live recording is rule-drafted; AI-shaped output is shown on seeded topics under the sample label (§J.2).
- **Every container check** (`compose-smoke`, `sandbox`, `media-integration`) is first proven on GitHub, because the build container has no Docker daemon. None is reported done before its job has been green there once (§F.0).

---

## L. Decisions needed from the owner or the lawyers (none blocks Stage 1)

Each row names the default Stage 1 runs on and the setting, policy or label that carries it. Items 20 to 31 were raised by this plan's own defaults. All open items are mirrored in `docs/OWNER_DECISIONS.md` in slice 1.1 and checked again at close-out; `docs/ru/OBZOR.md` is updated at both points.

| # | Question | Who | Conservative default meanwhile | Where it is set |
|---|---|---|---|---|
| 1 | May redacted C1 text go to a foreign model API, and is consent workable for third persons named in proposals? | Lawyers | Foreign path off; replay with team-written cassettes in the demo; production cannot switch it on without a holding-wide approved setting and an accepted live eval report | `ai.foreignPath.enabled` (holding-only) |
| 2 | Consent wording v3 and the AI notice | Lawyers | Draft wording with placeholders; production start-up refuses placeholders and unapproved wording | `src/modules/access/consent-versions/` |
| 3 | Audio retention period after confirmation | Lawyers | `null`: keep, warn, pilot blocker | `retention.audioDays` |
| 4 | Retention of transcripts, derived text, translations and abandoned submissions. No model payload is stored | Lawyers | `null`: keep, warn. The settings draft has no separate key for translations (§N) | `retention.transcriptDays`, `retention.derivedTextDays`, `retention.abandonedSubmissionDays` |
| 5 | Response deadline and legal basis for data-subject requests, including "explanation" | Lawyers | Register works; due date "not set", pilot blocker | `dataSubjectRequests.responseDays` |
| 6 | Who sees the author's identity, and when? | Owner | Working default: hidden on the curator's topic view (role and company only). Shown, with the sponsor, to the decider at the conflict-declaration step, as a logged read with its own permission. Protocol office and auditor see it, also logged. The alternative: never shown, and the declaration covers the counterparty and the initiative only, with wording that says so | Policies `topic.read_parties_for_conflict` and `topic.read_author_identity`; label `conflict.identity.logged` |
| 7 | Do authors see their Tema-meter score? | Owner | No: decision and reason only; explanation by request | Policy `score.read` |
| 8 | Track-record weight "small and visible" instead of equal weights | Owner (already open) | Equal weights (draft); the criterion uses a neutral value for everyone | `temaMeter.weights`, `temaMeter.trackRecordNeutralLevel` |
| 9 | Is the human English title and summary by the protocol office acceptable for AC11 while machine translation is off? | Owner | Yes, recorded as pending acceptance | `languages.requireHumanCanonicalSummary` |
| 10 | A speech source for fictional demo audio with matching AI-shaped output: a licence-checked text-to-speech engine, or a consenting speaker | Owner | Live recording by the presenter; rule-drafted card; "Not AI-assessed — AI was unavailable"; Tema-meter shown on seeded topics as sample output | `docs/ru/demo/stage-1.md` |
| 11 | Accept C2 proposals as manual-only before self-hosted AI exists? | Owner | No | `intake.acceptHigherLevelsManualOnly` |
| 12 | Rubric anchors and criterion wording | Owner and top executive | Draft rubric v1, labelled | `src/modules/scoring/rubrics/v1.json` |
| 13 | Must the protocol office declare conflicts before routing? | Owner | No (deciders only) | Policy and routing service |
| 14 | Upload size and volume limits per author | Owner | Draft values proposed from the 1.8 upload bench. The size limit can never exceed the ADR 0005 cap or the antivirus stream limit | `intake.maxFileBytes`, `intake.maxFilesPerSubmission`, `limits.*` |
| 15 | Zero-retention agreement with the model vendor | Owner | Not needed while the foreign path is off | ADR 0004 follow-up |
| 16 | Holiday calendar source | Owner or protocol office | Draft from an official source, approved by two persons | `config_versions` kind `calendar` |
| 17 | Duplicate weights and display threshold | Owner | Drafts tuned on fixtures | `duplicates.*` |
| 18 | Confidence formula weights | Owner | Drafts | `temaMeter.confidence.*` |
| 19 | GPL code in the sandbox image delivered to the holding. faster-whisper's PyAV wheel loads FFmpeg with the GPL libx264 and libx265 in-process; ffmpeg (GPL-3.0-or-later) and ClamAV (GPL-2.0) run as separate programs or containers (research 11 §4, §7). | Lawyers | Separate programs and containers are recorded as exceptions. In-process PyAV is not shipped until answered: whisper.cpp (MIT) is used if the bench is acceptable | `licences.allow.json`, `sandbox/pyproject.toml` |
| 20 | May a rejection reason ever be hidden from the author? | Owner | No. Stage 1 accepts only reasons that are active and visible to the author, and the author always sees reason and comment. The reason dictionary is a draft — to be approved | `tema.decisions_guard`; `rejection_reasons.visible_to_author`; the draft label on the reason picker |
| 21 | Does AI review need a consent, or only a notice? | Lawyers | Kept as a consent, the stricter of the two, with neither option preselected | Consent purpose `ai_processing`; the consent screen |
| 22 | Is team-written sample output acceptable in the demo, under its label? | Owner | Yes, always labelled "Sample output — written by the team, not produced by a model" (and "Sample translation — …"). It is never shown as recorded or machine output | Catalog keys `ai.sample.label` and `content.label.sample`; `llm_calls.output_origin` |
| 23 | May fictional eval cases be sent to a foreign model API before item 1 is answered? Who provides the key and the place for a live run? | Owner; lawyers for the first part | No. The switch is off, no key exists and no live run is made. When allowed, every call is a ledger row of kind `eval`, and only payloads of the committed case manifest pass | `ai.evals.liveEnabled` (holding-only) |
| 24 | Who accepts a live eval report? | Owner | The protocol office, at holding scope, as an audited action | Policy `eval.accept_report` |
| 25 | A manual-only topic has no embedding, so it is outside the cross-language duplicate check (amends ADR 0004 D6). Acceptable? | Owner | Yes. Text match still runs; the topic and the registry show "Cross-language duplicate check not run" | `decideAiRoute` (task `embedding`); label `duplicates.vectorNotRun` |
| 26 | Which real speech may be used to test transcription? | Owner; the research track proposes | In order: public read-speech clips fetched at run time and never committed, under a recorded licence exception; offline text-to-speech; a fictional text read by a consenting team member, kept outside the repository. Quality on Kazakh and mixed speech stays "not measured" | `evals/speech/manifest.json`; label `intake.transcript.unmeasured` |
| 27 | Who reviews the Russian and Kazakh consent and AI-notice texts, and when? | Owner (names a native reviewer); lawyers (the wording) | Machine drafts, labelled "Draft translation — awaiting human review"; production refuses to start | Review records in `src/modules/access/consent-versions/` |
| 28 | When the consent wording changes, is the earlier AI choice carried over? After a withdrawal, what happens to data already derived? | Lawyers | Not carried over: the person re-accepts and chooses again, and no model task runs on their work until then. Derived data (transcripts, extracted text, an existing score) is kept; all further model processing stops | `tema.live_consents`; the re-acceptance screen |
| 29 | Is "canonical English for the title and the summary only" acceptable for AC11 while machine translation is off? | Owner | Yes, recorded as partly met. The other fields are shown in the original, marked "Original only", unless the author or the protocol office adds English. A reader without the language sees the original first, then English | `languages.machineTranslation.enabled` (holding-only); label `content.label.originalOnly` |
| 30 | Limits that look technical but are the owner's to approve: upload size, upload-token lifetime, orphan-sweep grace, re-scan window, OCR text threshold, minimum valid runs | Owner | All draft — to be approved, on the settings screen. Re-scan window null (every clean file); orphan grace null (the sweep deletes nothing and warns); OCR threshold 1 character per page; minimum valid runs equal to the number of runs; upload size and token lifetime proposed in slice 1.8 | `intake.maxFileBytes`, `intake.uploadTokenMinutes`, `storage.orphanGraceHours`, `attachments.rescanWindowDays`, `documents.ocrMinCharsPerPage`, `temaMeter.minValidRuns` |
| 31 | Which in-country object store and cloud provider? | Owner | None chosen. File-system store in development and demo; production refuses to start without `OBJECT_STORE_IN_COUNTRY=attested` | ADR 0008; the object-store environment variables |
| 32 | Does the transfer to the companies that process the data for the operator (hosting, speech and model vendors, the messaging provider) need its own consent tick (Law 94-V Art. 7(6), Art. 8(4)(4); research 03 §11 item 24)? Added 2026-12-14 by the review of slice 1.2 | Lawyers | No separate tick. The wording `draft-2026-12-14.4` names the categories as a placeholder in square brackets; the consent screens show "Draft wording — awaiting legal review"; production refuses to start while a placeholder remains | The placeholder in `src/modules/access/consent-versions/draft-2026-12-14.4.json`; start-up check `consent_text_draft`; the draft banner (`consent.draftWording`) |
| 33 | The consent's validity term, the operator's name, BIN and address, and the categories of processors (Law 94-V Art. 8(4)(1), (3) and (4); research 03 §11 items 1, 25 and 26). Added 2026-12-14 by the review of slice 1.2 | Lawyers; the owner names the legal entity | Placeholders in square brackets in wording v4; same refusal and banner as item 32 | As item 32 |
| 34 | Is "names and contact details are removed before sending; some details may remain" an adequate disclosure for the cross-border consent, or must the remaining categories be listed (research 03 §11 item 27)? Added 2026-12-14 by the review of slice 1.2 | Lawyers | The sentence as written in wording v4. The paragraph is shown only while the foreign path is on, which it never is in Stage 1 before slice 1.7 | `consent.v3.crossBorder` in the catalogs; `tema.ai_switches().foreign_enabled` |
| 35 | Who is the second reviewer for a migration that touches the audit log (skill `audit-log`)? Three wait: `20261213110000`, `20261213150000` and `20261214190000`. Added 2026-12-14 by the review of slice 1.3; two more since slice 1.4 (2026-12-14): `20261214231000` and `20261214231200` | Owner names a person | The other steps of the procedure are done for each (additive, ADR 0007 note, verifier green against a checkpoint taken before); ADR 0007 records each as not reviewed by a second person | ADR 0007 amendments; the security fix round after Stage 1 (§N item 14) |

- **None blocks Stage 1.** Items 2, 3, 5, 27, 31, 32 and 33 sit behind production start-up refusals (§D.2), so they block a pilot. Items 1 and 23 decide whether the foreign path can ever open.

---

## M. External facts: verified, changed and still open

External facts were checked at official sources on 2026-12-12. Research 11 (`docs/research/11-stage-1-stack.md`) records what was checked, the finding, the URL and the date. It covers the earlier list's items 1–15 and 17 (except where noted below), and item 22. Earlier in this run: `pg_trgm` is a trusted extension on PostgreSQL 18 (local `pg_trgm.control`).

A fact that research 11 does not record is not treated as settled in this plan. It is marked *to verify* where it is used and listed below.

**Findings that changed this plan**
1. `@anthropic-ai/sdk` is Apache-2.0, not MIT. Pin 1.17.0. Its transitive `fast-sha256` 1.3.0 is Unlicense and needs a per-package exception (slice 1.6).
2. Docling without torch runs only its native pipeline: page text, no layout, headings or tables. The `lite` path becomes the default (ADR 0005 amendment); the research track measures what CPU torch adds.
3. faster-whisper (no release in 12 months) loads PyAV. PyAV's wheel bundles FFmpeg plus the GPL libx264 and libx265 in-process. whisper.cpp (MIT) joins the STT bench, and section L gains item 19 for the lawyers.
4. Python packages outside the allowlist: numpy, Pillow (MIT-CMU), pypdfium2, tqdm (MPL-2.0), typing_extensions (PSF-2.0), and av. The `sandbox` CI job gets a Python licence check, and `uv.lock` honours the 7-day release age.
5. LibreOffice's patched floor is 26.8.3, met by Debian trixie-security 26.8.3.1; the local Ubuntu 24.04 package (24.2) is below it. The macro and link settings are named. So the floor is enforced in the sandbox image and in production; in development and test it is a logged warning, and the local runner converts only generated fictional fixtures (§E.3).
6. pgvector stays on 0.8.7 (`pgvector/pgvector:0.8.7-pg18-trixie` by digest; local PGDG pin `0.8.7-2`). Distance-filtered queries are written as a `MATERIALIZED` CTE ahead of 1.0.
7. Object store and antivirus images: SeaweedFS 4.56 (4.57 is too young until 2026-12-14). ClamAV `1.5.5_base` by digest, because the tag that includes databases is re-pushed.
8. Uploads: `@aws-sdk/lib-storage` is added for streams of unknown length. No `proxy.ts` may match the upload route (silent truncation beyond 10 MB). The byte count is compared with the declared size.
9. The Anthropic structured-output schema subset drops numeric ranges, string lengths and most array bounds, so the gateway's Zod validation stays the authority. Effort is pinned per task. Batch and Fable models are not used for C1.
10. XLSX: openpyxl needs two loads for formulas and cached values, with `keep_links=False`.
11. Embeddings: provisional default `intfloat/multilingual-e5-large` (MIT, kk tag, ONNX int8 in the repository); `BAAI/bge-m3` is benched against it.
12. CI: runners have a 14 GB disk, so only the small Whisper model runs in CI. BuildKit's `gha` cache needs a third-party action.
13. Spike results move to `docs/research/12-stage-1-spikes.md`, because number 11 is taken.
14. Eligible versions on 2026-12-12 differ from `docs/DEPENDENCIES.md`, which lists `@anthropic-ai/sdk` 1.20.0 and `openai` 7.73.0. Neither is eligible yet; the plan uses 1.17.0 (and needs no `openai` client in Stage 1).
15. A speech sample for the bench: FLEURS is CC-BY-4.0, which is outside the allowlist. It is usable only uncommitted, with attribution, under a recorded exception; other corpora were not checked (research 11 §7). It is the first candidate of the research track.
16. Two of clamd's defaults sit exactly on the 100 MB upload cap: `StreamMaxLength` 100M and `MaxFileSize` 100M. The others are `MaxScanSize` 400M, `MaxRecursion` 17 and `MaxFiles` 10000 (research 11 §4). So the limits are set in a committed `clamd.conf` instead of inherited (slice 1.8).

**Checked locally, not external facts**
1. Inside a `SECURITY DEFINER` function `current_user` is the function's owner and `session_user` stays the login role. Checked on the local PostgreSQL 18.7 on 2026-12-13 with a temporary function in a rolled-back transaction. The `audit.append` worker rule therefore tests `session_user` (§E.1).
2. A two-commit shallow diff needs no history. Checked on 2026-12-13 in a scratch repository with git 2.43.0 and a local remote: two `git fetch --depth=1 origin <sha>` calls, then `git diff --name-only <base> <head>`, printed the one changed file. Whether GitHub serves the base commit the same way is in the list below.
3. `setpriv` and `unshare` are present in the build container (`which`, 2026-12-13). Whether `unshare -n` works on a GitHub-hosted runner is in the list below.

**Still to verify** (not checkable at an official source in this run, not recorded in research 11, or needing a bench)
1. Kazakhstan public holidays and transferred working days for the coming year (official source). Owner or protocol office; slice 1.1.
2. IIN and BIN structure and checksum algorithm (official description). Slice 1.6.
3. Kazakhstan personal-data and AI law, for the lawyers: consent content, cross-border transfer conditions, data-subject response deadlines, and the right to an explanation of automated processing. *(Partly done on 2026-12-14, review of slice 1.2: the text of the explanation right was read, research 11 §14; applicability and the period stay with the lawyers, research 03 §11 items 12 and 28.)* The current knowledge is in the `kz-data-compliance` skill and `docs/research/03-kazakhstan-law-and-hosting.md`, to be re-checked at the source.
4. Whether GPL code is acceptable in the delivered sandbox image: in-process PyAV, and ffmpeg and ClamAV as separate programs. Lawyers; section L, item 19.
5. `unshare -n` on a GitHub-hosted runner, and running the process-runner test files under `sudo` there. Passwordless sudo is verified; the commands themselves are not. Slices 1.1 and 1.1a.
    *Done on 2026-12-14 (research 12, "Slice 1.1a" and "Review fixes of slice 1.1a"):* CI run 49215197973 ran `unshare -n`, `setpriv` and the rlimits under `sudo` on `ubuntu-24.04` (util-linux 2.39.3); run 49222406120 ran the hardened chain (network, mount, IPC and UTS namespaces, `chroot`, `setpriv`, rlimits), and both files passed, 29 tests, 0 skipped.
6. The Compose `driver_opts` spelling for the tmpfs spool volume, including the `mode` option; a BuildKit local cache with `actions/cache`. Slices 1.1 and 1.9.
7. STT speed, memory and Kazakh accuracy on CPU for faster-whisper and whisper.cpp (small, turbo, large-v3), and the tool requirements for converting turbo to CTranslate2 ourselves. Research track.
8. Docling with CPU torch: installed size, speed and table quality. Research track. *(Measured 2026-12-14, research 13 §4: about 900 MB of packages and 669 MB of models, 1.1 s per page warm, 9 of 9 headings and 3 of 3 tables on one fixture; slice 1.9's note.)*
9. Embedding quality on fictional Kazakh, Russian and English duplicate pairs, and int8 ONNX speed on the target CPU. Slice 1.13.
10. That the LibreOffice settings, delivered through the per-job profile, actually stop a macro document (a test). Slice 1.9.
11. EICAR detection and the signature download size with `clamav/clamav:1.5.5_base` plus freshclam. Slice 1.8.
12. The contents of pypdfium2's `BUILD_LICENSES`, read file by file. Slice 1.9.
13. Firefox MediaRecorder formats; the Playwright microphone permission. Slice 1.11.
14. Image digests on the day of pinning, since tags move. Re-read them in each slice.
15. GitHub Actions behaviour the CI design relies on. None of it is in research 11:
    - scheduled workflows run only on the default branch;
    - ~~`github.event.before` on a push, and `github.event.pull_request.base.sha` on a pull request, name the base commit~~ — dropped in the slice 1.1 review: the base now comes from the Actions API (the newest run on the branch whose heavy jobs passed), checked on 2026-12-14;
    - GitHub serves a base commit fetched by its SHA with depth 1.

    Read the GitHub documentation, record it in `docs/research/12-stage-1-spikes.md`, and confirm in the first CI run of slice 1.1. Until then the rule "no proof means run everything" keeps the path filters safe.
    *Done on 2026-12-14 (research 12, "Review fixes of slice 1.1"):* the workflow syntax reference says scheduled workflows run on the latest commit on the default branch; CI run 49207957141 fetched its base commit by SHA with depth 1 and diffed it. A pull request's run has not been seen yet.
16. clamd option names and reply strings for the packaged 1.5.5: alert-on-exceed, the scan-time limit, the macro and encrypted-file alerts, and the reply that reports an exceeded limit. Research 05 names the options; research 11 §4 records only the five defaults above. Slice 1.8.
17. The speech source for the bench and the nightly smoke: the FLEURS licence and the exact file revisions re-read at the source before use; whether an offline text-to-speech engine with an acceptable licence has usable Russian and Kazakh voices. Research track; §L item 26. *(Verified 2026-12-14, research 13 §2: FLEURS CC BY 4.0 at revision `70bb2e84…`, clips pinned by SHA-256; offline text-to-speech usable for Russian, not as a quality source for Kazakh (37.8–54.1% WER); both engines GPL-3.0-or-later. Slice 1.11's note.)*
18. The Node binary's path in the distroless `app` image (for the Compose health check), and `docker compose up --wait` with a one-shot service. Slice 1.1.
19. Time per page to rasterise and recognise a scanned PDF page with the provisional OCR engine, to propose the draft for `documents.ocrMinCharsPerPage`. Research track; slice 1.10. *(Measured 2026-12-14, research 13 §5: 0.7–1.3 s per full page with `tessdata_fast`, 1.3–3.4 s with `tessdata_best`; draft `documents.ocrMinCharsPerPage` = 50, draft — to be approved.)*
20. The three S3 client settings of `docs/DEPENDENCIES.md` §9 against the pinned S3-compatible store. Slice 1.8, CI job `media-integration`.

---

## N. Open issues

What this plan cannot close by itself: each needs a key, real data, a person, or a run on infrastructure the build container does not have. Nothing here is hidden behind a green check: the interface labels of §A.2, the limits of §K and `docs/ru/OBZOR.md` say the same.

| # | Open issue | Why the plan cannot close it | What Stage 1 does meanwhile | What closes it |
|---|---|---|---|---|
| 1 | **No live eval run.** No model has been evaluated | There is no API key in the build container or in CI, and the lawyers have not answered §L item 1 | `tema.eval_runs` stays empty, so the production gate cannot open. Every model-class gate reports `not_measured`. The settings screen says so | The owner's answer to §L item 23, a key, a live run with a reviewed report, and an audited acceptance (§G.5) |
| 2 | **Team-written cassettes.** They prove the code around the model, not a model | No model produced any output in Stage 1 | Every such output is labelled as sample output. Only code-class gates can pass | The first live run records real cassettes (`authored: false`) |
| 3 | **Cassette upkeep.** Any change to a prompt, a schema, a model pin, hygiene, redaction, the label order or a case text invalidates the affected cassettes | It is the price of keying by the full canonical input | `pnpm evals:rekey` reports the stale ones and re-keys team-written cassettes for review; the evals guard blocks a merge without a fresh report | Nothing: a standing cost. A recorded cassette can be replaced only by a live run |
| 4 | **The Anthropic adapter is unproven against the real service** | No key | Type checks and a contract test against a local fake HTTP server | The first live run |
| 5 | **Speech quality on Kazakh and on mixed Kazakh-Russian speech is not measured** | No cleared real audio exists (ROADMAP Stage −1); agents cannot record speech | The engine runs on public read-speech clips in the bench and in the nightly smoke, for sanity figures only. The label "Kazakh and mixed speech: quality not measured" stays. The speech source itself is still to verify (§M). *(2026-12-14, research 13: verified. FLEURS works as the run-time source; the sanity figures are in slice 1.11's note. Transcript text stays out of tracked files, logs and artifacts, because the licence of the FLoRes-101 sentences is not stated.)* | Cleared real voice notes and the STT bake-off |
| 6 | **The voice demo depends on the presenter.** A live recording has no matching cassette | No recorded speech of any person is stored | Rule-drafted card and "Not AI-assessed — AI was unavailable" for the live note; the AI-shaped path on seeded topics | The owner's answer to §L item 10 |
| 7 | **OCR quality on real scans is unknown.** A text layer with a few stray characters over a scan is the known weak case of the page threshold | Fixtures are rendered text, not photographs of paper; no sample documents (ROADMAP Stage −1) | Provisional label; "No text recognised on page N"; the threshold is a draft setting. *(2026-12-14, research 13 §5: on rendered fixtures the character error rate was at most 0.6%; the proposed draft is `documents.ocrMinCharsPerPage` = 50, draft — to be approved, slice 1.10's note. What real stray text layers hold was not measured.)* | Sample documents and the OCR bake-off |
| 8 | **Container checks are first proven on GitHub.** This includes the still-open Stage 0 container run | The build container has no Docker daemon | `compose-smoke` is the first acceptance check of slice 1.1. No container check is reported done before its job is green once. The local package versions differ from the image (LibreOffice 24.2, Tesseract 5.3.4), so the run in the image is the one that counts | The first green runs of `compose-smoke`, `sandbox` and `media-integration` |
| 9 | **Process-runner tests in CI.** They need root and `unshare -n`, which a GitHub runner may not give | To verify on the runner (§M) | They run in the build container. If CI cannot run them, they go on the here-only list, and until the sandbox image exists in 1.9 the walking skeleton is proven in the build container only | The first CI run of slice 1.1a; `sandbox-smoke` from 1.9. *Closed for the process runner on 2026-12-14: CI run 49222406120 ran both files under `sudo`, 0 skipped (research 12)* |
| 10 | **CI jobs that depend on outside hosts:** freshclam's signature download, the model host and the clip host of the nightly smoke | The network is outside our control | A failed download fails the job loudly. Nothing scans with an empty database and nothing is skipped. *(2026-12-14, research 13: the clip host is Hugging Face; the fetch streams only the first 3–12 MB of each archive and checks each clip by SHA-256, so a changed clip fails too.)* | A mirror or a cache, if the failures become frequent (a decision for OPERATIONS) |
| 11 | **GitHub Actions behaviour is assumed, not recorded** (schedule on the default branch, base SHA of a push and of a pull request) | Not in research 11 (§M) | Unknown base means every heavy job runs; the evals guard uses committed hashes and needs none of it | Reading the documentation and the first CI run of slice 1.1 |
| 12 | **Legal texts are not reviewed by people.** The Russian and Kazakh consent and AI-notice texts are machine drafts; the English wording awaits the lawyers | It needs the lawyers and a native reviewer (§L items 2 and 27) | Draft labels on the screens; production refuses to start; a pilot blocker in `docs/ROADMAP.md` | The reviews, recorded per locale in the consent-version file |
| 13 | **A request in flight when a switch is turned off, or a consent withdrawn, completes** | The ledger guard runs when the row is written, immediately before the request; a request already sent cannot be recalled | The window is one call timeout. The outcome is recorded in the ledger as usual | Nothing in Stage 1. It is written into `docs/security/THREAT_MODEL.md` at close-out |
| 14 | **The no-actor path of `audit.append` for `tema_app` and `tema_auth`** — narrowed in the slice 1.1 review: without an actor, `tema_app` appends only its audit-job actions as the system and `tema_auth` only its sign-in actions (`20261213150000_audit_writer_rules.sql`). What stays: a session that sets `tema.actor_id` by hand acts as that person | The application role binds the actor; the database cannot tell a forged binding from a real one | The writer rules; the application binds the actor only from a verified session | The security fix round after Stage 1; the second reviewer of the audit migrations |
| 15 | **AC11 is partly met** while machine translation is off: English for the title and the summary only | Machine translation waits for the lawyers; nobody has accepted writing the other fields by hand | "Original only"; the original first, then English; optional "Add English" | §L items 1, 9 and 29 |
| 16 | **Manual-only topics are outside the cross-language duplicate check** | "Without AI" turns off embeddings too | Text match still runs; "Cross-language duplicate check not run" on the topic and in the registry | §L item 25 |
| 17 | **The track-record criterion has no low or high eval case** | The rule gives every author the neutral value until Stage 4 | Its rule is unit-tested; the panel says "Neutral: no history yet" | Stage 4 |
| 18 | **No retention key for translations.** The settings draft has keys for transcripts, derived text and abandoned submissions | Whether translations fall under derived text is part of the lawyers' question (§L item 4) | Null settings keep everything and warn. Translations of a clarification answer go with their segment | The lawyers' answer; then one more key or one stated rule |
| 19 | **Owner and lawyer decisions** | They are not ours to make | Conservative defaults, each carried by a setting, a policy or a label | §L |
