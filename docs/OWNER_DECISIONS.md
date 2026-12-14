# Owner Decisions Log

Answers of the product owner to the questions in section 14 of the brief. Newest first.
People are referred to by role. Real company names are kept out of the repository: they live in the
git-ignored `docs/private/` folder and, at runtime, in the deployment's dictionaries.
"Delegated" means the owner asked the team to propose a default that can be changed quickly.

## 2026-12-14 — open questions of the Stage 1 plan (§L items 1 to 35)

No answers yet. The Stage 1 plan (`docs/plans/stage-1.md` §L) lists 35 questions; this table mirrors all of
them as open. Item 35 was added by the review of slice 1.3 and items 32 to 34 by the review of slice 1.2,
both the same day. Items 20 to 31 were raised
by the plan's own defaults (recorded here first, 2026-12-14);
items 1 to 19 were added in the close-out of slice 1.1 the same day. Three of them were already asked
below on 2026-12-12 and are only numbered here, not repeated: item 8 (track-record weight), item 20
(hidden rejection reasons) and item 21 (consent or notice for AI review). Until each is answered the
system runs on the default stated here. "Carried by" names the setting, policy, label or check that holds
the default, so an answer changes that one place; where it lands in a later slice, the slice is named.
Every default below is also labelled "draft — to be approved" where a person can see it. None blocks
Stage 1. Items 2, 3, 5, 27, 31, 32 and 33 sit behind start-up refusals in every deployment other than development,
test and demo, so they block a pilot; items 1 and 23 decide whether the foreign model path can ever open.

