---
name: kz-data-compliance
description: Kazakhstan data-protection and AI-law rules as they constrain this system - storage inside Kazakhstan, consent and AI notice content, cross-border transfer to model APIs, automated-processing limits, voice recordings, retention, and the list of questions for the holding's lawyers. Use when designing or changing anything that stores, sends or displays personal data, adds an external API or vendor, changes the consent text, adds ratings or scoring of people, or chooses hosting.
---

# Kazakhstan data compliance

Evidence with article numbers and dates: `docs/research/03-kazakhstan-law-and-hosting.md` (checked 2026-12-12).
This skill is engineering guidance, not legal advice. Every item marked LAWYERS must be confirmed by
the holding's counsel before real personal data enters the system. Law changes: re-check the research
file's sources at the start of every stage.

## Working rules (the conservative reading)

1. **Storage in Kazakhstan.** Database, object storage, backups and logs holding personal data are in
   Kazakhstan. The rule binds the owner, the operator and third parties.
2. **Default: no personal data leaves Kazakhstan.** Before any call to a foreign API, text passes the
   in-country redaction gateway (names, national ID numbers, phones, e-mails, addresses, document and
   bank details tokenised; the token map stays in Kazakhstan). Every outbound call is recorded in the transfer ledger.
3. **Never sent abroad:** raw audio, original documents, the affiliation register, ratings, anything
   C2 or C3, anything classed as restricted-access data.
4. **Restricted data goes only to the self-hosted model path.**
5. **Consent at first submission** covers: purposes, data categories including voice recording,
   cross-border transfer (destinations and purpose), retention, withdrawal. Stored with text version,
   locale, channel and time. Withdrawal is honoured within the statutory period.
6. **AI notice and rights.** Tell the person the submission is analysed by an AI system, the result is
   advisory, a human decides, and how to get an explanation or to object. Support a manual-only review path.
7. **AI scores proposals, never people.** No LLM inference about a person's traits; no emotion or
   personality detection from voice or text. Ratings are deterministic statistics and need LAWYERS clearance.
8. **No fully automated decision** that affects a person's rights. The system recommends; a named human decides.
9. **Voice:** personal data, stored encrypted in its own bucket, deleted after the configured period;
   no voice biometrics.
10. **Breach readiness:** the notification deadline is short (one working day), so incident detection,
    an on-call contact and a prepared notice template are part of Stage 0.
11. **AI system dossier** is maintained: risk self-classification, autonomy level (low), model and
    vendor list, prompt and model versions, eval results, yearly risk review, incident log.

## Checklist for any new vendor or external API

- [ ] Where does it process and store data? Is any of it personal data after redaction?
- [ ] Retention, training-use and sub-processor terms read and recorded in `docs/DEPENDENCIES.md`.
- [ ] Added to the consent text and the transfer ledger if data crosses the border.
- [ ] Allowed confidentiality levels set in the AI data policy configuration.
- [ ] Sanctions and ownership question passed to the security service.

## Open questions

The numbered list for counsel is section 11 of the research file. Do not close one in code by
assumption; record the lawyer's answer with its date in `docs/OWNER_DECISIONS.md`.
