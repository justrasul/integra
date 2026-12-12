# TEMA — Product Definition

Status: **draft for owner approval** (Stage −1). Source brief: [`BRIEF.md`](BRIEF.md).
Every number in this document is a **draft — to be approved**; none is a business fact.

## 1. One-paragraph definition

TEMA is the single protocol through which any business proposal ("tema") enters the holding.
An author submits a topic in about three minutes (voice note plus files, by WhatsApp or web form),
the system turns it into a structured card, an AI assessment (Tema-meter) scores it with reasons,
the topic is routed to the responsible deputy and department, and then moves through a visible
pipeline until money is confirmed or the topic is closed with a stated reason. Every action is
written to an append-only log. The top executive sees the whole flow and the money on one screen.

## 2. Problem → product response

| Today | TEMA response | How we will know it works |
|---|---|---|
| Every topic costs a personal meeting, even a dead one | Card + Tema-meter let a curator decide from a phone in minutes | Share of topics decided without a meeting; time to first decision |
| No registry: topics get lost, duplicated, stuck | One registry, topic ID, duplicate search, SLA per stage | Count of overdue topics; duplicates detected at intake |
| Author does not know the status and keeps calling | Author cabinet and "where is my topic?" in WhatsApp | Repeat-contact count per topic (self-reported at first, then measured) |
| Leadership cannot see movement, owners, money | Mobile dashboard: funnel, owners, expected and confirmed money | Dashboard is the single source used at leadership meetings |
| Opacity breeds conflicts of interest and lobbying | Mandatory rejection reasons, conflict declarations, immutable log, "no ID — no budget" | Share of topics handled outside the protocol → near zero |

## 3. Product principles (non-negotiable)

1. **AI advises, a human decides.** No score ever rejects, accepts or routes a topic by itself. Every AI output is labelled as such and carries its reasons.
2. **One door.** A topic without a TEMA ID does not reach a budget or a meeting agenda.
3. **Symmetric transparency.** The author always sees stage, decision and reason for their own topics; leadership always sees who did what and when.
4. **Nothing is silently changed.** Every view, edit and decision is appended to a tamper-evident log that nobody can edit.
5. **Quality over volume.** Ratings reward confirmed money and accuracy, never the number of submissions.
6. **Configuration, not code.** Stages, SLAs, weights, thresholds, dictionaries and formulas live in versioned configuration owned by the protocol office.
7. **Three minutes for the author, three taps for the executive.** Any flow that takes longer is a defect.
8. **Every language is a first-class citizen.** English, Russian and Kazakh at launch; any other locale by adding a catalog.
9. **Data stays home.** Primary database and media live in Kazakhstan; what may leave the country is an explicit, per-confidentiality-level policy.
10. **The bot is a workflow, not a chat assistant.** It submits topics, asks clarifications and reports status — nothing else.

## 4. Roles

| Role | Sees | Can do |
|---|---|---|
| Author (external partner or employee) | Own topics only: card, stage, decision, reason, next step | Submit, confirm/edit card, answer clarifications, withdraw |
| Top executive | Everything within their company scope | Decide escalations and above-threshold topics, reassign, comment |
| Deputy / curator | Topics of their business line | Take, return for rework, reject with reason, escalate, assign department, move stages |
| Executing department | Topics assigned to the department | Give expertise, record due-diligence results, update next step, propose stage moves |
| Protocol office | Configuration, data-quality views, all topic metadata | Maintain dictionaries, SLAs, weights; resolve disputes; cannot edit the log or decisions |
| Auditor / compliance | Action log, conflict-of-interest reports, read-only topics | Verify log integrity, review declarations, export reports |
| Finance confirmer (proposed addition) | Topics at "Deal / contract" and later | Confirm money events; without this confirmation money does not count |

Scoping dimensions applied on top of roles: **holding company**, **business line**, **confidentiality level**, and **personal relation to the topic** (author, curator, assignee, declared conflict).

## 5. Confidentiality levels (draft)

| Level | Meaning | Messenger content | AI path | Who may view |
|---|---|---|---|---|
| C1 — Normal | Ordinary commercial topic | Short card and status in WhatsApp | External model allowed if the owner approves (question 6) | Role + company + line scope |
| C2 — Confidential | Sensitive counterparties or amounts | ID, title and link only | External model only after redaction, or self-hosted — to be decided | As C1, minus department-wide visibility: named assignees only |
| C3 — Strictly confidential | Named-access topics | Link to secure cabinet only; no content | Self-hosted path only | Explicit access list approved by the curator or executive |

