# TEMA — Data Model

Status: **approved 2026-12-12**; implemented from Stage 0. Sections 1–6 are the logical model. Section 7 is the
physical schema as migrated (`db/migrations/`), with the places where it differs from the logical model.

## 1. Conventions

- **Identifiers.** Internal primary keys are UUIDv7 (time-ordered). A topic also has a human-readable
  public ID `T-YYYY-NNNNNN`, issued when the author confirms the card. "No ID — no budget" refers to this ID.
- **Money.** Integer minor units (`amount_minor BIGINT`) plus ISO 4217 `currency`. Never floating point.
  Analytics convert to a reporting currency using a stored rate and rate date, so a past report can be reproduced.
- **Time.** `timestamptz` in UTC; display in the user's time zone (default `Asia/Almaty`).
  SLA arithmetic uses a working calendar from configuration.
- **Tenancy.** Every business row carries `company_id`. Access is scoped by company, business line,
  confidentiality level and personal relation to the topic.
- **Soft references to personal data.** The audit log stores actor and subject IDs, not names or phone
  numbers, so personal data can be erased or anonymised without breaking the log's hash chain.
- **Language.** Every user-generated text is stored as the original (with detected language) plus a
  canonical English version; other languages are cached translations with provenance.
- **Versioned configuration.** Stages, SLAs, weights, dictionaries and formulas are rows with
  `valid_from` / `valid_to` and a version; records reference the version they were computed with.
- **Never overwrite.** Scores, decisions, money events and stage transitions are insert-only;
  the "current" value is a pointer or a view.

## 2. Entity overview

```mermaid
erDiagram
  COMPANY ||--o{ DEPARTMENT : has
  COMPANY ||--o{ BUSINESS_LINE : has
  COMPANY ||--o{ MEMBERSHIP : scopes
  USER ||--o{ MEMBERSHIP : holds
  ROLE ||--o{ MEMBERSHIP : grants
  USER ||--o{ CHANNEL_IDENTITY : "is reached via"
  USER ||--o{ CONSENT : gives

  USER ||--o{ SUBMISSION : starts
  ENTRY_LINK ||--o{ SUBMISSION : attributes
  SUBMISSION ||--o{ ATTACHMENT : contains
  SUBMISSION ||--o{ CLARIFICATION : asks
  SUBMISSION ||--o| TOPIC : "becomes on confirmation"
  ATTACHMENT ||--o| TRANSCRIPT : "audio yields"
  ATTACHMENT ||--o{ DOCUMENT_CHUNK : "file yields"

  TOPIC ||--o{ TRANSLATION : "shown as"
  TOPIC ||--o{ SCORE : "assessed by"
  TOPIC ||--o{ STAGE_TRANSITION : "moves through"
  STAGE ||--o{ STAGE_TRANSITION : "to"
  STAGE ||--o{ SLA : "limited by"
  TOPIC ||--o{ ASSIGNMENT : "owned via"
  TOPIC ||--o{ DECISION : receives
  DECISION ||--o{ APPROVAL : "two-key"
  DECISION }o--o| REJECTION_REASON : cites
  TOPIC ||--o{ CONFLICT_DECLARATION : requires
  USER ||--o{ AFFILIATION_LINK : "related to"
  TOPIC ||--o{ REMINDER : triggers
  TOPIC ||--o{ MONEY_EVENT : earns
  TOPIC ||--o{ ATTRIBUTION : "credited to"
  TOPIC ||--o{ TOPIC_LINK : "duplicate of / related to"
  USER ||--o{ AUDIT_LOG : "acts in"
  TOPIC ||--o{ AUDIT_LOG : "is subject of"
```

## 3. Entities

Entities marked ★ are required by the brief; the others are additions this design needs.

### Organisation and access

| Entity | Purpose | Key fields |
|---|---|---|
| **Company** ★ | A holding company (tenant) | `id`, `code`, `name_i18n`, `parent_id`, `active` |
| **BusinessLine** | Line of business that defines the curator | `id`, `company_id`, `code`, `name_i18n`, `default_curator_id` |
| **Department** ★ | Executing unit | `id`, `company_id`, `code`, `name_i18n`, `head_user_id` |
| **User** ★ | Any person: author, staff, auditor | `id`, `kind` (external / employee), `display_name`, `locale`, `time_zone`, `status`, `level` (newcomer / trusted / partner), `sso_subject` |
| **Role** ★ | Named permission set | `id`, `code` (author, top_executive, curator, department_member, protocol_office, auditor, finance_confirmer) |
| **Membership** | User × role × scope | `user_id`, `role_id`, `company_id`, `business_line_id?`, `department_id?`, `max_confidentiality`, `valid_from`, `valid_to` |
| **ChannelIdentity** | How we reach a user | `user_id`, `channel` (whatsapp / web / email / telegram), `address` (encrypted), `verified_at`, `last_inbound_at` (drives the 24-hour window) |
| **Consent** | Personal-data consent record | `user_id`, `purpose`, `text_version`, `locale`, `channel`, `given_at`, `withdrawn_at` |
| **EntryLink** | Personal or shared link / QR | `code`, `kind`, `owner_user_id?`, `source_label`, `company_id?`, `expires_at`, `revoked_at` |

### Intake

| Entity | Purpose | Key fields |
|---|---|---|
| **Submission** ★ | One intake session before it becomes a topic | `id`, `author_id`, `channel`, `entry_link_id`, `state` (collecting / clarifying / awaiting_confirmation / confirmed / abandoned), `started_at`, `confirmed_at`, `draft_card` (JSON) |
| **Attachment** ★ | A stored file or audio | `id`, `submission_id`, `topic_id?`, `kind` (audio / document / image), `storage_key`, `sha256`, `mime_sniffed`, `size_bytes`, `scan_status`, `page_count?`, `duration_ms?`, `retention_until` |
| **Transcript** ★ | Speech-to-text result | `id`, `attachment_id`, `engine`, `engine_version`, `languages_detected`, `text`, `segments` (JSON with timestamps), `confidence`, `created_at` |
| **DocumentChunk** | Extracted text with provenance | `id`, `attachment_id`, `locator` (page / slide / sheet + range), `text`, `extraction_method` (text layer / OCR), `hidden_text_flag` |
| **Clarification** | A question the bot asked and its answer | `id`, `submission_id`, `field`, `question`, `answer`, `asked_at`, `answered_at` |

### Topic and assessment

| Entity | Purpose | Key fields |
|---|---|---|
| **Topic** ★ | The registered proposal | `id`, `public_id`, `submission_id`, `author_id`, `company_id`, `business_line_id`, `title`, `summary`, `counterparty`, `ask`, `expected_amount_minor`, `currency`, `probability`, `confidentiality`, `original_language`, `current_stage_id`, `state` (active / returned / frozen / rejected / closed), `curator_id`, `department_id`, `next_step`, `deadline_at`, `exploration_budget_minor`, `created_at` |
| **Translation** ★ | Canonical English and per-locale versions | `id`, `subject_type`, `subject_id`, `field`, `locale`, `text`, `engine`, `model_version`, `is_canonical`, `reviewed_by?`, `created_at` |
| **Score** ★ | One Tema-meter run | `id`, `topic_id`, `criteria` (JSON: score and rationale per criterion), `total` (computed in code), `band`, `reasons` (JSON with quote or page links), `missing`, `flags`, `confidence`, `needs_manual_review`, `prompt_version`, `model_id`, `weights_version`, `input_hash`, `created_at`, `superseded_by?` |
| **Embedding** | Vector for duplicate search | `topic_id`, `model`, `dims`, `vector`, `created_at` |
| **TopicLink** | Duplicate or related topics | `topic_id`, `other_topic_id`, `kind` (duplicate / related), `similarity`, `confirmed_by?` |

### Pipeline

| Entity | Purpose | Key fields |
|---|---|---|
| **Stage** ★ | Configurable pipeline stage | `id`, `code`, `name_i18n`, `order`, `is_terminal`, `config_version` |
| **StageTransition** | Full transition history | `id`, `topic_id`, `from_stage_id`, `to_stage_id`, `state_after`, `actor_id`, `reason`, `at` |
| **SLA** ★ | Time limit per stage | `id`, `stage_id`, `company_id?`, `duration`, `calendar`, `escalate_to_role`, `config_version` |
| **Assignment** ★ | Who owns the topic now | `id`, `topic_id`, `assignee_user_id?`, `department_id?`, `role_in_topic` (curator / expert / executor), `assigned_by`, `from_at`, `to_at` |
| **Decision** ★ | A human decision | `id`, `topic_id`, `kind` (take / rework / reject / escalate / approve / freeze / close), `decided_by`, `comment`, `rejection_reason_id?`, `score_id_seen`, `requires_two_keys`, `status` (pending_second_key / effective / void), `at` |
| **Approval** | Second key of the two-key rule | `decision_id`, `approver_id` (≠ `decided_by`), `verdict`, `at` |
| **RejectionReason** | Dictionary | `id`, `code`, `name_i18n`, `visible_to_author` (default true; whether a reason may ever be hidden is an open owner question, `OWNER_DECISIONS.md` 2026-12-12, and the Stage 1 reject action accepts only reasons shown to the author) |
| **Reminder** ★ | Scheduled agent message | `id`, `topic_id?`, `recipient_id`, `kind` (pre_sla / post_sla / digest / rework), `channel`, `template_code`, `due_at`, `sent_at`, `status` |
| **OutboundMessage** | Every message sent through a channel | `id`, `channel`, `recipient_id`, `template_code?`, `locale`, `payload_ref`, `provider_message_id`, `status`, `at` |

### Money and contribution

| Entity | Purpose | Key fields |
|---|---|---|
| **MoneyEvent** ★ | Financial fact on a topic | `id`, `topic_id`, `kind` (expected / contracted / received / correction), `amount_minor`, `currency`, `fx_rate`, `fx_date`, `evidence_attachment_id?`, `recorded_by`, `confirmed_by?` (finance), `confirmed_at?` |
| **Attribution** ★ | Contribution shares on a closed topic | `id`, `topic_id`, `user_id` or `department_id`, `role` (brought / led / executed), `share_bps` (basis points, sum = 10 000), `approved_by` |
| **RatingSnapshot** | Periodic computed rating | `subject_type`, `subject_id`, `period`, `metrics` (JSON), `formula_version` |

### Integrity and compliance

| Entity | Purpose | Key fields |
|---|---|---|
| **AuditLog** ★ | Append-only, hash-chained record of every action | `seq`, `at`, `actor_id`, `actor_role`, `action`, `subject_type`, `subject_id`, `company_id`, `before` (JSON), `after` (JSON), `request_id`, `ip_hash`, `prev_hash`, `hash` |
| **AuditAnchor** | Periodic external witness of the chain head | `id`, `up_to_seq`, `root_hash`, `witness` (timestamp authority / WORM object), `proof`, `at` |
| **ConflictDeclaration** ★ | Declaration before a decision | `id`, `topic_id`, `user_id`, `has_conflict`, `details`, `declared_at` |
| **AffiliationLink** | Register of relations between people and entities | `id`, `person_user_id`, `related_user_id?`, `related_counterparty?`, `relation_kind`, `source`, `valid_from`, `valid_to` |
| **OutsideProtocolReport** | A topic observed outside the system | `id`, `reported_by`, `description`, `linked_topic_id?`, `resolved_at` |
| **ConfigVersion** | Versioned configuration | `id`, `kind` (weights / bands / stages / slas / formulas / ai_policy), `content` (JSON), `approved_by`, `valid_from` |
| **EvalRun** | Result of the Tema-meter regression set | `id`, `prompt_version`, `model_id`, `weights_version`, `passed`, `metrics` (JSON), `at` |

## 4. Topic lifecycle

```mermaid
stateDiagram-v2
  [*] --> New: author confirms card
  New --> Scored: Tema-meter done
  Scored --> WithCurator: routing confirmed
  WithCurator --> DepartmentReview: curator takes
  WithCurator --> Returned: rework requested
  Returned --> Scored: author resubmits
  WithCurator --> Rejected: reject + reason
  DepartmentReview --> Decision
  Decision --> InProgress: approved (two keys if above threshold)
  Decision --> Rejected
  InProgress --> Deal
  Deal --> MoneyReceived: finance confirms
  MoneyReceived --> Closed
  Rejected --> [*]
  Closed --> [*]
  note right of WithCurator
    Overlays on any active stage:
    Frozen (resumes to the same stage),
    Escalated (decision request to a higher role)
  end note
```

`stage` is the position on the main line; `state` (active / returned / frozen / rejected / closed) and
escalation records are overlays. This keeps funnel conversion and time-in-stage statistics correct.

**As built in slice 1.4 (2026-12-14).** The human part of the line runs on the state machine of
`tema.topic_transition_allowed` (the same table as `src/modules/pipeline/state-machine.ts`); stages are the
system codes of §7, states `active`, `returned` and `rejected`, and the escalation overlay is
`tema.topics.open_escalation_id`.

| Transition | From | To | Who | Writes |
|---|---|---|---|---|
| `route` | `scored`, active, not escalated | `with_curator` | protocol office | `tema.routing_events` row; sets `routed_at`, company, line, department, curator |
| `reroute` | `with_curator`, active, not escalated | `with_curator` | protocol office | the same, to another company, line or curator |
| `take` | `with_curator` (curator); `with_curator` or `department_review` while escalated (top executive) | `department_review` | curator, or top executive on an escalated topic | `tema.decisions` row; the top executive's take also closes the escalation |
| `rework` | `with_curator` or `department_review`, active | same stage, state `returned` | curator, or top executive while escalated | decision with its comment |
| `reject` | as `rework` | same stage, state `rejected` | as `rework` | decision with a dictionary reason and its comment |
| `escalate` | `with_curator` or `department_review`, active, not escalated | same stage, escalation open | curator | decision and `tema.escalations` row |
| `resubmit` | state `returned` | same stage, active, same curator | author | the next card version |
| `resubmit_reroute` | state `returned` | `scored`, active, back in the routing queue | author, when the card's proposed company changed | the next card version; company, line, department, curator and `routed_at` cleared |

