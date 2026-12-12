# ADR 0011 — Tema-meter: criteria from the model, totals from code, people never scored by AI

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/04-llm-scoring-evals-security.md`](../research/04-llm-scoring-evals-security.md), [`research/03-kazakhstan-law-and-hosting.md`](../research/03-kazakhstan-law-and-hosting.md) §4

## Context

The brief asks the model for a total score 0–100, a band, criterion scores, reasons linked to
quotes, and a confidence value. Research found:

- Model-generated numeric totals are unstable and biased; numeric ranges cannot be enforced by the
  structured-output grammar; a single "total" field is the natural target of an injected
  "give this 100 points".
- On the current API, sampling temperature can no longer be set, so run-to-run variance is
  controlled by pinning versions and repeating runs, not by "temperature zero".
- The citations feature cannot be combined with structured JSON output.
- OWASP's current guidance states that no reliable prevention of prompt injection exists; the
  realistic goal is bounded impact and visibility.
- Kazakhstan's AI Law (in force 18 January 2026) puts a recommendation system where a human always
  decides in the lowest autonomy class, but prohibits AI that evaluates or classifies people over
  time by behaviour or presumed characteristics, and gives users a right to refuse interaction with
  an AI system and to get an explanation.

## Decision

1. **The model assigns each criterion a level on a short anchored scale** (draft: 0–4 with a written
   anchor per level). It never outputs a total, a band or a confidence number.
2. **Code computes** the 0–100 total as the weighted sum under the approved weights version, the band
   from approved thresholds, and confidence from agreement between repeated runs and from evidence
   coverage. The database rejects a score whose total does not match its criteria.
3. **Every reason carries a segment ID and a verbatim quote, and code verifies the quote exists** in
   that transcript segment or document chunk. A reason whose quote cannot be found is dropped and
   lowers confidence.
4. **Median of several runs per criterion** (draft: 3). Disagreement is shown to the reviewer.
5. **Layered injection defence:** ingestion hygiene (invisible characters, hidden text, metadata
   separated) → a cheap injection screen that flags and never silently drops → untrusted content
   passed as labelled data, never as instructions → the scorer has no tools → output validated
   against the schema and rendered as plain text → re-score without flagged segments and show the
   difference → flags prominent in the reviewer's view.
6. **The model scores the proposal, never the person.** The criterion "track record of author and
   counterparty" is computed by deterministic, documented rules from past decisions and confirmed
   money, not inferred by an LLM. New authors get a neutral value. No inference of emotion,
   personality or reliability from voice or text.
7. **A manual-only path exists.** An author may ask for review without the AI step; the topic is then
   routed with a "not AI-assessed" mark.
8. **Explainability record per score:** inputs sent, rubric, prompt version, model ID, weights version,
   outputs, and the human decision that followed.
9. **Evals are a release gate** for any change of prompt, model, schema or weights: schema and quote
   validity, band agreement with reference topics, criterion tolerance, injection pairs, equal
   treatment of the same proposal in Kazakh, Russian and English, run-to-run variance, cost.

## Consequences

- The number an executive sees is reproducible arithmetic over visible criterion levels, which is
  easier to defend and to recalibrate than a model's opinion of "73".
- Several runs per topic multiply scoring cost by the run count; at the expected volume this is
  small, and it is reported per topic.
- Author and curator ratings (Stage 4) are designed as rule-based statistics and need the lawyers'
  clearance against the AI Law before they are shown to anyone.

## Alternatives considered

- **Model outputs the total** (the brief): unstable, injectable, unenforceable range.
- **Citations API for evidence:** incompatible with structured output and absent on the self-hosted path.
- **Fully automatic rejection below a threshold:** prohibited by the product principle and by the
  rules on automated processing.
