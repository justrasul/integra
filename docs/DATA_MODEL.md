# TEMA — Data Model

Status: **approved 2026-12-12**; implemented from Stage 0. Logical model; physical schema and migrations are
written in Stage 0 after the stack ADR is approved.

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
| **RejectionReason** | Dictionary | `id`, `code`, `name_i18n`, `visible_to_author` |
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

## 5. Invariants enforced in the database, not only in code

1. `AuditLog` accepts inserts only; update, delete and truncate are denied to the application role.
2. A `Decision` that `requires_two_keys` is not effective until an `Approval` exists from a different user.
3. A `Decision` cannot be inserted by a user with an open conflict on the topic, or without a `ConflictDeclaration` for that topic.
4. `Attribution.share_bps` for a topic sums to 10 000.
5. A `MoneyEvent` of kind `received` counts in analytics only when `confirmed_by` is set and differs from `recorded_by`.
6. A rejection always has a `rejection_reason_id` and a non-empty comment.
7. Every row readable by the application is filtered by company scope (row-level security as a backstop).
8. `Score.total` equals the weighted sum of its criteria under `weights_version` (checked on insert).

## 6. Open modelling questions

- Can one topic belong to several companies (a joint project)? Draft: one owning company plus linked companies.
- Is the author of an employee-submitted topic visible to the curator, or can submissions be anonymous inside the holding? Draft: always visible.
- Retention: how long are audio, files and personal data of rejected topics kept? Needs legal input.
- Reporting currency for cross-company analytics (KZT or USD)? Draft: KZT with USD toggle.
