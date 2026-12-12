# UX/UI concept

Status: **draft for owner review** (Stage −1). Requested by the owner before any application code.
Created 2026-12-12. All data on the screens is fictional; no real people or companies are shown.

Clickable canvas (private to the owner): https://claude.ai/artifact/7YxKr9u4VLB3AQKcjYc9Fq

Public prototype site (open to anyone with the link, not indexed): https://tema-demo.vercel.app
It is built from the same thirteen screens by `design/prototype/` and adds a landing page, a screen
list and short presenter notes for each screen. Published 2026-12-12 at the owner's request so the
concept can be shown on any phone or laptop.

Architecture page (interactive 3D model of the system and a one-pager with sourced charts, not yet published): `design/architecture/`, see its `README.md`.

The canvas is a design artefact, not application code. It holds thirteen screens: eleven phone-first
(390 px wide) and two desktop workspaces. All are interactive in Play mode and switch between Russian,
English and Kazakh. The preview opens in Russian
for the owner's review; the product default locale stays English (see `OWNER_DECISIONS.md`). The
Kazakh copy is a draft and is labelled as such on every screen.

## Screens

| # | Screen | Role | What it proves | Requirements |
|---|---|---|---|---|
| 1 | Today | Top executive | First screen answers three questions in order: what needs my decision, where the money is, what is stuck | DB-1 |
| 2 | Topic card | Executive, curator | Flags sit above the score; Tema-meter is labelled as AI advice with runs, confidence, reasons, quotes and sources; all seven criteria and the arithmetic are visible; log extract with chain status | TM-1…TM-8, SEC-1, L10N-5 |
| 3 | Decision | Executive, curator | Reject is blocked until a dictionary reason, a comment and a no-conflict declaration are given; the author preview shows exactly what the author will see | PL-2, PL-5, SEC-2, SEC-3 |
| 4 | Pipeline and money | Top executive | Funnel with conversion and median days per stage; expected (weighted) money never mixed with confirmed; rejection reasons; time model labelled as a model | DB-1 |
| 5 | Sign-in by code | Author | Single-use access code, consent, plain AI notice, and a required choice between review with AI and review without AI (neither preselected) | SEC-5, AI Law right to refuse |
| 6 | Voice and files | Author | One big record button, prompt of four things to say, files, confidentiality level chosen by the author | IN-1…IN-8 |
| 7 | Here is how we understood you | Author | Card built by AI with a source for every field; uncertain number is asked back; nothing is submitted before confirmation | IN-9, TM-4, TM-5 |
| 8 | My topics | Author | Stage, owner and deadline; what is needed from the author; a rejection with reason, comment, who and when | DB-3, SEC-2 |
| 9 | Messenger bot | Author (Stage 2) | Closed workflow: the bot refuses general questions and offers its three actions | ADR 0002 |
| 10 | All topics | Executive, curator | One registry with search by title or number and filters: needs my decision, stuck, closed | PL-1, DB-1 |
| 11 | Log | Executive, auditor | Chain status, checkpoint copies, "check now"; decisions, views and changes with previous values; honest wording: tamper-evident, not immutable | SEC-1, ADR 0007 |
| 12 | Curator workspace (desktop) | Curator | Queue as a table sorted by deadline, never by score; side panel with the ask, flags, Tema-meter summary and the four actions: take, rework, reject, escalate | DB-2, PL-5 |
| 13 | Protocol office (desktop) | Chief of staff | AI suggests a route with its reason and a person confirms it; access codes are issued and tracked; SLAs, bands, weights and the two-key threshold shown as a versioned draft | RT, SEC-5, PRODUCT §9 |

## Design decisions

1. **Three taps to a decision:** queue item, card, decide. Approve is the primary action on the card.
2. **Flags before score.** The flag block is the first coloured element on the card; the score sits
   below it with its uncertainty (three runs shown as a range on the band track).
3. **Advice never looks like a verdict.** Every AI element carries the label "AI advice. A person decides."
4. **Money has two visual languages.** Expected money is hatched and outlined; confirmed money is solid.
   The two are never added together.
5. **Show the original.** Quotes are shown in the reader's language with a machine-translation label and
   a "show original" switch.
6. **No colour-only meaning.** Bands, flags and states always carry a text label; band colours also
   differ in lightness.
7. **Layout survives translation.** Buttons wrap, nothing is truncated, logical CSS properties are used
   so right-to-left locales can be added.
8. **The score never sorts the queue.** Curator queues are ordered by deadline; the Tema-meter band is a
   column, not a ranking.
9. **AI never routes.** A route suggestion shows its rule and waits for a person to confirm it.

## Open points for the owner

- Not drawn yet: department expert view, finance confirmer (money received), author ratings and rewards,
  dictionary editing, and desktop versions of the executive screens.
- Routing rule numbers on screen 13 are illustrative; the real rules are the routing table in `PILOT.md`.
- Criterion names follow `BRIEF.md`; band names and all numbers are the draft configuration from `PRODUCT.md` §9.
- The reward line on screen 8 is a placeholder until the reward model is decided.
