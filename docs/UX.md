# UX/UI concept

Status: **draft for owner review** (Stage −1). Requested by the owner before any application code.
Created 2026-12-12. All data on the screens is fictional; no real people or companies are shown.

Clickable canvas (private to the owner): https://claude.ai/artifact/7YxKr9u4VLB3AQKcjYc9Fq

The canvas is a design artefact, not application code. Its nine screens are phone-first (390 px wide),
interactive in Play mode, and switch between Russian, English and Kazakh. The preview opens in Russian
for the owner's review; the product default locale stays English (see `OWNER_DECISIONS.md`). The
Kazakh copy is a draft and is labelled as such on every screen.

## Screens

| # | Screen | Role | What it proves | Requirements |
|---|---|---|---|---|
| 1 | Today | Top executive | First screen answers three questions in order: what needs my decision, where the money is, what is stuck | DB-1 |
| 2 | Topic card | Executive, curator | Flags sit above the score; Tema-meter is labelled as AI advice with runs, confidence, reasons, quotes and sources; all seven criteria and the arithmetic are visible; log extract with chain status | TM-1…TM-8, SEC-1, L10N-5 |
| 3 | Decision | Executive, curator | Reject is blocked until a dictionary reason, a comment and a no-conflict declaration are given; the author preview shows exactly what the author will see | PL-2, PL-5, SEC-2, SEC-3 |
| 4 | Pipeline and money | Top executive | Funnel with conversion and median days per stage; expected (weighted) money never mixed with confirmed; rejection reasons; time model labelled as a model | DB-1 |
| 5 | Sign-in by code | Author | Single-use access code, consent, plain AI notice, option to be reviewed without AI | SEC-5, AI Law right to refuse |
| 6 | Voice and files | Author | One big record button, prompt of four things to say, files, confidentiality level chosen by the author | IN-1…IN-8 |
| 7 | Here is how we understood you | Author | Card built by AI with a source for every field; uncertain number is asked back; nothing is submitted before confirmation | IN-9, TM-4, TM-5 |
| 8 | My topics | Author | Stage, owner and deadline; what is needed from the author; a rejection with reason, comment, who and when | DB-3, SEC-2 |
| 9 | Messenger bot | Author (Stage 2) | Closed workflow: the bot refuses general questions and offers its three actions | ADR 0002 |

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

## Open points for the owner

- Tab bar has two sections (Today, Pipeline). A registry of all topics and a global log view are not drawn yet.
- Desktop layouts for the curator, the chief of staff (routing, dictionaries) and the auditor are not drawn yet.
- Criterion names follow `BRIEF.md`; band names and all numbers are the draft configuration from `PRODUCT.md` §9.
- The reward line on screen 8 is a placeholder until the reward model is decided.
