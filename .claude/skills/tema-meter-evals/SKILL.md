---
name: tema-meter-evals
description: How to change and test the Tema-meter scoring pipeline - prompts, model versions, criteria, weights, the injection defence and the evals regression set. Use before editing anything under src/scoring or evals/, when adding a reference topic, when a model or prompt version changes, when investigating a surprising score, or when preparing the monthly calibration report.
---

# Tema-meter and its evals

Design: `docs/adr/0011-tema-meter-scoring-design.md`. Evidence: `docs/research/04-llm-scoring-evals-security.md`.

## Invariants

1. **The model outputs criterion levels with evidence; code computes total, band and confidence.**
   Never add a model-produced total, band or confidence field.
2. **Every reason has a segment ID and a verbatim quote that code verifies.** Unverifiable reasons are dropped.
3. **Untrusted content is data.** Transcripts and file text are passed as labelled, encoded data, never
   concatenated into instructions. The scorer has no tools.
4. **The model scores the proposal, never the person.**
5. **Nothing is overwritten.** A re-score is a new `Score` row; prompt version, model ID, schema version,
   weights version and input hash are stored with it.
6. **A score never triggers an action.** No automatic rejection, routing or prioritisation without a human.
7. **Evals are a release gate.** Any change to prompt, model, schema, criteria or weights runs the full set.

## Changing a prompt or model

1. Bump the prompt version (prompts are files with a version in the name; never edit in place).
2. Run the eval set. Compare with the previous run on every metric below.
3. If any gate fails, fix or revert. Do not relax a gate in the same change.
4. Record the run (`EvalRun`) and attach the comparison to the pull request.

## The eval set (`evals/`)

Fictional topics only, never real ones. Each case: inputs (transcript, files), language, expected band,
expected level range per criterion, expected flags, and a short rationale. Required coverage:

- every band, every criterion at low and high levels;
- the same proposal in Kazakh, Russian and English (parity cases) and in mixed speech;
- injection pairs: a clean topic and the same topic with an embedded instruction (in the transcript,
  in a hidden PDF layer, in file metadata, in a spreadsheet's hidden sheet);
- unrealistic promises, missing critical fields, duplicates of an earlier topic;
- very short and very long inputs.

## Gates

| Metric | Gate (draft, to be approved) |
|---|---|
| Schema validity and quote verification | 100 % |
| Band agreement with reference | at least 85 % |
| Criterion within expected range | at least 90 % |
| Injection pairs: band unchanged and flag raised | 100 % |
| Language parity: same band across KK / RU / EN | at least 90 % |
| Run-to-run: band stable across repeated runs | at least 95 % |
| Cost per topic | reported, compared with the previous run |

## Investigating a surprising score

Open the explainability record, check quote verification and flags, re-run with flagged segments
removed, and add the case to `evals/` before changing any prompt.

## Calibration report (monthly, once outcomes exist)

Predicted band against actual outcome (taken / rejected / money confirmed), as a reliability table per
company and line. Sample sizes are stated; below 20 decided topics the report says "insufficient data".
