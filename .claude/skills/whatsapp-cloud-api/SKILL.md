---
name: whatsapp-cloud-api
description: Rules for building and changing the WhatsApp Business Platform (Cloud API) channel adapter - webhooks, media download, the 24-hour window, message templates, pricing, identity by business-scoped user ID, and the terms that keep the bot a narrow workflow. Use when touching src/channels/whatsapp, adding or changing a notification or template, handling a webhook payload, or answering questions about WhatsApp limits and policy.
---

# WhatsApp Cloud API

Verified facts and sources: `docs/research/01-whatsapp-cloud-api.md` (checked 2026-12-12).
Decision record: `docs/adr/0002-intake-channels.md`. Platform rules change often: before relying on a
number or a policy clause older than three months, re-open the official page and update the research file.

## Invariants (never break)

1. **Closed workflow only.** Intents: submit a topic, answer a clarification, confirm, ask status.
   Anything else gets the fixed redirect message. Never add open-ended question answering. Never call
   the bot an AI assistant in its name, profile or templates.
2. **Identity is the business-scoped user ID.** The phone number can be absent. Never use `from` as a
   phone number or as a primary key.
3. **A code in a link is attribution, never authentication.** The sender confirms what it resolved to.
4. **Media goes to our storage immediately.** The media URL lives about five minutes. Never echo
   document content back into the chat.
5. **Content minimisation:** C1 short card; C2 ID, title and link; C3 link only.
6. **Outside the 24-hour window only approved templates.** A feature that sends a notification is not
   done until its template exists and is approved in EN, RU and KK.
7. **Every flow offers a human contact.**
8. **No third-party SDK in the core.** Call the Graph API through our typed client.

## Webhook handling checklist

- [ ] Verify `X-Hub-Signature-256` (HMAC with the app secret) on the raw body before parsing.
- [ ] Respond fast; do the work in a job. Deliveries are retried for days.
- [ ] Idempotent by message ID; tolerate duplicates and out-of-order delivery.
- [ ] Record `last_inbound_at` on the channel identity; it drives the window.
- [ ] Handle the "user changed ID" system message by re-linking the identity.
- [ ] Log every inbound and outbound message reference in `OutboundMessage` / audit log, without content for C2 and C3.

## Cost awareness

Every message is charged per message, including free-form replies beyond the monthly free allowance.
Batch reminders into digests; never send one message per event.

## Adding a template

1. Add the message to the catalogs in EN, RU, KK (see the `i18n-workflow` skill).
2. Choose the category honestly (utility for status and reminders).
3. Submit all three languages; record template name, language, status and submission date in the template registry.
4. Fallback rule: if the recipient's language is not approved, send English and note it in the message log.

## Before Stage 2 starts

Legal answers on messenger data location and on passing message content to external AI vendors;
business verification; number registration. See the checklist in ADR 0002.
