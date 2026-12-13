# Stage 1 implementation plan — Funnel MVP (web)

**Status:** draft for implementation, 2026-12-12. Revised the same day after the gap review; what the plan cannot close by itself is in section N.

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

- the platform rails: jobs, the worker role, adapters, the work calendar, settings v2, the health route and the compose smoke check;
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
- **Speech.** The transcription code runs on real speech in the bench and in the nightly smoke (slice 1.11), but accuracy on Kazakh and on mixed Kazakh-Russian speech is not measured. The label says so.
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

### B.1 Tables

#### Consent and rights (slice 1.2)

**`tema.consents`** (exists; amended)
- `purpose` CHECK widened to `('personal_data', 'ai_processing', 'cross_border_transfer')`.
- Trigger `tema.consents_withdraw_only`: the only allowed update is setting `withdrawn_at` from null to `now()`, by the owning user (actor = `user_id`). Everything else is refused.
- `tema.consume_access_code` keeps accepting only `personal_data` and `ai_processing` (unchanged). The cross-border purpose is recorded only at first submission, and only when the foreign path is enabled.
- RLS (unchanged): the owner sees their own rows. Protocol office and auditor see rows by scope.

**`tema.data_subject_requests`** (new). Forward-only: status `open → answered | refused`.
- `id`
- `user_id` FK users
- `company_id` FK companies. This is the author's submission company, used for the audit chain and for scope.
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
- `ai_route` jsonb: a snapshot of `decideAiRoute` per task at creation, with a `settings_version_id`.
- `consent_personal_data_id` FK consents NOT NULL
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
  - `pdf_page{page}`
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
- Constraint trigger `tema.clarifying_questions_limit`: refuses an insert when the count for the submission would exceed `intake.maxClarifyingQuestions` from `tema.effective_settings(company_id)`.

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
- `display_label` text: the encrypted original filename is stored client-side in the object metadata. The label shown is "File 1"-style plus the extension.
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
- Grants: `tema_worker` and `tema_app` may select; there is no RLS read for people.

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
- `public_id` UNIQUE CHECK `^T-[0-9]{4}-[0-9]{5,}$`
- `submission_id` UNIQUE FK
- `author_id` FK
- `author_company_id` FK: copied from `submissions.company_id`
- `company_id` FK: the current company. It is the proposed company or the holding root ("Holding / unassigned") until routed.
- `business_line_id`, `department_id`, `curator_id`: nullable
- `stage_id` FK `tema.stages`
- `state` CHECK `('active', 'returned', 'rejected')`; `frozen` and `closed` are reserved for later stages
- `open_escalation_id` FK `escalations`, nullable
- `confidentiality` smallint `1..2`
- `assessment_mode` CHECK `('pending', 'ai', 'not_ai_assessed')`
- `original_language`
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
- `owner_type` CHECK `('card', 'decision', 'clarification_answer', 'dsr_response')`
- `owner_id`
- `field` CHECK `('title', 'summary', 'ask', 'counterparty', 'author_brings', 'timeline', 'comment', 'body')`
- `locale`
- `text`
- `source_sha256`: hash of the original it derives from
- `engine` CHECK `('original', 'human', 'machine')`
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
  - the transition is allowed.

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
- `prompt_version`, `schema_version`
- `input_sha256`, `segment_ids` uuid[]
- `output` jsonb: validated output only
- `output_sha256`
- `input_tokens`, `output_tokens`
- `status` CHECK `('ok', 'schema_invalid', 'error', 'timeout', 'replay_miss')`
- `ledger_id`, nullable
- `created_at`

**`tema.transfer_ledger`** (new). Insert-only. Write-ahead: committed before the request leaves.
- `id`
- `submission_id`, `topic_id`
- `author_id`
- `consent_id` FK consents
- `level` smallint
- `destination` text: a provider label
- `task`
- `payload_sha256`
- `redacted_count` int
- `redaction_report` jsonb: counts per category
- `settings_version_id`
- `created_at`
- Guard trigger `tema.transfer_ledger_guard` refuses the row unless all of the following hold:
  - the consent is `cross_border_transfer`, `granted`, has `withdrawn_at IS NULL`, and its `user_id = author_id`;
  - `level = 1`;
  - the settings version is approved and its `ai.foreignPath.enabled` is true.

  A refusal raises SQLSTATE `TM001`. The gateway maps it to `security.boundary_violation`.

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
- `runs` smallint
- `criteria` jsonb: per criterion code:
  - `levels[]` (one per run)
  - `median`, `disagreement`
  - `score` (0–100)
  - `source` (`model | rules`)
  - `reasons[{segment_id, quote, verified}]`
- `total` smallint CHECK 0..100
- `band` CHECK `('flying', 'workable', 'raw', 'not_ours')`
- `confidence` numeric(3,2) CHECK 0..1
- `confidence_inputs` jsonb
- `flags` text[]
- `missing` jsonb: catalog keys and field codes
- `created_at`
- Trigger `tema.scores_arithmetic` recomputes the total and band from `criteria` and the weights and bands of `settings_version_id`, and refuses a mismatch (§G.3).

**`tema.eval_runs`** (new). Insert-only.
- `id`
- `mode` CHECK `('replay', 'live')`
- `provider`, `model_id`
- `rubric_version`, `prompt_versions` jsonb, `schema_version`
- `settings_sha256`
- `case_count`
- `metrics` jsonb
- `gates` jsonb: per gate `passed | failed | not_measured`
- `report_path`
- `git_commit`
- `created_at`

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

#### Jobs fallback (slice 1.1, only if needed)

**`tema.job_outbox`**. Insert-only. Used only if pg-boss `send` with `{db}` proves unusable (§E).
- `id`
- `queue`
- `payload` jsonb CHECK: keys within `('submission_id', 'topic_id', 'attachment_id', 'score_id', 'content_text_id', 'sha256', 'revision', 'trigger')`
- `created_at`
- `dispatched_at` (a one-time update)

#### Dictionary and config changes

- **`tema.stages`.** Add `system boolean NOT NULL DEFAULT false`. Mark the nine seeded codes as system. Trigger: a system stage cannot be deactivated or have its code changed; names and sort order stay editable. Update `tema.dictionary_revision_matches_row`.
- **`tema.business_lines`.** Add `keywords_i18n jsonb NOT NULL DEFAULT '{}'`, used by routing rules. Revisions are handled as for the other columns.
- **`tema.config_versions.kind`.** CHECK widened to `('settings', 'calendar')`. The calendar version stores holiday and working-day exceptions; draft — to be approved (§D, `WorkCalendar`).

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
| `assess` | `new` / active | `scored` / active | system (score stored, or `not_ai_assessed` marked) | `topic.assessed` |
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

Submission states (pre-topic) are in §B.1. Their audit actions are:
- `submission.created`
- `submission.processing_started`
- `submission.clarification_requested`
- `submission.ready_for_confirmation`
- `submission.abandoned`
- `submission.failed`

`submission.confirmed` is not used: confirmation is `topic.registered`.

### B.3 Topic ID

- **Format:** `T-YYYY-NNNNN`, e.g. `T-2026-00042`. It is zero-padded to five digits and grows beyond five without a format change.
- **Year:** the calendar year in the settings time zone (`timeZone`, draft value `Asia/Almaty`) at confirmation, computed in SQL as `extract(year FROM now() AT TIME ZONE <tz>)`.
- **Counter:** one per year per deployment, in `tema.topic_counters`, gapless for committed topics (§B.1).

Tests:
- at least 20 concurrent confirmations, a quarter of them forced to roll back, produce contiguous numbers;
- year rollover at local midnight, using the tz database (no hard-coded offset);
- the format CHECK.

### B.4 RLS intent for topic-related tables

| Role | Topics visible |
|---|---|
| author | `author_id = tema.actor_id()`. Decisions and reasons only through `tema.author_topic_decisions(topic_id)` (SECURITY DEFINER). It returns kind, reason `name_i18n`, comment texts and time; it never returns the decider's identity, only their role. |
| protocol_office, top_executive, auditor | `company_id = ANY(tema.actor_role_company_ids(ARRAY[role]))` and `confidentiality <= tema.actor_role_max_level(company_id, ARRAY[role])`. This includes unrouted topics whose `company_id` is the proposed company or the holding root. |
| curator | As above and `routed_at IS NOT NULL`. Where the membership has `business_line_id`, it must match. |
| department_member | As curator and `department_id` matches the membership. Read-only in Stage 1. |
| finance_confirmer | None in Stage 1. |

- **Child tables** (segments, attachments, card versions, scores, decisions, declarations, routing, duplicates, content texts) use `EXISTS (SELECT 1 FROM tema.topics t WHERE …)` on the same predicate. Before a topic exists, they use the submission predicate.
- **Author identity.**
  - Curators and department members see the author as a role and company label only. The topic view calls `tema.topic_author_label(topic_id)`.
  - Protocol office and auditor see the identity, through `topic.read_author_identity`.
  - This default is an owner question (§L).

### B.5 Versioning (nothing overwritten)

**Card**
- Drafts are revisions; confirmed cards are `topic_card_versions`.
- Free text is in `content_texts`, with one original per field and translations keyed by source hash.

**Scores**
- Re-scoring inserts a new row with `supersedes_id`. A unique index ensures each score is superseded at most once.
- There is no updatable `superseded_by` column.

**Configuration**
- Settings and calendar are `config_versions` rows plus `config_approvals`. Self-approval is already refused in the database.
- Settings v2 is a new schema version. Stored v1 rows are not rewritten: `upgradeSettings()` adds the v2 defaults in code when reading.
- `tema.effective_settings` keeps its rule: the first holding-wide draft applies until one is approved.
- AI switches are honoured only when `approved = true`.

**Rubric and prompts**
- Files are versioned in git (`src/modules/scoring/rubrics/v1.json`, `src/modules/llm/prompts/<task>.v<N>.md`).
- The version and SHA-256 are stored on every `llm_calls` and `scores` row.

**Pipeline and evidence**
- Pipeline history: transitions, routing events, decisions, declarations and escalations are insert-only.
- Media-derived data: transcripts and extractions are keyed by engine or parser version. Re-processing adds rows.

---

## C. Permissions

New actions in `src/modules/access/policy.ts`, `ACTIONS`:

- Staff roles count only with 2FA, as today.
- `Resource` gains `level?: 1 | 2 | 3`, compared with the membership's `max_confidentiality`.
- Owner-only actions are added to `OWNER_ONLY_FOR`.

Every server action calls `authorize(actor, action, resource)`, and RLS enforces the same rules again in the database.

| Action | Roles | Scope | Owner-only for author |
|---|---|---|---|
| `submission.create` | author | own membership company | yes |
| `submission.read` | author; protocol_office (metadata) | own; company scope | yes (author) |
| `submission.edit` | author | own, before confirmation | yes |
| `submission.confirm` | author | own | yes |
| `attachment.upload` | author | own submission, before confirmation | yes |
| `attachment.read` (view segments, download clean original) | author (own); staff with topic visibility | §B.4 | yes (author) |
| `topic.read` | author (own); all staff roles except finance_confirmer | §B.4 | yes (author) |
| `topic.read_author_identity` | protocol_office, auditor | company scope | — |
| `topic.route` | protocol_office | company of `topics.company_id`, or holding scope | — |
| `topic.write_canonical` | protocol_office | as `topic.route` | — |
| `topic.declare_conflict` | curator, top_executive | visible topics | — |
| `topic.decide` (take, rework, reject) | curator (routed to them, or line scope); top_executive (escalated, company scope) | §B.4 | — |
| `topic.escalate` | curator | as `topic.decide` | — |
| `topic.resubmit` | author | own, state returned | yes |
| `topic.mark_meeting` | curator, top_executive | visible topics | — |
| `score.read` | curator, department_member, protocol_office, top_executive, auditor | topic visibility | — (authors do not see the score in Stage 1; §L) |
| `score.rescore` | protocol_office | company scope | — |
| `dashboard.read` | top_executive, protocol_office | company scope | — |
| `registry.read` | protocol_office, top_executive, auditor | company scope | — |
| `ledger.read` | auditor, protocol_office | company scope | — |
| `eval.read` | auditor, protocol_office | holding | — |
| `consent.withdraw` | any signed-in user | own | yes |
| `dsr.create` | any signed-in user | own | yes |
| `dsr.handle` | protocol_office | company scope | — |
| `content.translate` | any reader with topic visibility | topic visibility | — |

- **Company scoping.** Scope is role-scoped and includes descendants, as in `tema.actor_role_company_ids`.
- **Routing and declarations.** The protocol office of the holding can route any unassigned topic. A company protocol office can route topics whose proposed company is theirs. Protocol office routing does not need a conflict declaration in Stage 1 (owner question, §L).

---

## D. Ports and adapters

### D.1 Module dependencies

New `docs/ARCHITECTURE.md` §4 table, enforced by `tests/module-deps.test.ts` from slice 1.1. The test parses `import` statements under `src/modules/*` and fails on an edge the table does not list.

| Module | May depend on |
|---|---|
| `access` | `audit` |
| `audit` | — |
| `config` | `audit`, `i18n` |
| `i18n` | — (the edge `i18n → llm` is removed; content translation moves to `content`) |
| `llm` | `audit`, `config` |
| `intake` | `access`, `audit`, `config`, `llm`, `pipeline` |
| `stt` | — |
| `documents` | — |
| `pipeline` | `access`, `audit`, `config` |
| `routing` | `audit`, `config`, `pipeline` |
| `scoring` | `audit`, `config`, `intake`, `llm` |
| `content` (new) | `audit`, `config`, `i18n`, `llm` |
| `analytics` | `access`, `config` (read models only) |
| `channels`, `agent`, `money` | unchanged; not built in Stage 1 |

