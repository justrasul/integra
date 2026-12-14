# ADR 0010 — Author onboarding by issued access code

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** owner decision 3 in [`OWNER_DECISIONS.md`](../OWNER_DECISIONS.md)

## Context

The owner's model: anyone who has been given access may submit. The holding gives the person an
access code; the person enters it and an account is created automatically. There is no open
registration. This fits the product's "one door" principle: every author is traceable to the staff
member who let them in.

A shared, long-lived password would defeat that traceability and is easy to forward. An
auto-generated password sent over a messenger is a weak secret that people do not change.

## Decision

1. **Access codes are invitations, not passwords.** Each code is random, single-use by default,
   expires (draft: 14 days), and records who issued it, for whom (free-text label), for which
   company and with which maximum confidentiality level.
2. **Issuers:** curators and the protocol office. Issuing a code is an audited action; the issuer
   becomes the author's sponsor and is shown on the author's profile.
3. **Redeeming a code creates the account in one screen:** the person enters the code, their name and
   a phone number or e-mail, accepts the personal-data consent, reads the AI notice and chooses review
   with or without AI (neither preselected; only "with AI" is recorded as a granted AI consent, and the
   consent text version names the archived wording, `src/modules/access/consent-text.ts`), and sets their own
   sign-in method (passkey preferred; password with a one-time code otherwise). Nothing secret is
   generated on their behalf and sent in clear text.
4. **Multi-use codes exist for events and partner organisations**, with a use limit and an expiry,
   and every account created from them is linked to the code.
5. **Abuse controls:** rate limits per IP and per code, lock-out after failed attempts, codes revocable
   by the issuer or the protocol office, and an alert when one sponsor's authors show a spam pattern.
6. **The code is also what an entry link or QR carries.** Following the link pre-fills the code; in
   WhatsApp it is attribution only (see ADR 0002).
7. **Employees do not use codes** once staff single sign-on is connected; until then they are
   invited the same way with an employee flag.

## Implementation notes

- **2026-12-12, after the Stage 0 review** (security-05): the database keeps only an
  HMAC-SHA-256 of a code, keyed with a key derived (HKDF) from `AUTH_SECRET`, plus a short hint used
  to count failed guesses. A copy of the database alone is not enough to test candidate codes
  offline. The hash column is hidden from the application and auditor roles; only the redemption
  functions read it. Changing `AUTH_SECRET` therefore invalidates every unused code (they must be
  issued again). Each counted wrong guess and each lock-out is an audit
  entry (ADR 0007, Amendments).

## Amendment (Stage 1, slice 1.2)

Decided while building slice 1.2 on 2026-12-14 (`docs/plans/stage-1.md` slice 1.2 and §B.1; migration
`20261214100000_consent_v3`). Point 3 stays as decided; this adds:

- *Consent text v3.* The wording `draft-2026-12-14.3` adds voice recordings, retention and withdrawal, and a
  cross-border paragraph shown only while the foreign path is on. It is a draft with marked placeholders;
  its file records, per locale, the review state of the consent and AI-notice texts (`machine_draft` or
  `human_reviewed`) and the lawyers' state of the English wording. Production and staging refuse to start
  while any placeholder remains, the wording is not approved, or an offered locale is not human-reviewed
  (`src/platform/startup-checks.ts`); other deployments show the draft banners.
- *The database knows the versions.* `tema.consent_text_versions` holds every archived wording with its hash;
  the newest is current. A consent row must name the current version; a cross-border row is refused while
  the foreign path is off. Only the person withdraws, once, by setting `withdrawn_at`; the database writes the
  times. Each withdrawal is logged and entered in the rights register as an answered withdrawal request.
- *One AI choice.* "With AI / without AI" stays on the consent screen, neither option preselected, and is not
  asked again at submission. "With AI" is a granted `ai_processing` row, "without AI" a refused one; turning
  AI off later withdraws the granted row, and turning it on again writes a new row.
- *Re-acceptance.* A consent given under an older wording does not count: `tema.live_consents` reports no
  personal-data consent and AI processing `none` until the person re-accepts. Re-acceptance asks both
  questions again; the earlier AI choice is not carried over, because the wording it was given under changed.

**Review of slice 1.2 (2026-12-14).** Migrations `20261214120000` to `20261214150000`; what changed:

- *Consent text v4.* The wording `draft-2026-12-14.4` replaces `.3` as current, so everyone re-accepts once. It
  adds what research 03 lists as the minimum content of a consent and v3 lacked: the operator's BIN, financial
  details and details of related persons in the data list, the categories of third parties who process the data
  for the operator, no publication in public sources, and the validity term; all of these are placeholders for
  the lawyers. The AI notice and the "with AI" option name the tasks the consent covers (speech recognition,
  reading files, the draft card, clarifying questions, similar proposals, the check for hidden instructions,
  translation, the advisory score). Two promises were lowered to what the system does: names and contacts are
  removed before a transfer abroad, but some details may remain; the voice is not used to identify the person.
  Whether a transfer to the processors needs its own tick is a question for the lawyers (`docs/OWNER_DECISIONS.md`
  §L); the working default is no separate tick.
- *Withdrawal cascades.* Withdrawing the personal-data consent also withdraws the live AI and cross-border
  consents, each logged as `consent.withdrawn`, with one withdrawal request in the register. The wording says so.
- *Turning AI review on shows the notice first.* Cabinet → Privacy shows the AI notice, the wording of the "with
  AI" option and the draft banners above the button, so the person consents to the text they read.
- *One live personal-data consent per wording*, and the latest committed change wins (ADR 0004, review of slice
  1.2). A refused personal-data row is refused by the database (`TC006`).
- *A request is not refused yet.* A refusal needs a dictionary reason and a reply the person can read; both
  arrive in slice 1.3. Until then the database refuses the status `refused` and the screens offer "Answer" only.
- *Start-up check.* The web process and the worker refuse to start outside development, test and demo when the
  wording the code offers is not the one the database calls current (`consent_version_mismatch`).

## Consequences

- Every author has a sponsor, which later feeds the conflict-of-interest cross-check and the
  anti-gaming rules.
- The author's first three minutes include consent and one sign-in choice; the form keeps this to a
  single screen so the "three minutes" promise holds.

## Alternatives considered

- **One shared password for all partners:** no traceability, cannot be revoked for one person.
- **System-generated login and password delivered by messenger:** secrets in chat history; rejected.
- **Open registration with moderation:** contradicts the owner's decision and invites spam.
