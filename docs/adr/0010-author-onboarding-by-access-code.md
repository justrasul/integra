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

## Consequences

- Every author has a sponsor, which later feeds the conflict-of-interest cross-check and the
  anti-gaming rules.
- The author's first three minutes include consent and one sign-in choice; the form keeps this to a
  single screen so the "three minutes" promise holds.

## Alternatives considered

- **One shared password for all partners:** no traceability, cannot be revoked for one person.
- **System-generated login and password delivered by messenger:** secrets in chat history; rejected.
- **Open registration with moderation:** contradicts the owner's decision and invites spam.