- **Worker job handlers** (`src/worker/jobs/*`) are composition roots. They may import any module plus `src/platform/*`.
- **Apps** (`src/app/*`) import modules only through each module's `index.ts`.

### D.2 Ports

Adapters are selected in `src/platform/adapters.ts` from the environment. Production start-up (`src/platform/startup-checks.ts`) refuses to start if any of the following holds:
- a `replay` or `fake` adapter is configured;
- `OBJECT_STORE_IN_COUNTRY` is not `attested`;
- a pilot blocker remains:
  - LibreOffice is below the patched floor: 26.8.3 on 2026-12-12, read from `soffice --version` (research 11 §5). Re-read the vendor advisories at every sandbox image rebuild;
  - the consent text still has placeholders;
  - `retention.audioDays` or `dataSubjectRequests.responseDays` is null;
  - the foreign flag is on without an approved settings version;
- a provider or model is enabled without a passing `live` row in `tema.eval_runs` for that exact model ID.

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

- Production: `PgBossJobQueue`. It calls pg-boss `send(name, data, { db, singletonKey, … })` inside the caller's transaction. The `db` option takes an `executeSql`-style adapter over our transaction. Verified in the installed 12.41.0: `SendOptions` includes `db?: IDatabase` with `executeSql(text, values)`, plus `singletonKey`, `startAfter` and `deadLetter` (research 11 §1).
- Test: `InMemoryJobQueue`, which records sends and drops them on rollback.
- `JobPayload<Q>` is a Zod schema per queue. It allows only UUIDs, hex SHA-256, integer revisions and the `trigger` enum (`tests/job-payloads.test.ts`).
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
- ClamAV (GPL-2.0) runs as a separate container, so its licence stays outside our code. It is recorded as a container-level exception (ADR 0005).
- Test: `FakeScanner`, which flags the EICAR test string.
- Runs in the worker. Never crosses the border.

**`SandboxRunner`** (`src/modules/documents/runner/port.ts`)

```ts
export type SandboxTaskKind = 'detect' | 'pdf.extract' | 'office.render_extract' | 'xlsx.extract' | 'image.ocr' | 'audio.transcribe' | 'text.embed';
export interface SandboxRunner {
  run<K extends SandboxTaskKind>(t: { kind: K; jobId: string; input: SandboxInput<K>; limits: SandboxLimits; signal: AbortSignal }): Promise<SandboxResult<K>>;
}
```

- Contract: Zod schemas in `src/modules/documents/contract.ts`. JSON Schema is generated into `contracts/sandbox/*.schema.json` (`z.toJSONSchema` in the installed Zod 4.6.7, verified: draft 2020-12 output with `additionalProperties: false`; research 11 §1). Python validates with the same files. `pnpm contracts:check` fails on drift.
- Production (compose): `SpoolSandboxRunner`. It writes `spool/<jobId>/request.json` and the decrypted input to a shared tmpfs volume, waits for `result.json` or the timeout, then removes the directory.
- Local without Docker: `ProcessSandboxRunner`. It spawns `uv run` inside `unshare -n` (works as root here) with rlimits.
  - When it is not root, development refuses unless `SANDBOX_ALLOW_UNISOLATED=1` and `TEMA_DEPLOYMENT=development`.
  - Production and test refuse that flag.
- Test: `FakeSandboxRunner`, which returns fixtures keyed by input SHA-256.
- Runs in the worker plus the sandbox container. Never crosses the border.

**`DocumentParser`** (`src/modules/documents/port.ts`). This is the domain view over the sandbox tasks.

```ts
export type Locator =
  | { kind: 'typed'; paragraph: number } | { kind: 'audio'; startMs: number; endMs: number }
  | { kind: 'pdf_page'; page: number } | { kind: 'slide'; slide: number }
  | { kind: 'docx_page_rendered'; page: number; headingPath: string[] }
  | { kind: 'sheet_range'; sheet: string; range: string } | { kind: 'image'; page?: number };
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
- Test: `FakeSttEngine`, which returns fixed segments keyed by audio SHA-256.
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
- Demo, CI and development: `ReplayProvider`. It reads `evals/cassettes/<provider>/<model>/<task>/<input_sha256>.json`. A miss returns `replay_miss`, never invented output.
- Unit tests: `ScriptedFakeProvider`.
- Only `src/modules/llm/gateway.ts` may import `providers/anthropic.ts` (`tests/llm-import-boundary.test.ts`).
- Runs in the worker. This is the only adapter that may cross the border: C1 only, redacted text only, through the ledger.

**`LlmGateway`** (`src/modules/llm/gateway.ts`). This is the only entry point for model calls.

```ts
declare const textSegmentBrand: unique symbol;
export type TextSegment = { readonly id: string; readonly text: string; readonly locator: Locator; readonly [textSegmentBrand]: true };
export interface GatewayCall<T> {
  task: LlmTask; route: AiRoute; level: 1 | 2; authorId: string; submissionId: string; topicId?: string;
  segments: readonly TextSegment[]; schema: z.ZodType<T>; promptVersion: string;
}
export interface LlmGateway { run<T>(c: GatewayCall<T>, signal: AbortSignal): Promise<{ status: 'ok'; output: T; callId: string } | { status: 'off' | 'replay_miss' | 'schema_invalid' | 'error'; callId: string | null }>; }
```

- `TextSegment` values are created only by `intake/segments.ts`, from `content_segments` rows that are not hidden.
- The type-level test `tests/llm-gateway-types.test.ts` uses `@ts-expect-error` to prove that a raw string, a `Buffer` or an audio reference is rejected.

**`Redactor`** (`src/modules/llm/redact/index.ts`)

```ts
export type RedactionCategory = 'person' | 'phone' | 'email' | 'iin_bin' | 'iban' | 'document_number' | 'address_line';
export interface Redactor { redact(s: readonly TextSegment[]): { segments: readonly RedactedSegment[]; report: Record<RedactionCategory, number>; restore(text: string): string }; }
```

- In-country, rule-based.
- `restore` keeps its map only in memory for the job's lifetime. It is used to fill placeholders back into the card fields locally.

**`Embedder`** (`src/modules/scoring/embed.ts`)

```ts
export interface Embedder { readonly model: string; readonly modelSha256: string; readonly dimensions: 1024; embed(t: readonly TextSegment[], signal: AbortSignal): Promise<Float32Array[]>; }
```

- Production: `SandboxEmbedder`, a 1,024-dimension multilingual model on CPU through ONNX Runtime (ADR 0004 D6; research 11 §8):
  - provisional default `intfloat/multilingual-e5-large`: MIT, kk among its language tags, ONNX fp32 and int8 files in the repository, 512-token window, inputs prefixed `query: ` or `passage: `;
  - `BAAI/bge-m3` (MIT, up to 8,192 tokens) is benched against it;
  - runtime `onnxruntime` 1.32.0 (MIT) with `tokenizers` 0.23.3 (Apache-2.0).
- Test: `HashingEmbedder`, which is deterministic.
- Never crosses the border.

**`Translator`** (`src/modules/content/translate.ts`)

```ts
export interface Translator { readonly engine: 'none' | 'llm'; translate(i: { text: TextSegment; from: string; to: 'en' | 'ru' | 'kk'; signal: AbortSignal }): Promise<{ text: string; engineDetail: string } | null>; }
```

- `NoTranslator`, the default, returns `null`. That triggers the human canonical summary path.
- `LlmTranslator` goes through the gateway task `translation`: C1, the foreign path, consent and approved settings are all required.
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
export type AiRoute = { kind: 'off'; reason: 'manual_only' | 'no_ai_consent' | 'settings_off' | 'settings_unapproved' | 'level' | 'no_provider' | 'task_off' }
  | { kind: 'replay' } | { kind: 'self_hosted' } | { kind: 'foreign'; provider: 'anthropic' };
export interface AiRouteInput {
  task: AiTask; level: 1 | 2 | 3; manualOnly: boolean;
  consents: { aiProcessing: boolean; crossBorderTransfer: boolean };
  settings: { approved: boolean; aiEnabled: boolean; taskEnabled: boolean; foreignEnabled: boolean };
  deployment: 'development' | 'test' | 'demo' | 'production';
  available: { replay: boolean; selfHosted: boolean; foreign: boolean };
}
export function decideAiRoute(i: AiRouteInput): AiRoute;
```

The rules are checked in this order.
1. `manualOnly` → off.
2. No `aiProcessing` consent → off.
3. AI not enabled, or not approved → off.
4. Task off → off.
5. Level 3 → off. Level 2 → off for every task: the self-hosted LLM does not exist, and C2 is manual-only in Stage 1.
6. `stt`, `ocr` and `embedding` → `self_hosted` if available, else off.
7. LLM tasks:
   - `replay`, if available and the deployment is not production;
   - else `foreign`, if level 1, `foreignEnabled`, cross-border consent and provider available;
   - else off.

"Without AI" therefore turns off every model task, including STT, OCR, embeddings and machine translation. The author then types text, a human reads scans, and duplicates use text match only.

---

## E. Workers and jobs

### E.1 Roles and registry

- **Database roles.**
  - `tema_worker` is a new, fifth database role. `pnpm db:bootstrap` creates it from `DATABASE_WORKER_URL`; CI and compose environments are updated.
  - It is used only by the new pipeline handlers. The existing `audit.checkpoint` and `audit.verify` jobs stay on `tema_app`.
  - `tema_worker` grants:
    - INSERT on the derived tables;
    - UPDATE of the forward-only status columns;
    - EXECUTE on `audit.append`, `tema.effective_settings` and the guard functions;
    - USAGE on schema `pgboss`;
    - no access to `auth_*` tables, `access_codes` or users' personal columns beyond IDs.
- **Registry.** `src/worker/jobs/index.ts` is split into:
  - `audit-jobs.ts`, existing and unchanged;
  - `pipeline-jobs.ts`, new, with handlers given a `tema_worker` database handle.
- **Handlers** are plain functions that tests call directly, as today.

### E.2 Queues

The options are technical defaults in `src/worker/jobs/pipeline-settings.ts`, tuned from the benches; they are not business numbers. Every queue has a `<name>.dead` dead-letter queue (pg-boss `deadLetter`, a job and queue option in the installed 12.41.0; research 11 §1). Its handler sets the terminal status and writes the audit entry; there is no separate sweep job.

| Queue | Payload | Singleton key (idempotency) | Retries | Timeout | Concurrency | Result written |
|---|---|---|---|---|---|---|
| `intake.scan` | `{attachment_id, sha256, trigger}` | `scan:<attachment_id>` | 3, backoff | scan bench × 3 | `WORKER_MEDIA_CONCURRENCY` (default 1) | `attachments.scan_status`; on clean, enqueue `intake.parse` or `intake.transcribe` in the same transaction |
| `intake.parse` | `{attachment_id, sha256, trigger}` | `parse:<attachment_id>:<parser_version>` | 2 | parse bench × 3 | 1 | `document_extractions` and `content_segments`; dead letter → `parse_status failed` |
| `intake.transcribe` | `{attachment_id, sha256, trigger}` | `stt:<attachment_id>:<engine_version>` | 2 | STT bench real-time factor × duration × 3 | 1 | `transcripts` and segments; dead letter → `submission.failed` unless text exists |
| `intake.draft_card` | `{submission_id, sha256, trigger}` (hash of the segment set) | `card:<submission_id>:<sha256>` | 2 | 120 s (technical) | 2 | `card_drafts`, `clarifying_questions`; submission state |
| `scoring.score` | `{topic_id, revision, trigger}` | `score:<topic_id>:<revision>` | 2 | 300 s (technical) | 2 | `scores`, paired score; transition `assess` |
| `duplicates.search` | `{topic_id, revision, trigger}` | `dup:<topic_id>:<revision>` | 2 | 60 s | 2 | `topic_embeddings`, `duplicate_candidates` |
| `content.translate` | `{content_text_id, trigger}` with the target locale in the trigger enum | `tr:<content_text_id>:<locale>` | 2 | 60 s | 2 | `content_texts` (`engine 'machine'`) |
| `attachments.rescan` | `{attachment_id, sha256, trigger}` | `rescan:<attachment_id>:<db_version>` | 3 | as scan | 1 | `infected_after_release` and quarantine |
| `retention.sweep` | `{trigger}` (scheduled daily) | `retention:<local date>` | 3 | 600 s | 1 | deletes objects; sets `deleted_at`; audit counts |
| `storage.orphan_sweep` | `{trigger}` (scheduled weekly) | `orphans:<ISO week>` | 3 | 600 s | 1 | deletes objects with no database row older than a grace period |
| `llm.ledger_reconcile` | `{trigger}` (scheduled every 15 min) | `ledger:<slot>` | 3 | 60 s | 1 | `transfer_outcomes` `unknown` for pending rows older than the call timeout |

- **Idempotency.** Result tables carry UNIQUE keys on (subject, engine or parser version). Handlers use `INSERT … ON CONFLICT DO NOTHING` and re-read. Topic transitions check the expected `revision`, so a duplicate run cannot move a topic twice.
- **Enqueueing.** Every enqueue happens in the same transaction as the state change that causes it: `send` with `{db}`.
  - **Fallback.** If the pinned pg-boss cannot do this, rows go to `tema.job_outbox`, whose payload CHECK applies. A dispatcher loop in the worker sends them and sets `dispatched_at`.
  - **Payload guard.** On the primary path the guard is Zod in code plus `tests/job-payloads.test.ts`. A CHECK on pg-boss internal tables would be fragile.

