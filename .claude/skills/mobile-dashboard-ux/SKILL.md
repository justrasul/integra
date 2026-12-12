---
name: mobile-dashboard-ux
description: Design rules for the mobile-first executive, curator and author screens - decision queue, funnel, money, stuck topics, the topic card and Tema-meter display. Use when designing or changing any dashboard, card, list or decision form, when choosing a chart, or when reviewing a screen for the top-executive demo.
---

# Mobile dashboard UX

Audience: a top executive on a phone, between meetings. Product rules: `docs/PRODUCT.md` section 3 and DB-1 to DB-5.

## Principles

1. **Three taps to a decision.** Queue item, card, decide. Anything longer is a defect.
2. **The first screen answers three questions:** what needs my decision, where is the money, what is stuck.
   In that order, top to bottom.
3. **One number, one meaning.** Every figure shows its unit, period and status (measured, expected, confirmed).
   Expected money is always shown as probability-weighted and labelled so; confirmed money is never mixed with it.
4. **AI output looks like advice.** The Tema-meter band and criteria are labelled as an AI assessment, sit next to
   their reasons and quotes, and never look like a verdict. Flags and "needs manual review" are more prominent than the score.
5. **Reasons before actions.** Reject requires a dictionary reason and a comment before the button enables.
6. **Show the original.** Machine-translated content carries a visible label and a "show original" toggle.
7. **No dead ends.** Every empty state says what will appear here and why it is empty.

## Layout rules

- Design at 360 px width first; desktop is the same content with more columns.
- Touch targets at least 44 px; primary action reachable by thumb at the bottom.
- Use logical CSS properties only (start/end, not left/right) so right-to-left locales work.
- Text can grow 40 % in translation: no fixed-width buttons, no truncated labels on primary actions.
- Numbers, dates and currencies always through the locale formatter; never concatenate.
- Isolate user-generated text direction so mixed-script content renders correctly.

## Charts

- Funnel: horizontal bars by stage with count, conversion to the next stage and median days in stage.
- Money: stacked bars by company and line, expected against confirmed, with a table view one tap away.
- No pie charts, no dual axes, no colour-only encoding. Every chart has a text summary for screen readers.
- Load the dataviz skill before writing chart code.

## The topic card (fits one phone screen before scrolling)

Title, company and line, the ask, expected amount, author and sponsor, Tema-meter band with top three reasons,
flags, current owner, deadline, next step, and the action bar.

## Review checklist

- [ ] Works at 360 px, in EN, RU, KK and one right-to-left locale, and in the pseudo-locale.
- [ ] Every action writes to the audit log and shows a confirmation.
- [ ] Confidentiality level is visible on every card and respected in previews and notifications.
- [ ] Loading, empty and error states exist.