| # | Question | Who answers | Default meanwhile | Carried by |
|---|---|---|---|---|
| 1 | May redacted C1 text go to a foreign model API, and is consent workable for third persons named in proposals? | Lawyers | No. The foreign path is off in the settings and in the database; the demo uses team-written sample output. Until slice 1.7 the database keeps it off whatever is stored; after that, a deployment other than development, test or demo refuses to start with it on unless an accepted live eval report matches the build. | Holding-only setting `ai.foreignPath.enabled`, off, and `tema.ai_switches()` (now); start-up check `foreign_path_without_eval_gate` (now); the eval gate (slice 1.7) |
| 2 | Consent wording and the AI notice (v4 since the review of slice 1.2). | Lawyers | Draft wording with placeholders; a deployment other than development, test or demo refuses to start with it. | Start-up check `consent_text_draft` (now); `src/modules/access/consent-versions/` (wording v3 in slice 1.2, v4 after its review) |
| 3 | Audio retention period after confirmation. | Lawyers | Not set: audio is kept and the settings screen warns. Blocks a pilot. | Setting `retention.audioDays`, empty (now); start-up check `retention_audio_days_unset` (now) |
| 4 | Retention of transcripts, derived text, translations and abandoned submissions. No model payload is stored. | Lawyers | Not set: kept, with a warning. The settings have no separate key for translations yet (plan §N). | Settings `retention.transcriptDays`, `retention.derivedTextDays`, `retention.abandonedSubmissionDays`, empty (now); the retention sweep (slice 1.10) |
| 5 | Response deadline and legal basis for data-subject requests, including a request for an explanation. | Lawyers | The register works; the due date shows "not set". Blocks a pilot. | Setting `dataSubjectRequests.responseDays`, empty (now); start-up check `dsr_response_days_unset` (now); the register (slice 1.2) |
| 6 | Who sees the author's identity, and when? | Owner | Hidden on the curator's topic view (role and company only). Shown, with the sponsor who issued the access code, to the decider at the conflict-declaration step, as a logged read with its own permission; the protocol office and the auditor see it too, logged. The alternative: never shown, and the declaration covers the counterparty and the initiative only, with wording that says so. | Policies `topic.read_parties_for_conflict` and `topic.read_author_identity`; label `conflict.identity.logged` (slice 1.4) |
| 7 | Do authors see their Tema-meter score? | Owner | No: decision and reason only; an explanation on request. | Policy `score.read` (slice 1.7) |
| 8 | Weight of the author's track record in the Tema-meter: the 2026-12-12 question below, now numbered. | Owner | Equal weights (draft); every author gets the neutral value until Stage 4. | Settings `temaMeter.weights` and `temaMeter.trackRecordNeutralLevel` (now) |
| 9 | Is an English title and summary written by a person in the protocol office acceptable for Stage 1 criterion AC11 (original plus canonical English) while machine translation is off? Item 29 asks whether those two fields are enough. | Owner | Yes, recorded as pending acceptance. | Setting `languages.requireHumanCanonicalSummary`, on (now); the writing step (slice 1.4) |
| 10 | Which speech source for fictional demo audio with matching AI-shaped output: a licence-checked text-to-speech engine, or a consenting speaker? | Owner | A live recording by the presenter; the card is drafted by rules and the topic shows "Not AI-assessed — AI was unavailable"; the Tema-meter is shown on seeded topics as sample output. | `docs/ru/demo/stage-1.md`, voice step (slices 1.11 and 1.15) |
| 11 | Accept C2 (confidential) proposals as manual-only before a self-hosted model exists? | Owner | No. | Setting `intake.acceptHigherLevelsManualOnly`, off (now) |
| 12 | Rubric anchors and criterion wording. | Owner and top executive | Draft rubric v1, labelled "Draft scoring rules — to be approved". | `src/modules/scoring/rubrics/v1.json` (slice 1.7) |
| 13 | Must the protocol office declare conflicts before routing? | Owner | No; deciders only. | Policy and the routing service (slice 1.4) |
| 14 | Upload size and volume limits per author. The size limit is also part of item 30. | Owner | Draft values proposed from the upload bench; the size limit can never exceed the ADR 0005 cap or the antivirus stream limit. | Settings `intake.maxFileBytes`, `intake.maxFilesPerSubmission`, `limits.*` (slice 1.8) |
| 15 | Zero-retention agreement with the model vendor. | Owner | Not needed while the foreign path is off. | ADR 0004 follow-up |
| 16 | Source of the holiday calendar. | Owner or protocol office | A draft entered from an official source and approved by a second person. Only a fictional calendar exists today, in the demo and the tests, labelled as such. | Configuration kind `calendar` and the office calendar section (now) |
| 17 | Duplicate weights and display threshold. | Owner | Drafts tuned on fictional fixtures. | Settings `duplicates.*` (slice 1.13) |
| 18 | Confidence formula weights. | Owner | Drafts. | Settings `temaMeter.confidence.*` (slice 1.7) |
| 19 | GPL code in the sandbox image delivered to the holding. The PyAV wheel used by faster-whisper loads FFmpeg with the GPL libx264 and libx265 in-process; ffmpeg (GPL-3.0-or-later) and ClamAV (GPL-2.0) run as separate programs (research 11 §4, §7). | Lawyers | Separate programs and containers are recorded as exceptions. In-process PyAV is not shipped until answered; whisper.cpp (MIT) is used if its bench is acceptable. | `licences.allow.json`, `sandbox/pyproject.toml` (slices 1.9 and 1.11) |
| 20 | May a rejection reason ever be hidden from the author? (The 2026-12-12 question below, now numbered.) | Owner | No. Stage 1 accepts only reasons that are active and visible to the author; the author always sees reason and comment. The reason dictionary is a draft — to be approved. | Dictionary column `rejection_reasons.visible_to_author` (now); trigger `tema.decisions_guard` and the draft label on the reason picker (slice 1.4) |
| 21 | Does AI review need a consent, or only a notice? (The 2026-12-12 question below, now numbered.) | Lawyers | Kept as a consent, the stricter of the two, with neither option preselected. | Consent purpose `ai_processing` on the join form (now); the consent screen of wording v3 (slice 1.2) |
| 22 | Is team-written sample output acceptable in the demo, under its label? | Owner | Yes, always labelled "Sample output — written by the team, not produced by a model" (and "Sample translation — …"); never shown as recorded or machine output. | `llm_calls.output_origin` and catalog key `ai.sample.label` (slice 1.6); `content.label.sample` (slice 1.14) |
| 23 | May fictional eval cases be sent to a foreign model API before §L item 1 is answered? Who provides the key and the place for a live run? | Owner; lawyers for the first part | No. The switch is off, no key exists, no live run is made. | Holding-only setting `ai.evals.liveEnabled`, off (now) |
| 24 | Who accepts a live eval report? | Owner | The protocol office, at holding scope, as an audited action. | Policy `eval.accept_report` (slice 1.7) |
| 25 | A manual-only topic has no embedding, so it is outside the cross-language duplicate check (amends ADR 0004 D6). Acceptable? | Owner | Yes. Text match still runs; the topic and the registry show "Cross-language duplicate check not run". | `decideAiRoute`, task `embedding` (slice 1.2); label `duplicates.vectorNotRun` (slice 1.13) |
| 26 | Which real speech may be used to test transcription? | Owner; the research track proposes | In order: public read-speech clips fetched at run time and never committed, under a recorded licence exception; offline text-to-speech; a fictional text read by a consenting team member, kept outside the repository. Quality on Kazakh and mixed speech stays "not measured". | `evals/speech/manifest.json` and label `intake.transcript.unmeasured` (slice 1.11) |
| 27 | Who reviews the Russian and Kazakh consent and AI-notice texts, and when? | Owner names a native reviewer; lawyers own the wording | Machine drafts labelled "Draft translation — awaiting human review"; production refuses to start with them. | Review records in `src/modules/access/consent-versions/` (slice 1.2) |
| 28 | When the consent wording changes, is the earlier AI choice carried over? After a withdrawal, what happens to data already derived? | Lawyers | Not carried over: the person re-accepts and chooses again, and no model task runs on their work until then. Derived data (transcripts, extracted text, an existing score) is kept; all further model processing stops. | `tema.live_consents` and the re-acceptance screen (slice 1.2) |
| 29 | Is "canonical English for the title and the summary only" acceptable for AC11 while machine translation is off? | Owner | Yes, recorded as partly met. Other fields are shown in the original, marked "Original only", unless the author or the protocol office adds English. | Holding-only setting `languages.machineTranslation.enabled`, off (now); label `content.label.originalOnly` (slice 1.14) |
| 30 | Limits that look technical but are the owner's to approve: upload size, upload-token lifetime, orphan-sweep grace, re-scan window, OCR text threshold, minimum valid runs. | Owner | All draft — to be approved, on the settings screen. Re-scan window empty (every clean file); orphan grace empty (the sweep deletes nothing and warns); OCR threshold 1 character per page; minimum valid runs equal to the number of runs; upload size and token lifetime proposed in slice 1.8. | Settings `intake.maxFileBytes`, `intake.uploadTokenMinutes`, `storage.orphanGraceHours`, `attachments.rescanWindowDays`, `documents.ocrMinCharsPerPage`, `temaMeter.minValidRuns` (now, on the settings screen) |
| 31 | Which in-country object store and cloud provider? | Owner | None chosen. File-system store in development and demo; any deployment other than development, test or demo refuses to start without `OBJECT_STORE_IN_COUNTRY=attested`. | Start-up check `object_store_not_attested` (`src/platform/startup-checks.ts`, now); ADR 0008 |
| 32 | Does the transfer to the companies that process the data for the operator (hosting, speech and model vendors, the messaging provider) need its own consent tick? Added 2026-12-14 by the review of slice 1.2. | Lawyers | No separate tick. The consent wording `draft-2026-12-14.4` names these companies by category, as a placeholder for the lawyers; the consent screens show "Draft wording — awaiting legal review". A deployment other than development, test or demo refuses to start while a placeholder remains. | Placeholder in `src/modules/access/consent-versions/draft-2026-12-14.4.json`; start-up check `consent_text_draft`; the draft banner on the consent screens (now) |
| 33 | The consent's validity term, the operator's name, BIN and address, and the categories of processors. Added 2026-12-14 by the review of slice 1.2. | Lawyers; the owner names the legal entity | Placeholders in the wording v4; same refusal and banner as item 32. | As item 32 |
| 34 | Is "names and contact details are removed before sending; some details may remain" enough for the consent to a transfer abroad, or must the remaining details be listed? Added 2026-12-14 by the review of slice 1.2. | Lawyers | The sentence as written in wording v4. It is shown only while the foreign path is on, which it is not before slice 1.7. | Catalog key `consent.v3.crossBorder`; `tema.ai_switches()` (now) |
| 35 | Who is the second reviewer for a migration that touches the audit log? Three wait: `20261213110000`, `20261213150000` and `20261214190000`. Added 2026-12-14 by the review of slice 1.3. Two more since slice 1.4 (2026-12-14): `20261214231000` and `20261214231200`. | Owner names a person | Each passed the other steps of the procedure: additive only, a note in ADR 0007, and the verifier green against a checkpoint taken before it. ADR 0007 records that no second person has reviewed them. | ADR 0007 amendments; the security fix round after Stage 1 |