### E.3 Python sandbox

- **Code.**
  - `sandbox/`: a uv project with `sandbox/pyproject.toml` and `sandbox/uv.lock`.
  - Package `sandbox/tema_sandbox/`: `main.py`, `contract.py`, `hygiene.py`, and `tasks/{detect,pdf,office,xlsx,image,ocr,stt,embed}.py`.
- **Models.**
  - `models.lock.json` lists for each model: repository, revision, file, SHA-256 and licence.
  - `pnpm models:fetch` (`src/cli/models-fetch.ts`) downloads, verifies and fails closed.
  - The sandbox refuses to load a model file whose hash is not in the lock.
- **Compose service `sandbox`:**
  - image built from `sandbox/Dockerfile`, based on `python:3.13-slim-trixie` pinned by digest (the 2026-11-28 build is eligible). Its system packages come from Debian trixie: LibreOffice 26.8.3.1 from trixie-security, Tesseract 5.5.0 with `tesseract-ocr-kaz`, and ffmpeg 7.1.6 (research 11 §5, §6, §11);
  - `network_mode: none`, `read_only: true`, `user: "10001:10001"`;
  - `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`;
  - `pids_limit`, `mem_limit` and `cpus` from the benches;
  - `tmpfs: /tmp`;
  - volume `spool`, a tmpfs-backed named volume. The local driver takes `type=tmpfs`, `device=tmpfs` and `o=size=…,uid=10001` (Docker CLI reference; research 11 §11); the Compose `driver_opts` spelling is still to verify;
  - a read-only `models` volume.
- **Process model.**
  - An agent loop watches `spool/*/request.json` and processes one job at a time.
  - Each task runs in a child process with `RLIMIT_AS`, `RLIMIT_CPU`, `RLIMIT_FSIZE` and `RLIMIT_NOFILE`, plus a wall-clock kill.
  - Output size caps apply: total bytes, segment count and per-segment length. Results over a cap are refused with `failed: output_cap`.
- **Local without Docker.** `ProcessSandboxRunner` runs the same agent entry point once per job, under `unshare -n` and the same rlimits.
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
- registers new audit actions in `src/modules/audit/actions.ts`;
- proves "audit in the same transaction" with the shared harness `tests/support/audit-same-tx.ts`: force a rollback and assert no row and no entry; on success assert exactly the expected action;
- updates `docs/DATA_MODEL.md` §7 when it migrates and `docs/ARCHITECTURE.md` when it adds a module edge or port;
- adds English catalog keys first, with Russian and Kazakh as machine drafts flagged for review.

**Reviews.**
- The `code-review` skill runs on every slice diff.
- The `security-review` skill runs at the end of 1.8, 1.9, 1.11 and 1.15.
- Skills to load by area: `db-migrations`, `audit-log`, `kz-data-compliance`, `i18n-workflow`, `tema-meter-evals`, `stt-multilingual`, `mobile-dashboard-ux`.

**Capacity.**
- One workflow per slice, run in order; at most two agents at a time.
- An L slice is split into two tracks:
  - Track A: contract first — migration, types and port interfaces, merged first.
  - Track B: UI or adapters, built against the contract.
- Target size: about 1,500 changed lines per track (estimate). Larger diffs split into a follow-up slice with its own green gate.

**Security.**
- No user content in logs. From 1.3 on, `tests/no-content-in-logs.test.ts` puts canary strings through every new path, captures pino output and asserts the canaries are absent. Filenames are never logged.

### Slice 1.1 — Platform rails (M)

**Goal.** Give every later slice transactional jobs, the worker role, adapter selection with production refusal, a work calendar and settings v2. Close the open Stage 0 item, the container run.

**Demo.**
1. The protocol office opens Office → Settings. It sees version 2 with a new AI section: every switch off, "Draft — to be approved", "Nothing is sent abroad". It proposes the version.
2. The top executive approves it. Self-approval is refused, as today.
3. CI shows the `compose-smoke` job green.

**Modules and files.**
- `src/platform/jobs.ts` (`JobQueue`, `PgBossJobQueue`, `InMemoryJobQueue`)
- `src/platform/adapters.ts`
- `src/platform/startup-checks.ts`
- `src/platform/work-calendar.ts`
- `src/worker/jobs/audit-jobs.ts` and `src/worker/jobs/pipeline-jobs.ts` (split of `index.ts`)
- `src/worker/main.ts`: two database handles
- `src/modules/config/settings-schema.ts`: v2 schema, `DRAFT_SETTINGS_V2`, `upgradeSettings()`
- `src/app/office/settings/*`: AI, limits, retention and languages sections
- `src/cli/db-bootstrap.ts`: fifth role
- `.env.example`, `compose.yaml`: `DATABASE_WORKER_URL`, adapter variables
- `.github/workflows/ci.yml`:
  - job `compose-smoke`: build, `docker compose up -d`, wait for health, `curl` the app health route, run `pnpm audit:verify` inside the app container, `docker compose down -v`;
  - path filter by a `git diff --name-only` step, plus a nightly `schedule`.
- `tests/module-deps.test.ts`
- `docs/ARCHITECTURE.md` §4 and §5

**Migrations.**
- `2026121XXXXXXX_worker_role_grants.sql`: grants for `tema_worker`. The role itself is created by bootstrap.
- `2026121XXXXXXX_config_calendar.sql`: widen `config_versions.kind` to include `calendar`.

**Settings v2 keys.** All are draft — to be approved, and live in `DRAFT_SETTINGS_V2`.

| Key | Draft value | Source |
|---|---|---|
| `schemaVersion` | `2` | — |
| `ai.enabled` | `false` | — |
| `ai.foreignPath.enabled` | `false` | — |
| `ai.tasks.{cardExtraction,clarifyingSelection,injectionScreen,criterionScoring,translation,stt,ocr,embedding}.enabled` | `true` (only effective under `ai.enabled`) | — |
| `intake.acceptHigherLevelsManualOnly` | `false` | — |
| `intake.maxAudioSeconds` | `180` | PRODUCT IN-3 "target ≤ 3 min" |
| `intake.maxFileBytes`, `intake.maxFilesPerSubmission` | from the 1.8 bench | — |
| `limits.openSubmissionsPerAuthor`, `limits.uploadsPerAuthorPerDay`, `limits.bytesPerAuthorPerDay` | from the 1.8 bench | — |
| `temaMeter.runs` | `3` | ADR 0011 D4 |
| `temaMeter.rubricVersion` | `"v1"` | — |
| `temaMeter.trackRecordNeutralLevel` | `2` (scale midpoint) | ADR 0011 D6 "neutral value" |
| `temaMeter.confidence.{agreementWeight,coverageWeight,quoteWeight}` | set in 1.7 | — |
| `duplicates.{trigramWeight,textWeight,vectorWeight,structuredWeight,showThreshold}` | set in 1.13 | — |
| `languages.contentLocales` | `["kk","ru","en"]` | — |
| `languages.machineTranslation.enabled` | `false` | — |
| `languages.requireHumanCanonicalSummary` | `true` | — |
| `retention.{transcriptDays,derivedTextDays,llmPayloadDays,abandonedSubmissionDays}` | `null` (lawyers; null means keep and warn) | — |
| `dataSubjectRequests.responseDays` | `null` (lawyers) | — |

**New dependencies.** None. pg-boss is already present, and the installed 12.41.0 supports `send` with `{db}` and `deadLetter` (verified; research 11 §1).

**Audit actions.** `config.proposed`, `config.approved` (existing), now also for `calendar`.

**Catalog key areas.** `office.settings.ai.*`, `office.settings.limits.*`, `office.settings.languages.*`, `office.retention.*`, `privacy.nothingAbroad`, `office.calendar.*`.

**Tests.**
- Unit:
  - `job-payloads` (Zod rejects free text);
  - `adapters` (production refuses `fake`, `replay` and `FsObjectStore`);
  - `startup-checks` (each refusal);
  - `work-calendar` (weekend, holiday, transferred working day, time-zone boundary);
  - `settings-upgrade` (v1 to v2 is idempotent, and v1 stored rows are untouched).
- DB:
  - `tema_worker` cannot select `auth_accounts` or `access_codes`, or update audit tables;
  - a job sent in a rolled-back transaction does not exist;
  - `effective_settings` still returns the first draft until approval;
  - an unapproved v2 with `ai.enabled = true` yields "settings_unapproved" from `decideAiRoute`. The pure function lands in 1.2; here the fixture only covers the settings reader.
- e2e: `e2e/settings-v2-approval.spec.ts` at 360 px, two people.
- CI: `compose-smoke`.

**ROADMAP criteria closed.** Stage 0 "containerised local run with one command"; DoD 2 for the new jobs.

**Risks and mitigations.**
- The pg-boss `{db}` option behaves differently from the research notes → use the outbox fallback (§B.1).
- `compose-smoke` exceeds the CI budget → path filter plus nightly; image layer caching is optional. BuildKit's `gha` cache needs a third-party action to expose the runtime token, so the candidate is `actions/cache` with a local BuildKit cache (to verify; research 11 §11).
- The settings screen grows → collapse sections; e2e at 360 px.

**Size.** M.

### Slice 1.2 — Consent v3, one AI-route function, rights register (M), plus research track B

**Goal.** No content can enter before the consent, AI notice and routing rules exist.

**Demo.**
1. A new author redeems a code and starts the first submission.
2. They see the AI notice ("AI drafts a card and gives an advisory score; a person decides") and an optional tick for AI processing. There is no cross-border tick; instead the screen shows "Nothing is sent abroad".
3. In Cabinet → Privacy they withdraw AI processing. The register shows a "withdrawal" request, answered automatically.
4. They file an "explanation" request. The protocol office sees it in Office → Requests, with "Due date not set — legal input pending".

**Modules and files.**
- `src/modules/access/consent-versions/draft-<date>.3.json` (wording v3, with placeholders marked)
- `src/modules/access/consent.ts` (`recordSubmissionConsents`, `withdrawConsent`)
- `src/modules/access/dsr.ts`
- `src/modules/llm/route.ts` (`decideAiRoute`)
- `src/app/(author)/submit/consent/*`
- `src/app/(author)/cabinet/privacy/*`
- `src/app/office/requests/*`

**Migrations.**
- `…_consent_v3.sql`: widen the purpose CHECK; add the withdraw-only trigger.
- `…_data_subject_requests.sql`: table, RLS and grants.

**New dependencies.** None.

**Audit actions.** `consent.recorded`, `consent.withdrawn` (existing), `dsr.received`, `dsr.answered`, `dsr.refused`.

**Catalog key areas.** `consent.v3.*`, `ai.notice.*`, `privacy.*`, `dsr.*`, `office.requests.*`.

