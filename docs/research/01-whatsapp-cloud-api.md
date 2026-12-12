# 01 — WhatsApp Business Platform (Cloud API): primary-source research

- **Checked:** 2026-12-12. Every claim below was read on the cited page on that date unless marked **UNVERIFIED**.
- **Scope:** narrow workflow bot (proposal intake by voice note + attachments, up to 3 clarifying questions, summary confirmation, status, reminders/digests); LLM used server-side only.
- **Method:** Meta developer docs fetched as Markdown (`<page-url>.md`), index `https://developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt`. Legal pages were readable only through a summarising fetcher (direct HTTP returned 400), so legal quotes were reconstructed from short segments — **re-read the live page before relying on exact wording**.
- **Docs base** (abbreviated `DOCS` in prose only; sources are full URLs): `https://developers.facebook.com/documentation/business-messaging/whatsapp`
- Docs examples currently use Graph API `v27.0`.

Terminology changed in 2026: what was "WABA" is now split into a **WhatsApp account** (phone numbers, display name, usernames) and a **Messaging account** (templates, billing; the ID is still passed as `<WHATSAPP_BUSINESS_ACCOUNT_ID>`), both under a **business portfolio**.

---

## 1. Onboarding

### Findings
- **Direct integration is sufficient; no BSP required.** "If you are a direct developer and only access your own business data, you do not need to undergo App Review or obtain Advanced access for any permissions."
- Required assets: business portfolio, WhatsApp account, Messaging account, Meta business app (use case "Connect with customers through WhatsApp"), access token.
- **Token for production:** System User access token (Business Settings → System users). Assign the app (Manage app) and the WhatsApp/Messaging account, generate a token with `business_management`, `whatsapp_business_messaging`, `whatsapp_business_management`. Expiration is selectable. The dashboard's temporary token expires quickly — test only.
- **App must be in Live mode** to receive production webhooks.
- **Phone number requirements:** owned by you; has country and area code (no short codes); can receive a voice call or SMS; not already registered on WhatsApp (must be deleted there first); mobile recommended. Two-step PIN is mandatory.
- **Registration flow:** add in WhatsApp Manager → verify by `request_code` (SMS/VOICE) + `verify_code` → **register via API only**: `POST /<PHONE_NUMBER_ID>/register {messaging_product, pin}`. Max 10 registration requests per number per 72 h (error 133016).
- **Number caps:** 2 registered numbers for a new portfolio; 20 after business verification or after reaching the 2,000 messaging limit.
- **Deleting a number:** only in WhatsApp Manager, and not if paid messages were sent in the last 30 days.
- **Display name:** required at registration. Review is automatic and is triggered "when you reach a higher messaging limit". Result arrives via `phone_number_name_update` webhook (`name_status` APPROVED/DECLINED). Up to 10 changes per 30 days.
- **Business verification** is not a hard prerequisite to start, but it unlocks: 20 numbers, 6,000 templates (vs 250), the 2,000 messaging limit without the volume path, Official Business Account eligibility, and it is a stated prerequisite for Flows.
- **Kazakhstan:** not on the restricted list (restricted: Cuba, Iran, North Korea, Syria, Crimea/Donetsk/Luhansk). The pricing page lists "Kazakhstan (KZ) - 7" and "Russia (RU) - 7" as separate markets sharing calling code 7. No Kazakhstan-specific onboarding rule found.
- **Billing:** a payment method in Billing Hub is required; currency is fixed at Messaging account creation and cannot be changed (no KZT among the offered currencies).
- **API rate limits:** 200 requests/hour per app per Messaging account by default; 5,000/hour once a number is registered and active.
- **UNVERIFIED:** documents and timing for business verification of a Kazakhstan legal entity. Help-centre articles `facebook.com/business/help/2058515294227817` and `/595597942906808` ("scaled capabilities") returned only a title through the fetcher and HTTP 400 directly.

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started
- https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform
- https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions
- https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration
- https://developers.facebook.com/documentation/business-messaging/whatsapp/display-names
- https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts
- https://developers.facebook.com/documentation/business-messaging/whatsapp/support#country-restrictions
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing

### Impact on design
- Plan a direct Cloud API integration; no App Review, no BSP contract.
- Start business verification on day one — it is the long pole and gates templates count, limits and Flows.
- Use a dedicated number never used on WhatsApp; store the two-step PIN as a secret; keep a second number as standby (cap is 2 before verification).
- Pick the billing currency deliberately (irreversible) and attach a payment method before go-live, otherwise service messages beyond the free tier are not delivered.

---

## 2. Webhooks

### Findings
- **Endpoint:** public HTTPS with a valid CA-signed certificate (self-signed rejected). mTLS is supported; IP allow-listing is discouraged.
- **Verification handshake (GET):** `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` → respond `200` with the challenge value.
- **Event delivery (POST):** header `X-Hub-Signature-256: sha256=<HMAC-SHA256(raw body, app secret)>`. Validate against the **raw** bytes before parsing. Respond `200`.
- **Retries:** on any non-200, "delivery is retried immediately, then a few more times with decreasing frequency over the next 7 days"; dropped after 7 days. Duplicates are expected — **deduplicate by message ID**.
- **No replay API:** "There are no APIs for fetching historical webhook data."
- **Shape:** up to 1,000 updates batched per POST; payload up to 3 MB; delivery may be delayed or out of order; `timestamp` has 1 s resolution.
- **Performance expectation:** median response latency ≤ 250 ms, < 1% above 1 s; capacity for 3× outbound + 1× inbound volume. **No explicit hard timeout figure is published** (UNVERIFIED as a number).
- **Subscription:** App Dashboard → WhatsApp → Configuration; object `whatsapp_business_account`. Relevant fields: `messages`, `message_template_status_update`, `message_template_quality_update`, `template_category_update`, `account_update`, `account_alerts`, `business_capability_update`, `phone_number_name_update`, `phone_number_quality_update`, `security`, `user_preferences`.
- **Inbound message types:** `text`, `audio` (`voice: true` for voice notes, `mime_type` e.g. `audio/ogg; codecs=opus`, `sha256`, `id`), `document` (`filename`, `caption`, `mime_type`, `sha256`, `id`), `image`, `video`, `sticker`, `interactive` (`button_reply`, `list_reply`, `nfm_reply` for Flows), `button`, `contacts`, `location`, `reaction`, `order`, `system`, `unsupported`.
- **User edit/delete events are not delivered to Cloud-API-only numbers** (edit/revoke webhooks exist only for WhatsApp Business app coexistence).
- **Statuses:** `sent`, `delivered`, `read`, `played` (voice), `failed`. Keep the furthest status; never overwrite `failed`. Each status carries a `pricing` object `{billable, pricing_model: "PMP", type, category}`.
- **Identity:** the user's phone number may be absent from webhooks (usernames). A business-scoped user ID (BSUID) is always present — see section 10.
- Key error codes: 131047 (outside 24 h window), 130429 (throughput), 131056 (pair rate limit), 131026 (undeliverable), 131052 (inbound media not downloadable / too large), 132000/132001 (template parameter/language), 132015 (template paused), 131049 (per-user marketing limit).

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/audio
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/document
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/interactive
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
- https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput
- https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes

### Impact on design
- Webhook handler does only: verify signature on raw body → persist raw event idempotently (unique key = message/status ID) → `200`. All STT/LLM/media work is asynchronous.
- Because there is no replay API, the raw-event store is the system of record; an outage longer than 7 days loses data.
- Process by stored order with tolerance for out-of-order and duplicate delivery; status updates must be monotonic.
- A user cannot "correct" a submitted message by editing it — the bot will not see edits. The confirm-summary step is the correction mechanism.
- Handle `unsupported` and non-expected types with a fixed reply pointing to the web form.

---

## 3. Media