Every transition is one topic revision and one `tema.stage_transitions` row, written by a `SECURITY DEFINER`
function (`tema.route_topic`, `tema.decide_topic`, `tema.resubmit_topic`); the application has no update
grant on `tema.topics`. Frozen, the department review outcome, the two-key decision and the later stages
arrive with their slices.

## 5. Invariants enforced in the database, not only in code

1. `AuditLog` accepts inserts only; update, delete and truncate are denied to the application role.
2. A `Decision` that `requires_two_keys` is not effective until an `Approval` exists from a different user.
3. A `Decision` cannot be inserted by a user with an open conflict on the topic, or without a `ConflictDeclaration` for that topic.
4. `Attribution.share_bps` for a topic sums to 10 000.
5. A `MoneyEvent` of kind `received` counts in analytics only when `confirmed_by` is set and differs from `recorded_by`.
6. A rejection always has a `rejection_reason_id` and a non-empty comment.
7. Every row readable by the application is filtered by company scope (row-level security as a backstop).
8. `Score.total` equals the weighted sum of its criteria under `weights_version` (checked on insert).

Stage 0 enforces items 1 and 7; slice 1.4 adds items 3 and 6 (`tema.decisions_guard`); the others arrive with
their tables. The full list of what the database enforces today is in §7, "Database invariants enforced in
Stage 0, slices 1.1, 1.2, 1.3 and 1.4".

## 6. Open modelling questions

- Can one topic belong to several companies (a joint project)? Draft: one owning company plus linked companies.
- Is the author of an employee-submitted topic visible to the curator, or can submissions be anonymous inside the holding? ~~Draft: always visible.~~ Amended 2026-12-14 (slice 1.4; owner question, Stage 1 plan §L item 6): the working default is §B.4 of the plan. On the topic view, curators, department members and top executives see the author as a role and a company (`tema.topic_author_ref`). At the conflict-declaration step the decider sees the author and the sponsor who issued the author's access code, with their companies, as a logged read (`tema.conflict_parties`, permission `topic.read_parties_for_conflict`). The protocol office and the auditor see the identity through `topic.read_author_identity`, also logged. The database does not hide `tema.topics.author_id` from the application role; the server never sends it to a screen outside these paths (§7, invariant 26). Amended again 2026-12-14 (review of slice 1.4): the author's `tema.users` row is readable only by the protocol office and the auditor role (`tema.actor_visible_user_ids`, migration `20261214231400`), and the server's topic row carries the author's ID for the author and the system only; the opaque ID in the columns listed under invariant 26 is left for the security fix round (DL-F05).
- Retention: how long are audio, files and personal data of rejected topics kept? Needs legal input.
- Reporting currency for cross-company analytics (KZT or USD)? Draft: KZT with USD toggle.

## 7. Physical schema (as migrated: Stage 0, slices 1.1, 1.2, 1.3, 1.4 and 1.5)

Source of truth: `db/migrations/` (dbmate, forward-only; a down section fails on purpose). This section
is checked against the migrated database by `tests/data-model-doc.test.ts`: every table in the `tema`
and `audit` schemas must be named here, and every one of them has row-level security enabled.

### Schemas and roles

| Schema | Holds | Owner |
|---|---|---|
| `tema` | Organisation, access, dictionaries, configuration, the authentication library's tables | `tema_owner` |
| `audit` | Decisions lane, reads lane, chain heads, checkpoints | `tema_owner` |
| `pgboss` | Job queue | `tema_owner`; pg-boss creates its tables as `tema_queue` when the worker starts, so they belong to `tema_queue` (migration `20261213160000_queue_role`; until then they belonged to `tema_app`) |

| Role | Used by | Can do |
|---|---|---|
| `tema_owner` | Migrations, seed (`DATABASE_OWNER_URL`, setup container only) | Owns the schema and the `SECURITY DEFINER` functions |
| `tema_app` | Web application; the worker's application handle (the audit jobs) | Reads and writes business tables under row-level security; appends to the audit log only through functions, and without an actor only its registered audit-job actions (`audit.writer_actions`); reads the migration versions (health route); enqueues jobs in `tema.job_outbox` (insert only). Nothing in schema `pgboss` |
| `tema_auth` | The authentication library | Its own `auth_*` tables and `tema.users`; nothing else |
| `tema_auditor` | Verifier, auditor screens | Reads `audit.*`, the dictionaries and their history, configuration, memberships, access codes (without `code_hash`) and redemptions; writes nothing |
| `tema_worker` | The worker's pipeline handle (`DATABASE_WORKER_URL`): every pipeline handler, never the audit jobs | Reads the reference data (companies, stages, and business lines and departments without `default_curator_id` and `head_user_id`) and the consent text versions; reads a person's live consent state only through `tema.live_consents` (slice 1.2); enqueues jobs in `tema.job_outbox` (insert only); reads settings only through `tema.effective_settings`, `tema.setting` and `tema.ai_switches`; appends to the log only through `audit.append`, only as the system and only actions registered for it in `audit.writer_actions`. Nothing in schema `pgboss`, no people, sign-in data, consents or settings tables. Later slices add one policy per table they create (`docs/plans/stage-1.md` §E.1); slice 1.3 added those of its eight tables (below) |
| `tema_queue` | The worker's queue handle (`DATABASE_QUEUE_URL`): pg-boss and the outbox dispatcher, nothing else | Owns what pg-boss creates in schema `pgboss` (`USAGE`, `CREATE`); reads `tema.job_outbox` and sets `dispatched_at`. No business table, no people, no settings, no audit function. The web process holds no credential for it |

All six roles are created by `db/bootstrap.sql` (`pnpm db:bootstrap`) as `NOSUPERUSER NOBYPASSRLS`; only
`tema_owner` may create objects in schemas `tema` and `audit`, and only `tema_queue` in schema `pgboss`.
`tema_worker` and `tema_queue` are also `NOINHERIT` and members of no role; the migrations
`20261213110000_worker_role` and `20261213160000_queue_role` refuse to run otherwise, and bootstrap refuses to
start without their URLs. The migrations that build the schema, in order:

