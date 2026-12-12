# ADR 0003 — Speech-to-text: an interface now, an engine only after the bake-off

- **Status:** Accepted — owner approved the plan on 2026-12-12. **The engine choice is deliberately open.**
- **Date:** 2026-12-12
- **Evidence:** [`research/02-speech-to-text.md`](../research/02-speech-to-text.md), [`research/03-kazakhstan-law-and-hosting.md`](../research/03-kazakhstan-law-and-hosting.md) §5–6

## Context

Authors speak Kazakh, Russian, English and, very often, Kazakh and Russian inside one sentence.
Published evidence, checked 2026-12-12:

- **Whisper is weak on Kazakh.** Word error rate on the FLEURS benchmark is about 31–39 % for
  large-v3 against 4–6 % for Russian and English; zero-shot Whisper turbo scores about 81 % on
  spontaneous Kazakh speech (KSC2).
- **Kazakh fine-tunes** report about 9–18 % on KSC2; a Kazakh-Russian FastConformer model reports
  4.4 % on read speech and 15.3 % on spontaneous speech. All of these are self-reported.
- **No vendor documents a mode for Kazakh-Russian switching inside a sentence.** The only public
  test (31 clips, under four minutes) gave: a Kazakh Whisper fine-tune 11.9 %, a regional commercial
  API 17.1 %, Whisper large-v3 42.5 %, a global cloud API 64.9 %. The sample is far too small to
  decide anything; it only shows that the spread between engines is enormous.
- Kazakh-only fine-tunes can hallucinate on Russian, so "Kazakh-specialised" must mean Kazakh plus Russian.
- Word-level timestamps are not universal across engines.
- Only one commercial API was verified with an endpoint in Kazakhstan. API prices (USD 0.002–0.016
  per minute) are immaterial at our volume, so price is not a selection criterion.
- Audio is personal data; the working legal position is that raw audio does not leave Kazakhstan.

## Decision

1. **`SttEngine` is a port** with one contract: audio in; text, detected languages, segments with
   timestamps and per-segment confidence out. The engine name and version are stored on every
   transcript, so audio can be re-transcribed when a better engine arrives.
2. **No engine is chosen until a bake-off runs on 20–30 real anonymised voice notes** from the
   holding, bucketed as Kazakh, Russian, English and mixed. Metrics: word and character error rate
   per bucket, accuracy on numbers, currencies and company names, latency, and whether segment
   timestamps are usable. With about 25 clips the uncertainty is roughly ±3 points overall and ±8
   per bucket, so only large differences count as a win.
3. **Bake-off shortlist:** (a) faster-whisper large-v3 / turbo as the open baseline; (b) Whisper
   fine-tunes trained on KSC2; (c) the Kazakh-Russian FastConformer; (d) the commercial API with a
   Kazakhstan endpoint, subject to security clearance; (e) one global commercial API as a quality
   reference on non-confidential clips only.
4. **Production path is self-hosted in Kazakhstan** unless the bake-off shows an in-country API is
   decisively better and the security service clears it. Raw audio is never sent to a foreign API.
5. **Until the bake-off, Stage 1 uses the open baseline, labelled "provisional"** in the interface,
   and the author always confirms or edits the card, so a transcription error cannot silently
   become a decision.
6. **Error containment in the product:** low-confidence segments are highlighted for the author;
   amounts and names are read back as explicit confirmation fields; text input is always available.
7. **No speaker identification, no voiceprints, no emotion detection.**

## Consequences

- Self-hosting needs GPU capacity in Kazakhstan (see ADR 0008); for the pilot's volume one GPU is ample.
- Quality on mixed speech is the product's largest technical risk and is owned explicitly: it has a
  metric on the dashboard (word error rate per language on a monthly sample).

## Needed from the owner

20–30 real voice notes with permission to use them for testing (names can be bleeped or the clips
re-recorded by a colleague reading the same text).