The author proposes a level at submission; the curator can raise it; lowering requires a logged reason.

## 6. End-to-end journey

```mermaid
flowchart LR
  A[Entry link / QR] --> B[Voice note + files<br/>WhatsApp or web form]
  B --> C[Transcribe, parse files,<br/>build topic card]
  C --> D{Critical fields<br/>missing?}
  D -- yes --> E[Up to 3 short questions]
  E --> C
  D -- no --> F[Author confirms<br/>or edits the card]
  F --> G[Topic ID issued<br/>Tema-meter scores]
  G --> H[Routing proposal:<br/>company, line, curator, department]
  H --> I{Curator decision<br/>within SLA}
  I -- take --> J[Pipeline: department review →<br/>decision → in progress →<br/>deal → money → closed]
  I -- rework --> F
  I -- reject + reason --> K[Author sees reason]
  I -- escalate --> L[Top executive queue]
  L --> I
  J --> M[Finance confirms money<br/>→ ratings and analytics]
```

## 7. Functional requirements

IDs are stable; the roadmap and tests reference them.

### Intake (IN)
- **IN-1** Entry by personal or shared link / QR; the link carries a source code used for attribution only, never for authentication.
- **IN-0** Access by issued code: the holding gives a person a single-use access code; entering it creates the account automatically. No open self-registration.
- **IN-2** Two channels on one backend: WhatsApp bot and web form (PWA) with identical steps and wording.
- **IN-3** Accept a voice note (target ≤ 3 min), text, and attachments (PDF, DOCX, XLSX, PPTX, images).
- **IN-4** First submission requires explicit consent to personal-data processing, stored with wording version, time and channel.
- **IN-5** Media is copied to our storage immediately; the messenger keeps service messages only.
- **IN-6** Transcribe audio (KK / RU / EN / mixed) and extract text from files with page, slide or sheet references.
- **IN-7** Build a structured card: title, summary, holding company, counterparty, the ask, expected amount and currency, timeline, what the author brings, confidentiality level.
- **IN-8** Ask at most 3 short clarifying questions when critical fields are missing.
- **IN-9** Author confirms or edits "here is how we understood you"; only then the topic ID is issued.
- **IN-10** Oversized or strictly confidential material is redirected to the web form via a one-time link.

### Tema-meter (TM)
- **TM-1** Per-criterion scores (0–100 each) produced by the model; **the total is computed in code** as a weighted sum from configuration, so the arithmetic is auditable.
- **TM-2** Band: flying / workable / raw / not ours (thresholds in configuration).
- **TM-3** 3–5 plain-language reasons, each linked to a transcript quote or a file page.
- **TM-4** "What is missing to raise the score."
- **TM-5** Duplicate check by semantic search over past topics.
- **TM-6** Flags: possible conflict of interest, affiliation, unrealistic promises, suspected prompt injection.
- **TM-7** Confidence; low confidence marks the topic "needs manual review".
- **TM-8** Prompt version, model version, config version and input hashes stored with every score; re-scoring creates a new score, never overwrites.
- **TM-9** Regression eval set runs automatically on every prompt, model or weight change.
- **TM-10** Monthly calibration report: predicted band vs. actual outcome.
- **TM-11** Transcript and file content are treated as data, never as instructions.

### Routing (RT)
- **RT-1** System proposes company, business line, curator and department with a short rationale; a human confirms (curator accepts, or protocol office reassigns).
- **RT-2** Routing rules are dictionary-driven (company × line → curator → default department).
- **RT-3** Curator receives the card in the web cabinet and a notification in WhatsApp according to the confidentiality level.

### Pipeline (PL)
- **PL-1** Configurable stages; default: New → Scored → With curator → Department review → Decision → In progress → Deal / contract → Money received → Closed.
- **PL-2** Side outcomes: Returned to author, Rejected (dictionary reason + comment), Frozen, Escalated.
- **PL-3** Each topic always has an owner, a deadline and a next step.
- **PL-4** SLA per stage in configuration; overdue topics surface automatically.
- **PL-5** Curator actions within SLA: take / request rework / reject with reason / escalate.
- **PL-6** Two-key rule: decisions above an amount threshold require two different approvers.
- **PL-7** Conflict-of-interest declaration is required before a curator or expert decides; a declared or detected conflict blocks the decision and reroutes it.