| Migration (`db/migrations/`) | Adds |
|---|---|
| `20261212100000_foundation` | Schemas, all tables of the list below, scope helpers, `audit.append`, insert-only and no-delete triggers, first policies and grants |
| `20261212110000_audit_lanes` | `ENABLE ALWAYS` guards, forward-only chain heads, hardened `audit.append`, read-event sealing and checkpoint functions (ADR 0007 note of 2026-12-12) |
| `20261212120000_access` | Role-scoped helpers, `users_guard`, account-event triggers, rate-limit table, access-code guard, check and redemption functions, membership policies |
| `20261212130000_config` | Write policies for dictionaries and settings, approval rule, column-level update grants, revision counter, `tema.effective_settings` |
| `20261212140000_worker` | Schema `pgboss` for the job queue |
| `20261212150000_audit_scope` | Role-scoped read policies for the log; company and role checks in `audit.append` |
| `20261212160000_access_code_secrecy` | `code_hash` hidden from `tema_app` and `tema_auditor` |
| `20261212170000_account_audit` | Triggers for ended sessions, backup-code changes and passkey renames |
| `20261212180000_data_guards` | One open membership per scope, insert-only configuration and history, consent guard, revision-matches-row trigger, foreign-key indexes |
| `20261212190000_access_attempt_audit` | Failed access-code guesses written to the log |
| `20261213100000_health_version_read` | `tema_app` may read the `version` column of dbmate's `public.schema_migrations`, so `GET /api/health` can tell whether the build's newest migration is applied |
| `20261213110000_worker_role` | Grants and the first policies for `tema_worker`; `tema.job_outbox` with its payload CHECK, insert-only triggers and notify trigger; the worker rule in `audit.append` (ADR 0007 note of 2026-12-13) |
| `20261213120000_settings_accessors` | `tema.setting_keys`, `tema.setting`, `tema.ai_task_codes`, `tema.ai_switches`; trigger `config_versions_holding_only` |
| `20261213130000_config_calendar` | `tema.config_versions.kind` admits `calendar` |
| `20261213140000_outbox_hardening` | The dispatch time is the clock at the update (`clock_timestamp()`), never before `created_at`; the singleton key is derived from the payload (`tema.job_singleton_key_valid`); `start_after` at most 24 hours after `created_at` (review of slice 1.1) |
| `20261213150000_audit_writer_rules` | `audit.writer_actions`; `audit.append_entry`, the one writer; `audit.append` refuses a body that is not canonical (DL-F06) and applies the writer rules of each login role (DL-F05; ADR 0007 amendment of 2026-12-14) |
| `20261213160000_queue_role` | The sixth role `tema_queue`; schema `pgboss` dropped and created again for it; outbox read and dispatch moved from `tema_app` to `tema_queue` |
| `20261213170000_foreign_path_gate` | `tema.foreign_path_gate_open()` (false until slice 1.7); `tema.ai_switches()` reports the foreign path on only when that gate is open |
| `20261213180000_worker_reference_columns` | `tema_worker` reads business lines and departments by column, without `default_curator_id` and `head_user_id` |
| `20261214100000_consent_v3` | Slice 1.2: purpose `cross_border_transfer`; `tema.consent_text_versions` with the three archived wordings; `consents_guard` (current version only, cross-border only while the foreign path is on, the database's times); `consents_withdraw_only` (the person withdraws once, through the application); `tema.live_consents`, `tema.consent_is_current`, `tema.current_consent_text_version`, `tema.self_chain_company` |
| `20261214110000_data_subject_requests` | Slice 1.2: `tema.data_subject_requests`, the rights register, with its insert and forward-only triggers and policies |
| `20261214120000_consent_live_rules` | Review of slice 1.2: `tema.lock_consents` (one person's consent changes are serialised); `consents_guard` takes the lock, refuses a refused personal-data row (`TC006`) and sets `given_at` to the time of the insert; `withdrawn_at` is never before `given_at`; one live personal-data consent per person and wording; `tema.live_consents` counts an AI or cross-border row only when given at or after the personal-data consent in force, and is read only by the person, the protocol office and the auditor; the same narrowing of `consents_app_read`; `tema.consent_is_current` agrees with `tema.live_consents` and answers false without an actor |
| `20261214130000_dsr_review_fixes` | Review of slice 1.2: `due_at` from approved settings only; CHECK `data_subject_requests_no_refusal_yet` (no refusal until slice 1.3 adds the reason and the response text); the withdrawal check matches the new `withdrawn_at` |
| `20261214140000_audit_rights_read_scope` | Review of slice 1.2: RESTRICTIVE policy `entries_app_read_rights` on `audit.entries`: consent and rights-request entries are read only by the protocol office and the auditor of the company. Additive; no row or entry format changes |
| `20261214150000_consent_text_v4` | Review of slice 1.2: consent wording `draft-2026-12-14.4` (ordinal 4) becomes current; everyone re-accepts |
| `20261214160000_intake` | Slice 1.3: `tema.submissions`, `tema.content_segments`, `tema.card_drafts`, `tema.clarifying_questions`, with their triggers (`TS001`–`TS011`) and policies; the value checks `tema.is_locator`, `tema.is_card_fields`, `tema.is_field_sources` |
| `20261214170000_topics` | Slice 1.3: `tema.stages.system` (generated from the code) and `stages_system_guard` (`TT020`); the topic ID (`tema.topic_counters`, `tema.next_topic_number`, `tema.format_topic_id`, `tema.topic_year`); the state machine (`tema.topic_transition_allowed` and its two helpers); `tema.topics`, `tema.topic_card_versions`, `tema.stage_transitions` with their triggers (`TT001`–`TT017`) and policies; `tema.data_subject_requests.subject_topic_id` (`TD006`); `tema.intake_choices()` |
| `20261214180000_content_texts` | Slice 1.3: `tema.content_texts` (originals only, `TX001`–`TX006`); a rights request may be refused again: `refusal_reason_id` (FK `tema.rejection_reasons`) and `response_text_id` (FK `tema.content_texts`), CHECK `data_subject_requests_refusal_explained` (`NOT VALID`) instead of `data_subject_requests_no_refusal_yet`, and the reason and reply checks in `data_subject_requests_forward_only` (`TD004`, `TD005`) |
| `20261214190000_audit_topic_indexes` | Slice 1.3: partial expression indexes `audit_entries_after_topic_idx` and `audit_entries_after_submission_idx` on `audit.entries` (additive: no row, body or hash changes); `topic.assessed` registered for `tema_worker` in `audit.writer_actions` |
| `20261214200000_require_utf8` | Review of slice 1.3: refuses to go on in a database that is not UTF-8 (`TE001`). Changes no table, row or grant. `createDatabase` makes every database UTF-8 from `template0`; the production start-up check refuses another encoding (`database_not_utf8`) |
| `20261214210000_intake_step_guards` | Review of slice 1.3: `tema.author_consent_live(user)`; `submissions_forward_only` (confirmed only from `awaiting_confirmation`, `TS005`; every forward move needs the author's live consent, `TS003`), `content_segments_insert` (live consent, `TS003`; one answer segment per unanswered question, `TS011`) and `card_drafts_insert` (live consent, `TS003`) replaced. No table, column, policy or grant changes |
| `20261214220000_topic_registration_guards` | Review of slice 1.3: `topics_register` also checks the author's live consent (`TT019`), that the submission has text (`TT022`) and that the topic's language is the latest draft's (`TT021`); `topic_card_versions_insert` allows one version per topic, from the latest draft with exactly its structured fields (`TT018`, `TT016` wider); `content_texts_guard` writes card texts only in the registering transaction and equal to the draft (`TX007`); trigger `topics_no_ai_assessment` refuses assessment mode `ai` until scoring exists (`TT023`) |
| `20261214230000_dsr_reply_guards` | Review of slice 1.3: policy `content_texts_app_read` hides an unsent reply from the requester; constraint trigger `content_texts_reply_sent` (deferred): a reply commits only with its request closed and naming it (`TX008`); `tema.own_refusal_reason_names(ids)` |
| `20261214231000_routing` | Slice 1.4: `tema.business_lines.keywords_i18n` (`tema.is_i18n_keywords`; `dictionary_revisions_match_row` compares the whole row, so a revision carries the keywords with no trigger change); `tema.routing_proposals` (`TR008`) and `tema.routing_events` (`TR009`) with their triggers and policies; `tema.routing_curator_ok`, `tema.routing_candidates` (`TR010`), `tema.is_routing_code_value`, `tema.is_routing_explanation`; `routing.proposed` registered for `tema_worker` in `audit.writer_actions` |
| `20261214231100_decisions` | Slice 1.4: `tema.conflict_declarations`, `tema.decisions`, `tema.escalations`, `tema.escalation_resolutions` with their guards (`TK001`–`TK011`) and policies; `tema.topics.open_escalation_id`; the foreign key of `tema.stage_transitions.decision_id`; who sees and moves a topic (`tema.actor_topic_grants`, `tema.topic_visible_to_actor`, `tema.topic_rights`, `tema.topic_decision_open`), `topics_app_read` on `tema.topic_visible_to_actor`; the topic functions `tema.route_topic` (`TR001`–`TR007`), `tema.decide_topic` and `tema.resubmit_topic` (`TT024`–`TT028`); the reads `tema.author_topic_decisions` (`TL003`), `tema.topic_author_ref` (`TL002`) and `tema.conflict_parties` (`TL001`); `tema.content_texts` owner types `decision` and `conflict_note` and human canonical English rows (`TX009`–`TX011`), CHECK `content_texts_originals_only` dropped; resubmission replaces the one-version rule (`TT018`) and widens `TS007`, `TT016`, `TT021` and `TX007` |
| `20261214231200_topic_extract` | Slice 1.4: `audit.topic_extract` (`TL002`) and the partial index `audit_entries_chain_verified_idx` on `audit.entries` (additive: no row, body or hash changes) |
| `20261214231300_author_result_reads` | Review of slice 1.4: `tema.author_topic_decisions` returns no comment for an `escalate` decision (the curator's note to the top executive); `tema.topic_author_locale(topic)`, the author's interface locale code for whoever sees the topic (`TL002`), for the preview of the author's result |
| `20261214231400_author_identity_people` | Review of slice 1.4: policy `users_app_read` on `tema.actor_visible_user_ids()` (authors readable only by the protocol office and the auditor role; staff by staff); `tema.actor_staff_scope_user_ids()` dropped |
| `20261214231500_topic_extract_identity` | Review of slice 1.4: `audit.topic_extract` (replaced) returns the `actor_id` of the author's own entries only to a caller who also holds `topic.read_author_identity`, and leaves `conflict.declared` out of the author's extract (additive for audit tables: no row, body or hash changes) |
| `20261214231600_funnel_audit_required` | Review of slice 1.4: constraint trigger `tema.funnel_audit_written()` (deferred, `ENABLE ALWAYS`) on `tema.stage_transitions`, `tema.conflict_declarations`, `tema.escalation_resolutions` and `tema.content_texts`: a funnel change commits only with its audit entry, appended by the same transaction (`TJ001`) |
| `20261214231700_comment_words` | Review of slice 1.4: CHECK `content_texts_words`: a decision comment or a conflict note holds a letter or an ASCII digit (`[[:alnum:]]` under `pg_c_utf8`) |
| `20261214232000_meeting_marks` | Slice 1.5: `tema.meeting_marks` (insert-only "meeting held" marks, `TM001`–`TM004`) with its guard, policies and column grants; `tema.actor_topic_grants` and `tema.topic_rights` (replaced) learn `topic.mark_meeting`; `tema.funnel_audit_written` (replaced) and the constraint trigger `meeting_marks_audit_written` require the `topic.meeting_marked` entry in the same transaction (`TJ001`) |
| `20261214232100_dashboard_functions` | Slice 1.5: the read models of the executive "Today" screen: `tema.dashboard_scope` (internal), `tema.dashboard_funnel`, `tema.dashboard_queue`, `tema.dashboard_overdue` (`TL004`); counts, IDs, codes and times only. No table, row or index change: `topics_company_idx` `(company_id, stage_id, state)` of `20261214170000` serves them (`tests/dashboard.test.ts` checks it with `EXPLAIN`) |

**Row-level security is enabled, not forced**, on every table below. Forcing would also bind the table
owner; it is not needed because the owner role is used only by migrations, and the `SECURITY DEFINER`
functions owned by `tema_owner` (audit append, access-code redemption, scope helpers such as
`tema.actor_company_ids()`) must bypass the policies by design. Each such function checks its own
arguments and the acting user (`tema.actor_id()`, set per transaction by the application) before it writes.

`audit.entries`, `audit.read_events`, `audit.read_batches`, `audit.anchors`, `tema.dictionary_revisions`,
`tema.config_versions`, `tema.config_approvals`, `tema.access_code_redemptions` and `tema.consent_text_versions` are insert-only: UPDATE,
DELETE and TRUNCATE are revoked and also refused by triggers that fire in replica mode too (`ENABLE ALWAYS`).
`audit.chain_heads` may only move forward. `tema.job_outbox` is insert-only too, except that `dispatched_at`
is set once (the database writes the time). In `tema.consents` only `withdrawn_at` changes, once, by the
person; in `tema.data_subject_requests` only `status` changes, once, from `open` (with, since slice 1.3, the
refusal reason and the reply). Neither table can be truncated, and neither row is ever deleted.

Since slice 1.3, `tema.content_segments`, `tema.card_drafts`, `tema.topic_card_versions`,
`tema.stage_transitions` and `tema.content_texts` are insert-only in the same way (`ENABLE ALWAYS` triggers).
In `tema.submissions` only `state` (forward only) and `proposed_company_id` change, in
`tema.clarifying_questions` only the answer, once, and in `tema.topics` every change is the next revision
with its stage transition. None of these can be truncated, and none of their rows is deleted.

Since slice 1.4, `tema.routing_proposals`, `tema.routing_events`, `tema.conflict_declarations`,
`tema.decisions`, `tema.escalations` and `tema.escalation_resolutions` are insert-only in the same way, and a
topic moves along the line only through the `SECURITY DEFINER` topic functions (`tema.route_topic`,
`tema.decide_topic`, `tema.resubmit_topic`); `tema_app` still has no update grant on `tema.topics`.

Since slice 1.5, `tema.meeting_marks` is insert-only in the same way. A mark does not move the topic: it
writes no revision and no transition.

### Tables

| Table | Logical entity | Notes |
|---|---|---|
| `tema.companies` | Company | Holding tree via `parent_id`; `revision` raised on every change; never deleted (deactivated) |
| `tema.business_lines` | BusinessLine | Per company; same revision and no-delete rules. Since slice 1.4 `keywords_i18n`: routing keywords per locale (`{"en": [...], "ru": [...]}`, at most 200 one-line keywords per locale, `tema.is_i18n_keywords`), dictionary data carried in every revision row |
| `tema.departments` | Department | Per company; same revision and no-delete rules |
| `tema.roles` | Role | Fixed codes; `code` is the key (no UUID) |
| `tema.users` | User | Also the authentication library's user row (`email`, `email_verified`, `image`, `two_factor_enabled`); `sponsor_id` = issuer of the access code that created the account; staff see only users who hold a membership in their scope, and since the review of slice 1.4 an author only from the protocol office or the auditor role (`tema.actor_visible_user_ids`) |
| `tema.memberships` | Membership | `role_code` instead of `role_id`; only `valid_to` may change (ending); one open membership per user, role and scope (`memberships_one_open`) |
| `tema.consents` | Consent | Adds `granted`; purposes `personal_data`, `ai_processing` (granted: "with AI", refused: "without AI") and `cross_border_transfer` (slice 1.2). A row names the current text version (`consents_guard`); a personal-data or cross-border row is recorded only when given. `given_at` is the database's time of the insert, taken under the person's consent lock (`tema.lock_consents`), so the order of `given_at` is the order of commits per person (rows before `20261214120000` carry the transaction's start). Only the person withdraws, once, by setting `withdrawn_at` (`consents_withdraw_only`; logged as `consent.withdrawn`, with a withdrawal request in `tema.data_subject_requests`); the database writes `greatest(transaction start, given_at)`, and `withdrawn_at >= given_at` is checked. Withdrawing the personal-data consent also withdraws the live AI and cross-border rows (`withdrawConsent`), with one withdrawal request. At most one live personal-data row per person and wording (`consents_one_live_per_wording`). A row is never updated otherwise or deleted; a new choice is a new row |
| `tema.consent_text_versions` | — | Slice 1.2. Registry of consent wordings: `version` (key), `ordinal` (the newest is current), `sha256` of the archived wording (`src/modules/access/consent-versions/<version>.json`), `registered_at`. Insert-only; a new row must have the highest ordinal. Four rows: the three of `20261214100000` and `draft-2026-12-14.4` (`20261214150000`), the current one. No person in it |
| `tema.data_subject_requests` | — (rights register) | Slice 1.2. `user_id`, `company_id` (the chain of the person's own actions, §B.1 of the Stage 1 plan, set by the database), `kind` (`withdrawal`, `access`, `objection`, `explanation`), `consent_id` (withdrawal only, unique), `status` (`open`, `answered`, `refused`), `received_at`, `due_at` (from `dataSubjectRequests.responseDays` of approved settings only, calendar days; null while no approved value is set: legal input pending), `answered_at`, `answered_by`. A withdrawal request enters answered, by the system, with its withdrawal; one request per withdrawal act, naming the latest withdrawn row of the purpose the person withdrew. Since slice 1.3: `subject_topic_id` (FK `tema.topics`, a topic of the requester only, `TD006`), `refusal_reason_id` (FK `tema.rejection_reasons`) and `response_text_id` (FK `tema.content_texts`, the reply the person reads). CHECK `data_subject_requests_refusal_explained` (`NOT VALID`, replacing `data_subject_requests_no_refusal_yet`): `refused` exactly when a reason is named, a refusal always with a reply, an open request with neither. The reason must be active, visible to the author and holding-wide or of the request's company or one of its parents (`TD004`); the reply must be the request's own original `body` text (`TD005`). No grant on the three columns to `tema_worker` |
| `tema.access_codes` | EntryLink (Stage 0 form) | Join codes for authors (ADR 0010): only an HMAC of the code (`code_hash`, hidden from `tema_app` and `tema_auditor`) and a short `code_hint`; use count, lock-out counter and lock time |
| `tema.access_code_redemptions` | — | Insert-only record of who joined with which code |
| `tema.stages` | Stage | Holding-wide; `revision` instead of `config_version`. Since slice 1.3 `system` is a generated column, true for the nine codes the state machine names (`new`, `scored`, `with_curator`, `department_review`, `decision`, `in_progress`, `deal`, `money_received`, `closed`): such a stage is never deactivated or deleted and keeps its code and terminal flag (`stages_system_guard`, `TT020`); its name and sort order stay editable. A stage created later with one of these codes is a system stage at once |
| `tema.slas` | SLA | `duration_value` + `duration_unit` (minutes / working_days / calendar_days) instead of `duration` + `calendar`; `company_id` null = holding default |
| `tema.rejection_reasons` | RejectionReason | `company_id` null = holding-wide reason |
| `tema.dictionary_revisions` | — | Insert-only history of the six dictionaries above; a trigger checks that each revision equals the live row and sets `changed_at` |
| `tema.config_versions` | ConfigVersion | Kind `settings` or `calendar` (holiday and working-day exceptions, from slice 1.1); `version` per kind and company; no `approved_by` / `valid_from` here. A company-level settings version cannot switch on a holding-only key (`config_versions_holding_only`) |
| `tema.config_approvals` | ConfigVersion (approval) | Insert-only; at most one approval per version, by a different person than its author (row-level security) |
| `tema.auth_accounts` | — | Authentication library: password hash per user; a password change is logged by trigger |
| `tema.auth_sessions` | — | Authentication library sessions; every deleted session is logged by trigger (`auth.session_ended`) |
| `tema.auth_verifications` | — | Authentication library one-time values |
| `tema.auth_two_factors` | — | TOTP secret and backup codes; backup-code changes are logged by trigger (turning the second factor on or off by the trigger on `tema.users`) |
| `tema.auth_passkeys` | — | WebAuthn credentials; add, remove and rename are logged by trigger |
| `tema.auth_rate_limits` | — | Fixed-window rate-limit counters under hashed keys (authentication role only) |
| `audit.entries` | AuditLog | Decisions lane: per-company hash chain (`company_id`, `seq`, `prev_hash`, `hash`) over a canonical `body`; no `ip_hash` (addresses are not logged); `entry_version` per action |
| `audit.chain_heads` | — | Last `seq` and `hash` per company; moves forward only |
| `audit.read_events` | AuditLog (reads lane) | Card, attachment and list views; IDs and scope only |
| `audit.read_batches` | — | Sealed Merkle batches of read events |
| `audit.anchors` | AuditAnchor | Checkpoints: canonical `body`, `root_hash`, printable `short_code`, `witness_results` per witness |
| `audit.writer_actions` | — | Which login role (`tema_app`, `tema_auth`, `tema_worker`) may append which action, entry version and subject type through `audit.append` without a bound actor (the worker: always). Filled by migrations only; insert-only; read by the auditor |
| `tema.job_outbox` | — | Pipeline jobs, enqueued in the transaction of the state change that causes them and handed to pg-boss once by the worker's dispatcher (`src/worker/dispatcher.ts`). `queue` from the list of §E.2 of the Stage 1 plan, `singleton_key` (one waiting row per queue and key), `payload` with IDs, hashes, integer revisions and a trigger code only (`tema.job_payload_valid`), `start_after`, `dispatched_at`. No `company_id`: it carries no personal data and no person reads it |
| `tema.submissions` | Submission | Slice 1.3. The author's proposal before it is a topic: `author_id`, `company_id` (one of the author's active author memberships, `TS002`), `proposed_company_id` (active, `TS006`), `confidentiality` 1 or 2 (CHECK: C3 never reaches the table; C2 only while `intake.acceptHigherLevelsManualOnly` is on for the company and up to the author membership's `max_confidentiality`, `TS004`), `manual_only` (derived on insert: C2, or a live AI choice other than `granted`), `input_locale`, `state` (`draft`, `processing`, `awaiting_clarification`, `awaiting_confirmation`, `confirmed`, `abandoned`, `failed`; forward only, `TS005`), `ai_route` (evidence of the route decision at creation, `{settings_version_id, tasks: {<task>: <route>}}` from `decideAiRoute`; nothing reads it to decide a model call), `consent_personal_data_id` (the author's current personal-data consent, `submissions_consent_guard`, `TS003`), `created_at`, `confirmed_at` (set when, and only when, confirmed). Only the author creates and confirms (`TS001`); a confirmed submission without its topic fails at commit (`TT017`) |
| `tema.content_segments` | Transcript, DocumentChunk (text part) | Slice 1.3. Insert-only text of a submission: `source_kind` (`typed`, `clarification`; `document` and `transcript` are refused with `TS008` until slices 1.9 and 1.11), `source_id` (null for typed text; the question for an answer), `ordinal`, `locator` (`tema.is_locator`, fitting the source kind), `text`, `text_sha256` (computed by the database), `language`, `confidence` (transcripts only), `hidden`, `flags` (fixed codes). One segment per submission, source and position. Added only to an open submission (`TS007`) |
| `tema.card_drafts` | — | Slice 1.3. Insert-only revisions of the card before confirmation: `revision` (the next one only, `TS009`), `origin` (`rules`, `author`; `ai` needs `tema.llm_calls` and is refused until slice 1.6), `fields` (`tema.is_card_fields`, the same rules as `cardFieldsSchema`), `field_sources` (field → segments of the same submission, `TS008`; a rules draft names the paragraphs or the answer a field came from, an author's edit keeps the sources of the fields it left unchanged), `readback` (which of amount, currency, company and counterparty the author confirmed), `language` with `language_source` (`detected`: the detector's proposal, untouched; `author`: the author chose it; both null when no offered content locale fits, and then the submission cannot be confirmed), `llm_call_id` (no foreign key until 1.6), `created_by` (the author of an `author` draft, set by the database) |
| `tema.clarifying_questions` | Clarification | Slice 1.3. `ordinal` (set by the database), `field`, `question_key` (a catalog key `intake.clarify.<field>`, never model text), `chosen_by` (`rules`, `ai`), `asked_at`, and the answer, once: `answer_segment_id` (a `clarification` segment of the same submission naming this question, `TS008`) with `answered_at` (`TS011` for a second answer or any other change). One question per field. The insert trigger takes the submission's row lock and refuses a question past `intake.maxClarifyingQuestions` of the settings in force for the submission company (`TS010`); a missing key, a stored v1 row without it, or no settings mean zero questions |
| `tema.topic_counters` | — | Slice 1.3. One topic-number counter per calendar year (`year`, `last_value`); written only by `tema.next_topic_number` inside the registering transaction. No role but the owner has a grant |
| `tema.topics` | Topic | Slice 1.3. The current state of a registered proposal: `public_id` (`T-YYYY-NNNNNN`, CHECK `^T-[0-9]{4}-[0-9]{6,}$`, unique), `submission_id` (unique), `author_id`, `author_company_id`, `company_id` (until routed: the proposed company or the holding, the queue's "unassigned" group), `business_line_id`, `department_id`, `curator_id`, `stage_id`, `state` (`active`, `returned`, `rejected`), `confidentiality`, `assessment_mode` (`pending`, `ai`, `not_ai_assessed`, never pending again, `TT007`) with `assessment_reason` (exactly for `not_ai_assessed`), `original_language`, `language_source`, `card_version_id` (deferred foreign key to a card version of this topic), `revision`, `routed_at`, `deadline_at`, `created_at`, `updated_at`. Registration sets everything but the language and the card version (`topics_register`); every later change is the next revision (`TT006`) and needs its stage transition at commit (`TT008`). Never deleted. Since slice 1.4: `open_escalation_id` (foreign key to an escalation of this topic, `topics_open_escalation_of_topic`), kept in step with the last transition (`TT026` at commit); routing, decisions and resubmission change the row only through the topic functions; a resubmission points `card_version_id` at the new version |
| `tema.topic_card_versions` | Topic (card) | Slice 1.3. Insert-only confirmed card versions: `version` (set by the database), `card_draft_id` (a draft of the topic's submission, `TT016`), `fields` (structured fields only: amount, currency, proposed company, date, level; CHECK refuses the free-text fields, which live in `tema.content_texts`), `created_by` (the topic's author, `TT015`). Since slice 1.4 a later version is written on resubmission: while the topic is returned, from a newer author draft in the topic's language, one per transaction (`TT016`, `TT018`, `TT021`), and at commit it must be the topic's card version with its resubmission transition (`TT024`) |
| `tema.stage_transitions` | StageTransition | Slice 1.3. Insert-only, one row per topic revision: `action` (`register`, `assess`, `reassess`, `route`, `reroute`, `take`, `rework`, `reject`, `escalate`, `resubmit`, `resubmit_reroute`), `from_stage_id`, `from_state` and `escalation_open` (derived from the previous transition, `TT009`), `to_stage_id` and `to_state` (derived from `tema.topic_transition_allowed`, `TT010`), `actor_id`, `actor_role` (the system has no person; an author transition is the author's own and a staff one needs the role for the topic's company, `TT011`), `decision_id` (since slice 1.4 a foreign key to `tema.decisions`, set exactly for `take`, `rework`, `reject` and `escalate`, CHECK `stage_transitions_decision_only_for_decisions`). Since slice 1.4 a decision transition names its decision, a route or reroute has the routing event of its revision, a resubmission has the new card version, and the resubmission's action follows the company change (`TT028`). The revision is the topic's current one (`TT012`), and the topic row shows the result (`TT013`); `assess` ends the pending assessment (`TT014`) |
| `tema.content_texts` | Translation (and the free text of cards and replies) | Slice 1.3. Insert-only: `owner_type` (`card`, `dsr_response`, and since slice 1.4 `decision` with field `comment` and `conflict_note` with field `body`; `segment` never an original, `TX001`), `owner_id`, `field`, `locale`, `text`, `source_sha256` (of the original; for an original, of its own text, computed by the database), `engine` (`original`; `human`, and `machine` and `sample` from slice 1.6, `TX002`), `engine_detail`, `is_original`, `is_canonical`, `llm_call_id`, `created_by`. One original per owner and field. A card text is written by the topic's author in the topic's original language (`TX004`, `TX005`); a reply by the protocol office in the request's scope while the request is open, never by the requester (`TX004`, `TX006`). Since slice 1.4 CHECK `content_texts_originals_only` is dropped and an original is never canonical (`content_texts_canonical_not_original`). A canonical row is a person's English title or summary of a card whose original is not English: `engine` `human`, `is_canonical`, written by the protocol office that may route the topic or by the author (`TX004` for anyone else), with the original's `source_sha256` (`TX009`). A decision comment or a conflict note is its writer's original, written before its decision or declaration (`TX010`) and named by it at commit (`TX011`). Machine and sample rows wait for slice 1.6 |
| `tema.routing_proposals` | — (routing proposal) | Slice 1.4. Insert-only, written by the worker as the system: `topic_id`, `topic_revision` (the topic's current one), `proposed_company_id`, `proposed_business_line_id` and `proposed_department_id` (composite foreign keys: of the proposed company), `proposed_curator_id`, `settings_version_id`, `explanation` (matched rule IDs and other codes, never user text: `tema.is_routing_explanation`). The guard refuses another revision, an inactive company, line or department, and a curator who is not a routing candidate of the company and line at the topic's level (`tema.routing_curator_ok`; `TR008`). Since slice 1.4, part A2, the scoring job writes one per topic revision while the topic waits for routing (stage `scored`, active, not routed, no open escalation), after the assessment and in its transaction: the card's proposed company, the line whose name or keyword the card's title, summary or ask names, the curator when exactly one candidate (or one line default) is eligible; no department and no settings version yet; `explanation` holds `rule_ids` (`company.from_card`, `line.name` or `line.keyword`, `curator.single_candidate` or `curator.line_default`), `line_via`, `line_locale` and `candidates` (a count). A card without a proposed company gets no proposal |
| `tema.routing_events` | — (routing decision) | Slice 1.4. Insert-only, one per `route` or `reroute` transition (`UNIQUE (topic_id, topic_revision)`): `proposal_id` (a proposal of the same topic, or null), `company_id`, `business_line_id`, `department_id` (composite foreign keys), `curator_id`, `decided_by` (the actor), `followed_proposal` (computed by the guard: the event names the proposal's company, line, department and curator). Written only by `tema.route_topic`; the topic row must show the event (`TR009`) |
| `tema.conflict_declarations` | ConflictDeclaration | Slice 1.4. Insert-only, bound to the topic revision: `topic_id`, `topic_revision` (the current one, `TK008`), `user_id` (the actor, `TK001`), `has_conflict`, `relation` (`none`, `financial`, `family`, `employment`, `other`; a conflict is never `none`, CHECK `conflict_declarations_conflict_has_relation`), `note_text_id` (the declaration's own original note by the declarer, `TK009`). Only someone who may decide on the topic declares (`TK004`), and only while the state machine leaves them a decision in the topic's position (`tema.topic_decision_open`, `TK005`) |
| `tema.decisions` | Decision | Slice 1.4. Insert-only, one per topic revision: `declaration_id` (unique: the decider's own declaration of the same topic and revision, `TK002`), `decided_by` (the actor, `TK001`), `actor_role` (`curator`, `top_executive`), `kind` (`take`, `rework`, `reject`, `escalate`), `rejection_reason_id`, `comment_text_id` (unique), `assessment_seen` (what the form showed: score ID, band, flags and mode, `tema.is_assessment_seen`; the topic's assessment mode, `TK010`). CHECKs `decisions_reject_explained` (a rejection has a reason and a comment), `decisions_rework_explained` (a rework has a comment), `decisions_reason_for_reject_only`. `tema.decisions_guard`: no conflict declared now or ever by the decider on the topic, and the decider is not its author (`TK003`); the role allows the action (`TK004`) and the state machine the transition (`TK005`); the reason is active, visible to the author and holding-wide or of the topic's company or a parent (`TK006`); the comment is the decision's own original by the decider (`TK007`). Written only by `tema.decide_topic` |
| `tema.escalations` | — (the Escalated overlay) | Slice 1.4. Insert-only: `raised_by_decision_id` (unique: an `escalate` decision on the same topic), `to_role` (`top_executive`), `due_at` (never in the past, `TK011`; since slice 1.4, part A2, the domain sets it from the versioned setting `deadlines.escalationResponse` of the topic company's effective settings, "draft — to be approved", counted on the work calendar in force, and null while no calendar is stored). `tema.topics.open_escalation_id` names the open one |
| `tema.escalation_resolutions` | — | Slice 1.4. Insert-only: the escalation (`escalation_id`, unique) and the later top-executive `take`, `rework` or `reject` decision on the same topic that closed it (`decision_id`, unique; `TK011`) |
| `tema.meeting_marks` | — ("meeting held", §B.1 of the Stage 1 plan) | Slice 1.5. Insert-only: `topic_id`, `topic_revision` (the topic's current one, `TM002`), `held_on` (a local date between the topic's registration day and today in the holding's time zone, `TM004`), `marked_by` (the actor, `TM001`), `actor_role` (`curator`, `top_executive`; the actor holds `topic.mark_meeting` in it, `TM003`), `created_at` (the database's time). Index `(topic_id, created_at)`. No `company_id`: the mark belongs to its topic and its policy follows the topic's. The dashboard reads the newest mark as activity on the topic |

### Privileges

Table grants are the first gate, row-level security the second. What `tema_app` may change is narrowed
to columns:

| Table | `tema_app` may | Not granted, so permanent or set by the database |
|---|---|---|
| `tema.companies` | insert; update `name_i18n`, `active`, `revision` | `code`, `parent_id`; no delete |
| `tema.business_lines`, `tema.departments` | insert; update name, `active`, `revision`, `default_curator_id` / `head_user_id`, and for business lines `keywords_i18n` (slice 1.4) | `code`, `company_id`; no delete |
| `tema.stages` | insert; update name, `sort_order`, `is_terminal`, `active`, `revision` | `code`; no delete |
| `tema.slas` | insert; update `duration_value`, `duration_unit`, `escalate_to_role`, `active`, `revision` | `stage_id`, `company_id`; no delete |
| `tema.rejection_reasons` | insert; update name, `sort_order`, `visible_to_author`, `active`, `revision` | `code`, `company_id`; no delete |
| `tema.dictionary_revisions`, `tema.config_versions`, `tema.config_approvals` | insert, without time columns | everything else (insert-only) |
| `tema.consents` | insert `user_id`, `purpose`, `granted`, `text_version`, `locale`, `channel`; update `withdrawn_at` (slice 1.2; the trigger writes the time) | `given_at`; every other column after insert; no delete |
| `tema.consent_text_versions` | read | any write (rows come from migrations) |
| `tema.data_subject_requests` | read; insert `user_id`, `kind`, `consent_id`, `subject_topic_id` (slice 1.3); update `status`, `refusal_reason_id`, `response_text_id` (slice 1.3) | `company_id`, `received_at`, `due_at`, `answered_at`, `answered_by` (set by triggers); no delete |
| `tema.memberships` | insert; update `valid_to` | every other column |
| `tema.users` | update `display_name`, `locale`, `time_zone`, `kind`, `level`, `status`, `sponsor_id` (narrowed further by `tema.users_guard`) | insert, delete |
| `tema.access_codes` | insert; read every column except `code_hash`; update `revoked_at`, `revoked_by` | counters and lock (changed only by the redemption functions) |
| `audit.read_events` | insert `company_id`, `actor_id`, `actor_role`, `subject_type`, `subject_id`, `scope`, `request_id` | `id`, `at` |
| `audit.entries`, `audit.read_batches`, `audit.anchors`, `audit.chain_heads` | read (not `chain_heads`) | any write; only the `SECURITY DEFINER` functions below write them |
| `tema.job_outbox` | insert `queue`, `singleton_key`, `payload`, `start_after` | read, update, delete (since `20261213160000`; `tema_queue` reads and sets `dispatched_at`) |
| `tema.submissions` | read; insert `author_id`, `company_id`, `proposed_company_id`, `confidentiality`, `input_locale`, `ai_route`, `consent_personal_data_id`; update `state`, `proposed_company_id` | `manual_only`, `created_at`, `confirmed_at` (set by triggers); no delete |
| `tema.content_segments` | read; insert `submission_id`, `source_kind`, `source_id`, `ordinal`, `locator`, `text`, `language`, `flags` | `text_sha256`, `confidence`, `hidden`, `created_at`; no update or delete |
| `tema.card_drafts` | read; insert `submission_id`, `revision`, `origin`, `fields`, `field_sources`, `readback`, `language`, `language_source` | `llm_call_id`, `created_by`, `created_at`; no update or delete |
| `tema.clarifying_questions` | read; insert `submission_id`, `field`, `question_key`, `chosen_by`; update `answer_segment_id` | `ordinal`, `asked_at`, `answered_at` (set by triggers); no delete |
| `tema.topics` | read; insert `submission_id`, `original_language`, `language_source`, `card_version_id` | every other column (set at registration; changed by the worker or, from slice 1.4, by the routing and decision functions); no update or delete |
| `tema.topic_card_versions` | read; insert `id`, `topic_id`, `card_draft_id`, `fields` | `version`, `created_by`, `created_at`; no update or delete |
| `tema.stage_transitions` | read; insert `topic_id`, `revision`, `action`, `actor_id`, `actor_role` | the from- and to-position, `escalation_open`, `decision_id`, `created_at` (derived by the guard); no update or delete |
| `tema.content_texts` | read; insert `owner_type`, `owner_id`, `field`, `locale`, `text`, `engine`, `is_original`, and since slice 1.4 `is_canonical` | `source_sha256`, `created_by`, `created_at` (set by the guard), `engine_detail`, `llm_call_id`; no update or delete |
| `tema.topic_counters` | nothing | written only by `tema.next_topic_number` |
| `tema.routing_proposals` | read (slice 1.4) | any write (the worker inserts them) |
| `tema.routing_events` | read (slice 1.4) | any write (only `tema.route_topic`) |
| `tema.conflict_declarations` | read; insert `id`, `topic_id`, `topic_revision`, `user_id`, `has_conflict`, `relation`, `note_text_id` (slice 1.4) | `created_at` (set by the guard); no update or delete |
| `tema.decisions`, `tema.escalations`, `tema.escalation_resolutions` | read (slice 1.4) | any write (only `tema.decide_topic`) |
| `tema.meeting_marks` | read every column but `marked_by`; insert `id`, `topic_id`, `topic_revision`, `held_on`, `marked_by`, `actor_role` (slice 1.5) | `marked_by` (screens show the role, never the person); `created_at` (set by the guard); no update or delete |

`tema_auth` may read and write `tema.users` and the `tema.auth_*` tables only, under `tema.users_guard`.
`tema_auditor` has `SELECT` only, and none on the eight tables of slice 1.3, the six of slice 1.4 or `tema.meeting_marks`
(slice 1.5): the verifier
needs the log, not the proposals, and a person in the auditor role reads topics through the application
(`tema.topic_visible_to_actor`, since slice 1.4). `TRUNCATE` is
granted to nobody.

`tema_worker` has `SELECT` on `tema.companies`, `tema.consent_text_versions` and `tema.stages`, `SELECT (id, company_id, code, name_i18n,
active, revision, created_at, updated_at)` on `tema.business_lines` and `tema.departments`,
`INSERT (queue, singleton_key, payload, start_after)` on `tema.job_outbox`, `USAGE` on schemas `tema` and
`audit` (not `pgboss`), and `EXECUTE` on `audit.append`, `tema.effective_settings`, `tema.holding_id`,
`tema.setting`, `tema.setting_keys`, `tema.ai_switches`, `tema.ai_task_codes`, `tema.foreign_path_gate_open`,
`tema.job_payload_valid`, `tema.job_singleton_key_valid`, since slice 1.2 `tema.current_consent_text_version`
and `tema.live_consents`, and since slice 1.3 `tema.is_locator`, `tema.is_card_fields` and `tema.is_field_sources`
(the CHECK constraints of its inserts call them) (§E.1 of the Stage 1 plan). It has no grant on `tema.consents` or
`tema.data_subject_requests`.

Since slice 1.3 `tema_worker` also has `SELECT` on `tema.submissions`, `tema.content_segments`, `tema.card_drafts`,
`tema.clarifying_questions`, `tema.topics`, `tema.topic_card_versions`, `tema.stage_transitions` and
`tema.content_texts`; `INSERT` on `tema.content_segments` (with `confidence` and `hidden`), `tema.card_drafts`
(with `llm_call_id`), `tema.clarifying_questions`, `tema.stage_transitions` (`topic_id`, `revision`, `action`,
`actor_role`) and `tema.content_texts` (machine and sample columns); `UPDATE (state)` on `tema.submissions`; and
`UPDATE (assessment_mode, assessment_reason, stage_id, revision, updated_at)` on `tema.topics`. It cannot call
`tema.next_topic_number`, `tema.format_topic_id`, `tema.topic_year`, `tema.topic_transition_allowed` or
`tema.intake_choices`, register a topic, write a card version or a submission, change a topic's company or a
submission's proposed company, or read the refusal and reply columns of the rights register.

Since slice 1.4 `tema_worker` also has `SELECT` and `INSERT` (every column but `created_at`) on
`tema.routing_proposals`, `SELECT (keywords_i18n)` on `tema.business_lines`, and `EXECUTE` on
`tema.is_routing_code_value`, `tema.is_routing_explanation` and `tema.routing_candidates`. It has no grant on
`tema.routing_events`, `tema.conflict_declarations`, `tema.decisions`, `tema.escalations` or
`tema.escalation_resolutions`, cannot call the topic functions or `tema.conflict_parties`, and cannot change
`tema.topics.open_escalation_id`, the company, line, department, curator or `routed_at` of a topic.

Since slice 1.5 `tema_worker` has no grant on `tema.meeting_marks` and cannot call the dashboard functions
(§E.1 of the Stage 1 plan: the slice adds no worker policy).

`tema_queue` has `USAGE` and `CREATE` on schema `pgboss`, `USAGE` on schema `tema`, `SELECT` and
`UPDATE (dispatched_at)` on `tema.job_outbox`, and `EXECUTE` on `tema.job_payload_valid` and
`tema.job_singleton_key_valid` (an update re-checks the row's CHECK constraints). No other login role may use
schema `pgboss` or read the outbox. `tests/worker-policies.test.ts` lists every grant of both roles and checks
the refusals.

### Row-level security policies

Two scope helpers decide almost every policy. `tema.actor_company_ids()` is the set of companies where the
acting user (`tema.actor_id()`, from `SET LOCAL tema.actor_id`) holds any open membership, with their
descendants in the holding tree. `tema.actor_role_company_ids(roles)` is the same set limited to the
given roles, and for staff roles it counts only when the user has the second factor on. A user who is
blocked or anonymised has no scope.

| Table | `tema_app` reads | `tema_app` writes |
|---|---|---|
| `tema.companies`, `tema.business_lines`, `tema.departments` | membership scope | protocol office of the company (a new company: of its parent) |
| `tema.stages` | any signed-in actor | protocol office of the holding |
| `tema.slas`, `tema.rejection_reasons` | holding-wide rows and membership scope | protocol office of the company; holding-wide rows need the role at the holding |
| `tema.dictionary_revisions`, `tema.config_versions` | holding-wide rows and membership scope | protocol office, `changed_by` / `created_by` must be the actor |
| `tema.config_approvals` | approvals of versions the actor can see | top executive or protocol office of the version's company, never the version's author |
| `tema.roles` | everyone | nobody |
| `tema.users` | oneself; `tema.actor_visible_user_ids()` (since the review of slice 1.4): every member where the actor is protocol office or auditor, members with a staff role where the actor holds another staff role, never an author whose only membership there is the author role | oneself, or the protocol office for users in its scope |
| `tema.memberships` | one's own and those in the actor's role scope | protocol office of the company; never to oneself, never above one's own level; an update may only end a membership |
| `tema.consents` | one's own, and those of users in the scope of the actor's protocol-office or auditor role (since `20261214120000`; before, any staff scope) | one's own consents only: insert, and the one withdrawal |
| `tema.consent_text_versions` | everyone | nobody |
| `tema.data_subject_requests` | one's own; the protocol office and the auditor of the request's company (with its subtree) | insert one's own; the protocol office of the request's company closes it (`status`), never its own request (trigger) |
| `tema.access_codes` | protocol office and auditor of the company; a curator sees the codes they issued | protocol office or curator of the company issues, at most at their own level; revocation by the issuer or the protocol office |
| `tema.access_code_redemptions` | one's own; protocol office and auditor of the company; the code's issuer | nobody (written by `tema.consume_access_code`) |
| `audit.entries`, `audit.read_batches` | auditor, protocol office and top executive of the company; entries with `subject_type` `consent` or `data_subject_request` only the protocol office and the auditor (RESTRICTIVE `entries_app_read_rights`, since `20261214140000`) | nobody |
| `audit.read_events` | auditor of the company | the actor's own views, in a company of the named role |
| `audit.anchors` | any signed-in actor (hashes only) | nobody |
| `tema.auth_*` | `tema_auth` only | `tema_auth` only |
| `tema.job_outbox` | nobody (no grant since `20261213160000`) | any transaction inserts an undispatched row |
| `tema.submissions` | the author; the protocol office of the submission company (with its subtree) up to its level | the author inserts and updates their own (the triggers narrow both) |
| `tema.content_segments`, `tema.card_drafts`, `tema.clarifying_questions` | the submission's author; segments also whoever sees the submission's topic (`content_segments_app_topic_read`) | the author, for their own submission: typed and clarification segments, `rules` and `author` drafts, `rules` questions and their answers |
| `tema.topics` | `tema.topic_visible_to_actor` (since slice 1.4): the author; staff with an active membership (second factor on) in the topic's company or a parent, at or above the topic's level: the protocol office, the top executive and the auditor role always, unrouted topics included; a curator once routed, for the membership's line or as the assigned curator; a department member once routed, for the line and the membership's department | the author registers their own (`topics_register`); no update (the topic functions move it) |
| `tema.topic_card_versions` | whoever sees the topic | the topic's author |
| `tema.stage_transitions` | whoever sees the topic; the author only the author's and the system's rows of their own topic, never a decider's | the author's `register` row only |
| `tema.content_texts` | a card text: whoever sees its card version; a reply: whoever sees its request, but the requester only once it is sent (the closed request names it; since `20261214230000`); a decision comment or a conflict note (slice 1.4): whoever reads its decision or declaration, and its writer | an original, as `created_by`, of owner `card`, `dsr_response`, `decision` or `conflict_note`, or a human canonical card text (slice 1.4); the guard narrows the writer |
| `tema.routing_proposals`, `tema.routing_events` | slice 1.4: staff who see the topic, never its author (a proposal names a curator) | nobody (the worker inserts proposals; `tema.route_topic` writes events) |
| `tema.conflict_declarations`, `tema.decisions`, `tema.escalations` | slice 1.4: staff who see the topic, never its author; the author reads the decisions through `tema.author_topic_decisions` | a declaration in the actor's own name (the guard narrows it further); decisions and escalations nobody (`tema.decide_topic`) |
| `tema.escalation_resolutions` | slice 1.4: whoever reads the escalation | nobody (`tema.decide_topic`) |
| `tema.meeting_marks` | slice 1.5: whoever sees the topic, never its author (the marker's role is staff information) | a mark in the actor's own name (`marked_by`); the guard checks the right, the revision and the date |
| `tema.topic_counters` | nobody | nobody (only `tema.next_topic_number`) |

`tema_worker` has its own policies: it reads every row of `tema.companies`, `tema.business_lines`,
`tema.departments`, `tema.stages` and `tema.consent_text_versions` (reference data, no personal data), and inserts undispatched rows
into `tema.job_outbox`. Since slice 1.3 (§E.1): it reads every row of the seven pipeline tables, and of
`tema.content_texts` every row except replies to rights requests; it updates submissions and topics; it inserts
segments, `rules` and `ai` drafts with no person, questions, `system` transitions of `assess` and `reassess` only,
and machine and sample texts with no person (which the originals-only CHECK refuses in this slice). Since slice 1.4
it reads and inserts `tema.routing_proposals` (`routing_proposals_worker_read`, `routing_proposals_worker_insert`;
the guard checks every row) and reads no conflict note (`content_texts_worker_read`). It has no other
policy, so it sees nothing else even where a grant exists.
`tema_queue` has two: it reads every row of `tema.job_outbox` and updates an undispatched one.

Every table except `tema.users`, `tema.consents`, `tema.data_subject_requests`, the `tema.auth_*` tables,
`tema.job_outbox` and the tables of slices 1.3 and 1.4 also has a policy that lets `tema_auditor` read all rows. The auditor reads the rights
register through the application, in the auditor role's scope, and each read is logged (`dsr.register_viewed`,
`dsr.viewed`). Since slice 1.3 the author's topic page (`topic.viewed`, subject the topic, scope `own_card:own`),
the segment viewer (`topic.sources_viewed`, subject the submission, scope `segments:` plus the reach) and the
routing queue (`routing.queue_viewed`, subject the company, scope `list:subtree`) are logged the same way, before
the content is read. Since slice 1.4 two database functions write their own read event before they return
anything, in the caller's transaction: `tema.conflict_parties` (subject the topic, scope `conflict_parties:`
plus the reach) and `audit.topic_extract` (subject the topic, scope `log:` plus the reach, `own` for the
author). A failed event returns nothing, and the caller records no second event. The decision queue of slice
1.4 (`decision.queue_viewed`, subject the company of each decider membership, scope `list:subtree`) is logged
like the routing queue, before the rows are read. The dictionaries keep
membership-based read policies on purpose; the application narrows them by the `dictionary.read`
permission.

### Functions

All are owned by `tema_owner` with a fixed `search_path`. `SECURITY DEFINER` functions check their own
arguments and the acting user before they read or write past the policies.

| Function | Kind | Callable by | Does |
|---|---|---|---|
| `tema.actor_id()` | invoker | all | The acting user of the transaction, or null |
| `tema.actor_company_ids()`, `tema.actor_has_role(role)`, `tema.actor_max_level(company)`, `tema.holding_id()`, `tema.user_visible(user)` | definer | app, auth, auditor | Scope helpers for policies |
| `tema.actor_role_company_ids(roles)`, `tema.actor_role_max_level(company, roles)`, `tema.user_in_actor_role_scope(user, roles)`, `tema.actor_visible_user_ids()` | definer | app | Role-limited scope helpers; staff roles need the second factor. `tema.actor_visible_user_ids()` replaces `tema.actor_staff_scope_user_ids()` (dropped in the review of slice 1.4) in `users_app_read` |
| `tema.user_role_company_ids(user, roles, require_2fa)` | definer | owner | Shared body of the role-scope helpers |
| `tema.user_holds_staff_role(user)` | definer | auth | Lets the authentication layer refuse to drop the second factor of staff |
| `tema.is_i18n_name(json)` | invoker | all | Label shape check: an object with an English value |
| `tema.canonical_json(json)` | invoker | owner | RFC 8785 canonical JSON, identical to the application's (`tests/access-canonical.test.ts`) |
| `tema.effective_settings(company)` | definer | app, auditor, worker | Newest approved settings version for the company or its nearest ancestor, else the holding's; with none approved, the first holding draft marked `approved = false` |
| `tema.setting_keys()` | invoker | app, worker, auditor | The settings keys SQL may read, with kind (`switch`, `limit`, `period`, `required`), value type and safe default; `src/modules/config/settings-keys.ts` is the same list |
| `tema.setting(content, key)` | invoker | app, worker, auditor | One key of a settings document; a missing key reads as its safe default (a v1 document is never rewritten); an unknown key or a wrongly typed value raises |
| `tema.ai_task_codes()` | invoker | app, worker, auditor | The eight model tasks with a switch |
| `tema.ai_switches()` | definer | app, worker, auditor | The AI switches from the newest approved holding-wide settings version only, each combined with `ai.enabled`; the foreign path also needs `tema.foreign_path_gate_open()`; everything off when there is none |
| `tema.job_payload_valid(queue, payload)` | invoker | app, worker, queue | The payload CHECK of `tema.job_outbox`: the exact keys of the queue, lower-case UUIDs, hex SHA-256, revisions of at most nine digits, a trigger code from a fixed list |
| `tema.job_singleton_key_valid(queue, payload, key)` | invoker | app, worker, queue | The singleton-key CHECK of `tema.job_outbox`: the key §E.2 derives from the payload, with a version or sweep slot of a fixed pattern where the payload does not hold it; `src/platform/jobs.ts` `singletonKeyValid` is the same rule |
| `tema.foreign_path_gate_open()` | invoker | app, worker, auditor | Whether an accepted evaluation report allows the foreign path; false until slice 1.7 |
| `tema.current_consent_text_version()` | invoker | app, worker, auditor | The consent wording in force: the row of `tema.consent_text_versions` with the highest ordinal (slice 1.2) |
| `tema.live_consents(user)` | definer | app, worker | The person's consent state at the current text version, read at every model call: `personal_data`, `ai_processing` (`granted`, `refused`, `none`, `withdrawn`), `cross_border_transfer`, `text_version`, `accepted_version` (the version of the latest personal-data consent of any version). The latest row per purpose wins (`given_at`, then `id`); a row at an older version does not count; an AI or cross-border row counts only when given at or after the personal-data consent in force, so a personal-data consent recorded alone reads AI as `none`. The application must have an actor who is the person or holds the protocol-office or auditor role in the person's scope; without an actor only `tema_worker` may call it. Raises 42501 otherwise |
| `tema.consent_is_current(consent, user)` | definer | app | True only when the actor is the person and the consent is the person's latest personal-data row at the current version, given and not withdrawn (the row `tema.live_consents` reads); false without an actor; for the submissions guard of slice 1.3 |
| `tema.author_consent_live(user)` | definer | none | Review of slice 1.3. True when the person's latest personal-data consent at the current wording is given and not withdrawn; takes the person's consent lock first, needs no actor. Called only by the intake and registration triggers |
| `tema.own_refusal_reason_names(ids)` | definer | app | Review of slice 1.3. The names of the refusal reasons that the actor's own refused rights requests name, among `ids`, whatever company owns them; nothing without an actor |
| `tema.lock_consents(user)` | invoker | app | A transaction-scoped advisory lock per person; `grantConsent` and `withdrawConsent` take it first, and `consents_guard` on every insert (since `20261214120000`) |
| `tema.self_chain_company(user)` | definer | app | The chain of a person's own actions (§B.1): the earliest open author membership, else the earliest open membership, else the holding. The application may ask only for its own actor |
| `tema.consume_rate_limit(key, window, max)` | invoker | auth | Fixed-window counter in `tema.auth_rate_limits`, one statement per check |
| `tema.access_code_status(code)`, `tema.access_code_hint_locked(hint)`, `tema.assert_redemption_args(...)` | definer / invoker | owner | Helpers of the two functions below |
| `tema.check_access_code(...)` | definer | app | Checks a code by its HMAC and hint and returns its status; counts a failure, locks after the threshold, logs `access_code.attempt_failed` |
| `tema.consume_access_code(...)` | definer | app | Redeems a code in one transaction under a row lock: use count, redemption row, author membership granted by the issuer (the sponsor), consents, log entries; raises `TA001`–`TA007` |
| `tema.access_audit(...)` | definer | owner | Writes access events to the log from triggers and the functions above, through `audit.append_entry` without the writer rules (its callers decide what is written, not the session) |
| `tema.account_event_actor(user)` | invoker | owner | Who to name in an account-security entry |
| `audit.append(body)` | definer | app, auth, worker | The login roles' way into `audit.entries`: `audit.append_entry` with the writer rules |
| `audit.append_entry(body, writer_rules)` | definer | owner | The one writer: key allowlist and types; the body must be exactly its canonical text (`tema.canonical_json`; DL-F06); with the writer rules, what the session's login role may append (checked with `session_user`, since inside the function `current_user` is its owner): `tema_worker` only registered actions with no actor and the role `system`, UUID-or-null subject and request IDs, at most 4096 bytes, short codes and small integers in `before` and `after`; `tema_auth` only its sign-in actions about a user, as that user, on the holding's chain; `tema_app` without an actor only its registered audit-job actions on the holding's chain; `tema_owner` unrestricted; any other role refused. Then: actor must be the transaction's actor (or none, role `system`), company in the actor's role scope or the holding, chain lock, `at` after the lock, hash over the body |
| `audit.worker_value_ok(value, depth)` | invoker | owner | What a worker entry may carry in `before` and `after` |
| `audit.current_heads()` | definer | app, auditor | Latest `seq` and `hash` per company |
| `audit.unsealed_read_companies()`, `audit.read_events_to_seal(company, limit)`, `audit.seal_read_batch(...)` | definer | app | Seal read events into Merkle batches; refuse an actor-bound transaction; batches never overlap or skip an event |
| `audit.checkpoint_inputs()`, `audit.record_anchor(body, root, short_code, witnesses)` | definer | app | One checkpoint at a time; the database re-checks hash, short code, link to the previous anchor, heads and batches |
| `audit.short_code(root)` | invoker | owner | First 80 bits of a root hash in Crockford base32 |
| `tema.is_locator(json)`, `tema.is_card_fields(json)`, `tema.is_field_sources(json)` | invoker | app, worker | Slice 1.3. The CHECKs of segments and drafts: a locator of the kinds of `src/platform/locator.ts`; card fields by the rules of `cardFieldsSchema` (`src/modules/pipeline/card-fields.ts`); field → array of segment IDs |
| `tema.next_topic_number(year)` | definer | owner | Slice 1.3. The next number of the year in `tema.topic_counters` (insert or increment under the row lock); a rolled-back registration takes its number with it, so committed numbers have no gap |
| `tema.format_topic_id(year, number)` | invoker | owner | Slice 1.3. `T-YYYY-NNNNNN`, six digits zero-padded, more without a format change; the same string as `formatTopicId` (`src/modules/pipeline/topic-id.ts`); 22023 for a year outside 1000–9999 or a number below 1 |
| `tema.topic_year(time)` | definer | owner | Slice 1.3. The calendar year of a moment in `timeZone` of the holding-wide settings in force (tz database names, no fixed offset); `TT001` when they have none |
| `tema.topic_transition_allowed(action, stage, state, escalated, role)` | invoker | owner | Slice 1.3. The state machine of §B.2 of the Stage 1 plan: the stage code a transition leads to, or null; the same table as `src/modules/pipeline/state-machine.ts` (`tests/pipeline-state-parity.test.ts`) |
| `tema.topic_transition_to_state(action)`, `tema.topic_transition_escalated_after(action, escalated)` | invoker | owner | Slice 1.3. The state after a transition, and whether an escalation is open after it |
| `tema.intake_choices()` | definer | app | Slice 1.3. Active companies (ID, parent, `name_i18n`) and, for each of the actor's author companies, the levels the actor may submit at; raises 42501 without an actor. No table grant needed |
| `tema.is_i18n_keywords(json)` | invoker | app | Slice 1.4. The CHECK of `business_lines.keywords_i18n`: locale codes to arrays of at most 200 one-line keywords of 1 to 100 characters |
| `tema.is_routing_code_value(json)`, `tema.is_routing_explanation(json)` | invoker | worker | Slice 1.4. The CHECK of `routing_proposals.explanation`: an object with `rule_ids` (rule codes) and other keys whose values are codes (`[a-z0-9][a-z0-9_.:-]{0,63}`), integers of at most nine digits, booleans, null, or arrays of those; no sentence fits |
| `tema.is_assessment_seen(json)` | invoker | owner | Slice 1.4. The CHECK of `decisions.assessment_seen`: exactly `score_id` (UUID or null), `band` (code or null), `flags` (codes), `mode` (`ai`, `not_ai_assessed`) |
| `tema.routing_curator_ok(user, company, line, level)` | definer | owner | Slice 1.4. Whether the user is an active curator with the second factor, in the company or a parent, for every line or this one, at or above the level |
| `tema.routing_candidates(company, line)` | definer | app, worker | Slice 1.4. The curator memberships a topic of the company and line may be routed to: membership and user IDs, level, whether the person is the line's default curator; nothing else about people. The application only for a company where the actor is the protocol office (`TR010`) |
| `tema.actor_topic_grants(topic, action)` | definer | owner | Slice 1.4. The SQL twin of the topic relations of `src/modules/access/policy.ts` (§C.2 of the Stage 1 plan): the actor's staff roles, with their membership company, that allow `topic.read`, `attachment.read`, `topic.read_author_identity`, `topic.read_log`, `topic.route`, `topic.write_canonical`, `topic.decide`, `topic.declare_conflict`, `topic.read_parties_for_conflict` or `topic.escalate` on the topic. `tests/access-rls-parity.test.ts` compares both encodings |
| `tema.topic_visible_to_actor(topic)` | definer | app | Slice 1.4. The author, or any grant of `topic.read`; the predicate of `topics_app_read` and so of every child policy that reads `tema.topics` |
| `tema.topic_rights(topic_id)` | definer | app | Slice 1.4. The topic actions the actor holds on a visible topic, per role, with the reach (`company`, `subtree`, `own`); the author's are `topic.read`, `attachment.read`, `topic.write_canonical` and, while returned, `topic.resubmit` |
| `tema.topic_decision_open(topic, role)` | definer | owner | Slice 1.4. Whether the state machine leaves the role a `take`, `rework`, `reject` or `escalate` in the topic's position; the conflict step and its parties exist only then |
| `tema.route_topic(topic, revision, company, line, department, curator, proposal)` | definer | app | Slice 1.4. Route (`scored`, unrouted) or reroute (`with_curator`, not escalated) as the protocol office, at the topic's level and in its scope (`TR001`, `TR002`); demands the revision the caller saw (`TT025`); refuses a topic not in position (`TR003`), a line or department not of the target company (`TR004`), a curator who is not a candidate (`TR005`), a foreign proposal (`TR006`), and, while `languages.requireHumanCanonicalSummary` is on and the card is not English, a card without its human English title and summary (`TR007`). Writes the next revision, its routing event and transition; returns the event, the action, the new revision, `followed_proposal`, the stages and the previous company, line, department and curator |
| `tema.decide_topic(topic, revision, decision, declaration, kind, role, reason, comment, assessment_seen, escalation_due)` | definer | app | Slice 1.4. Take, rework, reject or escalate as a curator, or as the top executive on an escalated topic. The caller creates the decision ID and writes the comment and the declaration first; `tema.decisions_guard` decides (`TK001`–`TK011`). Writes the decision, the escalation or its resolution, the next revision and its transition; returns the decision, escalation and resolved-escalation IDs, the revision and the from- and to-positions |
| `tema.resubmit_topic(topic, revision, card_version)` | definer | app | Slice 1.4. The author resubmits a returned topic (`TT027`, `TT025`, `TT019`) from the submission's latest draft: the next card version and revision; a changed proposed company sends it back to the routing queue (`resubmit_reroute`: stage `scored`, the proposed company or the holding, no line, department, curator or `routed_at`; `TT004` for an inactive company). Returns the version, the action, whether rerouting is required, the revision, the company and the positions |
| `tema.author_topic_decisions(topic_id)` | definer | app | Slice 1.4. For the topic's author only (`TL003`): each decision's ID, revision, kind, decider role code (never the person), time, reason ID and `name_i18n` (whatever the reason's state since), and the comment texts; since the review of slice 1.4 none for an `escalate` decision |
| `tema.topic_author_locale(topic_id)` | definer | app | Review of slice 1.4. For whoever sees the topic (`TL002`): the author's interface locale code (`tema.users.locale`), nothing else; the curator's preview of the author's result renders in it |
| `tema.topic_author_ref(topic_id)` | definer | app | Slice 1.4. For whoever sees the topic (`TL002`): the author's kind (`external`, `employee`) and author company ID, never who |
| `tema.conflict_parties(topic_id, request_id)` | definer | app | Slice 1.4. For a decider while a decision is open to them (`TL001`): the author and the sponsor who issued the author's access code (else `users.sponsor_id`), with display names and companies; writes its read event first (subject the topic, scope `conflict_parties:company` or `:subtree`) |
| `audit.topic_extract(topic_id, request_id)` | definer | app | Slice 1.4. For whoever sees the topic (`TL002`): the entries whose `after` names the topic or its submission, across every chain, with per-chain verification status (`verified`, `failed`, `not_verified`) from the last verifier run that covered the chain; `actor_id` only for a holder of `topic.read_log`, else null with the `curator_id` keys of `before` and `after` nulled (since the review of slice 1.4, the author's own entries keep `actor_id` only for a caller who also holds `topic.read_author_identity`, and the author's extract has no `conflict.declared`); consent and rights entries only where the actor is the protocol office or the auditor; writes its read event first (scope `log:company`, `:subtree` or `:own`) |
| `tema.actor_topic_grants(topic, action)`, `tema.topic_rights(topic_id)` (replaced) | definer | owner, app | Slice 1.5: as before, plus `topic.mark_meeting`: a curator with the curator's read rule on the topic (routed, the line they cover or the assigned curator), or the top executive on any topic they read (their level); `src/modules/access/policy.ts` has the same relation (`tests/access-rls-parity.test.ts`) |
| `tema.meeting_marks_guard()` | definer | owner | Slice 1.5. The guard of `tema.meeting_marks` (`TM001`–`TM004`, a missing topic 23503); sets `created_at` |
| `tema.dashboard_scope(company, roles)` | definer | owner | Slice 1.5, internal. The company and its descendants, each with the highest level the actor holds there through the roles (`tema.actor_role_max_level`); `TL004` without an actor or for a company outside `tema.actor_role_company_ids(roles)` |
| `tema.dashboard_funnel(company)` | definer | app | Slice 1.5. Per stage (every active stage and any stage that holds or held a topic of the scope), for the company's subtree up to the actor's level as the top executive or the protocol office: the topics in the stage now by state (active, of which escalated; returned; rejected), the topics that ever entered it, the stays that ended and their median length in seconds. Counts, IDs and codes; `TL004` |
| `tema.dashboard_queue()` | definer | app | Slice 1.5. "Waiting for you": the open escalations on which the actor may decide now as the top executive, never on a topic they authored, most urgent first: topic, company, stage code, escalation, raised and due times; `TL004` without an actor |
| `tema.dashboard_overdue(company)` | definer | app | Slice 1.5. Every open topic (active or returned, a stage that is not terminal) of the company's subtree up to the actor's level: stage, state, confidentiality, assessment mode, open escalation (raised, due), when the current clock started, the last activity (newest transition or meeting mark) and the stage's SLA entry in force (the nearest company's, else the holding's). The application applies the work calendar and the `deadlines.*` settings; `TL004` |

### Triggers

| Trigger | On | Enforces |
|---|---|---|
| `*_insert_only`, `*_no_truncate` (`ENABLE ALWAYS`) | `audit.entries`, `audit.read_events`, `audit.read_batches`, `audit.anchors`, `tema.dictionary_revisions`, `tema.config_versions`, `tema.config_approvals`, `tema.access_code_redemptions` | No update, delete or truncate, even in replica mode |
| `chain_heads_forward_only`, `chain_heads_no_truncate` (`ENABLE ALWAYS`) | `audit.chain_heads` | A head starts at genesis and moves one entry forward to an entry that exists |
| `*_no_delete`, `*_touch`, `*_revision_step` | the six dictionaries | No delete (deactivate instead); `updated_at`; revision 1 on insert and exactly +1 on every update |
| `dictionary_revisions_match_row` (`ENABLE ALWAYS`) | `tema.dictionary_revisions` | A history row equals the live row at that revision; sets `changed_at` |
| `memberships_only_end` | `tema.memberships` | No delete; only `valid_to` may change |
| `users_guard` | `tema.users` | The authentication role creates powerless accounts and cannot change kind, status, level, sponsor or locale, nor turn off a staff member's second factor; the application cannot set a sponsor; nobody raises their own kind, status or level |
| `users_audit_two_factor`, `auth_accounts_audit_password`, `auth_passkeys_audit`, `auth_passkeys_audit_rename`, `auth_two_factors_audit_backup_codes`, `auth_sessions_audit_end` | users and `tema.auth_*` | Account-security events written to the log in the same transaction as the change |
| `access_codes_guard` | `tema.access_codes` | Terms are immutable, revocation is final, the use count never decreases, no delete |
| `job_outbox_dispatch_only`, `job_outbox_no_delete`, `job_outbox_no_truncate` (`ENABLE ALWAYS`) | `tema.job_outbox` | Only `dispatched_at` changes, once, to the database's clock at the update (never before `created_at`); no delete or truncate |
| `writer_actions_no_change`, `writer_actions_no_truncate` (`ENABLE ALWAYS`) | `audit.writer_actions` | Insert-only: a registered action is never changed or withdrawn in place |
| `job_outbox_notify` | `tema.job_outbox` | `NOTIFY tema_job_outbox` with the queue name, delivered at commit; wakes the dispatcher |
| `consent_text_versions_order`, `consent_text_versions_insert_only`, `consent_text_versions_no_truncate` (`ENABLE ALWAYS`) | `tema.consent_text_versions` | A new version has the highest ordinal and the database's time; no update, delete or truncate |
| `consents_guard` | `tema.consents` | Takes the person's consent lock; insert only at the current text version (`TC001`); a personal-data row only granted (`TC006`); a cross-border row only while `tema.ai_switches()` reports the foreign path on (`TC002`) and only granted (`TC003`); `given_at` is `clock_timestamp()` at the insert, `withdrawn_at` starts null |
| `consents_withdraw_only`, `consents_no_truncate` (`ENABLE ALWAYS` for truncate) | `tema.consents` | No delete; an update only sets `withdrawn_at` once, on a granted row, to `greatest(now(), given_at)` (`TC004`), and only by the person (`TC005`) |
| `data_subject_requests_insert` | `tema.data_subject_requests` | Sets `company_id` (`tema.self_chain_company`), `received_at` and `due_at` (approved settings only); a withdrawal request needs a consent of the same person withdrawn in the same transaction (`TD001`) and enters answered by the system |
| `data_subject_requests_forward_only`, `data_subject_requests_no_truncate` (`ENABLE ALWAYS` for truncate) | `tema.data_subject_requests` | No delete; only `status`, once, from `open` to `answered` or `refused` (`TD002`), with the refusal reason and the reply (slice 1.3); never by the requester or without an actor (`TD003`); the reason is active, visible to the author and of the request's companies (`TD004`), the reply is the request's own original body text (`TD005`); sets `answered_at` and `answered_by`. `SECURITY DEFINER` since slice 1.3, so it can check a reason and a reply the closing actor's policies hide |
| `config_versions_holding_only` (`ENABLE ALWAYS`) | `tema.config_versions` | Every switch of a settings version has the right type; a company-level version cannot switch on `ai.enabled`, `ai.foreignPath.enabled`, `ai.evals.liveEnabled` or `languages.machineTranslation.enabled` |
| `stages_system_guard` (`ENABLE ALWAYS`) | `tema.stages` | Slice 1.3: a system stage is never deleted or deactivated and keeps its code and terminal flag (`TT020`) |
| `submissions_consent_guard`, `submissions_insert` | `tema.submissions` | Slice 1.3, in this order (BEFORE triggers fire by name): the consent named is the author's current personal-data consent (`TS003`); the actor is the author (`TS001`), the company is one of their active author memberships (`TS002`), the proposed company is active (`TS006`), the level is allowed (`TS004`); sets `manual_only`, `state`, the times |
| `submissions_forward_only`, `submissions_no_truncate` (`ENABLE ALWAYS` for truncate) | `tema.submissions` | Slice 1.3: no delete; a closed submission does not change; only `state` (forward) and `proposed_company_id` change (`TS005`); only the author confirms (`TS001`); sets `confirmed_at`. Since the review: confirmed only from `awaiting_confirmation` (`TS005`), and every forward move needs the author's live consent (`TS003`); abandoning and failing need none |
| `submissions_confirmed_has_topic` (constraint trigger, deferred, `ENABLE ALWAYS`) | `tema.submissions` | Slice 1.3: at commit, a submission confirmed in the transaction has its topic (`TT017`) |
| `content_segments_insert`, `content_segments_insert_only`, `content_segments_no_truncate` (`ENABLE ALWAYS` for the last two) | `tema.content_segments` | Slice 1.3: an open submission (`TS007`); transcript and document sources refused until their slices, an answer names a question of the same submission (`TS008`); sets `text_sha256` and the time; insert-only. Since the review: the author's live consent under the row lock (`TS003`); one answer segment per question, for an unanswered one (`TS011`) |
| `card_drafts_insert`, `card_drafts_insert_only`, `card_drafts_no_truncate` | `tema.card_drafts` | Slice 1.3: an open submission under its row lock (`TS007`); the next revision, no `ai` origin yet (`TS009`); an author draft by the author (`TS001`); field sources of the same submission (`TS008`); insert-only. Since the review: the author's live consent (`TS003`) |
| `clarifying_questions_limit`, `clarifying_questions_answer_once`, `clarifying_questions_no_truncate` | `tema.clarifying_questions` | Slice 1.3: under the submission's row lock, at most `intake.maxClarifyingQuestions` questions (`TS010`), numbered in order; the answer once, by a clarification segment naming the question, on an open submission (`TS011`, `TS008`, `TS007`); no delete |
| `topics_register` | `tema.topics` | Slice 1.3: the author's own confirmed submission (`TT002`, `TT003`); sets the ID, the author and companies (`TT004`), the level, stage `new` (`TT005`), state, assessment, revision and times. Since the review: the author's live consent (`TT019`), a submission with text (`TT022`), the language and its source of the latest draft (`TT021`) |
| `topics_no_ai_assessment` | `tema.topics` | Review of slice 1.3: assessment mode `ai` is refused until scoring exists (`TT023`); slice 1.7 drops it |
| `topics_update_guard`, `topics_no_truncate` (`ENABLE ALWAYS`) | `tema.topics` | Slice 1.3: no delete; identity, author, level and language fixed; the next revision only (`TT006`); the assessment never returns to pending (`TT007`) |
| `topics_revision_has_transition` (constraint trigger, deferred, `ENABLE ALWAYS`) | `tema.topics` | Slice 1.3: at commit, the topic's current revision has its transition and the row shows where it led (`TT008`) |
| `topic_card_versions_insert`, `topic_card_versions_insert_only`, `topic_card_versions_no_truncate` | `tema.topic_card_versions` | Slice 1.3: the topic's author (`TT015`); a draft of the topic's submission at the topic's level (`TT016`); sets the version; insert-only. Since the review: one version per topic until resubmission (`TT018`), from the latest draft revision with exactly its structured fields (`TT016`) |
| `stage_transitions_guard`, `stage_transitions_insert_only`, `stage_transitions_no_truncate` | `tema.stage_transitions` | Slice 1.3: the worker records `assess` and `reassess` only; derives the from-position from the previous transition (`TT009`) and the to-position from the machine (`TT010`); checks who acts (`TT011`), the revision (`TT012`), that the topic row shows it (`TT013`) and that `assess` ends the pending assessment (`TT014`); insert-only |
| `content_texts_guard`, `content_texts_insert_only`, `content_texts_no_truncate` | `tema.content_texts` | Slice 1.3: owner types, engines, fields, owners and writers (`TX001`–`TX006`); for an original sets `source_sha256`, `created_by` and the time; insert-only. Since the review: a card text only in the transaction that wrote its card version, equal to the draft's field (`TX007`) |
| `content_texts_reply_sent` (constraint trigger, deferred) | `tema.content_texts` | Review of slice 1.3: at commit, a reply's request is closed and names it (`TX008`), so a reply left behind cannot block the real one |
| `data_subject_requests_subject_topic` | `tema.data_subject_requests` | Slice 1.3: a request names a topic of its requester (`TD006`) |
| `routing_proposals_guard`, `routing_proposals_insert_only`, `routing_proposals_no_truncate` (`ENABLE ALWAYS`) | `tema.routing_proposals` | Slice 1.4: the topic's current revision; an active company, line and department that belong together; a curator who is a candidate at the topic's level (`TR008`); sets the time; insert-only |
| `routing_events_guard`, `routing_events_insert_only`, `routing_events_no_truncate` (`ENABLE ALWAYS`) | `tema.routing_events` | Slice 1.4: decided by the actor, and the topic row shows the event (`TR009`); computes `followed_proposal`; insert-only |
| `conflict_declarations_guard`, `conflict_declarations_insert_only`, `conflict_declarations_no_truncate` (`ENABLE ALWAYS`) | `tema.conflict_declarations` | Slice 1.4: in the actor's own name (`TK001`), at the current revision (`TK008`), by someone who may decide on the topic (`TK004`) while a decision is open to them (`TK005`), with the declaration's own note (`TK009`); insert-only |
| `decisions_guard`, `decisions_insert_only`, `decisions_no_truncate` (`ENABLE ALWAYS`) | `tema.decisions` | Slice 1.4: `TK001`–`TK008`, `TK010` (see the table above); insert-only |
| `escalations_guard`, `escalation_resolutions_guard` with their `*_insert_only` and `*_no_truncate` (`ENABLE ALWAYS`) | `tema.escalations`, `tema.escalation_resolutions` | Slice 1.4: raised by an `escalate` decision on the same topic, due in the future or not at all; resolved by a later top-executive `take`, `rework` or `reject` on the same topic (`TK011`); insert-only |
| `stage_transitions_guard` (replaced) | `tema.stage_transitions` | Slice 1.4: as before, plus a decision transition names its decision, a route or reroute has the routing event of its revision, a resubmission its new card version, and the resubmission's action follows the company change (`TT028`) |
| `topics_revision_has_transition` (replaced) | `tema.topics` | Slice 1.4: as before, plus `open_escalation_id` matches the last transition: set by an `escalate` to its escalation, cleared by the resolving decision (`TT026`) |
| `card_drafts_insert` (replaced) | `tema.card_drafts` | Slice 1.4: an author draft also on a confirmed submission whose topic is returned (`TS007` otherwise) |
| `topic_card_versions_insert` (replaced), `topic_card_versions_resubmitted` (constraint trigger, deferred, `ENABLE ALWAYS`) | `tema.topic_card_versions` | Slice 1.4: a later version only while the topic is returned, from a newer author draft in the topic's language, one per transaction (`TT016`, `TT018`, `TT021`); at commit it is the topic's card version with a resubmission transition of the same transaction (`TT024`) |
| `content_texts_guard` (replaced), `content_texts_owner_named` (constraint trigger, deferred, `ENABLE ALWAYS`) | `tema.content_texts` | Slice 1.4: decision comments and conflict notes are their writer's originals, written before their decision or declaration (`TX010`) and named by it at commit (`TX011`); a canonical row is a person's English title or summary of a non-English card original (`TX009`), by the protocol office that may route the topic or by the author (`TX004`) |
| `funnel_audit_written` (constraint trigger, deferred, `ENABLE ALWAYS`; function `tema.funnel_audit_written()`) | `tema.stage_transitions`, `tema.conflict_declarations`, `tema.escalation_resolutions`, `tema.content_texts` | Review of slice 1.4: at commit, a route, reroute, take, rework, reject, escalate or resubmission transition, a conflict declaration, an escalation resolution and a human canonical text each need their audit entry (action, subject, actor and, for a transition, the topic revision) appended by the same top-level transaction (`TJ001`) |
| CHECK `content_texts_words` | `tema.content_texts` | Review of slice 1.4: a decision comment or a conflict note holds at least one letter or ASCII digit (`[[:alnum:]]` under `COLLATE pg_c_utf8`); white space, no-break and zero-width characters, punctuation and Arabic-Indic digits alone are refused (`23514`) |
| `meeting_marks_guard`, `meeting_marks_insert_only`, `meeting_marks_no_truncate` (`ENABLE ALWAYS`) | `tema.meeting_marks` | Slice 1.5: `TM001`–`TM004` (see the table above); insert-only |
| `meeting_marks_audit_written` (constraint trigger, deferred, `ENABLE ALWAYS`; `tema.funnel_audit_written()` replaced) | `tema.meeting_marks` | Slice 1.5: at commit, a mark needs its `topic.meeting_marked` entry (subject the topic, `after.mark_id` the mark, the marker as actor) appended by the same top-level transaction (`TJ001`) |

### Database invariants enforced in Stage 0, slices 1.1, 1.2, 1.3, 1.4 and 1.5

Section 5 lists the invariants of the whole model. So far the database enforces:

1. **Insert-only log and history** (§5 item 1): audit tables, dictionary history, configuration versions and
   approvals, and redemptions refuse update, delete and truncate; chain heads move forward only.
2. **Writes to the log only through checked functions**: an entry names the transaction's actor (or a
   system job), a company in that actor's role scope, and is chained under a lock.
3. **Company scope on every readable row** (§5 item 7): policies above; staff roles count only with the
   second factor on. Tested in `tests/access-policy.test.ts`, `tests/audit-scope.test.ts` and `e2e/isolation.spec.ts`.
4. **One holding root** (`companies_single_root`) and no company is its own parent.
5. **One open membership per user, role and scope** (`memberships_one_open`); a membership only ends.
6. **Settings are approved by a second person** (`config_approvals` policy; one approval per version); a
   version is never rewritten. Until a version is approved, `tema.effective_settings` returns the draft
   marked `approved = false` and the screens label it "Draft — to be approved". New proposals are settings
   schema version 2; a stored version 1 stays as it is and reads with the safe defaults for the keys it lacks.
   While no model has passed a live evaluation, the config module refuses to store or approve a version that
   switches the foreign path on (`errors.config.foreign_path_locked`).
7. **Dictionary history matches the live rows** at every revision; codes are permanent.
8. **Access codes**: only an HMAC is stored, terms never change, use count never exceeds `max_uses` and
   never decreases, a revoked code stays revoked, a code is locked after repeated failures.
9. **Consents**: inserted by the person themselves, time set by the database, withdrawal never before
   the grant. Since slice 1.2: a consent counts only at the current text version; a cross-border consent is
   possible only while the foreign path is on; only the person withdraws, once; nothing is deleted. Since its
   review: one person's changes are serialised and the latest committed change wins; one live personal-data
   consent per wording; an AI or cross-border choice counts only after the personal-data consent in force.
10. **Labels** are objects with an English value (`tema.is_i18n_name`); codes match fixed patterns.
11. **A job payload is never free text** (slice 1.1): `tema.job_outbox` admits the queue's exact keys with
    IDs, hashes, integer revisions and trigger codes only; a rolled-back state change takes its jobs with it.
12. **The worker acts for nobody**: an audit entry from `tema_worker` names no actor and has the role `system`,
    is an action registered for it, and carries IDs, short codes, small integers and booleans only.
13. **AI switches are holding-wide and approved**: only `tema.ai_switches()` reads them, from the newest
    approved holding-wide settings version; a company-level version cannot switch them on, and the foreign
    path reads as off until slice 1.7 opens `tema.foreign_path_gate_open()`.
14. **Every audit body is canonical, and each login role appends only what it may** (review of slice 1.1,
    DL-F05 and DL-F06): `audit.append` refuses a body that is not its own canonical text; without a bound
    actor, the application role appends only its audit jobs' actions and the authentication role only its
    sign-in actions (`audit.writer_actions`).
15. **A job's key is derived from its payload** and a job starts at most 24 hours after it is enqueued;
    only `tema_queue` reads and dispatches the outbox and uses schema `pgboss`.
16. **The rights register moves forward only** (slice 1.2): a request lands on the chain of the person's own
    actions, its status changes once from `open`, never by the requester, and a withdrawal is entered with its
    withdrawal. The due date is null until an approved settings version sets `dataSubjectRequests.responseDays`.
   Since slice 1.3 a refusal always has a dictionary reason visible to the author and a reply the person reads.
   Not enforced by the database: that a status change or a withdrawal writes its log entry; the application
   does it in the same transaction (the DL-F05 class, `docs/security/stage-0-check.md`).
17. **A proposal enters only with the author's current consent, at an allowed level** (slice 1.3): a submission
    names the author's latest personal-data consent at the current wording; C3 never reaches the table; C2 only
    while the setting allows it and the author's own level reaches it, and always manual-only. Its state moves
    forward only; segments, drafts, card versions and transitions are insert-only.
18. **At most the configured number of clarifying questions** (slice 1.3), counted under the submission's row
    lock against the settings in force; no settings, or a key a stored version lacks, mean zero.
19. **Confirmation is registration** (slice 1.3): a submission confirmed without its topic, and a topic revision
    without its stage transition, fail at commit. Topic numbers are counted per calendar year in the settings
    time zone inside the registering transaction, so committed numbers have no gap.
20. **The state machine lives in the database too** (slice 1.3): every transition is checked against
    `tema.topic_transition_allowed`, the same table as the application's reducer; the worker records only
    assessments, as the system; system stages cannot be deactivated or recoded.
21. **Free text has one original per owner and field** (slice 1.3), written by its author in the declared
    language and hashed by the database; only originals exist until the translation slices. Since the review of
    slice 1.3, a card's texts are written only by the registering transaction and equal the confirmed draft.
    Not enforced by the database: that the stored language tag is not a pseudo-locale (`en-XA`, `ar-XB`); the
    content module refuses a private-use region (`isStorableLocale`), the CHECK tests the tag's form only.
    Not enforced by the database: that registration, the assessment and a refusal write their log entries;
    `registerTopic`, `assessManual` and `closeDsr` do it in the same transaction (tested with
    `expectAuditSameTx`), and so does every step of the intake module (`submission.created`,
    `submission.text_added`, `card.drafted`, `card.edited`, `clarification.asked`, `clarification.answered`,
    `submission.processing_started`, `submission.clarification_requested`, `submission.ready_for_confirmation`;
    `tests/intake-flow-db.test.ts`).
22. **The author's consent is live at every step** (review of slice 1.3): every forward move of a submission,
    every segment and card draft, and registration check it under the person's consent lock, so a withdrawal
    in another tab stops the next step. Every TEMA database is UTF-8 (`TE001`), so text limits count characters.
23. **Who sees a topic is one predicate in two encodings** (slice 1.4): `tema.topic_visible_to_actor` decides
    `tema.topics` and, through `EXISTS (SELECT 1 FROM tema.topics …)`, its card versions, segments, transitions,
    texts, proposals, routing events, declarations, decisions and escalations. `tests/access-rls-parity.test.ts`
    checks it against `policy.ts` case by case. A curator or department member sees nothing before routing.
24. **A topic moves only through its functions** (slice 1.4): routing, decisions and resubmission each demand
    the revision the caller saw (`TT025`), write the next revision with the record that caused it (routing
    event, decision, card version; `TT028`), and keep the open escalation in step with the transitions (`TT026`).
25. **A decision needs a clean declaration, and a rejection is explained** (§5 items 3 and 6; slice 1.4): every
    decision names its decider's own declaration of the same revision; any conflict the decider ever declared on
    the topic, or being its author, blocks every later decision of theirs. A rejection has an active reason
    visible to the author from the holding's or the topic company chain's dictionary and its own comment; a
    rework has its comment. The author reads every decision, reason and comment through
    `tema.author_topic_decisions`, never the decider; since the review of slice 1.4 an escalation's comment
    (the curator's note to the top executive) is not returned, and a comment or note needs a letter or a digit
    (`content_texts_words`).
26. **Identity reads are logged by the database** (slice 1.4): `tema.conflict_parties` and `audit.topic_extract`
    write their read event before returning anything, in the caller's transaction. Not enforced by the
    database: that a curator's screen never shows `tema.topics.author_id`, which `tema_app` can read for a
    visible topic; the server sends the author only as `tema.topic_author_ref` (role code and company ID).
    Since the review of slice 1.4 the author's `tema.users` row is readable only by the protocol office and the
    auditor role (`users_app_read`), `audit.topic_extract` gives the author's `actor_id` only to a holder of
    `topic.read_author_identity` as well, and the opaque author ID stays readable in `tema.topics.author_id`,
    `tema.stage_transitions.actor_id`, `tema.topic_card_versions.created_by`, `tema.content_texts.created_by`,
    `tema.memberships` and the issuer's redemptions (DL-F05, the security fix round). A read event written in
    a savepoint that the caller rolls back is lost, as with a full rollback (DL-F05).
27. **Routing proposals are codes, not text** (slice 1.4): an explanation holds rule IDs and other codes only,
    and a proposal's company, line, department and curator belong together at the topic's level.
28. **A canonical text is a person's English** (slice 1.4): only the title and summary, only for a non-English
    original, only by the protocol office that may route the topic or by the author, with the original's hash.
    Machine and sample rows wait for slice 1.6.
29. **The funnel's changes carry their log entries** (review of slice 1.4): routing, every decision, escalation
    resolution, resubmission, conflict declaration and human canonical text commit only with their entry
    (`topic.routed`, `topic.rerouted`, `topic.taken`, `topic.returned`, `topic.rejected`, `topic.escalated`,
    `topic.escalation_resolved`, `topic.resubmitted`, `conflict.declared`, `content.canonical_written`)
    appended by the same transaction (`funnel_audit_written`, `TJ001`). The body's other keys come from the
    TypeScript builders; registration, assessment and the worker's proposal entries are not checked yet (DL-F05).
30. **A meeting mark is a person's own, on what they saw, with its log entry** (slice 1.5): in the actor's name
    and role, on the topic's current revision, by a curator or top executive who holds `topic.mark_meeting`,
    for a date between the registration day and today (`TM001`–`TM004`), committed only with its
    `topic.meeting_marked` entry (`TJ001`). `tema_app` cannot read who made a mark, only the role.
31. **Dashboard counts stay inside the reader's scope** (slice 1.5): `tema.dashboard_funnel`,
    `tema.dashboard_queue` and `tema.dashboard_overdue` refuse without an actor or outside the actor's
    companies (`TL004`), leave out every topic above the actor's level, and return counts, IDs, codes and
    times, never text. Not enforced by the database: one read event per load of the screen (the
    application writes `dashboard.viewed` before it reads).

### Not built yet

Entities of sections 2–3 without a table: ChannelIdentity, EntryLink (beyond access codes), Attachment,
Transcript and DocumentChunk as their own sources (their text goes into `tema.content_segments`), Score,
Embedding, TopicLink, Assignment, Approval, Reminder, OutboundMessage, MoneyEvent, Attribution,
RatingSnapshot, AffiliationLink, OutsideProtocolReport, EvalRun. Translation exists as `tema.content_texts`
with originals and, since slice 1.4, human canonical English titles and summaries; machine translation
arrives in slice 1.6. They arrive with the stages in `docs/ROADMAP.md`, each in the migration that first
needs it. Decision and ConflictDeclaration exist since slice 1.4 (`tema.decisions`,
`tema.conflict_declarations`), without the two-key approval and the department-review outcome.