## 2026-12-13 — Stage 1 first, then the security fix round

The team offered a separate round to close the high and medium findings of the Stage 0 security check
(`docs/security/stage-0-check.md`) before Stage 1. The owner answered «Давай сразу этап 1 потом это запомни
главное»: build Stage 1 first, then the fix round, and do not lose it.

Decision:
- **Stage 1 starts now.** The fix round for the high and medium findings runs **after Stage 1 and before the
  pilot**. On the architecture page this is the date of open items O2, O3, O4, O5 and O8, and of the
  remaining parts of O9 and O10.
- **Conditions the team keeps** (working rule 5: the deferral is safe only while the system holds
  fictional data):
  1. No real personal data, real accounts or real service keys enter any deployment until the high and
     medium findings are closed, or the owner accepts a named finding in writing. Items already dated
     "before the pilot" or "before any production use" (O1, O6, the release-image part of O9, the
     secret-replacement procedure of O10) keep those dates.
  2. O7 (no secret scanner) is closed before Stage 1 adds any real service key.
  3. When a Stage 1 slice changes code that a finding names, the slice fixes that finding in passing and
     says so in its hand-over (for example DL-F05 in the security review of slice 1.1, which the plan
     already lists).
  4. The Stage 1 close-out report lists every security finding still open, with its date.

