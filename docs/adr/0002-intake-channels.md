# ADR 0002 — Intake channels: web form first, WhatsApp as a prepared second channel

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/01-whatsapp-cloud-api.md`](../research/01-whatsapp-cloud-api.md), [`research/03-kazakhstan-law-and-hosting.md`](../research/03-kazakhstan-law-and-hosting.md) §6

## Context

The brief names WhatsApp as the primary entry and a web form (PWA) as the fallback. The owner
decided on 2026-12-12 that WhatsApp starts as a beta without full integration and will be completed
later as a separate task. Research changed several assumptions:

- Meta charges **per message** in every category since 1 October 2026; free-form replies inside the
  24-hour window are free only for the first 1,000 service messages per number per month.
  Kazakhstan is its own market: utility, authentication and service USD 0.018, marketing USD 0.0604.
- The 24-hour window rule stands: free-form inside, approved templates outside. Templates are
  approved per language; Kazakh (`kk`) and Russian (`ru`) are supported.
- Users may no longer be identified by phone number: every webhook carries a business-scoped user
  ID and the phone can be absent.
- The official Node.js SDK was archived in June 2023.
- Cloud API message data is processed and kept (up to 30 days) on Meta infrastructure in the US and
  EU; there is no Kazakhstan storage region. Whether this is compatible with data localisation is a
  question for the holding's lawyers.
- The terms (now "Meta Terms for WhatsApp Business Platform", §4.7) prohibit AI as the *primary*
  functionality. A closed submission workflow with an LLM behind it is incidental use; the risk is
  low but classification is at Meta's discretion. Whether passing message content to external AI
  vendors is permitted sharing under §4.1(b) is unverified and needs legal review.
- Meta's messaging policy requires a clear escalation path to a human.

## Decision

1. **The web form (PWA) is the pilot channel and the system of record's front door.** It is hosted in
   Kazakhstan, works without any third party, and is the only channel for C2 and C3 topics and for
   files above messenger limits.
2. **All channels implement one `ChannelAdapter` port** (receive message, download media, send
   free-form, send template, capability flags, window state). The intake dialogue is a channel-neutral
   state machine; adapters only translate.
3. **WhatsApp is built in Stage 2 against the Graph API directly** with our own thin typed HTTP
   client. No third-party SDK in the core.
4. **Identity on WhatsApp is the business-scoped user ID**; the phone number is optional. The code in
   an entry link is attribution only; the sender must confirm what the code resolved to.
5. **The bot is a closed workflow**: fixed intents (submit, answer a clarification, confirm, status),
   a fixed redirect for anything else, a human contact in every flow, and it is never named or
   described as an AI assistant.
6. **Content minimisation by confidentiality**: C1 short card in chat; C2 ID, title and link; C3 link only.
   Media is copied to our storage on arrival and the bot never echoes document content back.
7. **Every outbound notification has an approved template in EN, RU and KK** before the feature that
   needs it ships; if the recipient's language is not approved, fall back to English and say so.
8. **Do not depend on WhatsApp Flows** in the MVP; use reply buttons and list messages.

## Consequences

- The pilot does not wait for Meta verification, template approval or the legal answer on
  messenger data location.
- Message cost is small but no longer zero; the agent's reminders and digests are budgeted per
  message and batched (one digest instead of many pings).
- Two dialogue front-ends must stay behaviourally identical; the shared state machine and one set of
  message catalogs enforce that.

## Stage 2 entry checklist (the future agent task)

1. Legal answers: messenger data location; §4.1(b) and external AI vendors; opt-in wording.
2. Business portfolio verified; number registered; display name approved.
3. Templates drafted and submitted in EN, RU, KK (status change, rework request, reminder, digest, decision).
4. Webhook endpoint with signature verification, idempotency by message ID, tolerance for duplicates and reordering.
5. Media download within the 5-minute URL lifetime, straight into our storage.

## Alternatives considered

- **WhatsApp first** (the brief): blocked by verification lead time and open legal questions; would delay the first working slice.
- **Telegram as the messenger**: simpler API and no per-message fees, but the owner's audience is on WhatsApp; the adapter port keeps it possible later.
- **A Business Solution Provider**: not required for direct Cloud API access and adds another data processor.
