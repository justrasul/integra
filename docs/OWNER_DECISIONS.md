# Owner Decisions Log

Answers of the product owner to the questions in section 14 of the brief. Newest first.
People are referred to by role. Real company names are kept out of the repository: they live in the
git-ignored `docs/private/` folder and, at runtime, in the deployment's dictionaries.
"Delegated" means the owner asked the team to propose a default that can be changed quickly.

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