### Dashboards (DB)
- **DB-1** Top executive, mobile-first: funnel with conversion and average time per stage; expected (probability-weighted) and confirmed money by company and line; "needs your decision" queue with action buttons; stuck topics; top authors and curators.
- **DB-2** Curator: own topics, decision queue, department load.
- **DB-3** Author: own topics — stage, decision, reason, next step, rework requests.
- **DB-4** Protocol office and audit: data quality, action log, conflict-of-interest report, "topics outside protocol" report.
- **DB-5** Time-savings calculator fed by measured data (see [`TIME_SAVINGS.md`](TIME_SAVINGS.md)).

### Protocol agent (AG)
- **AG-1** Reminders before and after SLA deadlines; escalation on repeat breach.
- **AG-2** Daily and weekly digests per role, in the recipient's language.
- **AG-3** One-page brief on a topic before a meeting.
- **AG-4** Answers "where is my topic?" in WhatsApp.
- **AG-5** Proposes a next step for idle topics.
- **AG-6** Any action on someone's behalf needs human confirmation; reminders and briefs are the only exceptions.
- **AG-7** Quiet hours, frequency and channel configurable per role and per user.

### Money and contribution (MN)
- **MN-1** Money events (expected, contracted, received) with currency, date and evidence; "received" counts only after finance confirmation.
- **MN-2** Attribution per closed topic: who brought, who led, who executed, with shares.
- **MN-3** Author rating: confirmed money, acceptance rate, average score, promised-vs-actual accuracy.
- **MN-4** Curator and department rating: decision speed, SLA compliance, conversion to money.
- **MN-5** Levels (newcomer → trusted → partner) that grant faster review; formulas visible to participants.
- **MN-6** Anti-gaming: penalties for duplicates and spam.

### Transparency and security (SEC)
- **SEC-1** Append-only, tamper-evident log of every view, status change, amount edit and decision, with actor, time and previous value.
- **SEC-2** Mandatory rejection reason from a dictionary plus comment, visible to the author.
- **SEC-3** Affiliation register and automatic author ↔ decider cross-check.
- **SEC-4** Encryption in transit and at rest; company-level isolation; confidentiality levels.
- **SEC-5** Staff SSO and 2FA; authors are onboarded by an issued access code and then sign in with their own credentials (passkey or password plus a one-time code).
- **SEC-6** Retention periods for audio, files and personal data in configuration.
- **SEC-7** AI data policy per confidentiality level, including a self-hosted path.

### Languages (L10N)
- **L10N-1** No hard-coded user-facing strings; ICU MessageFormat catalogs.
- **L10N-2** Launch locales EN, RU, KK (Cyrillic), human-reviewed; Kazakh Latin addable later.
- **L10N-3** New locale = new catalog, no code change; machine-translation script marks entries "unreviewed".
- **L10N-4** Right-to-left layouts render correctly.
- **L10N-5** Original content plus canonical English stored; each reader sees their language with a "show original" toggle; machine translation is labelled.
- **L10N-6** CI lint for missing or untranslated keys; pseudo-locale test; screenshots in EN, RU, KK and one RTL locale.

## 8. Design positions where we push back on the brief

These are recommendations for the owner to accept or overrule.

1. **The model does not output the total score.** It scores criteria; code computes the total from approved weights. This keeps the number reproducible and removes a known instability of model-generated totals.
2. **"Escalated" and "Frozen" are overlays, not stages.** A frozen topic remembers the stage it will resume from; an escalation is a routed decision request. Otherwise the funnel statistics break.
3. **The entry code in a WhatsApp link is attribution, not identity.** The user can edit prefilled text; identity is the verified sender phone number.
4. **Author track record must not punish newcomers.** A new author gets a neutral value on this criterion; its weight is small and visible.
5. **Content in WhatsApp is minimised by confidentiality level.** "Curator gets the card in WhatsApp" applies to C1 only; C2 and C3 get an ID and a link.
6. **A finance confirmer role is needed.** The brief says money counts only after finance confirms, so somebody must hold that permission, separate from the curator who benefits from the rating.
7. **"Not editable by anyone" has a technical ceiling.** A database superuser can always tamper with storage; what we can guarantee is that tampering is *detectable* by an independent witness. See the audit-log ADR.
8. **Ratings are internal.** Top-author and top-curator boards are visible inside the holding according to role; nothing is public (already in "out of scope").