## 2026-12-12 — open questions raised by the Stage 0 review

No answers yet. Until each is answered the system takes the conservative reading stated here.

- **Rejection reasons hidden from the author.** The product invariant says a rejection always has
  a dictionary reason visible to the author (`PRODUCT.md` SEC-2), but the rejection-reason
  dictionary has a "shown to the author" switch (`DATA_MODEL.md`, `visible_to_author`). May a reason
  ever be hidden? Meanwhile: a new reason starts as shown, the list shows which ones are hidden, and
  the Stage 1 reject action must accept only reasons shown to the author. If the answer is "never",
  the column becomes `CHECK (visible_to_author)` and the switch goes away.
- **[LAWYERS] AI review: consent or notice?** The join form now asks the person to choose "review
  with AI" or "review without AI" (neither preselected), and only an explicit "with AI" is recorded
  as a granted `ai_processing` consent. Is AI analysis of a proposal a separate consent purpose, or is
  it covered by the AI notice plus the right to refuse (AI Law Art. 16(1)(6))? If the latter, the
  record becomes a preference, not a consent. Either way, cross-border transfer to the model vendor
  needs its own tick-box before Stage 1 sends any text abroad (research 03, Art. 7(6)).
- **Weight of the author's track record in the Tema-meter.** `PRODUCT.md` §8 item 4 says the
  track-record weight is "small and visible"; §9 says "equal weights across the 7 criteria". The draft
  settings follow §9 (weight 1 of 7). Which applies? The settings screen marks this weight as pending.
- **Approval of stage deadlines.** The draft stage deadlines and escalation roles (§9) live in the
  deadlines dictionary, which has no approval step; the screen labels every deadline "draft — to be
  approved". Should they move into the approvable settings document, or get their own approval?

## 2026-12-12 — co-brand with the parent brand

The owner asked for the parent brand of the holding to appear as "Powered by <parent brand>", using
its logo and colours "a little", and supplied the logo (`docs/private/brand/`, git-ignored). Three
Juice variants were measured (`docs/research/brand-directions.md`, "Co-brand round"). The owner
**delegated** the choice («Какой сам лучше считаешь, давай газ!») and needs the demo for the
holding's chief executive today.

