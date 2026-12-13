# TEMA — Research Summary (Stage −1)

All findings were checked against live sources on **2026-12-12**. Each topic has a detailed file in
[`research/`](research/) with the source URL and check date next to every claim, an "Impact on design"
section, and a list of what could not be verified. This page is the index: the findings that changed
the design, and what remains open.

Rules for using this research: nothing here is legal advice; anything marked unverified in a topic
file must be re-checked before it is relied on; external rules change, so re-open the sources at the
start of every stage.

## 1. WhatsApp Business Platform — [`research/01-whatsapp-cloud-api.md`](research/01-whatsapp-cloud-api.md)

| Finding | Impact |
|---|---|
| Per-message pricing in all categories since 1 Oct 2026; Kazakhstan is its own market (utility and service USD 0.018, marketing USD 0.0604); 1,000 free service messages per number per month | Batch notifications into digests; budget per message |
| 24-hour window confirmed; templates approved per language; Kazakh and Russian supported | Every notification needs a template in EN, RU, KK before release |
| Users identified by a business-scoped ID; phone number may be absent | Identity model keyed on that ID |
| Official Node.js SDK archived in 2023 | Direct Graph API client |
| Terms renamed; AI clause §4.7 bans AI as primary functionality; no carve-out for Kazakhstan | Closed workflow bot, never presented as an AI assistant |
| Message data processed on Meta infrastructure in the US and EU; no Kazakhstan region | Legal question; web form is the in-country channel |
| Audio 16 MB, documents 100 MB, media URL valid about 5 minutes | Immediate download to our storage; large files via web form |

Open: business verification steps for a Kazakhstan entity; whether passing message content to external AI vendors is allowed under §4.1(b).

## 2. Speech-to-text — [`research/02-speech-to-text.md`](research/02-speech-to-text.md)

| Finding | Impact |
|---|---|
| Whisper large-v3 scores about 31–39 % word error rate on Kazakh (FLEURS) against 4–6 % for Russian and English | Whisper alone is not acceptable for Kazakh |
| Kazakh fine-tunes and a Kazakh-Russian model self-report 4–18 % depending on speech type | Candidates for the bake-off, not conclusions |
| No vendor documents a Kazakh-Russian intra-sentence mode; the only public test has 31 clips | Our own bake-off decides |
| Only one commercial API verified with a Kazakhstan endpoint | In-country self-hosting is the default path |
| Prices USD 0.002–0.016 per minute | Price is not a criterion at this volume |

Open: everything about real-world accuracy on the holding's speech — needs 20–30 voice notes.

## 3. Kazakhstan law and hosting — [`research/03-kazakhstan-law-and-hosting.md`](research/03-kazakhstan-law-and-hosting.md)

| Finding | Impact |
|---|---|
| Law No. 94-V Art. 12(2): personal data stored in Kazakhstan; binds owner, operator and third parties; restricted-access data must also be processed in the country | Everything in-country; self-hosted path for restricted data |
| Automated-processing rule (Art. 19-1) in force since 18 Jan 2026; further amendments 12 Jul and 25 Aug 2026 | Human decides; consent and notice wording; objection handling |
| AI Law signed 17 Nov 2025, in force 18 Jan 2026: advisory systems are "low autonomy"; duties of notice, user agreement, yearly risk review, right to refuse AI interaction; AI classification of people by behaviour is prohibited | AI notice, manual-only path, AI dossier; ratings must be rule-based and cleared by lawyers |
| Digital Code in force 12 Jul 2026; does not replace the personal-data law | Electronic signature rules now sit in the Code |
| Foreign model API with personal data is a cross-border transfer needing consent; "copies abroad are fine" is not in the text | Redaction gateway, transfer ledger, consent wording |
| Breach notification within one working day | Incident runbook from Stage 0 |
| No global hyperscaler region in Kazakhstan found; local shortlist of three providers | Portable containers; provider checklist |

Open: 23 numbered questions for the holding's lawyers (section 11 of the file).

## 4. LLM scoring, evals and security — [`research/04-llm-scoring-evals-security.md`](research/04-llm-scoring-evals-security.md)

| Finding | Impact |
|---|---|
| Structured JSON output is generally available; numeric ranges are not enforceable in the schema | Validate in code |
| Citations cannot be combined with structured output | Segment IDs plus quotes verified by our code |
| Sampling temperature can no longer be set on the current API | Stability through pinning and repeated runs |
| Zero-retention excludes the top model tier and the batch and file interfaces; no in-country processing | Confidential content goes to the self-hosted path |
| Current OWASP guidance: prompt injection cannot be reliably prevented | Bounded impact, visibility, layered defence |
| PostgreSQL has no Kazakh text-search configuration | Trigram and vector search for Kazakh |
| No embeddings model from the primary vendor | One self-hosted multilingual embedding model |

