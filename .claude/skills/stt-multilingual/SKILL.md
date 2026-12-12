---
name: stt-multilingual
description: Rules for speech-to-text in Kazakh, Russian, English and mixed Kazakh-Russian speech - the SttEngine interface, the bake-off protocol, word error rate measurement, and handling of low-confidence transcripts. Use when adding or switching a transcription engine, running or extending the bake-off, changing anything under src/stt, or investigating transcription quality complaints.
---

# Multilingual speech-to-text

Evidence: `docs/research/02-speech-to-text.md`. Decision: `docs/adr/0003-speech-to-text.md`.

## Facts to keep in mind

- Whisper is weak on Kazakh (roughly 31-39 % word error rate on a public benchmark against 4-6 % for
  Russian and English). Do not assume any engine works on Kazakh or on mixed speech without measuring.
- No vendor documents a Kazakh-Russian intra-sentence switching mode.
- Kazakh-only fine-tunes can hallucinate on Russian.
- Word timestamps are not available from every engine.

## Invariants

1. **All engines sit behind `SttEngine`.** Contract: audio in; text, detected languages, segments with
   start and end times, per-segment confidence, engine name and version out.
2. **No engine becomes the default without a bake-off result recorded in `docs/research/`.**
3. **Raw audio never goes to an API outside Kazakhstan.** Global APIs may be used only as a quality
   reference on clips cleared as non-confidential.
4. **No speaker identification, voiceprints or emotion detection.** Discard any speaker embeddings after the job.
5. **The author confirms the card.** Low-confidence segments are highlighted; amounts, currencies and
   names are shown as explicit confirmation fields.
6. Store engine and version with every transcript; never overwrite a transcript, add a new one.

## Bake-off protocol

1. Corpus: 20-30 real anonymised voice notes, bucketed KK / RU / EN / mixed, plus reference transcripts
   written by a fluent bilingual speaker following one guideline (original script per word, numbers as spoken).
2. Normalise before scoring: lower-case, strip punctuation, unify numerals, keep both scripts.
3. Metrics per bucket: word error rate, character error rate, exact-match rate on amounts, currencies
   and company names, latency, cost per minute, timestamp availability.
4. Report confidence intervals. With about 25 clips expect roughly +-3 points overall and +-8 per
   bucket: only large gaps are decisions.
5. Shortlist and decision rule are in ADR 0003. Record results as a table with date, engine versions and corpus hash.

## When quality complaints arrive

Reproduce on the stored audio with the recorded engine version, add the clip (with permission) to the
regression corpus, and only then consider an engine or prompt change.