Decision taken on the owner's behalf:

- Variant A. TEMA stays the product brand; the parent brand is a quiet "Powered by" lockup.
- The parent navy #0A214F becomes the product ink (it differs from the old ink #0C2C3A by 1.07:1).
- The accent stays amber #F2B233, not lime: navy with amber reads as institutional and construction,
  it is the token the app already uses, and it measures 8.33:1 against the navy.
- The parent brand's name and logo are deployment data (a git-ignored brand pack), never committed.

## 2026-12-12 — plan approved, Stage 0 started

The owner replied «Короче, полный газ!» ("In short, full throttle!") to the question whether the
Stage −1 plan is approved. Recorded as **approval of the plan as proposed**: the roadmap, the eleven
ADRs and the draft configuration in `PRODUCT.md` §9 (values stay "draft — to be approved" until the
owner or the named role approves each one). Stage 0 starts. If the owner meant something narrower,
this entry is the point to correct.

## 2026-12-12 — first answers (voice note, Russian)

| # | Question | Answer | Consequence for the design |
|---|---|---|---|
| 1 | Perimeter | First wave: three named groups (construction, diversified mining and metals, gold mining). Research all companies publicly linked to the two principal owners; add the largest assets. A fourth large metals asset is expected to join soon. More companies will be added later. | Company dictionary loaded from deployment data, informed by public research (`docs/private/`); adding a company must be a dictionary change, not a code change. Seed data in the repository stays fictional. |
| 2 | Pilot users | **Delegated.** Use the largest group's public structure as the reference; start small so it can be changed fast. | Pilot proposal in `PILOT.md`; roles and routing are configuration. |
| 3 | Who may submit | Anyone who has been given access. The holding issues an access code; the person enters it and an account (login and password) is created automatically. | Invite-code onboarding (`ADR 0010`); no open self-registration. |
| 4 | Volume and time per topic | **Delegated.** Model a standard topic, e.g. a diesel-fuel supply offer, and count the meetings mathematically. | Modelled baseline in `TIME_SAVINGS.md` §2a; topics per month still unknown — three scenarios. |
| 5 | Hosting | Cloud now; move to the holding's own servers later. | Everything runs in containers with no cloud-specific managed services, so the move is a redeploy, not a rewrite. Cloud provider and region still to be named. |
| 6 | External AI | Yes — Claude is the primary model. Also connect cheaper Chinese-developed models where possible; the system must be token-efficient. | Multi-provider `LlmProvider` with per-task routing and a policy by confidentiality level (`research/10`, `ADR 0004`). |
| 7 | WhatsApp | A WhatsApp number exists. Beta first, no full integration yet; later a task will be given to an agent to complete it. | Web form is the pilot channel. WhatsApp stays Stage 2, prepared as a self-contained task. |
| 8 | Rewards for authors | Yes, authors will receive money. | Reward accrual is recorded from the start; payout mechanics and the legal form need the holding's lawyers before any promise is shown to authors. |
| 9 | Integrations | Next stage; the chief of staff will lead it. | Stage 5; integration points kept behind interfaces. |
| 10 | Languages | Default English. Russian and Kazakh switchable. Every language of the world must be available. | EN default; EN, RU, KK human-reviewed; all other locales generated on demand and labelled "machine-translated, unreviewed". |
| 11 | SLAs and two-key threshold | **Delegated.** Propose durations per stage and a threshold. | Draft values in `PRODUCT.md` §9, marked "draft — to be approved". |
| 12 | Pilot sign-off | The top executive accepts the work personally; the product owner presents it to him. Deadline and budget not stated. | Demo scripts are written for a top-executive audience: mobile-first, three taps. Roadmap has no calendar dates yet. |

### Still open after this round

- Pilot deadline and budget.
- Which cloud provider and region is in use today (needed to confirm data stays in Kazakhstan).
- Topics per month (a range is enough).
- Whether Chinese-developed models may be called through their vendors' own APIs, or only when hosted outside China or self-hosted (recommendation in `ADR 0004`).
- 20–30 anonymised voice notes for the speech-to-text bake-off.
- Reward model: who is eligible, what triggers a reward, and its legal form.