Open: model quality on Kazakh and Russian is unbenchmarked — our evals must measure it.

## 5. Document parsing and OCR — [`research/05-document-parsing-ocr.md`](research/05-document-parsing-ocr.md)

| Finding | Impact |
|---|---|
| Docling is the best open core but misses formulas, hidden content and DOCX page numbers | Own spreadsheet extractor, LibreOffice rendering, all-layer export |
| No public benchmark for Kazakh printed-text OCR on real scans | OCR bake-off on Kazakh letters |
| Licence traps: PyMuPDF, Surya/Marker, MinerU; ClamAV must stay a separate service | Exclusions recorded |
| Node spreadsheet libraries are stale | Parsing in the Python worker |

## 6. Internationalisation — [`research/06-internationalisation.md`](research/06-internationalisation.md)

| Finding | Impact |
|---|---|
| Desktop Chrome ships almost no Kazakh formatting data | Format numbers, dates and currency on the server |
| ₸ appears only with the `ru-KZ` formatting locale; Kazakh Latin is not in Unicode locale data and has no approved alphabet | Explicit formatting locales; script stays a future option |
| MessageFormat 2 not yet supported by libraries or browsers | Stay on version 1 |
| Several popular fonts lack Kazakh letters or ₸ | Verify and self-host fonts |

## 7. Audit log, authorisation, authentication — [`research/07-audit-log-authz-auth.md`](research/07-audit-log-authz-auth.md)

| Finding | Impact |
|---|---|
| A database superuser can always tamper | Promise tamper evidence with external witnesses, not immutability |
| Ready-made ledgers are gone or restricted (QLDB shut down, immudb source-available, Trillian in maintenance) | Build on PostgreSQL |
| Auth.js is maintenance-only and folded into Better Auth; Better Auth has many advisories; Keycloak lacks phone sign-in | Pinned Better Auth with a named fallback |
| Digital Code adds an erasure right | Log stores IDs, identities can be anonymised |

## 8. Skills format — [`research/08-claude-code-skills-format.md`](research/08-claude-code-skills-format.md)

Project skills live in `.claude/skills/<name>/SKILL.md` with `name` and `description` front matter;
nine project skills were written to this format.

## 9. Holding perimeter and pilot — private

Public-source research on the first-wave companies and the reference management structure is kept
in the git-ignored `docs/private/` folder because it names real companies and people. The name-free
pilot proposal derived from it is in [`PILOT.md`](PILOT.md). One finding matters for the product:
purchases by subsoil users are subject to statutory procurement rules, so supply proposals must be
checked against them rather than decided directly.

## 10. Model cost and routing — [`research/10-llm-cost-routing.md`](research/10-llm-cost-routing.md)

| Finding | Impact |
|---|---|
| Claude prices per million tokens (input / output): Opus 5.5 USD 4 / 20, Sonnet 5.5 USD 2 / 10, Haiku 5.5 USD 0.10 / 0.50; batch half price; cached input a small fraction | Tiering, caching and batching are the real levers |
| Chinese "flash"-tier list prices are USD 0.15 input and USD 0.47–0.60 output — at or above the small Claude model | No saving from switching the cheap steps |
| A hybrid saves about USD 1–10 a month at 200 topics; scoring is about 80 % of the cost | Optimise the scoring step, not the vendor of cheap steps |
| One vendor's own API stores data in mainland China and lists training as a purpose | Vendor-hosted Chinese APIs are not used for proposal content |
| A popular multi-provider gateway had two supply-chain compromises in 2026 | Vendors' own SDKs behind our port |
| No published Kazakh evaluation exists for any current model | Our evals decide |

Decision: [`adr/0004-llm-and-data-policy.md`](adr/0004-llm-and-data-policy.md).

## 11. Stage 1 stack — [`research/11-stage-1-stack.md`](research/11-stage-1-stack.md): versions, licences, release age and behaviour of every Stage 1 dependency, model, image and API (checked 2026-12-12), with pass or fail per dependency.

## 12. Stage 1 spikes — [`research/12-stage-1-spikes.md`](research/12-stage-1-spikes.md): facts the Stage 1 plan marked *to verify*, checked while building, with method and date (from 2026-12-13).

## Bake-offs still to run (need material from the owner)

| Bake-off | Material needed | Decides |
|---|---|---|
| Speech-to-text | 20–30 anonymised voice notes in Kazakh, Russian, English and mixed | Speech engine |
| OCR | 60–100 typical documents, including scans in Kazakh | OCR engine and triggers |
| Scoring evals | 25+ fictional reference topics written with a domain expert | Model tier for scoring |