### Findings
- **Flow:** webhook gives media `id` → `GET /<MEDIA_ID>` returns `{url, mime_type, sha256, file_size, id}` → `GET <url>` with `Authorization: Bearer <token>`.
- **URL lifetime:** "Media URLs expire after 5 minutes"; on 404 request a new URL from the ID.
- **ID lifetime:** media IDs from webhooks are downloadable for **7 days**; IDs returned by the upload API last 30 days.
- **Size limits (brief's assumptions confirmed):**

| Type | Max | Formats |
|---|---|---|
| Audio | 16 MB | AAC, AMR, MP3, M4A, OGG (Opus codec only; mono) |
| Document | 100 MB | TXT, XLS, XLSX, DOC, DOCX, PPT, PPTX, PDF |
| Image | 5 MB | JPEG, PNG |
| Video | 16 MB | MP4, 3GP (H.264 + AAC) |
| Sticker | 100 KB static / 500 KB animated | WebP |

- Overall ceiling 100 MB; larger inbound media produce a webhook error 131052 instead of a downloadable ID.
- **Voice notes:** OGG container, Opus codec; inbound flagged `audio.voice = true`, `mime_type` example `audio/ogg; codecs=opus`.
- `sha256` is provided for integrity checking.
- Meta retains message data for at most 30 days.

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/audio-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/document-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/data-privacy-and-security
- https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes

### Impact on design
- Download media to own storage immediately in a background job (well inside 7 days), verify `sha256`, never store Meta URLs.
- A ~3 min Opus voice note is far below 16 MB; the STT pipeline must accept OGG/Opus (or transcode).
- All four target attachment types (PDF/DOCX/XLSX/PPTX) are supported up to 100 MB; still enforce own lower cap and MIME allow-list, and treat files as untrusted.
- On 131052, reply with the web-form upload link.

---

## 4. Customer service window

### Findings
- **Rule confirmed:** free-form (non-template) messages only within 24 h of the user's last message **or call**; the timer resets on each one. Outside the window only approved templates. Templates may also be sent inside the window.
- **Brief outdated — free-form replies are no longer free.** Service messages were free from 1 Nov 2024 to 30 Sep 2026 and are **charged per delivered message since 1 Oct 2026**, with a **free tier of 1,000 service messages per business phone number per month** (no rollover; resets at 00:00 in the Messaging account timezone). Without a payment method, messages beyond the free tier are not delivered.
- **Brief outdated — utility templates inside an open window are no longer free.** They were free from 1 Jul 2025 to 30 Sep 2026; since 1 Oct 2026 the pricing type is `regular` (charged).
- **Free entry point window:** opens only when a user arrives via a **Click-to-WhatsApp ad** (Android/iOS) and the business replies within 24 h; "The FEP window may remain open for up to 7 days" (the brief's 72 h is wrong). All message categories are free inside it. **Not applicable to `wa.me`/QR entry.**
- Opt-in is still required for business-initiated messaging.
- Meta notes a known issue: in rare cases a reply within the window is rejected.
- Other limits: text body max 4,096 characters; delivery order between messages is not guaranteed; default message TTL 30 days.
- Pair rate limit: 1 message per 6 s to the same user sustained (bursts of up to 45 allowed, then throttled; error 131056).

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform

### Impact on design
- Track `last_inbound_at` per user; the sender chooses free-form (inside window) or template (outside) and falls back to a template on 131047.
- Budget per message, not "free inside the window". Minimise message count: one consolidated reply instead of several, one summary message, combine the clarifying question with buttons.
- Count delivered service messages per number per month against the 1,000 free tier; alert before it is exhausted.
- Inside an open window prefer a free-form message over a utility template (same list rate in Kazakhstan, but free-form draws on the free tier).
- Reminders, status notifications and digests will normally fall outside the window → utility templates, paid.

---

## 5. Templates

### Findings
- **Categories:** marketing, utility, authentication. Utility must be non-promotional and either specific to/requested by the user or essential. Mixed or unclear content is classified as marketing.
- **Approval:** automated plus manual review; "it can take up to 24 hours". Result via `message_template_status_update`. Appeals are decided within 24 h. Max 100 template creations per hour per Messaging account.
- **Languages:** each language version is a separate template (same name allowed), reviewed separately and counted toward the limit. Meta does not translate. **Russian `ru`, Kazakh `kk`, English `en`/`en_US`/`en_GB` are all in the supported-languages table.**
- **Limits:** 250 templates (unverified portfolio) / 6,000 (verified with approved display name).
- **Format:** name ≤ 512 chars, lowercase alphanumeric and underscore. Parameters `named` (`{{first_name}}`) or `positional` (`{{1}}`), each with an example value. Header text ≤ 60 chars; body ≤ 1,024; footer ≤ 60. Up to 10 buttons (quick reply label ≤ 25 chars; URL; phone; copy code; FLOW; `REQUEST_CONTACT_INFO`); more than 3 buttons collapse into "See all options".
- **Common rejection causes:** body starting or ending with a parameter, non-sequential parameters, too many parameters relative to text length, duplicate of an existing body+footer.
- **Quality:** GREEN/YELLOW/RED/UNKNOWN. At RED: paused 3 h, then 6 h, then disabled. Sends of a paused template fail with 132015.
- **Pacing:** applies to marketing and, after a utility template has been paused, to utility templates for 7 days (`held_for_quality_assessment`).
- **Re-classification:** a template submitted as utility but judged marketing is approved **as marketing** (default since 9 Apr 2025). Existing templates are re-checked continuously; category changes arrive via `template_category_update` (`previous_category`, `new_category`, `correct_category`) with 1-day notice — or none after a misuse warning. Review can be requested within 60 days.
- The same doc also states mismatched categories are updated "on the first day of the next month" — an internal inconsistency; treat the shorter notice as the operative one.
- **Misuse escalation:** warning → utility rate limiting (131064) → utility restriction for 7/30 days (all utility treated as marketing) → portfolio-level restriction.

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-quality
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pacing
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/template_category_update
- https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts

### Impact on design
- Template set = (reminder, status change, digest, clarification nudge) × (`ru`, `kk`, optionally `en`); each submitted and tracked separately. Budget at least 1–2 days of lead time per template.
- Keep wording strictly transactional and tied to the user's own proposal; a "digest" that reads as a newsletter risks marketing classification at 3.4× the price in Kazakhstan.
- Subscribe to `message_template_status_update`, `message_template_quality_update`, `template_category_update`; store per-template status/category and alert on change; the sender must skip paused templates.
- Parameters must sit mid-sentence; store example values with the template definition in the repo.

---

## 6. Pricing

### Findings
- **Model:** per-message pricing since **1 Jul 2025** (conversation-based pricing is deprecated). Charged only on delivery. User-to-business messages are free.
- **Categories:** marketing, utility, authentication (templates), service (non-template), plus Meta Business Agent (Meta's own AI agent product, token-priced — not relevant here).
- **Free:** (a) everything in a free entry point window (ads only); (b) first 1,000 service messages per number per month. Nothing else.
- **Kazakhstan is its own rate-card market since 1 Oct 2026** ("Moved out of 'Other' region"; utility/authentication rates increased). It is not in "Rest of Central & Eastern Europe".
- **USD list rates per delivered message, Kazakhstan, effective 1 Oct 2026** (official rate-card spreadsheet linked from the pricing page):

| Marketing | Utility | Authentication | Authentication-international | Service |
|---|---|---|---|---|
| $0.0604 | $0.0180 | $0.0180 | $0.1600 | $0.0180 |

- The rate card published for 1 Jan 2027 shows the same Kazakhstan values.
- **The rate is determined by the recipient's country calling code**, not the business's location. For comparison: Russia $0.0802 / $0.04 / $0.04 (service $0.04); "Other" utility $0.0077.
- **Volume tiers** (utility and authentication only, per portfolio per month): Kazakhstan list rate applies to the first 80,000 utility messages.
- **Change cadence:** rate changes only on 1 Jan / 1 Apr / 1 Jul / 1 Oct, with 1 month notice for rates and 6 months for model changes.
- Rate-card file links are signed and expire; cite the pricing page section instead.

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing (sections `#rate-cards-and-volume-tiers`, `#effective-october-1-2026`, `#free-tier-of-monthly-service-messages`)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages
- https://business.whatsapp.com/products/platform-pricing#rates

### Impact on design
- Unit economics for a Kazakhstan recipient: every bot reply beyond the monthly free tier and every reminder/status template costs $0.018; anything classified marketing costs $0.0604.
- Rough per-proposal cost: ~6–10 bot messages in-window (free while under 1,000/month, else ~$0.11–0.18) plus N out-of-window notifications × $0.018.
- Store the `pricing` object from each status webhook for reconciliation; do not hard-code rates — load from config and review quarterly.
- Recipients with non-KZ numbers are billed at their own market's rate.

---

## 7. Messaging limits and throughput

### Findings
- **Messaging limit** = number of unique users who can be sent messages **outside a customer service window** in a rolling 24 h. Replies inside a window do not count.
- **Set at business-portfolio level** (since 7 Oct 2025) and shared by all numbers.
- **Tiers:** 250 (new) → 2,000 → 10,000 → 100,000 → unlimited. There is no 1,000 tier.
- **250 → 2,000:** business verification, or 2,000 delivered template messages to unique users within 30 days at high quality.
- **Above 2,000:** automatic when quality is high and at least half the current limit was used in the last 7 days; applied within 6 hours.
- A quality drop no longer lowers the limit.
- **Throughput:** 80 messages/s per number by default (inbound + outbound); auto-upgrade to 1,000 mps at the unlimited tier. Error 130429 when exceeded.
- **Pair rate limit:** see section 4.

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
- https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput
- https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform

### Impact on design
- For an internal intake tool the binding constraint is the initial **250 unique out-of-window recipients per 24 h** (digests/reminders to many partners on one day). Complete business verification before any broadcast-style digest.
- Throughput (80 mps) is irrelevant at this scale; implement a simple outbound queue with backoff on 130429/131056 and per-recipient spacing.

---

## 8. AI-provider terms

### Findings
- **Brief's document name is outdated.** `https://www.whatsapp.com/legal/business-solution-terms` now redirects to **"Meta Terms for WhatsApp Business Platform"**, "Last Modified: September 23, 2026".
- **Clause §4.7 "AI Providers"** (short quotes; reconstructed from fetched segments):
  - Providers of AI/ML technologies, "including but not limited to large language models, generative artificial intelligence platforms, general-purpose artificial intelligence assistants", are "strictly prohibited from accessing or using the WhatsApp Business Platform … for the purposes of providing, delivering, offering, selling, or otherwise making available such technologies when such technologies are the primary (rather than incidental or ancillary) functionality being made available for use, as determined by Meta in its sole discretion".
  - "you may retain an AI Provider as your Solution Provider."
  - You may not allow WhatsApp Business Platform Data "to be used to create, develop, train, or improve any machine learning or artificial intelligence systems"; exception: you "may use WhatsApp Business Platform Data to fine-tune an AI Model that is for your exclusive use".
- **§4.1(b):** prohibits to "share, transfer, sell, license, or distribute WhatsApp Business Platform Data … to any third parties, except to a Solution Provider in accordance with these Terms".
- **Effective date confirmed:** Meta's AI-provider pricing page states the terms were "updated on January 15, 2026" and that from that date AI Providers may offer general-purpose assistants only "where Meta is legally required to permit this use case". The Italian authority's release states the terms were introduced 15 Oct 2025 and fully effective 15 Jan 2026.
- **Carve-outs now exist** (general-purpose assistants permitted, with a dedicated pricing category): Italy from 16 Feb 2026; EEA and Brazil from 11 Mar 2026; Türkiye from 15 Oct 2026. **Kazakhstan is not among them**, so the prohibition applies in full there.
- **Business Messaging Policy** (last updated 23 Sep 2026): automation is allowed in the 24 h window but the business "must also have available prompt, clear, and direct escalation paths" (human agent, phone, email, web form, etc.).
- The pricing page describes service messages as possibly "powered by a 3rd-party AI solution or people" — i.e. AI-assisted business bots are an acknowledged use.
- **Regulatory timeline (primary sources):**
  - Italy (AGCM), 24 Dec 2025: interim measures ordering suspension of the terms' AI-provider exclusion.
  - Brazil (CADE), 4 Mar 2026: tribunal upheld an interim measure suspending the new terms.
  - European Commission, 9 Jun 2026 (IP/26/1276, case AT.41034): interim measures ordering Meta to restore third-party AI assistants' access on pre-15-Oct-2025 terms pending a final decision.
- **Assessment for this project:** a proposal-intake bot of a corporate group, where an LLM structures and scores submissions server-side, is not an "AI Provider" offering AI as the primary functionality — the LLM is incidental. Risk is **low but not zero**, because classification is "in Meta's sole discretion".
- **UNVERIFIED:** whether sending message content to an external LLM/STT vendor is compatible with §4.1(b) without that vendor qualifying as a "Solution Provider" — needs legal review. The "AI-enabled phone numbers" doc page is listed in the index but could not be opened.

### Sources (checked 2026-12-12)
- https://www.whatsapp.com/legal/business-solution-terms → redirects to https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers
- https://business.whatsapp.com/policy → redirects to https://whatsappbusiness.com/policy/
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- https://en.agcm.it/en/media/press-releases/2025/12/A576
- https://www.gov.br/cade/en/matters/news/cade-upholds-interim-measure-against-whatsapp
- https://ec.europa.eu/commission/presscorner/detail/en/ip_26_1276

### Impact on design
- Keep the bot a **closed workflow**: fixed intents (submit, answer clarification, confirm, status), no open-ended Q&A, off-topic input gets a fixed redirect. Never describe it as an "AI assistant" in the display name, profile or templates.
- LLM/STT vendors must be contractually barred from training on the data (no-training, minimal retention); do not use WhatsApp-derived content to train shared models.
- Provide a human escalation path in every flow (contact/email/web form) — required by policy.
- Keep the web form (PWA) as a fully functional alternative channel so a Meta policy decision cannot stop intake.
- Get legal sign-off on §4.1(b) before sending content to third-party AI APIs.

---

## 9. Entry links

### Findings
- **Format:** `https://wa.me/<number>` with the full international number, digits only; prefilled text via `https://wa.me/<number>?text=<urlencoded text>`. "The pre-filled message will automatically appear in the text field of a chat."
- **The prefilled text is only a draft in the user's input field** — the user can change or delete it before sending (inference from the documented behaviour; not stated explicitly). It arrives as an ordinary `text` message with no marker that it came from a link.
- **Managed QR codes / short links** (`POST /<PHONE_NUMBER_ID>/message_qrdls`): returns `code`, `deep_link_url` (`https://wa.me/message/<CODE>`) and a QR image (SVG/PNG). Prefilled message ≤ **140 characters**; max **2,000** codes per number; editable and deletable; no expiry; **no analytics**. Short links hide the phone number.
- Any QR generator can encode a plain `wa.me/...?text=` URL; the managed API is optional.
- `referral` data in webhooks exists only for Click-to-WhatsApp ads, not for links/QR.
- Ice breakers (up to 4, ≤ 80 chars) are suppressed when the user arrives with prefilled text.
- **UNVERIFIED:** maximum length of `?text=` on plain `wa.me` links (not published).

### Sources (checked 2026-12-12)
- https://faq.whatsapp.com/5913398998672934
- https://developers.facebook.com/documentation/business-messaging/whatsapp/qr-codes
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/conversational-components
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages

### Impact on design
- A code in the prefilled text is **attribution/routing only, never authentication**: it can be edited, forwarded, reused or guessed.
- Use opaque, random, short-lived, preferably single-use codes; keep the whole prefilled text ≤ 140 chars so one format works for both plain links and managed QR codes.
- Bind the session to the sender identity from the webhook (BSUID, phone if present), show the user what the code resolved to ("Submitting as partner of X?") and require confirmation.
- Missing or altered code → generic flow, not an error.
- Per-source static QR codes fit within 2,000 per number; per-proposal codes should be plain generated `wa.me` URLs.

---

## 10. Other

### Findings
- **Reply buttons:** max 3; title ≤ 20 chars; body ≤ 1,024; footer ≤ 60; optional text/image/video/document header.
- **List messages:** max 10 rows total across up to 10 sections; button label ≤ 20; row title ≤ 24, description ≤ 72; body ≤ 4,096.
- **CTA URL button:** body ≤ 1,024; label ≤ 20.
- **Typing indicator:** sent together with mark-as-read; clears on reply or after 25 s.
- **Flows:** sent as an interactive message inside the window or via a template FLOW button; completion arrives as `interactive.nfm_reply` with `response_json` (correlate by `flow_token`). Prerequisite: "You will need to verify your business and maintain a high message quality." Flow JSON versions are deprecated on a schedule.
- **Opt-in:** required before business-initiated messages; must name the business and state that the person agrees to receive messages; collection method is free (web, paper, in-thread). It no longer has to be WhatsApp-specific.
- **User identity (new in 2026):** WhatsApp usernames are rolling out; a user's phone number can be **omitted** from webhooks. Every webhook carries a **business-scoped user ID (BSUID)**, scoped to the business portfolio; it changes if the user changes their number (system message with the previous ID). Sending to a BSUID is supported via the `recipient` field. A `REQUEST_CONTACT_INFO` button can ask the user to share their number. Supporting BSUIDs is stated as required for directly-integrated businesses.
- **Data handling:** Meta acts as data processor; Cloud API terminates encryption at Meta (messages are not end-to-end encrypted to the business). Message data retained ≤ 30 days. Data centres: US, Denmark, Sweden, Ireland.
- **Local storage (data-at-rest region):** AU, ID, IN, JP, SG, KR, DE (EU), CH, GB, BR, BH, ZA, AE, CA. **No Kazakhstan region.** Must be set per number before registration.
- **Official Node.js SDK is dead:** `WhatsApp/WhatsApp-Nodejs-SDK` — "archived by the owner on Jun 7, 2023", read-only. Meta states third-party SDKs are "not maintained or endorsed by Meta". Current official artefacts: OpenAPI spec and Postman collection.
- **Enforcement:** policy violations lead to escalating messaging blocks (1–30 days) up to account disablement, signalled via `account_update`.

### Sources (checked 2026-12-12)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-cta-url-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/typing-indicators
- https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/gettingstarted
- https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/sendingaflow
- https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/flowswebhooks
- https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
- https://developers.facebook.com/documentation/business-messaging/whatsapp/data-privacy-and-security
- https://developers.facebook.com/documentation/business-messaging/whatsapp/local-storage
- https://www.facebook.com/legal/Meta-Hosting-Terms-Cloud-API
- https://github.com/WhatsApp/WhatsApp-Nodejs-SDK
- https://github.com/meta/openapi
- https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement

### Impact on design
- **Data model:** primary key for a WhatsApp identity is the BSUID; phone number is an optional, nullable attribute. Handle the "user changed ID" system message by re-linking. Do not assume `from` is a phone number.
- Use reply buttons for confirm/edit/cancel and yes/no clarifications; lists for choices of 4–10 options. Do not depend on Flows for the MVP (verification prerequisite, version churn).
- Write a thin in-house HTTP client against the Graph API (typed from the OpenAPI spec); do not adopt the archived SDK or an unofficial one as a core dependency.
- Message content transits and rests on Meta infrastructure outside Kazakhstan; if a local data-residency requirement applies, WhatsApp cannot satisfy it — minimise what the bot echoes back and keep the system of record in own storage. Legal check needed.
- Record opt-in (who, when, wording, channel) at first contact and before any template is sent.

---

## Deviations from the brief's assumptions

Rows 1–6 contradict or qualify statements in the brief. Rows 7–12 are points the brief left open or that common pre-2026 knowledge gets wrong.

| # | Brief assumed (1–6) / common assumption (7–12) | Actual (checked 2026-12-12) |
|---|---|---|
| 1 | Free-form replies inside the 24 h window are free | Charged per message since 1 Oct 2026; only the first 1,000 service messages per number per month are free. Kazakhstan rate $0.018 |
| 2 | Utility templates inside an open window may be free | Free only 1 Jul 2025 – 30 Sep 2026; charged since 1 Oct 2026 |
| 3 | Free entry point window e.g. 72 h | Up to 7 days, and only via Click-to-WhatsApp ads — does not apply to `wa.me`/QR entry |
| 4 | Kazakhstan priced as part of a region | Standalone market since 1 Oct 2026: marketing $0.0604, utility/authentication/service $0.018 |
| 5 | Terms are the "WhatsApp Business Solution Terms" | Renamed "Meta Terms for WhatsApp Business Platform" (last modified 23 Sep 2026); AI clause is §4.7. Effective date 15 Jan 2026 confirmed |
| 6 | AI-provider ban is uniform | Carve-outs for Italy, EEA, Brazil, Türkiye after regulatory action; not for Kazakhstan |
| 7 | Users are identified by phone number | Phone may be absent (usernames); BSUID is the stable identifier and must be supported |
| 8 | Account = WABA | Split into WhatsApp account + Messaging account under a business portfolio |
| 9 | Messaging limits per number, with a 1,000 tier | Per business portfolio; 250 → 2,000 → 10,000 → 100,000 → unlimited; counts only out-of-window recipients |
| 10 | An official Node.js SDK may be usable | Archived 7 Jun 2023; use the Graph API directly |
| 11 | App review / BSP may be needed | Neither is needed for a direct developer using own data |
| 12 | Pricing possibly per conversation | Per message since 1 Jul 2025 |

**Confirmed as assumed:** audio 16 MB; documents 100 MB; PDF/DOCX/XLSX/PPTX supported; voice notes are OGG/Opus; 24 h window rule (free-form inside, templates outside); Kazakh `kk` and Russian `ru` template languages; `X-Hub-Signature-256` HMAC with app secret; prefilled link text is not trustworthy.

---

## Open questions / unverified

1. **Business verification for a Kazakhstan legal entity** — required documents, accepted registries, timing. Help-centre pages could not be read (title only / HTTP 400). Needs a human to open Business Settings → Security Centre.
2. **"Scaled capabilities" phone-number requirement** — the linked help article could not be read.
3. **§4.1(b) vs. external LLM/STT vendors** — whether passing message content to a third-party AI API is permitted sharing. Legal review required.
4. **Verbatim legal wording** — quotes in section 8 were reconstructed from short fetched segments; re-read the live terms page before quoting externally.
5. **"AI-enabled phone numbers" documentation page** — listed in the docs index, not retrievable; may contain additional rules for bots that use AI.
6. **Webhook response timeout** — no hard number published; only latency targets (median ≤ 250 ms, < 1% above 1 s).
7. **`wa.me ?text=` maximum length and explicit editability statement** — not published; editability is inferred from "appears in the text field".
8. **Template category-update timing** — the categorisation doc gives both "1 day notice" and "first day of the next month".
9. **+7 numbers** — the pricing page lists Kazakhstan and Russia separately under calling code 7; how the split is determined (number range) is not documented. Verify on first invoices via the `pricing` webhook object.
10. **Data residency** — whether Kazakhstan personal-data localisation rules permit processing proposal content via Meta's infrastructure (no KZ storage region). Outside the scope of Meta docs.
11. **Not read in depth:** per-user marketing template limits, Flows data-endpoint encryption details, calling API.
12. **Secondary-source only (not opened as primary):** later developments in the Brazilian case (fines, court suspension) reported by press.