## 9. Draft configuration (all values are placeholders to be approved)

The owner delegated SLA durations and the two-key threshold to the team on 2026-12-12
(see [`OWNER_DECISIONS.md`](OWNER_DECISIONS.md)). The values below are our proposal:
**draft — to be approved**, stored in versioned configuration, changeable without a release.

### Stage SLAs (working days, Asia/Almaty calendar)

| Stage | Owner of the clock | Draft SLA | On breach |
|---|---|---|---|
| New → Scored | System | 15 minutes | Alert to protocol office |
| Scored → With curator (routing confirmed) | Protocol office | 1 day | Reminder, then escalate to top executive's queue |
| With curator — first decision | Curator | 3 days | Reminder at day 2, escalation at day 4 |
| Returned to author — rework | Author | 10 days | Reminders at days 5 and 9; frozen at day 15 with notice, author can resume |
| Department review | Department head | 10 days | Reminder at day 8, escalation to curator at day 11 |
| Decision | Curator (plus second key if required) | 5 days | Escalation to top executive |
| Escalated — top executive response | Top executive | 2 days | Appears first in the morning digest until answered |
| In progress | Executor | Next-step deadline set per topic; no update for 30 calendar days = stuck | Listed under "stuck topics" |
| Deal / contract | Executor | Deadline set per topic | Listed under "stuck topics" |
| Money received → Closed | Finance confirmer | 5 days | Reminder to finance, visible to curator |

### Other settings

| Setting | Draft default | Owner |
|---|---|---|
| Two-key threshold | Expected amount at or above the equivalent of USD 1 million, **or** any exploration budget request | Top executive |
| Tema-meter criterion weights | Equal weights across the 7 criteria | Protocol office |
| Bands | flying ≥ 75, workable 50–74, raw 25–49, not ours < 25 | Protocol office |
| Low-confidence threshold | Below 0.6 → "needs manual review" | Protocol office |
| Clarifying questions | Max 3 | Fixed by brief |
| Quiet hours | 21:00–08:00 Asia/Almaty, no weekend digests | Per role |
| Default locale | English (owner decision); Russian and Kazakh switchable; other locales on demand, labelled unreviewed | Owner |
| Access codes | Single-use, expire after 14 days, issued by curators and protocol office | Protocol office |
| Audio retention | Not set — requires legal input | Compliance |

## 10. Success metrics

Time from submission to first decision; share of topics decided without a meeting; share within SLA;
conversion "submitted → money"; confirmed money through the system; share of topics outside the
protocol; Tema-meter accuracy against actual outcomes; speech-to-text word error rate per language.
Each metric gets a precise event-based definition in Stage 1 so the system measures it itself.

## 11. Out of scope for the MVP

Native mobile apps, automatic AI decisions, reward payouts, deep ERP integration, public ratings
outside the holding.

## 12. Decisions and what is still open

Answered on 2026-12-12 — see [`OWNER_DECISIONS.md`](OWNER_DECISIONS.md): perimeter (1), pilot
design delegated (2), access by issued code (3), baseline to be modelled (4), cloud now and own
servers later (5), Claude as primary model plus cheaper models (6), WhatsApp in beta later (7),
authors are rewarded (8), integrations later (9), English default with all languages available (10),
SLAs and two-key threshold delegated (11), top executive signs off (12).

| Still open | Blocks |
|---|---|
| Pilot deadline and budget | Roadmap dates |
| Cloud provider and region in use today | Hosting ADR, data-localisation check |
| Topics per month (a range) | Time-savings baseline, capacity sizing |
| May vendor-hosted Chinese model APIs be used, or only models hosted outside China / self-hosted | LLM routing policy |
| 20–30 anonymised voice notes | Speech-to-text choice |
| Reward model and its legal form | What authors are told at submission |
| Exact titles of top-level roles | Role seed, escalation chain |
