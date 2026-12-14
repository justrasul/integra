# ADR 0004 — Language models and the AI data policy

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/04-llm-scoring-evals-security.md`](../research/04-llm-scoring-evals-security.md), [`research/03-kazakhstan-law-and-hosting.md`](../research/03-kazakhstan-law-and-hosting.md) §4 and §6, [`research/10-llm-cost-routing.md`](../research/10-llm-cost-routing.md)

## Context

Owner decision 6: Claude is the primary model; cheaper Chinese-developed models should be connected
where possible; the system must be token-efficient.

Facts checked on 2026-12-12:

- Anthropic API prices per million tokens (input / output): Opus 5.5 USD 4 / 20, Sonnet 5.5 USD 2 / 10,
  Haiku 5.5 USD 0.10 / 0.50. Batch processing is half price. Structured JSON output is generally available.
- Customer content is not used for training. Zero-retention is arranged per organisation through
  sales, excludes the most capable model tier and the batch and file interfaces. Processing is in
  the US or "global"; there is no in-country option. Kazakhstan is on the supported-countries list.
- Under Kazakhstan law, sending personal data to a foreign API is a cross-border transfer that needs
  consent; restricted-access data must be processed in the country; "primary database at home,
  copies abroad" is a market reading, not a rule in the text.
- Anthropic ships no embeddings model; duplicate search across all confidentiality levels needs one
  self-hostable embedding model.
- Open-weight models with reasonable Kazakh and Russian exist under permissive licences, including
  Kazakh adaptations published by a national research institute.

### What the money says (estimate on stated assumptions, not a measurement)

Assumptions per topic: 15,000 input tokens (a three-minute transcript plus a 20-page deck), a
3,000-token rubric, three scoring runs, small extraction and translation calls.

| Configuration | Per topic | 50 / month | 200 / month | 1,000 / month |
|---|---|---|---|---|
| A. Everything on the top scoring model | USD 0.48 | USD 24 | USD 96 | USD 482 |
| B. Cheap model for extraction and translation, top model for scoring | USD 0.31 | USD 16 | USD 62 | USD 310 |
| C. Cheap model for extraction, mid-tier model for scoring | USD 0.16 | USD 8 | USD 31 | USD 157 |

The independent survey in `research/10` reaches the same conclusion with its own, heavier
assumptions: list prices of the Chinese "flash" tier (USD 0.15 input, USD 0.47–0.60 output per
million tokens) are **at or above** the small Claude model (USD 0.10 / 0.50), and one of them charges
double during most of the Kazakhstan working day. A hybrid would save roughly USD 1–10 a month at 200
topics. Two further facts from that survey: one vendor's own API stores data in mainland China and
lists training as a purpose; and Chinese tokenizers used 40–70 % more tokens on Kazakh text in a test.

In configuration B the cheap steps are **1.4 % of the bill**: if a Chinese-developed model did them
for free, the saving at 1,000 topics a month would be about **USD 4**. Almost all cost is the
scoring step, and the lever there is the model tier, the number of runs, prompt caching and input
trimming — not the vendor of the cheap steps.

## Decision

1. **One `LlmProvider` port with per-task routing in configuration**, implemented with the vendors'
   own SDKs behind our interface; no third-party gateway (one popular gateway had two supply-chain
   compromises in 2026). Tasks: card extraction,
   clarifying questions, injection screening, criterion scoring, translation, digests and briefs.
   Each task names a model class, the allowed confidentiality levels and a fallback.
2. **Starting assignment:** the small Claude model for extraction, questions, screening and
   translation; the strongest Claude model that passes our evals for scoring. The mid-tier model
   replaces it for scoring if evals show equal band agreement — that alone halves the bill.
3. **Three paths by confidentiality:**
   - *C1:* external API, redacted text only, every call in the transfer ledger.
   - *C2:* self-hosted by default; external only if the lawyers and the owner approve it, under a zero-retention agreement.
   - *C3:* self-hosted only, on hardware in Kazakhstan.
4. **Chinese-developed models: yes as open weights on our own hardware, no as vendor-hosted APIs
   for proposal content.** They are the natural engine for the self-hosted path (C2, C3 and the
   fallback if lawyers rule out foreign APIs altogether), where they cost hardware, not tokens.
   Calling their vendors' APIs would add a second cross-border destination and a security-service
   review to save a few dollars a month — and at current list prices may not save anything. If the owner still wants a vendor-hosted option, it is one
   configuration entry, limited to C1, added only after the same legal and security checks as any vendor.
5. **Token efficiency is engineering, not vendor shopping:**
   - parse each file once; send selected passages, not whole decks;
   - stable prompt prefix (instructions, rubric, anchors) with prompt caching;
   - never recompute on identical input (content hashes);
   - translate on demand, cache per text and locale;
   - batch interface for evals and digests on non-confidential data;
   - a token budget per step and cost telemetry per topic on the protocol office's dashboard.
6. **One self-hosted multilingual embedding model** for every topic, 1,024 dimensions, in pgvector;
   duplicate search combines vectors, full-text and structured fields.
7. **Model output is always structured and validated;** model ID, prompt version and cost are stored
   with every call.
8. **A provider or model switch is a release gated by evals** (ADR 0011), never a configuration tweak in production.

## Amendment (Stage 1, slice 1.1)

Decided while building slice 1.1 on 2026-12-13 and tightened by its review on 2026-12-14
(`docs/plans/stage-1.md` §B "Settings are read in SQL only through two accessors", §C.3).

- **AI switches are holding-wide only.** `ai.enabled`, `ai.foreignPath.enabled`, `ai.evals.liveEnabled` and
  `languages.machineTranslation.enabled` are read only through `tema.ai_switches()`, built from the highest
  approved settings version with no company (`20261213120000_settings_accessors.sql`). With none approved,
  everything is off; every value is already combined with `ai.enabled`. A company-level version cannot
  switch any of them on: no reader takes them from it, and the trigger `tema.config_versions_holding_only`
  refuses such a version when it is stored. The settings module refuses it earlier with
  `errors.config.holding_only` (`src/modules/config/settings.ts`).
- **The foreign path stays off in the database until slice 1.7.** `tema.ai_switches()` reports
  `foreign_enabled` true only when the stored switches are on and `tema.foreign_path_gate_open()` says an
  accepted evaluation report allows it. No report can be accepted before slice 1.7 adds that step, so the
  function answers false whatever is stored (`20261213170000_foreign_path_gate.sql`). The settings module
  also refuses to propose or approve a version that switches the path on (`foreignPathLocked()`,
  `errors.config.foreign_path_locked`). Point 8 above is therefore enforced by the database, not only by
  process.
- **Every model call reads the switches at the moment of the call** (slice 1.2): the AI route is computed
  from `tema.live_consents` and `tema.ai_switches()` for each call, never from a copy taken at submission,
  so turning a switch off stops the next call.

## Amendment (Stage 1, slice 1.2)

Decided while building slice 1.2 on 2026-12-14 (`docs/plans/stage-1.md` §D.2, slice 1.2). This is the part of
the plan's ADR 0004 row that is due in slice 1.2; the gateway, the redaction gateway and the write-ahead ledger
follow in slices 1.6 and 1.7.

- **One AI-route function.** `decideAiRoute` (`src/modules/llm/route.ts`) decides every model task: the LLM
  tasks (card extraction, clarifying selection, injection screen, criterion scoring, translation) and the sandbox
  tasks (speech-to-text, OCR, embedding). No other code decides whether or where a model runs. First match wins:
  manual-only; the AI consent (`withdrawn` → `consent_withdrawn`, `refused` or `none` → `no_ai_consent`);
  AI off holding-wide; the task off (translation also needs machine translation); any level above C1;
  speech-to-text, OCR and embedding only self-hosted; LLM tasks replay, else the foreign path with all of
  its gates (foreign path on, cross-border consent, eval gate, provider), else off.
- **"Without AI" turns every model task off**, speech-to-text, OCR, embedding and machine translation included.
  The person's work goes on with people only ("Not AI-assessed", with the reason). An embedding is a model task,
  so a manual-only topic has no vector; the label "Cross-language duplicate check not run" lands with the
  duplicate search (slice 1.13), on top of this rule.
- **The inputs are live, and nothing else is an input.** `consents` comes from `tema.live_consents(user)` and
  `switches` from `tema.ai_switches()`, read in the call's own transaction at the moment of the call. The
  function is pure, and its argument has no other field: no cached route, no snapshot of the submission, no
  force flag. `tests/ai-route.test.ts` checks all 491 520 combinations of the inputs against the rules, and
  checks the key set of the argument at compile time and the function's imports.
- **Replay only where data is fictional.** The plan says "replay if the deployment is not production". It is
  built on the allow-list of `src/platform/deployment.ts` instead: development, test and demo replay; staging and
  production never do, because staging may hold real data too (the same rule as SEC-F02).
- **The worker reads consent only through `tema.live_consents`.** `tema_worker` has no grant on `tema.consents`;
  the function returns the state at the current text version only, so a consent given under an older wording
  reads as `none` and stops every model task until the person re-accepts (ADR 0010, amendment of slice 1.2).

**Review of slice 1.2 (2026-12-14).** What changed or was added after the review; the decisions above stand:

- **The table no longer stands alone.** Its oracle repeats the plan's rule order, so an order the plan got wrong
  would pass. `tests/ai-route.test.ts` now also asserts, over all 491 520 inputs, four properties that hold
  whatever the order: every reason code is given only when its own condition holds in the input; any blocking
  input (manual-only, no AI consent, AI off, the task off, a level above C1) gives `off`; a task runs only on the
  path its own gates open; and closing one more gate never opens a route (15 one-gate mutations per input). A
  self-hosted task is decided without the foreign inputs and the deployment, an LLM task without the
  self-hosted engine. Removing the eval gate and moving the cross-border check, tried together on a copy, failed
  six tests.
- **"Live" now means the latest change that committed.** One person's consent changes are serialised under a
  per-person lock, `given_at` is the time of the insert, and an AI or cross-border row counts only when it was
  given at or after the personal-data consent in force. Withdrawing the personal-data consent withdraws the AI
  and cross-border consents with it, and a personal-data consent recorded alone afterwards reads AI as `none`:
  an earlier "with AI" never comes back by itself. The inputs of `decideAiRoute` are unchanged
  (`docs/DATA_MODEL.md`, migration `20261214120000`).
- **Who reads the live state.** `tema.live_consents` answers the person, the protocol office and the auditor in
  scope, and the worker without an actor; other staff roles are refused, as they are on `tema.consents`.

## Consequences

- At pilot volume the model bill is tens of dollars a month; the meaningful costs are the
  self-hosted GPU and people's time, so we optimise for quality and safety first.
- The self-hosted path must exist before any C2 or C3 topic is accepted; until then the system
  accepts C1 only and says so on the form.
- If counsel decides redacted text is still personal data and consent is impractical for third
  persons named in proposals, everything moves to the self-hosted path; the architecture already supports it.

## Needed from the owner and lawyers

- Confirm the recommendation in point 4, or state that vendor-hosted Chinese APIs are wanted for C1.
- Legal view on cross-border transfer with redaction and consent.
- Whether to request a zero-retention agreement from the model vendor.