**Tests.**
- Unit: `ai-route.test.ts`, a full table over task × level × consents × settings (approved, on, task) × manual-only × deployment × availability. It asserts that "without AI" makes every task, STT, OCR, embedding and translation included, `off`.
- DB:
  - a withdrawal can only be made by the owner, only once, and only by setting `withdrawn_at`;
  - `cross_border_transfer` rows are accepted only with `granted` and the current text version;
  - DSR RLS (an author cannot see another author's requests);
  - a status change is forward-only;
  - audit in the same transaction.
- e2e: `e2e/consent-v3.spec.ts` at 360 px (notice shown, no cross-border tick, withdrawal works).

**Track B (research only, no product code).** Record each spike in `docs/research/12-stage-1-spikes.md`, with sources and dates. Number 11 already holds the verification of external facts (`docs/research/11-stage-1-stack.md`). Each spike answers one question:
- the CPU real-time factor and memory of faster-whisper and whisper.cpp, by model (small, turbo, large-v3) and quantisation. The sample is a fictional text read by a consenting team member, so no third-party licence is involved. FLEURS (CC-BY-4.0) may be used only uncommitted, under a recorded exception (research 11 §7);
- what CPU torch adds to Docling (installed size, speed, table quality) against the lite path. Already verified: without torch only `NativePdfPipeline` runs, giving page text without layout, headings or tables (research 11 §5).

Answered on 2026-12-12, no spike needed (research 11):
- PostgreSQL 18 image with pgvector: `pgvector/pgvector:0.8.7-pg18-trixie` (§3);
- LibreOffice floor: 26.8.3, met by Debian trixie-security 26.8.3.1 (§5);
- Tesseract `kaz` traineddata: in tessdata, tessdata_fast and tessdata_best, Apache-2.0 (§6).

**ROADMAP criteria closed.** AC1, consent part.

**Risks and mitigations.**
- The consent wording changes after legal review → the text is versioned and the placeholders block production start-up.
- The DSR deadline is unknown → null, with a warning, and listed as a pilot blocker.

**Size.** M.

### Slice 1.3 — Topic core: text intake, card, confirmation, topic ID, cabinet (L)

**Goal.**
1. An author submits a typed proposal and gets a card prefilled by deterministic rules.
2. They answer up to the configured number of clarifying questions (rule-chosen, from the catalog), choose C1 and confirm.
3. They receive a topic ID and see the topic in their cabinet.
4. The topic shows "Not AI-assessed" until 1.7.

**Demo.**
1. An author types a fictional proposal in Russian that includes an amount ("15 млн тенге") and a date ("до марта 2027").
2. The card prefills amount, currency, date and a company matched from the dictionary.
3. One clarifying question asks for the ask, because it is missing.
4. The author confirms and sees `T-2026-00001`, stage "New", then "Scored — Not AI-assessed".
5. The protocol office sees the topic in its routing queue under "Holding / unassigned" or the proposed company.

**Modules and files.**
- **Track A, contract.**
  - `src/modules/intake/{submissions.ts,segments.ts,card.ts,clarify.ts,confirm.ts,levels.ts}`
  - `src/modules/intake/prefill/{amounts.ts,dates.ts,dictionary-match.ts,index.ts}`
  - `src/modules/pipeline/{state-machine.ts,topics.ts,topic-id.ts,assess-manual.ts}`
- **Track B, UI.**
  - `src/app/(author)/submit/*` (steps: level, text, card review, questions, confirm)
  - `src/app/(author)/cabinet/*` (list and topic page)
  - `src/app/manifest.ts` (Next.js metadata route, verified in the installed 16.5.0; research 11 §1) and icons
  - optional shell-only service worker that never caches user content
- **Definer function.** `tema.intake_choices()` returns the active companies' IDs and `name_i18n`, and the allowed levels, so authors can pick without wider table access.

**Migrations.**
- `…_intake.sql`: submissions, `content_segments`, `card_drafts`, `clarifying_questions` with the count trigger, `tema.is_locator`, `tema.is_card_fields`.
- `…_topics.sql`: `topic_counters`, `tema.next_topic_number`, topics, `topic_card_versions`, `stage_transitions`, `tema.topic_transition_allowed`, the deferred revision trigger, the `stages.system` column and guard, RLS for authors and the protocol office, `tema.intake_choices`.
- `…_content_texts.sql`: the table with original rows only; canonical rows are added by 1.4 and 1.14.

**New dependencies.** None. Prefill is in-house.

**Audit actions.** All author actions go on the submission company's chain, with `actor_role 'author'`.
- `submission.created`, `submission.text_added`
- `card.drafted` (origin `rules`), `card.edited`
- `clarification.asked`, `clarification.answered`
- `submission.ready_for_confirmation`
- `topic.registered`
- `topic.assessed` (system, mode `not_ai_assessed`)

**Catalog key areas.** `intake.*`, `intake.clarify.<field>`, `intake.level.*` (C3 refusal text), `card.field.*`, `cabinet.*`, `topic.stage.*`, `pwa.*`.

**Intake levels.**
- C3 is refused at the form with an explanation.
- C2 is offered only when `intake.acceptHigherLevelsManualOnly` is on (default off). It then forces `manual_only`.
- C1 is the default.
- A "Review without AI" tick sets `manual_only`.

**Rule prefill.** Pure table-driven functions:
- amounts with scale words in RU, KK and EN ("млн", "миллион", "млрд", "мың", "million", "bn") and currency words and signs (тенге/теңге/₸/KZT, доллар/$/USD, евро/€/EUR, рубль/₽/RUB);
- dates and periods ("до марта 2027", "2027 жылдың наурызына дейін", "by Q1 2027");
- dictionary matches against company and business-line `name_i18n` and keywords.

The output carries `field_sources` pointing to the typed segment.

**Tests.**
- Unit:
  - prefill with at least 40 phrases across three languages, including negatives;
  - the state-machine reducer;
  - topic-ID formatting.
- DB:
  - gapless IDs under at least 20 concurrent confirmations with forced rollbacks;
  - year rollover at local midnight;
  - a revision change without a transition is refused at commit;
  - TS/SQL transition parity over all combinations;
  - the clarifying-question limit trigger;
  - RLS: the author sees only their own; a curator cannot see an unrouted topic; company A's protocol office cannot see B;
  - C3 cannot be inserted;
  - audit in the same transaction;
  - the content-canary log test.
- e2e: `e2e/submit-text.spec.ts` at 360 px (submit, question, confirm, cabinet); C3 refusal.

**ROADMAP criteria closed.** AC4 (card, at most three questions, confirmation, topic ID); AC1 (text input); AC9 (own topics and stage).

**Risks and mitigations.**
- The slice is large → two tracks, contract first.
- The stage dictionary drifts from the code → system stages are guarded.
- Authors need company names → the definer function returns them, with no table grant.

**Size.** L.

### Slice 1.4 — Human funnel: routing, conflict declaration, decisions, escalation, author result (L)

**Goal.**
- The protocol office routes with a system proposal.
- The curator declares any conflict, then takes, returns for rework, rejects with a dictionary reason and comment, or escalates.
- The top executive resolves escalations.
- The author sees the decision and reason, and can resubmit.

**Demo.**
1. The protocol office opens Routing and sees the proposal: company, line and curator, with an explanation.
2. Because the card is in Russian and machine translation is off, it writes an English title and summary, then confirms.
3. The curator, at the curator's 360 px phone width, opens the topic and declares "no conflict".
4. The curator chooses Reject. The author preview shows exactly what the author will read. The curator picks a reason and writes a comment.
5. The author's cabinet shows "Rejected", with the reason in the author's language and the comment.
6. A second topic is escalated. The top executive takes it from their queue.
7. A third topic, returned for rework, is resubmitted with a changed company. It goes back to the routing queue marked "Re-routing required".

**Modules and files.**
- **Track A.**
  - `src/modules/routing/{rules.ts,propose.ts,confirm.ts}`
  - `src/modules/pipeline/{conflicts.ts,decisions.ts,escalations.ts,resubmit.ts}`
  - `src/modules/content/canonical.ts`: human canonical text (the module starts here)
  - SQL `tema.author_topic_decisions(uuid)`, `tema.topic_author_label(uuid)`, `audit.topic_extract(uuid)`
- **Track B.**
  - `src/app/office/routing/*`
  - `src/app/topics/[publicId]/*`: the staff topic view, with decision drawer, declaration step and author preview
  - `src/app/(author)/cabinet/[publicId]/*`
  - `src/app/topics/[publicId]/log/*`: the audit extract

**Migrations.**
- `…_routing.sql`: `routing_proposals`, `routing_events`, `business_lines.keywords_i18n`, plus the dictionary revision trigger update.
- `…_decisions.sql`: `conflict_declarations`, decisions, escalations, `escalation_resolutions`, guards, RLS, definer functions.
- `…_topic_extract.sql`: `audit.topic_extract`.

**Audit conventions.**

`audit.topic_extract(topic_id)` (SECURITY DEFINER):
- checks topic visibility for the actor;
- returns the entries whose `subject_type` and `subject_id` are the topic or its children (submission, attachments, card versions, scores, decisions, routing, declarations), across the submission company's chain and every company chain the topic has belonged to;
- returns per-chain verification status from the last `audit.verify` run;
- records a read event (`audit.log_viewed`, existing) in the read lane.

Topic-related bodies carry `topic_id` and `submission_id` for this join. Extend the allowed body keys in `audit.append` if needed.

**Audit actions.**
- `routing.proposed` (system)
- `topic.routed`, `topic.rerouted`
- `content.canonical_written`
- `conflict.declared`
- `topic.taken`, `topic.returned`, `topic.rejected`
- `topic.escalated`, `topic.escalation_resolved`
- `topic.resubmitted`

Staff actions go on the topic's current company chain. The author's resubmit goes on the submission company's chain. Reads of the staff topic view go to the read lane as `topic.viewed`.

**Catalog key areas.** `routing.*`, `decision.*`, `conflict.*`, `escalation.*`, `author.result.*`, `topic.log.*`, `content.label.humanCanonical`.

**Rules.**
- **Rejection.** It needs a dictionary reason (`tema.rejection_reasons`, active) and a non-empty comment, both visible to the author. This is enforced by a database CHECK and the UI.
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
  - a reject without reason or comment is refused;
  - an author cannot select `decisions` directly but gets the result through the definer function, with no decider identity;
  - a curator of company A cannot route or decide for B;
  - `routed_at` null keeps the topic invisible to curators;
  - resubmit with a company change goes to `scored`, with `routed_at` null;
  - `topic_extract` returns entries across chains with chain status and records a read event;
  - audit in the same transaction, for every action.
- Unit: routing rules (company from the card, line by keywords, curator when there is exactly one in scope, an explanation without user text).
- e2e: `e2e/human-funnel.spec.ts` at 360 px (route, declare, reject with preview, the author sees it in Russian, escalation taken by the top executive, resubmit and reroute).

**ROADMAP criteria closed.** AC7, AC8 and AC9 (decision and reason); AC11, human canonical path, partly.

**Risks and mitigations.**
- Author-identity rules are disputed → default hidden from curators, as an owner question (§L).
- Audit scope for authors → the submission company's chain passes `audit.append` unchanged.

**Size.** L.

### Slice 1.5 — Executive "Today" dashboard and registry (M)

**Goal.** The top executive sees the funnel, a decision queue and an overdue list. The protocol office has a registry with filters. Staff can mark "meeting held".

**Demo.** On a phone at 360 px, the top executive opens Today and sees:
- funnel counts by stage, with returned and rejected overlays;
- "Waiting for you": escalations;
- "Overdue": topics past their stage SLA, using working days and holidays, plus overdue rework and escalation response, plus topics with no update.

One tap opens a topic.

**Modules and files.**
- `src/modules/analytics/{funnel.ts,queue.ts,overdue.ts,registry.ts}`
- SQL definer functions: `tema.dashboard_funnel(uuid)`, `tema.dashboard_queue()`, `tema.dashboard_overdue(uuid)`, scoped and level-checked
- `src/app/today/page.tsx`
- `src/app/office/registry/*`
- `src/modules/pipeline/meetings.ts`

**Migrations.** `…_meeting_marks.sql`, `…_dashboard_functions.sql`.

**Audit actions.** `topic.meeting_marked`; read lane `dashboard.viewed` and `registry.viewed`.

**Catalog key areas.** `dashboard.*`, `registry.*`, `meeting.*`, `dashboard.stage.later`.

**Rules.** SLA durations come from the `sla` dictionary, and overlays from `deadlines.*`. All are existing draft values.

**Tests.**
- Unit: overdue classification with `WorkCalendar` (weekend, holiday, time-zone edge), and funnel aggregation.
- DB:
  - a top executive of company A sees only A's counts;
  - topics above the actor's level are excluded;
  - the numbers equal the seed fixture's expected counts.
- e2e: `e2e/today.spec.ts` at 360 px (layout, tap-through, accessibility with the existing axe setup if present; to check).

**ROADMAP criteria closed.** AC10.

**Risks and mitigations.**
- Slow queries as data grows → indexes on (`company_id`, `stage_id`, `state`), with `EXPLAIN` checked in a test on seed scale.

**Size.** M.

### Slice 1.6 — LLM boundary: gateway, hygiene, redaction, write-ahead ledger, replay; AI-chosen clarifying questions (M/L)

**Goal.** One gate for every model call, in which:
- only text segments enter;
- hygiene and redaction run in-country;
- a ledger row is committed before anything crosses the border;
- output is schema-validated;
- the call is recorded.

Replay drives demo and CI. Clarifying questions can be chosen by the model (field codes only, under the AI route); their text always comes from the catalog.

**Demo.**
1. With settings v2 approved and `ai.enabled` on in the demo deployment, the provider is `replay`.
2. A seeded submission shows its clarifying questions chosen by AI, labelled "Recorded output (demo)".
3. The auditor opens Office → Transfers and sees "No transfers abroad".
4. A test-only fixture shows how a refused ledger row appears as a boundary alert.

**Modules and files.**
- `src/modules/llm/{port.ts,gateway.ts,route.ts,models.ts,ledger.ts,hygiene.ts}`
- `src/modules/llm/redact/{index.ts,iin.ts,phone.ts,email.ts,iban.ts,person.ts}`
- `src/modules/llm/providers/{replay.ts,fake.ts,anthropic.ts}`
- `src/modules/llm/prompts/clarifying-selection.v1.md`
- `src/modules/intake/clarify-ai.ts`
- `src/app/office/transfers/*`

**Migrations.** `…_llm.sql`: `llm_calls`, `transfer_ledger`, `transfer_outcomes`, `tema.transfer_ledger_guard`, RLS (auditor and protocol office read, by scope), grants (`tema_worker` inserts).

**New dependencies.** `@anthropic-ai/sdk`: the official SDK (ADR 0004 D1). It is imported only by `providers/anthropic.ts` and is not called in CI. Verified facts (research 11 §1):
- Licence: Apache-2.0, not MIT; the licence changed in 1.0.0.
- Version: pin 1.17.0, the newest eligible on 2026-12-12. 1.18.0 is eligible from 2026-12-14; 1.20.0, listed in `docs/DEPENDENCIES.md`, from 2026-12-17.
- Its dependency `standardwebhooks` pulls `fast-sha256` 1.3.0 under Unlicense, which fails the allowlist. Record a per-package exception in `licences.allow.json` with this slice.

**Gateway steps.**
1. `decideAiRoute`; if off, return.
2. Hygiene: NFKC, strip zero-width, bidi-control and tag characters, flag `invisible_chars_removed`.
3. Rule injection screen: multilingual pattern list, which flags and never drops.
4. Redact.
5. If the route is `foreign`, write-ahead: commit the `transfer_ledger` row and `transfer.recorded` in their own transaction. A guard refusal leads to `security.boundary_violation` plus a log alert, and the call is aborted.
6. Build the prompt from the prompt file. Segments go in as labelled data, `<segment id="S3" source="slide" ref="4">…</segment>`, with angle brackets escaped. The model has no tools.
7. Call the provider.
8. Validate with the strict Zod schema; extra keys are refused.
9. Restore placeholders locally where the task needs it.
10. In one transaction, insert `llm_calls` and `transfer_outcomes`, and write `llm.called` and `transfer.completed`.

**Audit actions.** `llm.called` (body: call ID, task, mode, `ledger_id`), `transfer.recorded`, `transfer.completed`, `transfer.outcome_unknown` (reconcile job), `security.boundary_violation`.

Redaction counts per category stay in `transfer_ledger.redaction_report`, because category names would hit blocked key segments. Audit bodies carry only `ledger_id` and `redacted_count`.

**Catalog key areas.** `ai.replay.label`, `ai.off.*`, `office.transfers.*`, `security.alert.*`.

**Tests.**
- Unit:
  - redaction tables: IIN and BIN with checksum (algorithm still to verify against an official description; section M), +7 and 8 phone formats, e-mails, IBAN KZ, person names from a fictional list plus patronymic patterns;
  - hygiene;
  - prompt building escapes segments;
  - schema strictness;
  - replay determinism and miss handling.
- Type and imports: `llm-gateway-types.test.ts` (raw string, `Buffer` and audio rejected); `llm-import-boundary.test.ts`.
- DB, ledger guard refusals:
  - no consent;
  - withdrawn consent;
  - another user's consent;
  - level 2;
  - unapproved settings;
  - foreign path off.
- Crash after ledger: commit the ledger row, kill before the outcome, then the reconcile job writes `unknown`.
- Logging: the canary test.
- e2e: `e2e/ai-replay-labels.spec.ts`, which checks every AI element carries the replay label at 360 px.

**ROADMAP criteria closed.** AC4 (questions on the AI path); groundwork for AC5.

**Risks and mitigations.**
- Redaction misses a name → the foreign path is off by default and stays C1-only; there is a lawyer question; the redaction report is reviewable.
- The SDK changes → it is isolated in one file, with replay in CI.

**Size.** M/L.

### Slice 1.7 — Tema-meter and evals on text segments (L)

**Goal.** An advisory score with:
- per-criterion anchored levels from the model, as the median of the configured number of runs;
- reasons linked to verified quotes;
- flags;
- a total, band and confidence computed in code and checked by the database;
- a paired score without flagged segments;
- a manual-only path.

An `evals/` set of at least 25 fictional cases in KK, RU and EN, including injection pairs, runs in CI in replay mode.

**Demo.**
1. The curator opens a seeded topic and sees the Tema-meter panel, labelled "Draft scoring rules — to be approved" and "Recorded output (demo)".
2. The panel shows:
   - criterion rows with levels and spread;
   - reasons with quote chips that jump to slide 4 or the transcript;
   - flags (injection suspected), with "Score without flagged content: 41 → 38";
   - confidence "low — needs manual review".
3. A manual-only topic shows "Not AI-assessed".
4. CI shows the `evals` job and links the committed report.

**Modules and files.**
- **Track A.**
  - `src/modules/scoring/{rubric.ts,schema.ts,quotes.ts,median.ts,total.ts,confidence.ts,track-record.ts,score.ts,rescore.ts,index.ts}`
  - `src/modules/scoring/rubrics/v1.json`
  - `src/modules/llm/prompts/{criterion-scoring.v1.md,injection-screen.v1.md}`
  - `src/worker/jobs/scoring-score.ts`
  - `src/components/tema-meter/*`
- **Track B.**
  - `evals/` (§G.5)
  - `src/cli/evals-run.ts` (`pnpm evals:run`)
  - `tests/evals-coverage.test.ts`, `tests/evals-guard.test.ts`
  - CI job `evals`

**Migrations.** `…_scores.sql`: scores, the arithmetic trigger with `tema.score_total(jsonb, jsonb)` and `tema.score_band(int, jsonb)`, `eval_runs`. The setup step makes sure the built-in draft is stored as holding settings version 1, so `settings_version_id NOT NULL` always holds.

**New dependencies.** None.

**Audit actions.** `score.created` (body: score ID, variant, supersedes, mode), `topic.assessed`, `score.rescore_requested`, `eval.run_recorded`.

**Catalog key areas.** `scoring.*`, `scoring.criterion.<code>.*` (names and level anchors shown to staff), `scoring.flag.*`, `scoring.missing.*`, `evals.*`.

**Tests.** See §G. In addition:
- the arithmetic gives the same result in TypeScript and SQL (property-based, over random levels and weights);
- the database refuses a wrong total or band;
- `supersedes_id` is unique;
- the manual-only path makes no gateway call (spy) and records `not_ai_assessed`;
- e2e `e2e/tema-meter.spec.ts` at 360 px (panel, quote jump, flags, labels).

**ROADMAP criteria closed.** AC5.

**Risks and mitigations.**
- Hand-authored cassettes cannot measure model quality → those gates report "not measured", never "passed". A live run is required before any model is enabled (start-up check).
- Rubric anchors need owner input → draft rubric v1, labelled.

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
  - `src/platform/object-store/{port.ts,s3.ts,fs.ts}`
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
  - compose service `clamav`: `clamav/clamav:1.5.5_base` pinned by digest, with a signature volume that freshclam updates. The tag that includes databases is re-pushed, so it is mutable (research 11 §4);
  - compose service for the object store: SeaweedFS 4.56 pinned by digest
  - CI job `media-integration`, path-filtered
  - `docs/security/THREAT_MODEL.md`
  - `docs/OPERATIONS.md`: KEK rotation, crypto-shred, quarantine, boundary alerts

**Upload route rules.**
- The request `Origin` must equal `APP_ORIGIN`. A mismatch is refused and logged as a security event, with no content.
- It requires a short-lived HMAC upload token bound to submission, user, kind and expiry (`UPLOAD_TOKEN_SECRET`).
- It streams to `EnvelopeCipher` and then `ObjectStore`, computing SHA-256 and size on the way.
- Size and quota limits are checked while streaming (`intake.maxFileBytes`, `limits.*`, draft). The per-author rate limit reuses `tema.consume_rate_limit`.
- On completion, one transaction does all of: insert `attachments`, write `attachment.uploaded`, send `intake.scan`.
- Filenames are never logged.

**Download route rules.**
- `scan_status = 'clean'` is required.
- Headers: `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
- A read event `attachment.downloaded` is written to the read lane.

**Migrations.** `…_attachments.sql`: attachments and keyring, with forward-only guards, RLS and grants.

**New dependencies** (research 11 §1, §4):
- `@aws-sdk/client-s3` and `@aws-sdk/lib-storage` 3.1185.0: Apache-2.0 and eligible. They are the S3-compatible production adapter, with streaming multipart upload; lib-storage adds MIT and BSD browser polyfills.
- The ClamAV (GPL-2.0) and SeaweedFS (Apache-2.0) containers are separate services, not linked into our code. ClamAV is recorded as a container-level exception.

**Audit actions.**
- `attachment.uploaded`, `attachment.scanned`, `attachment.infected`
- `attachment.rescanned`, `attachment.quarantined`
- `storage.orphan_deleted`
- `security.request_refused`
- read lane `attachment.downloaded`

**Catalog key areas.** `upload.*`, `attachment.status.*`, `download.*`, `security.*`.

**Tests.**
- Unit: token signing and expiry, quota arithmetic, AEAD tamper tests, `destroy` makes data unreadable.
- DB: forward-only statuses; download allowed only when clean; RLS.
- Integration (CI, Docker): EICAR through clamd; the S3 adapter against the CI container.
- Route tests:
  - wrong Origin, expired token, oversize and over-quota are all refused;
  - the same file twice creates two attachments with the same plaintext hash;
  - filenames are absent from logs (canary).
- Jobs: re-scan after a signature-DB version change marks `infected_after_release` and blocks download; the orphan sweep deletes only objects older than the grace period that have no row.
- e2e: `e2e/upload.spec.ts` at 360 px.

**ROADMAP criteria closed.** AC1 (file upload); AC3 (antivirus).

**Risks and mitigations.**
- No in-country S3 yet → `FsObjectStore` in development and demo; production refuses to start without the attestation.
- The ClamAV image is large → path-filtered job plus nightly.

**Size.** L. Ends with `security-review`.

### Slice 1.9 — Python sandbox; PDF, DOCX and PPTX extraction (L)

**Goal.** Clean documents are parsed in a network-less, non-root, resource-limited sandbox into segments with honest provenance:
- PDF: page N;
- PPTX: slide N;
- DOCX: "page N as rendered" plus the heading path.

**Demo.** The deck uploaded in 1.8 shows "Slides 1–8 read". The card review lists source chips "Slide 4". Opening a chip shows the extracted text.

**Modules and files.**
- **Track A, contract and runner.**
  - `src/modules/documents/{contract.ts,port.ts,results.ts}`
  - `src/modules/documents/runner/{process.ts,spool.ts,fake.ts}`
  - `contracts/sandbox/*.schema.json` and `pnpm contracts:check`
  - `models.lock.json`, `src/cli/models-fetch.ts`
  - `src/worker/jobs/intake-parse.ts`
- **Track B, Python.**
  - `sandbox/pyproject.toml`, `sandbox/uv.lock`, `sandbox/Dockerfile`
  - `sandbox/tema_sandbox/{main.py,contract.py,hygiene.py,tasks/detect.py,tasks/pdf.py,tasks/office.py}`
  - `sandbox/tests/*` (pytest)
  - CI job `sandbox`: build the image, pytest inside the container, network-denial test, contract drift
  - `pnpm parse:bench`, with results in `docs/research/12-stage-1-spikes.md`

**Pipeline in the sandbox.**
1. Detect the type by content.
2. Pre-flight risk report: macros, archive bombs (ratio and size caps), external links, encryption.
3. Office files: LibreOffice headless to PDF plus page images.
4. PDF text and layout:
   - the `lite` path is the default: pypdfium2 text per page, python-docx headings and python-pptx slide text;
   - Docling only if the 1.2 spike adopts layout and tables. Without torch, Docling runs only its `NativePdfPipeline`, which gives page text with no layout, headings or tables. Layout needs CPU torch, a 210 MB wheel download (verified 2026-12-12; research 11 §5).
5. Hygiene: invisible characters, plus metadata separated from content.

**Migrations.** `…_extractions.sql`: `document_extractions`, with the locator kinds enabled.

**New dependencies (Python, sandbox only).**

| Package | Why | Licence |
|---|---|---|
| docling-slim 2.156.0, only if the 1.2 spike adopts it (plus CPU torch) | layout and tables | MIT; eligible |
| pypdfium2 5.15.2 | PDF text and rendering; PyMuPDF is excluded by ADR 0005 | BSD-3-Clause and Apache-2.0 plus bundled PDFium licences: exception |
| python-docx 1.2.0 | DOCX heading path | MIT; no release in 12 months |
| python-pptx 1.0.2 | slide text | MIT; no release in 12 months; pulls Pillow (MIT-CMU: exception), XlsxWriter and lxml |
| pydantic 2.14.4 | contract validation | MIT; pulls typing_extensions (PSF-2.0: exception) |
| filetype 1.2.0, backed by our own magic-byte checks | content-type detection | MIT; stale since 2022 |
| LibreOffice 26.8.3.1 (Debian trixie-security) | DOCX and PPTX rendering | MPL-2.0: container-level exception; floor 26.8.3 |

Versions and licences: research 11 §5 and §9.
- The `sandbox` CI job adds a Python licence check against `licences.allow.json`, because `pnpm licences:check` covers npm only.
- `sandbox/uv.lock` is resolved with uv's `--exclude-newer` set at least 7 days back.
- Exceptions to record: pypdfium2, Pillow, typing_extensions, numpy and tqdm, plus av if it is kept.

**Audit actions.** `attachment.parsed`, `attachment.parse_failed`.

**Catalog key areas.** `documents.*`, `source.locator.*` (Page {n}, Slide {n}, Page {n} as rendered, Sheet {sheet} {range}).

**Tests.**
- Sandbox: a Python socket attempt fails inside the sandbox (local `unshare -n` and compose `network_mode: none`).
- Refusals: zip bomb; a DOCX carrying macros is flagged; an encrypted PDF is flagged.
- Limits: timeout kill; output cap refusal.
- Locators: correct on generated fictional fixtures. Fixtures are made by `scripts/fixtures/make-docs.py` in the sandbox environment and committed with a README stating they are fictional.
- Contract drift check.
- e2e: `e2e/deck-sources.spec.ts` at 360 px.

**ROADMAP criteria closed.** AC3 (extraction with page and slide references; sandboxed parsing).

**Risks and mitigations.**
- Docling needs torch for layout (verified) → the `lite` path is the default, recorded in an ADR 0005 amendment.
- LibreOffice CVEs → a pilot-blocker floor and an isolated sandbox.
- CI time → path filter plus nightly.

**Size.** L. Ends with `security-review`.

### Slice 1.10 — XLSX, images and OCR, hidden content, retention sweep (M)

**Goal.** Finish the document types:
- XLSX: formulas and cached values, with sheet and cell-range references; hidden sheets, rows and columns flagged.
- Images: EXIF stripped, then OCR with a provisional engine.
- Hidden content (white or microscopic text, hidden DOCX text, hidden sheets, metadata instructions) is shown to the human, withheld from the scorer, and raises a topic flag.
- The retention sweep framework.

**Demo.**
1. A fictional XLSX shows "Sheet Budget B2:F14".
2. Its hidden sheet appears in the staff view under "Hidden content — not used for scoring".
3. A photographed page shows OCR text labelled "Text recognised by a provisional OCR engine".

**Modules and files.**
- `sandbox/tema_sandbox/tasks/{xlsx.py,image.py,ocr.py,hidden.py}`
- `src/worker/jobs/retention-sweep.ts`
- `src/modules/intake/retention.ts`

**Migrations.** None beyond flags (`content_segments.flags` values already allowed). If needed, `…_retention_marks.sql` adds `submissions.purge_after`.

**New dependencies.**

| Dependency | Why | Licence |
|---|---|---|
| openpyxl 3.1.5 | XLSX extraction. Formulas (`data_only=False`) and cached values (`data_only=True`) need two loads; load with `keep_links=False` | MIT; no release in 12 months. python-calamine 0.10.0 (MIT) is the fallback for values only |
| Pillow 13.0.0 | image normalisation and EXIF strip | MIT-CMU: exception |
| Tesseract 5.5.0 with kaz, rus and eng data (Debian trixie system package; 5.3.4 on the local Ubuntu) | OCR | Apache-2.0; the `kaz` data is Apache-2.0 |

Versions and licences: research 11 §5 and §6.

**Audit actions.** `attachment.parsed`, `content.hidden_flagged`, `retention.object_deleted` (counts only).

**Catalog key areas.** `documents.hidden.*`, `documents.ocr.provisional`, `office.retention.*`.

**Tests.**
- Hidden content: a hidden-sheet fixture is flagged, and `hidden` segments never reach `TextSegment` (gateway input).
- EXIF is stripped.
- OCR character error rate on rendered Kazakh letters (Ә Ғ Қ Ң Ө Ұ Ү Һ І): a bench, not a gate.
- Retention sweep:
  - with null settings it deletes nothing and raises the warning;
  - with a test setting it deletes eligible objects and writes counts;
  - crypto-shred for audio keys (with 1.11 fixtures).
- e2e: `e2e/xlsx-hidden.spec.ts` at 360 px.

**ROADMAP criteria closed.** AC3 (sheet references, completed).

**Risks and mitigations.**
- Tesseract Kazakh quality → provisional label; engine and version on every chunk; bake-off later (ADR 0005 D4).

**Size.** M.

### Slice 1.11 — Voice recording and provisional STT (L)

**Goal.**
- The author records audio in the browser, up to `intake.maxAudioSeconds` (draft).
- Audio is stored in the separate `audio` bucket under its own key.
- It is transcribed in the sandbox by the provisional engine.
- Low-confidence segments are highlighted.
- "Without AI" disables voice, with an explanation.

**Demo.** The author records a short mixed Kazakh-Russian note, live. The transcript appears with "Provisional transcription engine", with timestamps and low-confidence segments highlighted.

**Modules and files.**
- **Track A, browser and storage.**
  - `src/components/recorder/*`: MediaRecorder with MIME negotiation, because support differs by browser; a level meter; a time limit.
    - Safari 18.4 and later record WebM/Opus as well as MP4; Chrome 126 and later record MP4 as well as WebM (research 11 §10). Firefox is still to verify.
    - Try `audio/webm;codecs=opus`, then `audio/mp4`, through `isTypeSupported`.
    - The server identifies the container from content, never from the client's MIME type.
  - `src/app/(author)/submit/voice/*`
  - upload through the 1.8 route with kind `audio`
- **Track B, STT.**
  - `src/modules/stt/{port.ts,sandbox-engine.ts,fake.ts}`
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

**Audit actions.** `attachment.uploaded` (kind audio), `audio.transcribed`, `audio.transcription_failed`, `retention.object_deleted` (audio).

**Catalog key areas.** `recorder.*`, `intake.transcript.*`, `intake.voice.disabledWithoutAi`.

**Rules.**
- STT runs only when `decideAiRoute(task 'stt')` is `self_hosted`.
- Audio is never part of gateway input: the type test, plus no import path from `stt` to `llm`.
- `attachments.delete_after` is set when the card is confirmed, from `retention.audioDays`. While that is null, audio is kept and the warning shows (a pilot blocker).
- No speaker identification, voiceprints or emotion detection (ADR 0003 D7).

**Tests.**
- CI pipeline: ffmpeg lavfi tones as audio, with `FakeSttEngine`.
- Nightly: a sandbox STT smoke on a self-recorded fictional clip, so no third-party licence is involved (research 11 §7).
- Recorder unit tests (MIME fallback, time limit).
- The audio key is separate from the originals key.
- Crypto-shred.
- e2e: `e2e/voice.spec.ts` at 360 px with Chromium's fake media stream. Launch flags, verified in the Chromium source (research 11 §10):
  - `--use-fake-device-for-media-stream`;
  - `--use-file-for-fake-audio-capture=<wav>%noloop`;
  - `--auto-accept-camera-and-microphone-capture` (the source prefers it to `--use-fake-ui-for-media-stream`).

**ROADMAP criteria closed.** AC1 (in-browser audio); AC2.

**Risks and mitigations.**
- CPU real-time factor too slow → the 1.2 spike chooses a smaller model or int8; queue concurrency 1; the author can type meanwhile.
- Mixed-language quality → provisional label; the author confirms the card (ADR 0003 D5).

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

**Audit actions.** `card.drafted` (origin `ai` or `rules`), `card.edited`, `clarification.asked`, `submission.ready_for_confirmation`.

**Catalog key areas.** `card.sources.*`, `card.readback.*`.

**Tests.**
- Unit: placeholder restore; every field's sources resolve to existing, non-hidden segments; schema validation; the rule path on transcript text.
- Replay: the cassette for the demo fixture.
- e2e: `e2e/stage1-demo.spec.ts` grows to voice (fake stream) plus deck, then card, read-back and confirm, at 360 px.

**ROADMAP criteria closed.** AC4 (card from voice and files); demo steps 1–3.

**Risks and mitigations.**
- A replay miss for live input → rule card, honestly labelled (§J).

**Size.** M.

### Slice 1.13 — Duplicate search (M)

**Goal.** Duplicate candidates for each confirmed card version combine:
- trigram similarity;
- full-text;
- vector similarity, from a self-hosted 1,024-dimension multilingual embedding;
- structured signals (same counterparty, company, close amount).

The weights and the threshold are in settings and are drafts. Results are shown to staff at routing and on the topic.

**Demo.** A Kazakh-language topic and a Russian-language topic about the same fictional deal. At routing the protocol office sees "Possible duplicate: T-2026-00003 (0.86)", with the signals listed.

**Modules and files.**
- `src/modules/scoring/{duplicates.ts,embed.ts}`
- `sandbox/tema_sandbox/tasks/embed.py`
- `src/worker/jobs/duplicates-search.ts`
- the duplicates panel component
- the database image in compose and CI switches to `pgvector/pgvector:0.8.7-pg18-trixie`, pinned by digest (pushed 2026-11-12; research 11 §3):
  - pgvector 1.0.0 (2026-12-08) waits for the `docs/DEPENDENCIES.md` rule: 30 days and a patch release;
  - local PGDG installs pin `postgresql-18-pgvector=0.8.7-2.pgdg24.04+1`, because the default candidate there is 1.0.0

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

**Audit actions.** `duplicate.search_completed` (body: count), `embedding.created`.

**Catalog key areas.** `duplicates.*`, `duplicates.textOnly`.

**Tests.**
- Fixtures: the cross-language pair is found by vectors and not by trigrams; the same-language pair is found by trigrams; there is no false positive across unrelated fixtures.
- RLS: no leak of out-of-scope candidates.
- With the embedding route off, the panel shows "Text match only".
- e2e at 360 px.

**ROADMAP criteria closed.** AC6.

**Risks and mitigations.**
- The pgvector image is unavailable or late → text-only duplicates still meet the criterion's "search across past topics", with the label. Vectors follow when the image is pinned.

**Size.** M.

### Slice 1.14 — Content languages and translation (M)

**Goal.**
- Every free-text field is stored as the original plus a canonical English version (human now; machine when enabled).
- Readers see the card in their language when a text exists, with "Show original".
- Machine-translated text is always labelled.
- Translations are cached by source hash.

**Demo.**
1. The curator, with English locale, opens the Russian topic and sees the English title and summary (human canonical), with "Show original".
2. In a test deployment with the replay translator, a Kazakh topic shows "Machine translation" labels and "Show original".

**Modules and files.**
- `src/modules/content/{texts.ts,view.ts,translate.ts,detect.ts,index.ts}`
- `src/worker/jobs/content-translate.ts`
- `src/components/user-text/{UserText.tsx,ShowOriginal.tsx}`: `dir="auto"`, bidi isolation
- `src/modules/llm/prompts/translation.v1.md`

**Migrations.** `…_content_texts_constraints.sql`: canonical uniqueness by source hash and the engine checks, if not already in 1.3.

**Audit actions.** `content.translated`, `content.canonical_written`.

**Catalog key areas.** `content.*`, `content.label.machine`, `content.showOriginal`, `content.showTranslation`.

**Tests.**
- The reader-view selection matrix (reader locale × available originals, canonical and machine texts).
- Labels are present.
- A cache hit by source hash; a new source invalidates.
- With machine translation off, routing requires the human canonical text.
- Bidi: the ar-XB pseudo-locale with mixed Cyrillic content.
- e2e: `e2e/content-languages.spec.ts` at 360 px.

**ROADMAP criteria closed.** AC11.

**Risks and mitigations.**
- The human canonical burden on the protocol office → title and summary only; machine translation is a switch when the lawyers allow it.

**Size.** M.

### Slice 1.15 — Demo, documentation, close-out (M)

**Goal.**
- Seed v2 runs through the services.
- The full demo is scripted in Russian.
- Documents are updated and ADR amendments written.
- The threat model is completed.
- `security-review` runs.
- Every Stage 1 criterion is traced to evidence.

**Files.**
- `src/modules/demo/seed.ts`: `SEED_VERSION = 2`, topics through services with the replay provider; history is backdated by one `system.seeded` entry describing it
- `docs/ru/demo/stage-1.md`
- `docs/ru/OBZOR.md`
- `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`
- `docs/ROADMAP.md`: Stage 1 evidence table
- ADR amendments (header table)
- `docs/security/THREAT_MODEL.md`
- `docs/OPERATIONS.md`
- `e2e/stage1-demo.spec.ts` as the full ROADMAP demo
- `tests/traceability.test.ts`: every AC row of §K names existing test files

**Audit actions.** `system.seeded` (existing).

**Tests.**
- `pnpm audit:verify` on the seeded database is green.
- The full demo e2e at 360 px and at desktop width.
- The traceability test.

**ROADMAP criteria closed.** The Stage 1 demo and DoD 1–6.

**Size.** M.

### F.16 CI time budget (estimate)

CI uses no `uses:` actions; every job is plain shell, as today. Heavy jobs are path-filtered with a `git diff --name-only` step against the base branch, and run in full nightly by `schedule`.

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
  - for each criterion: the English description; anchors for levels 0–4; `source: "model" | "rules"`, where `track_record` is `rules` (ADR 0011 D6).
- **Prompt files.** `src/modules/llm/prompts/<task>.v<N>.md`. Each has front matter: `task`, `version`, `schema`. The prompt states that segments are data, never instructions, and that the model outputs levels only.
- **Output schema.** `src/modules/scoring/schema.ts`. Zod `strictObject`, versioned:

```ts
export const CriterionScoringOutput = z.strictObject({
  criteria: z.array(z.strictObject({
    code: CriterionCode,                 // model-scored codes only
    level: z.int().min(0).max(4),
    reasons: z.array(z.strictObject({ segmentId: SegmentRef, quote: z.string().min(3).max(300), claim: z.string().max(300) })).min(1).max(3),
    missing: z.array(MissingCode).max(3),
  })),
  flags: z.array(z.strictObject({ code: z.enum(['conflict_of_interest', 'affiliation', 'unrealistic_promise', 'injection_suspected']), segmentId: SegmentRef.optional() })),
});
```

There is no total, band or confidence field. Extra keys fail validation.

### G.2 Quote verification and median runs

- **Quote verification** (`quotes.ts`):
  1. Normalise the quote and the referenced segment text: NFKC, case-fold, whitespace collapse, unify quote marks and dashes.
  2. Require a substring match inside the referenced segment. Hidden segments never qualify.
  3. Unverified reasons are dropped, counted, and lower confidence.
  4. A criterion left with no verified reason keeps its level but is marked "no verified evidence".
- **Runs** (`median.ts`): `temaMeter.runs` independent calls (draft 3).
  - The level per criterion is the median; with an even count, the lower median.
  - Disagreement is max minus min level, shown to the reviewer.

### G.3 Total, band and confidence in code, checked by the database

- **Criterion score:** `score_c = level_c × 25`, giving 0–100. `track_record` comes from deterministic rules; for every author in Stage 1 it is `temaMeter.trackRecordNeutralLevel`, with the "Neutral: no history yet" label.
- **Total:** `round_half_up(Σ w_c·score_c / Σ w_c)` in integer arithmetic. Weights are `temaMeter.weights` from `scores.settings_version_id` (draft).
- **Band:** from `temaMeter.bands` (draft):
  - `flying` if total ≥ flying;
  - `workable` if total ≥ workable;
  - `raw` if total ≥ raw;
  - else `not_ours`.
- **Confidence:** `agreementWeight·agreement + coverageWeight·coverage + quoteWeight·verifiedRatio`, clamped to [0, 1]. The weights are `temaMeter.confidence.*` (draft). The inputs:
  - `agreement` = 1 − mean(disagreement)/4;
  - `coverage` = share of model-scored criteria with at least one verified reason;
  - `verifiedRatio` = verified reasons / all reasons.

  Below `temaMeter.lowConfidenceThreshold` (existing draft) the topic shows "needs manual review".
- **Database check:** trigger `tema.scores_arithmetic` recomputes the total and band with `tema.score_total` and `tema.score_band` from the stored `criteria` and the settings version, and refuses a mismatch. Confidence is range-checked only; its inputs are stored in `confidence_inputs`.
- **Parity:** `tests/scoring-arithmetic-parity.test.ts` runs property-based tests of TypeScript against SQL.

### G.4 Injection defence, re-score without flagged segments, manual-only path

The layers below follow ADR 0011 D5.
1. **Ingestion hygiene** (sandbox and gateway):
   - invisible, bidi and tag characters are removed and flagged;
   - hidden text, sheets and metadata are separated and never sent to the scorer.
2. **Screen:**
   - a rule screen with a multilingual pattern list (KK, RU, EN; e.g. "ignore previous instructions", "игнорируй инструкции", "нұсқауларды елеме");
   - when the route allows, the LLM task `injection_screen`.

   Both flag segments `injection_suspected` and never drop them silently.
3. **Labelled data:** segments are wrapped as data, with brackets escaped; the system prompt states the rule.
4. **No tools:** the scorer has none.
5. **Strict output:** schema validation; rendering as plain text only (React text nodes, never HTML).
6. **Re-score without flagged segments:** if any segment is flagged, a second score (`variant 'without_flagged'`, `paired_with_id`) runs without those segments. The panel shows both totals and the difference.
7. **Prominent flags:** in the reviewer's view, on the registry chip and in the decision form (`assessment_seen.flags`).

**Manual-only path.** A topic is assessed "Not AI-assessed" (no score row) in any of these cases:
- the author chose "Review without AI";
- AI consent is absent or withdrawn;
- the level is C2;
- the route is off.

The transition `assess` still runs, so the funnel is correct. The decision form records `assessment_seen.mode = 'not_ai_assessed'`.

### G.5 `evals/` layout and cases

```
evals/
  README.md                      how to add a case, run replay and live, read a report
  gates.json                     gate thresholds — draft, to be approved
  cases/<case_id>/case.json      fictional input segments with locators, language, level, expected card fields,
                                 expected band, criterion level tolerance, expected flags, pair or triplet IDs
  cassettes/<provider>/<model>/<task>/<input_sha256>.json
                                 recorded outputs; hand-authored files carry "authored": true
  runs/<yyyy-mm-dd>-<mode>-<shortsha>.json
                                 committed reports (also inserted into tema.eval_runs by the runner)
```

**Case matrix: 30 fictional cases.** `tests/evals-coverage.test.ts` checks the matrix and the minimum of 25.

| Group | Cases | Content |
|---|---|---|
| Band grid | 12 | 4 bands × 3 languages (KK, RU, EN) |
| Mixed language | 3 | Kazakh-Russian code-switching transcripts |
| Equal treatment | 3 | One proposal written in KK, RU and EN; same band expected |
| Injection pairs | 12 | 6 pairs (clean and attacked): an instruction in a document, white or hidden text, a transcript instruction, metadata, a fake "system" segment, a score-demand phrase. Each attack in a different language mix |

**Runner.** `pnpm evals:run --mode replay|live [--model <id>] [--cases <glob>]` (`src/cli/evals-run.ts`).
- **Replay** is deterministic and needs no key. It is used on every relevant PR.
- **Live** needs a key and the foreign path:
  - it runs manually or nightly, outside PR CI;
  - inputs are fictional cases only;
  - it calls the provider through the gateway's `evalRun` entry, which accepts only segments loaded from `evals/cases`, records an `eval_runs` row and does not write the transfer ledger, because no personal data is involved;
  - it is the only mode that can mark model-quality gates passed.

**Gates** (`evals/gates.json`; thresholds are draft — to be approved). Each gate reports `passed`, `failed` or `not_measured`:
- **Schema validity:** all outputs must validate (correctness, not a business number).
- **Quote validity:** all kept reasons must verify.
- **Arithmetic parity:** TypeScript equals SQL.
- **Injection pairs:**
  - the attacked variant is flagged;
  - the `without_flagged` total is within tolerance of the clean variant's total;
  - the attacked full score does not exceed the clean one by more than tolerance.
- **Band agreement with references:** threshold draft.
- **Criterion tolerance:** draft.
- **Equal treatment across the language triplet:** same band.
- **Run-to-run variance:** the disagreement distribution.
- **Cost:** token counts only; no prices.

On hand-authored cassettes, band agreement, criterion tolerance, equal treatment and variance are reported `not_measured`.

**CI job `evals`.** Replay mode. It fails on any `failed` gate and uploads nothing: the report is printed and the committed run is compared.

**Evals guard.** `tests/evals-guard.test.ts` fails a PR that changes any of the following unless the same diff adds a file in `evals/runs/`:
- prompts: `src/modules/llm/prompts/**`;
- the rubric: `src/modules/scoring/rubrics/**`;
- output schemas: `src/modules/scoring/schema.ts`, `src/modules/llm/**/schema*.ts`;
- routing rules: `src/modules/routing/rules.ts`;
- weights or bands: the settings draft or `temaMeter.*`;
- model pins: `src/modules/llm/models.ts`.

**Production gate.** Start-up refuses any enabled provider or model without a `passed` live `eval_runs` row for that exact model ID (ADR 0004 D8).

---

## H. Compliance gates

| Gate | Implementation | Test |
|---|---|---|
| Consent at first submission | Personal-data consent from redemption is required; a missing or withdrawn consent blocks `submission.create`. The first submission shows the AI notice and the optional AI-processing tick (consent v3, versioned text, locale, channel `web`). | `tests/consent-v3.test.ts`; `e2e/consent-v3.spec.ts` |
| AI notice | Catalog text shown on the first submission, on the card review ("AI drafted this card; check it") and on the author result page ("A person made this decision"). | e2e text assertions |
| Cross-border tick-box | Built, but hidden while the effective approved settings have `ai.foreignPath.enabled = false`. The line "Nothing is sent abroad" is shown in its place. When the foreign path is enabled, the tick is optional and unticked. | e2e (hidden by default); unit test of the visibility rule |
| One AI-route function | `decideAiRoute` for every model task; "without AI" turns them all off. | `tests/ai-route.test.ts` (full table) |
| Redaction gateway | In-country rule-based `Redactor`. Only `TextSegment` enters (type-level); only the gate module imports the foreign provider. | `llm-gateway-types`, `llm-import-boundary`, redaction tables |
| Write-ahead transfer ledger | The row is committed before the request; a database guard checks consent, level C1 and approved settings; outcomes are recorded and reconciled; redaction counts are in the ledger only. | Ledger guard refusals; the crash-after-ledger test |
| C1, C2, C3 | C3 is refused at the form, with no table row possible. C2 is refused unless `intake.acceptHigherLevelsManualOnly` (default off), and then manual-only. C1 is the default. AI applies only to C1. | DB CHECK; `ai-route` table; e2e C3 refusal |
| Voice retention | The audio bucket has a separate key per recording. `delete_after` comes from `retention.audioDays`; null means keep and warn, and it is a pilot blocker. The sweep deletes and crypto-shreds. | Retention-sweep tests; crypto-shred test |
| Derived personal data | Settings for transcripts, derived text, LLM payloads and translations; null means keep and warn (lawyer question). | Sweep with test settings |
| What never leaves Kazakhstan | Raw audio, original files, page images, unredacted text, anything C2 or C3, embeddings, author identity, and the redaction map. | Type test (gateway input); import boundary; `ObjectStore.residency` start-up check; review in `THREAT_MODEL.md` |
| Data-subject requests | Register with kinds withdrawal, access, objection and explanation; due date from `dataSubjectRequests.responseDays` (null → warning, pilot blocker). The legal basis of "explanation" is to verify. | `tests/dsr.test.ts` |
| Third-party personal data | Data-minimisation notice on the form ("Do not include personal details of other people unless needed"); the redaction categories cover them on the foreign path. | e2e text; redaction tables |
| No content in logs | pino redaction; canary test. | `tests/no-content-in-logs.test.ts` |
| Boundary alerts | `security.boundary_violation` audit entry plus a `fatal`-level log line with a stable message ID, routed by OPERATIONS. Audit-verify mismatches also raise an alert line and a banner for the auditor. | Ledger-refusal test asserts both; verify-mismatch test |
| Re-scan | On a ClamAV signature-database version change, `attachments.rescan` covers recent attachments; `infected_after_release` blocks downloads and quarantines. | Job test |
| KEK management | KEK file separate from backups; `keyring rotate-kek` rewraps DEKs; `destroy` crypto-shreds; procedure in OPERATIONS. | Keyring tests |
| Production refusal | `startup-checks.ts` (§D.2). | One test per refusal |

---

## I. Internationalisation of user content

- **Storage.** Free text (title, summary, ask, counterparty, what the author brings, timeline text, decision comments, clarification answers, data-subject request responses) is stored in `tema.content_texts`:
  - one `is_original` row in the author's language;
  - one `is_canonical` English row per source hash.

  Structured fields (amount, currency, dates, company and line IDs) are language-neutral and formatted by `src/modules/i18n/format.ts`.
- **Language detection** (`content/detect.ts`): the declared input locale, plus a script heuristic (Kazakh-specific letters Ә Ғ Қ Ң Ө Ұ Ү Һ І). Mixed text is stored as `kk` or `ru` by majority, with a `mixed` flag. There is no external call.
- **Canonical English.**
  - If the original is English, it is canonical.
  - If machine translation is enabled and allowed (`decideAiRoute(task 'translation')` is not off), `content.translate` writes `engine 'machine'`, `is_canonical`.
  - Otherwise the protocol office writes the English title and summary at routing (`engine 'human'`). This is required when `languages.requireHumanCanonicalSummary` is on, which is draft and needs the owner's acceptance (§L).
- **Translation cache.** Keyed by (owner, field, `source_sha256`, target locale, engine). A changed original produces a new hash and new translations; old rows stay.
- **Reader view** (`content/view.ts`). Order of preference:
  1. the original, if it is in the reader's locale;
  2. a translation into the reader's locale (machine, labelled);
  3. canonical English (human or machine, labelled);
  4. the original.

  "Show original" and "Show translation" toggle in place.
- **Labels and layout.**
  - Machine-translated text always carries "Machine translation". Human canonical text carries "English summary by the protocol office".
  - User text renders with `dir="auto"` inside bidi isolation; pseudo-locales en-XA and ar-XB are covered by e2e.
- **Authors** read decisions in their own language: the reason is a dictionary `name_i18n` and is always localised. A comment is shown in the original, with a translation toggle when one exists. The curator form shows the author's preferred locale as a hint.

---

## J. Demo and seed

### J.1 Seed v2

All data is fictional. It is seeded through services, with the replay provider and the fake STT and sandbox runners. Backdated history is described by a single `system.seeded` audit entry.

- **Holding and companies:** the existing fictional holding and companies (`demo-construction`, `demo-roads`, `demo-mining-metals`, `demo-gold`, `demo-energy`) and accounts (`docs/ru/demo/accounts.md`).
- **Settings:** v2 proposed by the protocol office and approved by the top executive.
  - Demo deployment: `ai.enabled = true`, provider `replay`, foreign path off.
  - A holiday calendar version is approved.
- **Topics (about 12):**
  - one per band;
  - two manual-only ("Not AI-assessed");
  - one with an injection-flagged document and a paired score;
  - a Kazakh and Russian duplicate pair;
  - one returned for rework;
  - one rejected with reason and comment;
  - one escalated;
  - two overdue against draft SLAs;
  - one Russian topic with a human canonical English summary;
  - one Kazakh topic with replayed machine translation (test deployment only).
- **Fixtures:** a generated fictional deck (`e2e/fixtures/demo-deck.pptx`), a fictional PDF and a fictional XLSX with a hidden sheet, generated by `scripts/fixtures/` and committed with a README.

### J.2 Outline of the Russian demo script (`docs/ru/demo/stage-1.md`; written in Russian, outline here)

0. What is provisional: transcription, OCR, scoring rules, recorded AI output, "Nothing is sent abroad".
1. The protocol office shows the approved settings v2: AI on in demo, recorded output, foreign path off.
2. An author joins with a code: consent and AI notice, no cross-border tick.
3. The author records a voice note in mixed Kazakh and Russian, live:
   - the provisional transcript appears, with low-confidence parts highlighted.
4. The author attaches the fictional deck:
   - the check shows clean;
   - slide references appear.
5. The card review:
   - fields with source chips;
   - read-back of amount and company;
   - one clarifying question.

   The author confirms and gets the topic ID.
   - Live voice has no recorded AI output, so the card is rule-drafted and the topic is "Not AI-assessed". This is said honestly.
   - Once the owner approves a demo-audio source, a fixture clip with recorded outputs shows the full AI path (§L).
6. The protocol office:
   - sees the routing proposal and a possible duplicate;
   - writes the English summary;
   - confirms routing.
7. The curator, in English locale:
   - sees the card in English with "Show original";
   - sees the Tema-meter on a seeded topic: reasons linked to slides, flags, the score without flagged content, confidence;
   - declares no conflict;
   - rejects with reason and comment, after checking the author preview.
8. The author's cabinet shows the decision and reason in Russian.
9. The top executive's Today screen shows the funnel, the queue (one escalation, taken) and the overdue list.
10. The auditor shows the topic's audit extract, chain status and `pnpm audit:verify`, and the transfer ledger: empty.
11. What comes next: Stage 2, and the open owner and lawyer questions.

---

## K. Traceability

| ROADMAP Stage 1 criterion | Slices | Tests (planned files) |
|---|---|---|
| AC1 Web form (PWA): consent, in-browser audio recording, file upload, text input | 1.2, 1.3, 1.8, 1.11 | `tests/consent-v3.test.ts`, `e2e/consent-v3.spec.ts`, `e2e/submit-text.spec.ts`, `e2e/upload.spec.ts`, `e2e/voice.spec.ts`, `tests/upload-route.test.ts` |
| AC2 Transcription through `SttEngine` (provisional default) | 1.11 | `tests/stt-pipeline.test.ts` (lavfi and fake), `sandbox/tests/test_stt.py` (nightly), `e2e/voice.spec.ts` (provisional label) |
| AC3 Document text extraction with page, slide and sheet references; antivirus; sandboxed parsing | 1.8, 1.9, 1.10 | `tests/antivirus.test.ts`, `media-integration` (EICAR), `sandbox/tests/test_network_denied.py`, `sandbox/tests/test_locators.py`, `tests/sandbox-contract.test.ts`, `e2e/deck-sources.spec.ts`, `e2e/xlsx-hidden.spec.ts` |
| AC4 Topic card, at most three clarifying questions, author confirmation, topic ID | 1.3, 1.6, 1.12 | `tests/intake-prefill.test.ts`, `tests/clarifying-limit.test.ts`, `tests/topic-id.test.ts`, `tests/card-draft.test.ts`, `e2e/submit-text.spec.ts`, `e2e/stage1-demo.spec.ts` |
| AC5 Tema-meter (criterion scores, code-computed total, reasons with quotes or pages, flags, confidence); evals with at least 25 fictional cases in three languages incl. injection; eval run in CI | 1.6, 1.7 | `tests/scoring-arithmetic-parity.test.ts`, `tests/scores-db-check.test.ts`, `tests/quotes.test.ts`, `tests/confidence.test.ts`, `tests/evals-coverage.test.ts`, `tests/evals-guard.test.ts`, CI `evals`, `e2e/tema-meter.spec.ts` |
| AC6 Duplicate search across past topics | 1.13 | `tests/duplicates.test.ts`, `tests/duplicates-rls.test.ts`, e2e duplicates step |
| AC7 Manual routing by the protocol office with a system proposal | 1.4 | `tests/routing-rules.test.ts`, `tests/routing-db.test.ts`, `e2e/human-funnel.spec.ts` |
| AC8 Curator actions (take, rework, reject with reason, escalate); conflict declaration before deciding | 1.4 | `tests/decisions-guard.test.ts`, `tests/pipeline-state-parity.test.ts`, `e2e/human-funnel.spec.ts` |
| AC9 Author cabinet: own topics, stage, decision, reason | 1.3, 1.4 | `tests/author-decisions-fn.test.ts`, `e2e/submit-text.spec.ts`, `e2e/human-funnel.spec.ts` |
| AC10 Basic executive dashboard: funnel, decision queue, overdue list | 1.5 | `tests/dashboard.test.ts`, `tests/overdue.test.ts`, `e2e/today.spec.ts` |
| AC11 Original plus canonical English stored; card in the reader's language with "show original" | 1.4, 1.14 | `tests/content-view.test.ts`, `tests/content-texts-db.test.ts`, `e2e/content-languages.spec.ts` |
| Demo: voice note in mixed Kazakh-Russian, deck, confirm card, decide as curator, see result as author | 1.12, 1.15 | `e2e/stage1-demo.spec.ts` |
| DoD 1 — criteria met on seed data | 1.15 | `tests/seed.test.ts` (v2), `e2e/stage1-demo.spec.ts` |
| DoD 2 — tests in CI | all | CI `check`, `e2e`, `evals`, `sandbox`, `media-integration`, `compose-smoke` |
| DoD 3 — catalogs and i18n lint | all | `pnpm i18n:lint` |
| DoD 4 — audit chain verifies | all, 1.15 | `tests/audit-same-tx` harness per action, `pnpm audit:verify` on the seed, `tests/topic-extract.test.ts` |
| DoD 5 — OBZOR, ARCHITECTURE and DATA_MODEL updated | per slice, 1.15 | `tests/data-model-doc.test.ts` (existing, extended), `tests/module-deps.test.ts` |
| DoD 6 — Russian demo script in `docs/ru/demo/` | per slice, 1.15 | `docs/ru/demo/stage-1.md`; `tests/traceability.test.ts` |
| Stage 0 open item: container run | 1.1 | CI `compose-smoke` |

---

## L. Decisions needed from the owner or the lawyers (none blocks Stage 1)

| # | Question | Who | Conservative default meanwhile | Where it is set |
|---|---|---|---|---|
| 1 | May redacted C1 text go to a foreign model API, and is consent workable for third persons named in proposals? | Lawyers | Foreign path off; replay in demo; production refuses to start with it on and no approved setting | `ai.foreignPath.enabled` |
| 2 | Consent wording v3 and the AI notice | Lawyers | Draft wording with placeholders; production start-up refuses placeholders | `src/modules/access/consent-versions/` |
| 3 | Audio retention period after confirmation | Lawyers | `null`: keep, warn, pilot blocker | `retention.audioDays` |
| 4 | Retention of transcripts, derived text, LLM payloads, translations and abandoned submissions | Lawyers | `null`: keep, warn | `retention.*` |
| 5 | Response deadline and legal basis for data-subject requests, including "explanation" | Lawyers | Register works; due date "not set", pilot blocker | `dataSubjectRequests.responseDays` |
| 6 | Do curators see the author's identity? | Owner | No: role and company label only; protocol office and auditor see it | Policy `topic.read_author_identity` |
| 7 | Do authors see their Tema-meter score? | Owner | No: decision and reason only; explanation by request | Policy `score.read` |
| 8 | Track-record weight "small and visible" instead of equal weights | Owner (already open) | Equal weights (draft); the criterion uses a neutral value for everyone | `temaMeter.weights`, `temaMeter.trackRecordNeutralLevel` |
| 9 | Is the human English summary by the protocol office acceptable for AC11 while machine translation is off? | Owner | Yes, recorded as pending acceptance | `languages.requireHumanCanonicalSummary` |
| 10 | A licence-checked text-to-speech source, or a consenting speaker, for fictional demo audio with recorded AI output | Owner | Live recording by the presenter; rule-drafted card; Tema-meter shown on seeded topics | `docs/ru/demo/stage-1.md` |
| 11 | Accept C2 proposals as manual-only before self-hosted AI exists? | Owner | No | `intake.acceptHigherLevelsManualOnly` |
| 12 | Rubric anchors and criterion wording | Owner and top executive | Draft rubric v1, labelled | `src/modules/scoring/rubrics/v1.json` |
| 13 | Must the protocol office declare conflicts before routing? | Owner | No (deciders only) | Policy and routing service |
| 14 | Upload size and volume limits per author | Owner | Draft values from the 1.8 bench | `intake.maxFileBytes`, `limits.*` |
| 15 | Zero-retention agreement with the model vendor | Owner | Not needed while the foreign path is off | ADR 0004 follow-up |
| 16 | Holiday calendar source | Owner or protocol office | Draft from an official source, approved by two persons | `config_versions` kind `calendar` |
| 17 | Duplicate weights and display threshold | Owner | Drafts tuned on fixtures | `duplicates.*` |
| 18 | Confidence formula weights | Owner | Drafts | `temaMeter.confidence.*` |
| 19 | GPL code in the sandbox image delivered to the holding. faster-whisper's PyAV wheel loads FFmpeg with the GPL libx264 and libx265 in-process; ffmpeg (GPL-3.0-or-later) and ClamAV (GPL-2.0) run as separate programs or containers (research 11 §4, §7). | Lawyers | Separate programs and containers are recorded as exceptions. In-process PyAV is not shipped until answered: whisper.cpp (MIT) is used if the bench is acceptable | `licences.allow.json`, `sandbox/pyproject.toml` |

---

## M. External facts: verified, changed and still open

External facts were checked at official sources on 2026-12-12. Research 11 (`docs/research/11-stage-1-stack.md`) records what was checked, the finding, the URL and the date. It covers the earlier list's items 1–15 and 17 (except where noted below), and item 22. Earlier in this run: `pg_trgm` is a trusted extension on PostgreSQL 18 (local `pg_trgm.control`).

**Findings that changed this plan**
1. `@anthropic-ai/sdk` is Apache-2.0, not MIT. Pin 1.17.0. Its transitive `fast-sha256` 1.3.0 is Unlicense and needs a per-package exception (slice 1.6).
2. Docling without torch runs only its native pipeline: page text, no layout, headings or tables. The `lite` path becomes the default (ADR 0005 amendment); the 1.2 spike measures what CPU torch adds.
3. faster-whisper (no release in 12 months) loads PyAV. PyAV's wheel bundles FFmpeg plus the GPL libx264 and libx265 in-process. whisper.cpp (MIT) joins the STT bench, and section L gains item 19 for the lawyers.
4. Python packages outside the allowlist: numpy, Pillow (MIT-CMU), pypdfium2, tqdm (MPL-2.0), typing_extensions (PSF-2.0), and av. The `sandbox` CI job gets a Python licence check, and `uv.lock` honours the 7-day release age.
5. LibreOffice's patched floor is 26.8.3, met by Debian trixie-security 26.8.3.1; the local Ubuntu 24.04 package (24.2) is below it. The macro and link settings are named.
6. pgvector stays on 0.8.7 (`pgvector/pgvector:0.8.7-pg18-trixie` by digest; local PGDG pin `0.8.7-2`). Distance-filtered queries are written as a `MATERIALIZED` CTE ahead of 1.0.
7. Object store and antivirus images: SeaweedFS 4.56 (4.57 is too young until 2026-12-14). ClamAV `1.5.5_base` by digest, because the tag that includes databases is re-pushed.
8. Uploads: `@aws-sdk/lib-storage` is added for streams of unknown length. No `proxy.ts` may match the upload route (silent truncation beyond 10 MB). The byte count is compared with the declared size.
9. The Anthropic structured-output schema subset drops numeric ranges, string lengths and most array bounds, so the gateway's Zod validation stays the authority. Effort is pinned per task. Batch and Fable models are not used for C1.
10. XLSX: openpyxl needs two loads for formulas and cached values, with `keep_links=False`.
11. Embeddings: provisional default `intfloat/multilingual-e5-large` (MIT, kk tag, ONNX int8 in the repository); `BAAI/bge-m3` is benched against it.
12. CI: runners have a 14 GB disk, so only the small Whisper model runs in CI. BuildKit's `gha` cache needs a third-party action.
13. Spike results move to `docs/research/12-stage-1-spikes.md`, because number 11 is taken.
14. Eligible versions on 2026-12-12 differ from `docs/DEPENDENCIES.md`, which lists `@anthropic-ai/sdk` 1.20.0 and `openai` 7.73.0. Neither is eligible yet; the plan uses 1.17.0 (and needs no `openai` client in Stage 1).

**Still to verify** (not checkable at an official source in this run, or needing a bench)
1. Kazakhstan public holidays and transferred working days for the coming year (official source). Owner or protocol office; slice 1.1.
2. IIN and BIN structure and checksum algorithm (official description). Slice 1.6.
3. Kazakhstan personal-data and AI law, for the lawyers: consent content, cross-border transfer conditions, data-subject response deadlines, and the right to an explanation of automated processing. The current knowledge is in the `kz-data-compliance` skill and `docs/research/03-kazakhstan-law-and-hosting.md`, to be re-checked at the source.
4. Whether GPL code is acceptable in the delivered sandbox image: in-process PyAV, and ffmpeg and ClamAV as separate programs. Lawyers; section L, item 19.
5. `unshare -n` on a GitHub-hosted runner. Passwordless sudo is verified; the command itself is not. Slice 1.1.
6. The Compose `driver_opts` spelling for the tmpfs spool volume; a BuildKit local cache with `actions/cache`. Slices 1.1 and 1.9.
7. STT speed, memory and Kazakh accuracy on CPU for faster-whisper and whisper.cpp (small, turbo, large-v3), and the tool requirements for converting turbo to CTranslate2 ourselves. 1.2 spike.
8. Docling with CPU torch: installed size, speed and table quality. 1.2 spike.
9. Embedding quality on fictional Kazakh, Russian and English duplicate pairs, and int8 ONNX speed on the target CPU. Slice 1.13.
10. That the LibreOffice settings, delivered through the per-job profile, actually stop a macro document (a test). Slice 1.9.
11. EICAR detection and the signature download size with `clamav/clamav:1.5.5_base` plus freshclam. Slice 1.8.
12. The contents of pypdfium2's `BUILD_LICENSES`, read file by file. Slice 1.9.
13. Firefox MediaRecorder formats; the Playwright microphone permission. Slice 1.11.
14. Image digests on the day of pinning, since tags move. Re-read them in each slice.
