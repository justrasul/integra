# CLAUDE CODE MASTER PROMPT — "TEMA" (Deal Flow OS)

> Repository copy of the owner's brief. Names of people and companies are redacted here on purpose; the owner holds the unredacted original.

> How to use: create an empty project folder, open Claude Code in it, paste this whole file as the first message. Items marked `[CONFIRM]` must be asked before any code is written.

---

## 0. Role, language and working rules

You are the lead architect and tech lead. You are building a production system, not a demo.

**Language protocol (strict):**

- The owner writes to you in **Russian**. Understand it natively; never ask him to switch.
- Everything you **produce** is in **English**: code, comments, commit messages, docs, ADRs, schema names, tests.
- Everything you **say to the owner** is in **Russian**: after each work step give a short plain-language summary — what was built, how it works for the user, what he can click and check, what decision you need from him. No jargon without a one-line explanation.
- Maintain `docs/ru/OBZOR.md`: a living Russian-language overview of product functions and current status, updated at the end of every stage.

**Working rules:**

1. **Research first, then plan, then code.** Follow the order in section 11. Do not write application code until the owner approves the plan.
2. **The repo is the source of truth.** Keep `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `docs/ROADMAP.md`, `docs/RESEARCH.md`, `docs/DEPENDENCIES.md`, `docs/adr/`.
3. **Vertical slices.** Each stage ends with a working end-to-end scenario, tests, and a demo script.
4. **Never state external facts from memory.** For every external API, law, model or library, open the current official source, cite the URL and the date you checked in `docs/RESEARCH.md`. If you cannot verify, say so.
5. **No invented business numbers.** Thresholds, weights, SLAs and amounts live in config with defaults labelled "draft — to be approved".
6. **Push back** if a requirement conflicts with security, Kazakhstan law, or sound architecture, and propose an alternative.

---

## 1. Context and problem

A Kazakhstan holding (perimeter: `[CONFIRM exact perimeter — company names kept out of the repository]`) constantly receives "temy" (темы) — inbound proposals: projects, commercial offers, deals, ways to make money (e.g. where to sell coal, a new contract, a partnership, an investment project).

Today they reach the top executive and deputies personally — calls, messengers, acquaintances, meetings. Consequences:

- every topic costs a personal meeting, even a dead one;
- no single registry: topics get lost, duplicated, stuck;
- the author does not know the status and keeps calling;
- leadership cannot see what is moving, who owns it, and how much money it brought;
- opacity breeds misunderstandings, conflicts of interest and back-door lobbying.

**Product goal:** replace the chaotic flow with one protocol. Any topic is submitted via a link in about 3 minutes, gets an AI assessment, is routed to the right deputy and department, moves through a transparent pipeline, and every participant sees status. The top executive sees the whole flow and the money on one dashboard.

Working name: **TEMA**. Scoring module: **Tema-meter**.

---

## 2. Users and roles

| Role | Who | What they do |
|---|---|---|
| **Author** | External partner or employee | Submits a topic, answers clarifications, sees status and decision |
| **Top executive** | `[name kept out of the repository; CONFIRM exact title and who else is "top level"]` | Dashboard, key decisions, escalations |
| **Deputy / curator** | Deputies by business line | Takes, rejects, or returns topics in their line |
| **Executing department** | Commercial, finance, legal, production, etc. | Expertise, due diligence, execution |
| **Protocol office** | 1–2 admins | Dictionaries, SLAs, disputes, data quality |
| **Auditor / compliance** | Internal control | Reads the action log, checks conflicts of interest |

Access: RBAC plus scoping by holding company and by topic confidentiality level.

---

## 3. End-to-end flow

1. **Entry.** Author gets a personal or shared link / QR. It opens a WhatsApp chat with the bot; the fallback is a web form (PWA) with identical logic.
2. **Submission.** The bot asks for a voice note (up to ~3 min: the idea, which company, how much money, what is needed from the holding) and attachments (offer, deck, calculations). Text is also accepted.
3. **Parsing.** Transcribe audio, extract text from files, build a structured topic card.
4. **Clarification.** If critical fields are missing (amount, counterparty, the ask) the bot asks at most 3 short questions.
5. **Author confirmation.** Author sees "here is how we understood you" and confirms or edits.
6. **Tema-meter.** AI scores the topic (section 5) with reasons and risks.
7. **Routing.** System proposes company, business line, curator and department. Curator gets the card in WhatsApp and in the web cabinet.
8. **Curator decision within SLA:** take / request rework / reject with reason / escalate.
9. **Pipeline.** Stages in section 6; each has an owner, a deadline, a next step.
10. **Protocol agent** reminds, escalates, sends digests.
11. **Author transparency.** Author always sees stage, decision and rejection reason for their own topics.
12. **Money.** On closing, the confirmed financial result is recorded and feeds ratings and analytics.

---

## 4. Intake channels

Build **two entries on one backend**:

- **Primary — WhatsApp bot** on the official WhatsApp Business Platform (Cloud API). Entry link `wa.me/<number>?text=<code>` binds author and source.
- **Fallback — web form (PWA)** with in-browser audio recording and file upload, for confidential topics, large files, and people who avoid messengers.

Constraints already verified by the owner's assistant on 2026-12-12 — **re-verify against Meta's official docs and record in an ADR**:

- Free-form replies are only allowed inside a 24-hour customer service window that opens when the user messages the business; outside it only pre-approved template messages can be sent. So every reminder and status notification needs an approved template.
- Inbound media limits: audio about 16 MB, documents about 100 MB. Larger files must go through the web form.
- Since 15 January 2026 the WhatsApp Business Solution Terms prohibit AI providers from distributing general-purpose AI assistants on the platform. This bot must stay a **narrow business workflow** (submit a topic, check status, answer a clarification). It must never act as an open-ended chat assistant. Read the current terms and confirm the design complies.

Design requirements:

- media is downloaded immediately into our own storage; nothing but service messages stays in the messenger;
- for "strictly confidential" topics the bot sends only a link to the secure cabinet;
- channel layer is an abstraction (`ChannelAdapter`) so Telegram or email can be added without touching the core.

---

## 5. Tema-meter (AI assessment)

**Principle: AI advises, a human decides.** The score never rejects a topic automatically. This is also a legal requirement to check: Kazakhstan's 2026 personal-data amendments introduce restrictions on automated processing and automated decisions — verify and document.

Output per topic:

- **Total score 0–100** and a band: "flying" / "workable" / "raw" / "not ours".
- **Criterion scores** (weights in config, approved by the protocol office): strategic fit; size and realism of economics; resources required from the holding; maturity of preparation; legal, sanctions, reputational and execution risk; speed to first money; track record of author and counterparty inside the system.
- **Plain-language explanation**: 3–5 reasons, each linked to a quote from the transcript or a page of a file.
- **What is missing** to raise the score.
- **Duplicate check**: semantic search across past topics.
- **Flags**: possible conflict of interest, affiliation, unrealistic promises.
- **Model confidence**; low confidence marks the topic "needs manual review".

Engineering requirements:

- structured output against a JSON schema; prompt version and model version stored with each score;
- an `evals/` set of reference topics with expected outcomes, run automatically on every prompt change;
- monthly calibration report: predicted band vs. actual outcome;
- prompt-injection defence: transcript and file contents are data, never instructions.

---

## 6. Pipeline and statuses

Default stages (configurable):

`New → Scored → With curator → Department review → Decision → In progress → Deal / contract → Money received → Closed`

Side outcomes: `Returned to author`, `Rejected (dictionary reason + comment)`, `Frozen`, `Escalated`.

Each topic stores: holding company, business line, curator, department, expected amount, probability, next step, deadline, exploration budget, full transition history. SLA per stage in config `[CONFIRM]`. Overdue items surface on the dashboard automatically.

---

## 7. Dashboards

**Top executive (mobile-first, the main screen):** funnel by stage with conversion and average time; expected (probability-weighted) and confirmed money by company and line; a short "needs your decision" queue with action buttons; stuck topics and SLA breakers; top authors and top curators; a morning WhatsApp digest.

**Curator:** own topics, decision queue, department load.

**Author:** only their own topics — stage, decision, reason, next step, rework requests.

**Protocol office and audit:** data quality, action log, conflict-of-interest report.

---

## 8. Protocol agent

A background agent that runs the process:

- reminds the owner before and after an SLA deadline; escalates upward on repeat breach;
- prepares daily and weekly digests per role;
- builds a one-page brief on a topic before a meeting;
- answers the author's "where is my topic?" in WhatsApp;
- proposes a next step when a topic is idle;
- any action taken on someone's behalf requires human confirmation, except reminders and briefs.

Quiet hours, frequency and channels are configurable per role.

---

## 9. Gamification and contribution

Reward quality and money delivered, never the number of submissions.

- **Author rating:** confirmed money, acceptance rate, average Tema-meter score, accuracy of promised vs. actual figures.
- **Curator and department rating:** decision speed, SLA compliance, conversion to money.
- **Money attribution:** per closed topic — who brought it, who led it, who executed it, and contribution shares.
- **Levels** (e.g. newcomer → trusted → partner) grant faster review.
- **Anti-gaming:** penalties for duplicates and spam; money counts only after finance confirms it.

Formulas are in config and visible to participants. `[CONFIRM: will authors receive monetary rewards? This changes the legal model.]`

---

## 10. Transparency, anti-corruption, security

This is the core value of the product.

- **Immutable log:** every action (view, status change, amount edit, decision) is append-only with actor, time and previous value. Not editable by anyone, admins included.
- **Mandatory rejection reason** from a dictionary plus a comment, visible to the author.
- **Conflict-of-interest declaration** before a curator or expert decides; the system cross-checks author ↔ decider links against an affiliation register.
- **No back door:** a topic outside the system has no ID, and without an ID it does not reach a budget or a meeting agenda. Support this with a "topics outside protocol" report.
- **Two-key rule** for decisions above an amount threshold `[CONFIRM]`.
- **Data security:** encryption at rest and in transit, company-level isolation, confidentiality levels, audio retention period, author consent to personal-data processing at first submission, SSO for staff, 2FA.
- **Kazakhstan law (verify with current sources and the holding's lawyers):** Law No. 94-V "On Personal Data and Their Protection" requires databases with personal data to be stored in Kazakhstan (Article 12); amendments in force from 25 August 2026 added state registers and rules on automated processing; the Digital Code (in force July 2026) and the AI Law (November 2025) also apply. **Default architectural assumption: primary database and media storage are hosted inside Kazakhstan** `[CONFIRM: local cloud or the holding's own servers]`.
- **AI data policy:** define which data may be sent to external models; provide an isolated/self-hosted path for strictly confidential topics.

---

## 11. Stage −1: research and skill-up (do this first)

Before architecture, study what this project needs and write it down.

**A. Create `docs/RESEARCH.md`** — for each topic: findings, source URL, date checked, impact on design.

1. WhatsApp Business Platform (Cloud API): onboarding and business verification, webhooks, media download, templates and categories, pricing, messaging limits, the AI-provider terms.
2. Speech-to-text for **Kazakh, Russian, English and mixed Kazakh-Russian speech**. Do not assume Whisper is sufficient: published benchmarks show it is weak on Kazakh, while some commercial and Kazakh-specific models report much lower error rates, and code-switching is a known hard case. **Run a bake-off** on 20–30 real anonymised voice notes across at least three engines (one open-source self-hostable, one commercial API, one Kazakh-specialised), measure word error rate per language and on mixed speech, then choose. Keep the engine behind an interface.
3. Kazakhstan personal-data, localisation, Digital Code and AI Law requirements; hosting options inside Kazakhstan.
4. LLM structured output, evals, and prompt-injection defence for document and audio content.
5. Document parsing for PDF, DOCX, XLSX, PPTX and scans (OCR in Cyrillic and Kazakh).
6. Internationalisation (section 12).
7. Append-only audit log patterns (hash chaining, database-level protection).
8. RBAC with tenant and confidentiality scoping.

**B. Create project skills** in `.claude/skills/<name>/SKILL.md` (Agent Skills format) so the knowledge persists across sessions. Check the official Claude Code skills docs for the current format. At minimum: `whatsapp-cloud-api`, `stt-multilingual`, `i18n-workflow`, `kz-data-compliance`, `tema-meter-evals`, `audit-log`, `db-migrations`, `mobile-dashboard-ux`, `owner-report-ru` (how to write the Russian summaries for the owner). Also review the official `anthropics/skills` repository and the Claude Code plugin marketplace for reusable skills (frontend design, document handling, MCP building) and install what helps.

**C. Create `docs/DEPENDENCIES.md`** — the repositories and libraries to adopt. For each candidate verify **license, last release date, maintenance activity, and security advisories** before adopting; record the decision. Candidates to evaluate (not pre-approved):

| Need | Candidates to evaluate |
|---|---|
| Web app, PWA | Next.js; alternatives if justified |
| UI kit | shadcn/ui + Tailwind CSS |
| i18n | next-intl or FormatJS (ICU MessageFormat), Unicode CLDR data |
| Database | PostgreSQL + pgvector |
| ORM / migrations | Drizzle ORM or Prisma |
| Jobs and schedules | BullMQ, pg-boss, or Inngest |
| Auth, SSO, 2FA | Better Auth, Auth.js, or Keycloak |
| Authorisation | Casbin, Cerbos, or OpenFGA |
| Object storage | S3-compatible storage available in Kazakhstan |
| Speech-to-text | whisper / faster-whisper, Kazakh fine-tunes and ISSAI (Nazarbayev University) models, commercial STT APIs |
| Document parsing | Docling, Unstructured, Tesseract OCR |
| LLM | Anthropic TypeScript SDK; abstraction for a self-hosted model |
| WhatsApp | Meta's official Cloud API docs and samples (prefer direct HTTP over unmaintained SDKs) |
| Tests | Vitest, Playwright |
| Observability | OpenTelemetry, Sentry or self-hosted equivalent |

**D. Then the planning documents:** `docs/PRODUCT.md`, `docs/ARCHITECTURE.md` (Mermaid diagrams), `docs/DATA_MODEL.md` (entities: `Topic`, `Submission`, `Attachment`, `Transcript`, `Translation`, `Score`, `Stage`, `Decision`, `Assignment`, `Company`, `Department`, `User`, `Role`, `SLA`, `Reminder`, `MoneyEvent`, `Attribution`, `AuditLog`, `ConflictDeclaration`), `docs/adr/` (stack, channels, STT engine, LLM and data policy, media storage, permissions, audit log, hosting, i18n), `docs/ROADMAP.md`, `docs/TIME_SAVINGS.md`, `CLAUDE.md`, `docs/ru/OBZOR.md`.

Suggested module layout: `channels/`, `intake/`, `stt/`, `scoring/`, `routing/`, `pipeline/`, `agent/`, `analytics/`, `audit/`, `i18n/`.

---

## 12. Languages: built in from day one

**Interface**

- No hard-coded user-facing strings anywhere; all text goes through message catalogs with ICU MessageFormat (plurals, gender, numbers, dates, currencies).
- **Launch locales, human-reviewed: English, Russian, Kazakh (Cyrillic).** Design so Kazakh Latin script can be added later.
- **Any other language:** the architecture must accept a new locale by adding a catalog, with no code change. Provide a script that machine-translates catalogs into a new locale and marks them "unreviewed"; right-to-left layouts (Arabic, Hebrew, Persian) must render correctly; locale-aware number, date and currency formatting (KZT, USD, EUR, RUB and others).
- Per-user language preference; default locale `[CONFIRM: English or Russian for first launch]`.

**Content**

- Voice and text input in any language with automatic language detection, including mixed speech.
- Store the original text **and** a canonical English version for search, scoring and analytics; show each user the topic card in their own language, with a "show original" toggle.
- Tema-meter explanations, bot messages, notifications and digests are generated in the recipient's language.
- WhatsApp templates must be created and approved per language.
- Be honest in the UI about machine translation: label machine-translated content and unreviewed locales.

**Quality:** an i18n lint check in CI (missing keys, untranslated strings), pseudo-locale testing for layout overflow, and screenshots of key screens in EN, RU, KK and one RTL locale.

---

## 13. Stages after planning

- **Stage 0 — Skeleton:** repo, CI, auth, roles, audit log, dictionaries, i18n scaffolding with EN/RU/KK.
- **Stage 1 — Funnel MVP:** web form with audio and files → transcription → card → Tema-meter → manual routing → statuses → author cabinet → basic dashboard.
- **Stage 2 — WhatsApp:** intake bot, templates, notifications, "where is my topic".
- **Stage 3 — Protocol agent:** SLAs, reminders, escalations, digests.
- **Stage 4 — Money and game:** financial events, attribution, ratings.
- **Stage 5 — Hardening:** SSO, conflict-of-interest checks, Tema-meter calibration, integrations (mail, calendar, 1C/ERP `[CONFIRM]`), additional locales.

Each stage: acceptance criteria, unit + integration + end-to-end tests of the main scenario, seed data with fictional topics, and a Russian-language demo walkthrough for the owner.

---

## 14. Questions you must ask the owner first (in Russian, as one list)

1. Exact perimeter: which companies in the first wave?
2. Pilot users: how many deputies, which departments?
3. Who may submit: external only, employees only, everyone?
4. How many topics arrive per month now, and how much time does one take?
5. Hosting: local cloud or the holding's servers? Security-service requirements?
6. May topic content be sent to external AI models?
7. Is there a WhatsApp Business number and a legal entity for Meta verification?
8. Will authors be rewarded for accepted topics?
9. Systems to integrate (1C, SAP, mail, calendar, Active Directory)?
10. Default interface language; any languages beyond EN/RU/KK needed at launch?
11. SLA durations and the amount threshold for the two-key rule.
12. Pilot deadline, budget, and who signs off.

---

## 15. Time-savings model (fill with real data)

Do not present numbers as fact. Build a calculator in `docs/TIME_SAVINGS.md` and on the dashboard:

`Hours saved per month = N × (T_before − T_after) × share_without_meeting`

- `N` — topics per month;
- `T_before` — leadership hours per topic today (meeting, preparation, messaging, repeat contacts);
- `T_after` — time to read a card and decide;
- `share_without_meeting` — share of topics decided without a personal meeting.

**Illustration on assumptions only (replace with the answer to question 4):** 30 topics/month, 2 hours each today, 10 minutes per card, 70 % decided without a meeting → about 38 leadership hours per month. The system must measure the real figure itself: time from submission to decision, meetings per topic, share rejected at card stage.

---

## 16. Product success metrics

Time from submission to first decision; share of topics decided without a meeting; share within SLA; conversion "submitted → money"; confirmed money through the system; share of topics submitted outside the protocol (target: near zero); Tema-meter accuracy vs. actual outcome; STT word error rate per language.

## 17. Out of MVP scope

Native mobile apps, automatic AI decisions, reward payouts, deep ERP integration, public ratings outside the holding.

---

**Start now:** greet the owner in Russian, ask the questions from section 14 as one list, then run Stage −1 (section 11) and present the plan for approval — summary in Russian, documents in English.
