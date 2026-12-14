# Owner Decisions Log

Answers of the product owner to the questions in section 14 of the brief. Newest first.
People are referred to by role. Real company names are kept out of the repository: they live in the
git-ignored `docs/private/` folder and, at runtime, in the deployment's dictionaries.
"Delegated" means the owner asked the team to propose a default that can be changed quickly.

## 2026-12-14 — open questions raised by the Stage 1 plan (§L items 20 to 31)

No answers yet. The Stage 1 plan (`docs/plans/stage-1.md` §L) raised these through its own defaults; items
1 to 19 of §L restate questions already open here or in the plan's header table. Until each is answered
the system runs on the default stated here. "Carried by" names the setting, policy, label or check that
holds the default, so an answer changes that one place; where it lands in a later slice, the slice is
named. Every default below is also labelled "draft — to be approved" where a person can see it. None
blocks Stage 1; items 27 and 31 sit behind production start-up refusals, so they block a pilot.

| # | Question | Who answers | Default meanwhile | Carried by |
|---|---|---|---|---|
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
