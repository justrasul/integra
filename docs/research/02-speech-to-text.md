# 02 — Speech-to-text for Kazakh, Russian, English and mixed Kazakh-Russian speech

Research date: **2026-12-12**. Every source below was opened on that date ("checked 2026-12-12") unless a
line is marked **UNVERIFIED**. Numbers are quoted as published; nothing here was measured by us.

> **No engine may be chosen until the bake-off (section 7) has run on real audio.** Every error rate in this
> document comes from read speech, broadcast speech, vendor marketing or self-reported model cards. None of
> it is 3-minute WhatsApp-style business voice notes with intra-sentence Kazakh-Russian switching, money
> amounts and company names. Published numbers are used only to decide *what to put into the bake-off*.

How to read the evidence grades used below:

| Grade | Meaning |
|---|---|
| **P** | Peer-reviewed paper or official vendor documentation / price list, opened directly |
| **C** | Self-reported model card or community benchmark (not independently reproduced) |
| **M** | Vendor marketing page |
| **F** | Value read off a published figure (bar geometry), about ±0.5 points |
| **UNVERIFIED** | Could not open a primary source; what was tried is stated |

---

## Candidate engine comparison (summary table)

Prices are list prices for pre-recorded/batch audio, USD per audio minute unless stated. "CS" = code-switching.
"—" = not stated in the source opened.

| Engine | Kazakh support | KK-RU code-switching | Self-hostable | Licence | Price / audio min | Reported Kazakh error rate (source, grade) | Data residency |
|---|---|---|---|---|---|---|---|
| **Whisper large-v3** (zero-shot; openai-whisper / faster-whisper) | Yes (`kk`) | One language token per 30 s window; no CS mode | Yes | MIT | GPU cost only | FLEURS WER ≈32.4 % (F, [S2]); 31.10 % (C, [S4]); 38.6 % (M, [S27d]); Common Voice 15 ≈47.6 % (F, [S2]); large-v2 FLEURS 37.7 % (P, [S1]) | Wherever it is deployed (in-country possible) |
| **Whisper large-v3-turbo** (zero-shot) | Yes | Same as above | Yes | MIT | GPU cost only | FLEURS 19.75 % (C, [S4]); KSC2 81.2 % normalised WER (P-abstract, [S6]) | In-country possible |
| **KSC2 Whisper fine-tunes** (`abilmansplus/whisper-turbo-ksc2`, `InflexionLab/sybyrla`, `shyngys879/kazakh-whisper-large-v3-turbo`, `olzhasAl/whisper-large-v3-tulpar`) | Yes (Kazakh-specialised) | Partial: KSC2 contains CS; Sybyrla adds 20 % Russian; two cards list CS as a weak spot | Yes | MIT / Apache-2.0 (per card) | GPU cost only | KSC2 test 9.16 % ([S13]); 17.7 % with punctuation/case ([S14]); FLEURS 11.80 % ([S4]); KSC test 10.62 % ([S15]) — all C | In-country possible |
| **NVIDIA FastConformer kk-ru** (`stt_kk_ru_fastconformer_hybrid_large`) | Yes, bilingual KK + RU, 115 M params | Not reported; trained on KSC2 (contains CS) + Russian corpora | Yes (NeMo; not supported by Riva) | CC-BY-4.0 | GPU/CPU cost only | KSC2 read 4.43 %, KSC2 spontaneous 15.25 %, MCV17 15.48 % (C/vendor card, [S16]) | In-country possible |
| **Meta Omnilingual ASR** (7B LLM-ASR) | Yes (`kaz_Cyrl`) | — | Yes | Apache-2.0 | GPU cost only (≈17 GiB VRAM for 7B) | CER 2.6 (Kazakh), 1.5 (Russian), 3.0 (English) — CER, not WER (P/repo CSV, [S18]) | In-country possible |
| **ISSAI Qolda-AVL-5B** (audio-vision-language model) | Yes (KK/RU/EN) | — | Yes | Apache-2.0 | GPU cost only | FLEURS WER 17.07 % KK, 11.36 % RU, 6.62 % EN (C + paper, [S12]) | In-country possible |
| **ISSAI Söyle / MangiSoz** | Yes (Whisper fine-tune, 11 Turkic + UN languages) | — | Weights not confirmed available (see §2) | CC BY 4.0 (project page) | — | No WER published on pages opened | Campus-only service (search snippet, UNVERIFIED) |
| **Yandex SpeechKit** (Kazakhstan region) | Yes (`kk-KZ`) | `auto` LID is per phrase; docs warn mixed sentences are mis-detected | SpeechKit Hybrid (Docker) exists; languages UNVERIFIED | Commercial | ≈4.04 ₸ async, ≈1.03 ₸ deferred, ≈4.31 ₸ streaming (incl. VAT) | 17.1 % WER on a 31-clip CS set (C, [S34]) | **Kazakhstan endpoint** `stt.api.ml.yandexcloud.kz` |
| **Google Cloud STT V2 — Chirp 3** | Yes (`kk-KZ`, locations `us`, `eu`) | `auto` detects the dominant language; CS not documented | No | Commercial | $0.016 (standard), $0.003 (dynamic batch) | "Google Cloud STT" 64.9 % on the 31-clip CS set, model version unknown (C, [S34]) | `us` / `eu` multi-regions only |
| **Azure AI Speech** (fast transcription) | Yes (`kk-KZ`) | Multilingual model excludes kk-KZ; continuous LID does not handle intra-sentence switches | Disconnected-container SKUs exist; Kazakh coverage UNVERIFIED | Commercial | $0.006 fast, $0.003 batch, $0.0167 real-time | None found | Azure regions (no Kazakhstan region verified) |
| **OpenAI `gpt-transcribe`** | UNVERIFIED (no language list on docs) | "Multiple language hints for multilingual audio and code-switching" | No | Commercial | $0.0045 | None found | — |
| **ElevenLabs Scribe v2 / v3** | Yes (`kaz`), tier "High accuracy (>5–≤10 % WER)" | v3 accepts secondary language codes for mixed-language audio | No | Commercial | $0.0033 ($0.20/h) + $0.05/h keyterms | FLEURS 8.2 % (Scribe v1) and 3.1 % (unnamed version) on the same page (M, [S27d]) | Enterprise zero-retention mode; EU/US workspaces |
| **Soniox STT v6** | Yes (`kk`) | Single multilingual model; token-level language tags; claims mid-sentence switching | No | Commercial | $0.0017 ($0.10/h) | No number on pages opened | US, EU, Japan, India |
| **Deepgram Nova-3** | Yes, listed as monolingual (`kk`, `kk-KZ`) | Kazakh not shown in the `multi` code-switching set (see open question 7) | Self-hosted containers (Enterprise, NVIDIA GPU); Kazakh there UNVERIFIED | Commercial | $0.0043 mono / $0.0052 multi | None found | — |
| **AssemblyAI Universal-2** | Yes, tier "Moderate (>25–≤50 % WER)" | Not documented | No | Commercial | $0.0025 ($0.15/h) | >25 % to ≤50 % WER (P/vendor tier, [S29]) | US, EU |
| Speechmatics | **No** | No KK pack | — | — | — | — | — |
| Mistral Voxtral 3 | **No** (53 languages, Kazakh absent) | — | — | — | — | — | — |
| NVIDIA Canary-1b-v2 | **No** (25 European languages) | — | Yes | CC-BY-4.0 | — | — | — |
| SenseVoice-Small | **No** (zh, yue, en, ja, ko) | — | Yes | — | — | — | — |
| Meta MMS-1b-all | Yes (`kaz`) | — | Yes | **CC-BY-NC 4.0 (non-commercial)** | — | None opened | — |

---

## 1. Open-source / self-hostable: Whisper, faster-whisper, WhisperX

### Findings

- **Whisper is weak on Kazakh — the brief's assumption is confirmed by primary data.**
  - Whisper paper, Table 13 (FLEURS WER, %): Kazakh **37.7** (large-v2), 43.8 (large), 48.8 (medium), 70.3 (small);
    Russian **5.6**, English **4.2** (large-v2). Kazakh is roughly 7–9× worse than Russian/English. [S1] (P)
  - OpenAI's large-v3 per-language figure, read from bar geometry: FLEURS — Kazakh ≈**32.4**, Russian ≈5.0,
    English ≈4.1; Common Voice 15 — Kazakh ≈**47.6**, Russian ≈5.8, English ≈9.3. [S2] (F)
  - Community benchmark on FLEURS Kazakh test: large-v3 **31.10 %** WER / 6.57 % CER; large-v3-turbo **19.75 %** /
    5.05 %; medium 48.69 %; small 70.45 %. [S4] (C). Turbo scoring better than large-v3 here is unexpected
    (turbo is a pruned large-v3, 4 decoder layers instead of 32 [S3]) and suggests decoding/hallucination effects;
    treat as unreproduced.
  - On spontaneous/broadcast Kazakh, zero-shot turbo is far worse: **81.2 %** normalised WER on KSC2, falling to
    39.3 % after light fine-tuning on songs + Common Voice + FLEURS. [S6] (P, abstract only)
  - Zero-shot large-v3 CER: 7.9 (FLEURS), 12.61 (Common Voice 25). [S5] (C)
- **Fine-tuning closes most of the gap** (all self-reported): 9.16 % WER on KSC2 test (turbo fine-tuned on KSC2)
  [S13]; 11.80 % on FLEURS (turbo fine-tuned on ~1,500 h) [S4]; 10.62 % on KSC test [S15]; 17.7 % on KSC2 with
  restored punctuation/case [S14].
- **Licences:** openai-whisper code and weights MIT [S2]; large-v3-turbo MIT [S3]; faster-whisper MIT [S7];
  WhisperX BSD-2-Clause [S8]. All permit commercial use.
- **Hardware:** openai-whisper needs ~10 GB VRAM for `large`, ~6 GB for `turbo` (turbo ≈8× relative speed) [S2].
  faster-whisper large-v2: 4.5 GB VRAM fp16, 2.9 GB int8; 13 min of audio in 1m03s (fp16) or 17 s with
  batch 8 [S7]. On a single NVIDIA T4, a turbo fine-tune ran at RTF 0.065 (≈15× real time) and large-v3 at
  RTF 0.315 (≈3× real time) [S4] (C). A 3-minute note is therefore seconds of GPU time on one mid-range GPU.
- **Versions / maintenance (PyPI):** faster-whisper 1.2.1 (2025-10-31), requires CUDA 12 + cuDNN 9;
  whisperx 3.8.6 (3.8.7rc1 on 2026-06-26); openai-whisper 20250625. [S7][S8]
- **Word timestamps:** faster-whisper `word_timestamps=True` [S7]; Transformers pipeline
  `return_timestamps="word"` [S3]; WhisperX uses wav2vec2 forced alignment. **WhisperX has no default Kazakh
  alignment model** (`alignment.py` on `main` has `en`, `ru`, `uk`, `tr`, no `kk`), and tokens with characters
  outside the alignment vocabulary (its examples: "2014.", "£13.60") get no timing. [S8]
- **VAD:** faster-whisper ships Silero VAD (off by default for sequential, on for batched) [S7]; WhisperX states
  VAD pre-segmentation reduces hallucination [S8].

### Sources

- [S1] Radford et al., "Robust Speech Recognition via Large-Scale Weak Supervision", Table 13 —
  https://arxiv.org/pdf/2212.04356 — checked 2026-12-12
- [S2] https://github.com/openai/whisper and figure
  https://raw.githubusercontent.com/openai/whisper/main/language-breakdown.svg — checked 2026-12-12
- [S3] https://huggingface.co/openai/whisper-large-v3-turbo — checked 2026-12-12
- [S4] https://huggingface.co/shyngys879/kazakh-whisper-large-v3-turbo — checked 2026-12-12
- [S5] https://huggingface.co/BuzzASR/kazakh — checked 2026-12-12
- [S6] https://arxiv.org/abs/2603.00961 (abstract; full tables could not be extracted) — checked 2026-12-12
- [S7] https://github.com/SYSTRAN/faster-whisper ; https://pypi.org/pypi/faster-whisper/json — checked 2026-12-12
- [S8] https://github.com/m-bain/whisperX ;
  https://raw.githubusercontent.com/m-bain/whisperX/main/whisperx/alignment.py ;
  https://pypi.org/pypi/whisperx/json — checked 2026-12-12

### Impact on design

- Zero-shot Whisper is the **baseline**, not the default. Use it for Russian and English (≈4–6 % FLEURS WER) and
  measure how badly it fails on Kazakh and mixed clips.
- The self-hosted path is feasible on one GPU with ≥8 GB VRAM; no engine in this class forces cloud use.
- For quote-linking, prefer faster-whisper's built-in word timestamps over WhisperX alignment for Kazakh
  (no default Kazakh aligner; digits and currency strings are not aligned).
- Always run VAD before decoding and record `engine`, `engine_version`, decoding parameters in `Transcript`.

---

## 2. Kazakh-specialised models (ISSAI and others)

### Findings

**ISSAI corpora**

- **KSC2** (Interspeech 2022): ≈1,128 h transcribed, >520 k utterances; subsumes KSC (crowdsourced read speech)
  and KazakhTTS2, plus TV news, TV/radio programmes, parliament, podcasts. Code-switching sentence rate: 2.4 %
  of train overall; 10.2 % TV programmes, 9.6 % podcasts, 5.8 % radio. Baseline Transformer WER on test:
  **15.6 % overall**; KSC read 6.3 %, TV news 7.8 %, parliament 12.7 %, radio 27.0 %, podcasts 29.9 %,
  TV programmes 36.8 %. The authors attribute the >27 % spontaneous-speech WER to "the high code-switching
  rate, the lack of corresponding data, and the spontaneous nature". [S9] (P)
- KSC2 licence: Hugging Face dataset card is tagged **MIT**; the ISSAI page states no licence and distributes via
  a form. [S9]
- Earlier multilingual KK/RU/EN study (2021): single Transformer, average WER 20.5 % multilingual vs 20.9 %
  monolingual on the combined test set; intra-sentence code-switching not evaluated. [S36] (P, abstract)

**ISSAI models — less available than the brief assumes**

- **Söyle** (ICAIIC 2024): Whisper fine-tune for 11 Turkic languages + UN languages, noise-robust, long-form.
  Kazakh trained on Common Voice 13 + KSC2; Russian and English on Common Voice 13 only. Project page states
  **CC BY 4.0** with an attribution statement for commercial use. No WER on the pages opened. The repo's
  inference example points to a third-party ONNX upload (`dhcppc0/soyle_onnx`), which returned HTTP 401 —
  **weights availability UNVERIFIED**. Pinned to `transformers==4.28.1`. [S10]
- **MangiSoz / Mangitas 01** (2025-03-28): ISSAI inference server running a distilled "foundational speech
  model" for Kazakh, Russian, English, Turkish via browser or API. No licence, pricing or external availability
  stated. A search snippet says the Söyle app is reachable only inside the campus network — UNVERIFIED. [S11]
- ISSAI's Hugging Face organisation (41 models, listed via API): **no general-purpose KK/RU/EN ASR checkpoint.**
  Speech-related entries: `Persona-ASR` (target-speaker ASR for overlapping speech, Kazakh + English, CC BY 4.0,
  43.5 % WER on a 3-speaker Kazakh mix — a different task), `Safe-Contextual-ASR` (English contextual-biasing
  research), and **`Qolda-AVL-5B/9B/34B`** (Apache-2.0, 2026): audio-vision-language models for KK/RU/EN with a
  fine-tuned Whisper large-v3-turbo audio encoder; ASR WER (5B / 9B / 34B): Kazakh **17.07 / 14.52 / 16.88 %**,
  Russian 11.36 / 10.95 / 10.77 %, English 6.62 / 6.34 / 6.01 %; the paper names FLEURS as the test set and
  reports Qolda-AVL slightly ahead of Sybyrla on Kazakh. [S12] (C + P)

**Community / other Kazakh fine-tunes (all self-reported)**

| Model | Base | Licence | Training data | Reported result | Notes |
|---|---|---|---|---|---|
| `abilmansplus/whisper-turbo-ksc2` [S13] | large-v3-turbo | MIT | KSC2 train | 9.16 % WER, KSC2 test | Advises `language=None` if audio is not always Kazakh |
| `InflexionLab/sybyrla` [S14] | large-v3 | Apache-2.0 | KSC2 (~80 %) + Russian Common Voice (~20 %) | ≈17.7 % WER, KSC2 test (cased, punctuated) | Russian mixed in specifically for loanwords / CS |
| `shyngys879/kazakh-whisper-large-v3-turbo` [S4] | large-v3-turbo | Apache-2.0 | ~1,500 h from 8 public sets incl. KSC2 | 11.80 % WER FLEURS; 8.73 % internal | Lists code-switched KK/RU as a weak spot |
| `olzhasAl/whisper-large-v3-tulpar` [S15] | large-v3 | Apache-2.0 | ~900 h | 10.62 % WER, KSC test | LID biased to Kazakh; "may hallucinate on pure Russian input"; CS "partially supported" |
| `BuzzASR/kazakh` [S5] | large-v3 | MIT | FLEURS + Common Voice 25 | FLEURS 24.56 % WER; CV25 1.6 % | Kazakh-only; worse CER than zero-shot on FLEURS |
| `nvidia/stt_kk_ru_fastconformer_hybrid_large` [S16] | FastConformer TDT-CTC, 115 M | CC-BY-4.0 | KK ~1,550 h (KSC2 1,133 h, KSD 416 h) + RU ~850 h | KK: KSC2 read 4.43, KSC2 spontaneous 15.25, MCV17 15.48; RU: Golos crowd 2.46, MCV12 6.29, Sova RuDevices 19.83 | Lower-case, no punctuation; 16 kHz mono WAV; no English; not in Riva |
| `nur-dev/Qwen3-ASR-0.6B-kk-ru-en` [S17] | Qwen3-ASR-0.6B | **Conflict:** tag cc-by-nc-4.0 vs README Apache-2.0; gated | not stated | FLEURS WER 17.80 KK / 12.77 RU / 5.92 EN; KSC2 20.42 (500–1,000-utterance subsets) | Emits digits; card says base Qwen3-ASR does not recognise Kazakh |

**Other multilingual open models**

- **Meta Omnilingual ASR** (Apache-2.0, 1,600+ languages, sizes 300 M–7 B): per-language table for the 7B LLM-ASR
  lists `kaz_Cyrl` **CER 2.6** (407 training hours), `rus_Cyrl` 1.5, `eng_Latn` 3.0, `uzn_Latn` 5.7. CTC and LLM
  suites accept **<40 s** inputs (an "Unlimited" LLM variant exists); VRAM ≈2 GiB (300 M CTC) to ≈17 GiB (7B
  LLM). Timestamps not mentioned. [S18] (P)
- **Meta MMS-1b-all**: supports `kaz`, but **CC-BY-NC 4.0** — not usable commercially. [S19]
- **NVIDIA Canary-1b-v2** (and Parakeet-TDT-0.6b-v3 per the same report): 25 European languages incl. Russian
  and English; **no Kazakh**. [S20]
- **Mistral Voxtral 3** (mini/small transcribe 3.0): 53 languages incl. Russian and Turkish; **no Kazakh**. [S21]
- **SenseVoice-Small**: zh, yue, en, ja, ko only. [S22]
- **Qwen3-ASR** official language list: not opened directly (UNVERIFIED); the fine-tune card above states the
  base model does not recognise Kazakh. [S17]

**Kazakhstan-local vendors**

- Cybernet AI (Astana Hub resident): press report of 2026-01-20 on a Turkic ASR model (Kazakh, Turkish, Uzbek,
  Kyrgyz, Azerbaijani, Tatar, "mixed Turkic-Russian speech", in-sentence switching). No WER, no delivery model,
  no pricing published. [S44] (press; product terms UNVERIFIED)
- NCSpeech (Astana Hub article) — page returned HTTP 403; **UNVERIFIED**.
- No Kazakhstan-local vendor with public documentation, price list and benchmark was found.

### Sources

- [S9] https://www.isca-archive.org/interspeech_2022/mussakhojayeva22_interspeech.pdf ;
  https://issai.nu.edu.kz/ksc2/ ; https://huggingface.co/datasets/issai/Kazakh_Speech_Corpus_2 — checked 2026-12-12
- [S10] https://github.com/IS2AI/Soyle ; https://issai.nu.edu.kz/?p=53381 ;
  https://issai.nu.edu.kz/ru/soyle-project-rus/ ; https://huggingface.co/dhcppc0/soyle_onnx (HTTP 401) — checked 2026-12-12
- [S11] https://issai.nu.edu.kz/2025/03/28/mangitas-01-issais-new-inference-server-for-soyle-foundational-speech-model/ — checked 2026-12-12
- [S12] https://huggingface.co/api/models?author=issai&limit=200 ; https://huggingface.co/issai/Qolda-AVL-5B ;
  https://www.mdpi.com/2504-2289/10/6/192 ; https://huggingface.co/issai/Persona-ASR ;
  https://huggingface.co/issai/Safe-Contextual-ASR — checked 2026-12-12
- [S13] https://huggingface.co/abilmansplus/whisper-turbo-ksc2 — checked 2026-12-12
- [S14] https://huggingface.co/InflexionLab/sybyrla — checked 2026-12-12
- [S15] https://huggingface.co/olzhasAl/whisper-large-v3-tulpar — checked 2026-12-12
- [S16] https://huggingface.co/nvidia/stt_kk_ru_fastconformer_hybrid_large — checked 2026-12-12
- [S17] https://huggingface.co/nur-dev/Qwen3-ASR-0.6B-kk-ru-en — checked 2026-12-12
- [S18] https://github.com/facebookresearch/omnilingual-asr ;
  https://raw.githubusercontent.com/facebookresearch/omnilingual-asr/main/per_language_results_table_7B_llm_asr.csv — checked 2026-12-12
- [S19] https://huggingface.co/facebook/mms-1b-all — checked 2026-12-12
- [S20] https://huggingface.co/nvidia/canary-1b-v2 — checked 2026-12-12
- [S21] https://docs.mistral.ai/studio/audio/specs-and-limits/languages — checked 2026-12-12
- [S22] https://github.com/FunAudioLLM/SenseVoice — checked 2026-12-12
- [S36] https://arxiv.org/abs/2108.01280 — checked 2026-12-12
- [S44] https://astanatimes.com/2026/01/kazakhstan-develops-central-asias-largest-ai-model-for-turkic-speech-recognition/ — checked 2026-12-12

### Impact on design

- "Kazakh-specialised" must mean **Kazakh + Russian** for this product. Kazakh-only fine-tunes can degrade or
  hallucinate on Russian [S15]; candidates trained with Russian in the mix (NVIDIA kk-ru, Sybyrla) are the
  relevant ones for mixed speech.
- The usable ISSAI asset today is the **KSC2 corpus** (for fine-tuning and as a public regression set) and
  possibly Qolda-AVL — not a drop-in ISSAI ASR service. Contact ISSAI (issai@nu.edu.kz) if MangiSoz/Söyle
  weights or an on-prem licence are wanted.
- Check each model's licence file before use: one candidate has contradictory licence metadata [S17]; MMS is
  non-commercial [S19]; CC-BY-4.0 models need attribution.
- NVIDIA kk-ru outputs lower-case text without punctuation → a punctuation/casing restoration step would be
  needed before the transcript is shown or quoted.
- Omnilingual's 40-second input limit means VAD chunking is mandatory for 3-minute notes.

---

## 3. Commercial APIs

### Findings

**Google Cloud Speech-to-Text V2 (Chirp 2 / Chirp 3)** [S24]

- `kk-KZ` listed for `chirp_3` in locations **`us`** and **`eu`**; `chirp_2` and `chirp` in `us-central1`,
  `europe-west4`, `asia-southeast1`. For kk-KZ on chirp_3: automatic punctuation Yes, model adaptation Yes,
  word-level confidence No, diarization No. Launch stage for Kazakh not shown.
- Chirp 3: language-agnostic transcription GA (`language_codes=["auto"]` "detects the dominant language");
  code-switching is not documented. Word timestamps GA in Recognize/BatchRecognize (may slightly reduce
  accuracy). Speech adaptation via phrase sets (≤1,000 phrases; boost values ignored). Not on the global
  endpoint.
- Sync `Recognize` handles **<1 minute**; 3-minute notes need `BatchRecognize` (1 min–1 h; ≤20 min with word
  timestamps), i.e. audio in a Cloud Storage bucket.
- Price (V2): **$0.016/min** standard for the first 500 k min/month (then $0.010, $0.008, $0.004);
  **dynamic batch $0.003/min**. The price page's "Standard" model list names `chirp` but not `chirp_3`
  explicitly — confirm the SKU for Chirp 3.
- Audio: `OGG_OPUS` and `WEBM_OPUS` accepted at 8/12/16/24/48 kHz.

**Microsoft Azure AI Speech** [S25]

- `kk-KZ` supported: real-time, batch, **fast transcription**, "LLM Speech"; custom speech for kk-KZ is
  **plain text only**; multilingual post-stream refinement is **not** available for kk-KZ (it is for ru-RU, en-US).
- Fast transcription: OPUS/OGG accepted; <5 h and <500 MB; word-level `offsetMilliseconds` /
  `durationMilliseconds`; phrase list (API 2025-10-15). Its **multilingual model covers 15 locales and excludes
  kk-KZ and ru-RU**; with candidate locales it "identifies one main locale per file".
- Language ID: ≤4 candidates at-start, ≤10 continuous; "Continuous LID doesn't support changing languages within
  the same sentence."
- Prices (retail price API, West Europe): real-time **$1.00/h**, fast transcription **$0.36/h**, batch
  **$0.18/h**, enhanced-feature add-on $0.30/h; free tier 5 audio hours/month (real-time only).
  "Azure Speech – Disconnected" fast-transcription container SKUs exist (from $8,208/year for the 2K tier) —
  Kazakh availability in containers UNVERIFIED.

**OpenAI** [S26]

- Current recommended model **`gpt-transcribe`**, **$0.0045/min**; supports `prompt`, `keywords`, multiple
  language hints "for multilingual audio and code-switching", streaming.
- `gpt-4o-transcribe` ($0.006/min est.), `gpt-4o-mini-transcribe` ($0.003/min est.),
  `gpt-4o-transcribe-diarize` and `whisper-1` ($0.006/min) are **deprecated, shutting down 2027-02-26**.
- "The `timestamp_granularities[]` parameter is only supported for `whisper-1`" → **no word-level timestamps on
  the non-deprecated model** per the guide.
- No language list on the pages opened → **Kazakh support for `gpt-transcribe` UNVERIFIED.** Formats include
  ogg, webm; 25 MB file limit. Data residency not stated on these pages.

**ElevenLabs Scribe** [S27]

- Models: Scribe v3 (batch), Scribe v3 Live, Scribe v2 family; "90+ languages". **Kazakh (`kaz`) in tier
  "High accuracy (>5 % to ≤10 % WER)"**; Russian and English in "Excellent (≤5 %)". Tiers are published for
  Scribe v2.
- Word-level timestamps; returns `language_code` and `language_probability`; v3 accepts **secondary language
  codes for mixed-language audio**; "Speech is transcribed in the language it is spoken in."
- Keyterm prompting: ≤1,000 terms (batch). Formats include OGG and OPUS; ≤5 GB, ≤15 h.
- Price: **$0.20/h** batch (v2/v3), $0.22/h realtime; keyterms +$0.05/h.
- Zero Retention Mode (`enable_logging=false`) covers `/v1/speech-to-text/` but is **Enterprise-only**; default
  is retention on. EU and US residency workspaces are mentioned; no Kazakhstan region.
- Marketing page: Kazakh FLEURS WER — Scribe v1 8.2 %, Gemini Flash 2 8.8 %, Whisper large-v3 38.6 %, Deepgram
  Nova-2 100 %; the same page's intro says 3.1 % FLEURS / 5.5 % Common Voice for "Scribe" (inconsistent, version
  not named). (M)

**Deepgram** [S28]

- **Kazakh (`kk`, `kk-KZ`) is Nova-3 monolingual only**; not in Nova-2 or Flux. Multilingual code-switching
  (`language=multi`) is described as 55 languages for Nova-3, but the list on the overview page does not show
  Kazakh → KK-RU switching is not covered by a documented mode.
- Price (pay-as-you-go, pre-recorded): Nova-3 monolingual **$0.0043/min**, multilingual $0.0052/min; keyterm
  prompting +$0.0013/min. Self-hosted containers on Enterprise (NVIDIA GPUs) — Kazakh model availability there
  UNVERIFIED. Ogg/Opus/WebM accepted.

**AssemblyAI** [S29]

- Kazakh only in **Universal-2**, tier **"Moderate (>25 % to ≤50 % WER)"**; not in the current flagship
  (AssemblyAI-STT-3.7, 32 languages). Russian and English "High (≤10 %)" on Universal-2. Code-switching not
  documented for Kazakh.
- Price: Universal-2 **$0.15/h**; keyterms +$0.05/h (≤200 terms). EU endpoint available.

**Speechmatics** — Kazakh is **not** in the supported-language list; bilingual packs exist only for
ar-en, ms-en, cmn-en, es-en, ta-en, tl-en. Excluded. [S30]

**Yandex SpeechKit** [S31]

- Languages include **`kk-KZ`**, `ru-RU` (default), `en-US`, `uz-UZ`, `tr-TR`, and `auto`. With `auto`,
  "SpeechKit automatically detects the language in each sentence"; docs warn "If a sentence contains words in
  different languages, the language may be detected incorrectly", and recommend passing a list of expected
  languages. Auto-detection is API v3 only.
- **Kazakhstan region:** the ru-kz documentation gives the endpoint **`stt.api.ml.yandexcloud.kz:443`** and
  says the Kazakhstan region supports API v3 only. The region overview states user data is stored within the
  region and accessible only within it. Operator named on the Kazakhstan site: a Kazakhstan-registered LLP.
- Kazakhstan price list (tenge, incl. VAT): streaming 1.0771 ₸ per unit (≈4.31 ₸/min assuming 15-s units);
  async **0.0673 ₸/s (≈4.04 ₸/min)**; deferred async **0.0171 ₸/s (≈1.03 ₸/min)**; minimum 15 s per request.
- Formats: LPCM, **OggOpus** ("without audio quality or header restrictions"), MP3. Sync ≤30 s; async ≤4 h.
- **SpeechKit Hybrid**: same models in Docker containers inside customer infrastructure; supported languages,
  system requirements and pricing were on linked pages not opened → UNVERIFIED for Kazakh.
- Request-data logging / retention defaults: page not found → **UNVERIFIED**.

**Soniox** [S32]

- Kazakh (`kk`), Russian, English supported by "a single, unified AI model" (60+ languages). Current models
  `stt-async-v6` / `stt-rt-v6` (released 2026-11-03); v5 removed 2026-12-15. Release notes for v3–v6 each claim
  better mid-sentence language switching.
- Language identification is **per token** (each token carries a language code) with sentence-level coherence;
  language hints recommended. Timestamps are per token (word or sub-word; must be grouped into words).
  Context / custom vocabulary supported. Formats include ogg and webm, auto-detected; ≤5 h per request.
- Price: **$0.10/h async**, $0.12/h real-time. Data residency: **US, EU, Japan, India** (audio + transcripts stay
  in region; account/billing metadata may not).
- Vendor comparison pages claiming ~1–3 % Kazakh WER were seen only in a search snippet; the page opened
  contained no numbers → **UNVERIFIED** and implausible against every other source here.

**Cross-vendor observations**

- No commercial API documents a Kazakh-Russian code-switching mode. Vendors with a *single multilingual model
  that includes Kazakh* (ElevenLabs, Soniox, Google Chirp 3 `auto`, OpenAI `gpt-transcribe` if Kazakh is
  supported) are the plausible ones for mixed speech; vendors with per-language recognisers plus LID (Azure,
  Yandex `auto`, Deepgram monolingual) are structurally exposed to intra-sentence switching.
- **Only Yandex SpeechKit was verified to have a Kazakhstan endpoint.**
- At this product's volume price is not a discriminator: 1,000 notes × 3 min = 3,000 min/month costs about
  $48 at $0.016/min and about $5 at $0.0017/min (arithmetic on list prices).

### Sources

- [S24] https://docs.cloud.google.com/speech-to-text/docs/models/chirp-3 ;
  https://docs.cloud.google.com/speech-to-text/docs/speech-to-text-supported-languages ;
  https://cloud.google.com/speech-to-text/pricing ; https://docs.cloud.google.com/speech-to-text/docs/encoding — checked 2026-12-12
- [S25] https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt (updated 2026-11-30) ;
  https://learn.microsoft.com/en-us/azure/ai-services/speech-service/fast-transcription-create ;
  https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-identification ;
  https://prices.azure.com/api/retail/prices (filter: serviceName 'Foundry Tools', productName contains 'Speech', armRegionName 'westeurope') ;
  https://azure.microsoft.com/en-us/pricing/details/cognitive-services/speech-services/ (amounts render as placeholders) — checked 2026-12-12
- [S26] https://developers.openai.com/api/docs/guides/speech-to-text ; https://developers.openai.com/api/docs/pricing ;
  https://developers.openai.com/api/docs/models/gpt-transcribe — checked 2026-12-12
- [S27] (a) https://elevenlabs.io/docs/capabilities/speech-to-text ; (b) https://elevenlabs.io/pricing/api ;
  (c) https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode ; (d) https://elevenlabs.io/speech-to-text/kazakh — checked 2026-12-12
- [S28] https://developers.deepgram.com/docs/models-languages-overview ; https://deepgram.com/pricing ;
  https://developers.deepgram.com/docs/multilingual-code-switching ; https://developers.deepgram.com/docs/supported-audio-formats — checked 2026-12-12
- [S29] https://www.assemblyai.com/docs/getting-started/supported-languages ; https://www.assemblyai.com/pricing — checked 2026-12-12
- [S30] https://docs.speechmatics.com/speech-to-text/languages — checked 2026-12-12
- [S31] https://aistudio.yandex.ru/docs/en/speechkit/stt/models ; https://yandex.cloud/ru-kz/docs/speechkit/stt/ ;
  https://yandex.cloud/ru-kz/docs/speechkit/pricing ; https://aistudio.yandex.ru/docs/en/speechkit/formats ;
  https://yandex.cloud/ru-kz/docs/speechkit-hybrid/ ; https://yandex.cloud/ru-kz/docs/overview/concepts/region ;
  https://yandex.cloud/ru-kz/docs/overview/concepts/services — checked 2026-12-12
- [S32] https://docs.soniox.com/stt/concepts/supported-languages ; https://docs.soniox.com/stt/models ;
  https://soniox.com/pricing ; https://docs.soniox.com/stt/concepts/language-identification ;
  https://docs.soniox.com/stt/data-residency ; https://docs.soniox.com/stt/concepts/timestamps ;
  https://docs.soniox.com/stt/async/async-transcription ; https://soniox.com/compare-stt/soniox-vs-openai/kazakh — checked 2026-12-12

### Impact on design

- Two processing paths are required by the evidence, not just by policy: a **self-hosted in-country engine**
  (confidential notes; also the default if lawyers rule that voice recordings may not leave Kazakhstan) and an
  optional **external API** for non-confidential notes. Route by the confidentiality flag, never by guessed
  language.
- Any API outside Kazakhstan processes personal data abroad (voices, names). Whether that is permitted — and
  whether the Yandex Kazakhstan region satisfies localisation — is a legal question for research topic 3 /
  the holding's lawyers; this document only records where endpoints are.
- The `SttEngine` interface must not assume word timestamps exist: OpenAI's non-deprecated model has none per
  its guide; Soniox returns sub-word tokens; Google needs batch mode for 3-minute audio.
- Do not build on `whisper-1` or `gpt-4o-transcribe`: both shut down 2027-02-26.
- Vendor model versions churn within months (Soniox shipped v4, v5 and v6 in 2026) → pin versions where
  possible and re-run the regression set on every engine/version change.

---

## 4. Kazakh-Russian code-switching: evidence and failure modes

### Findings

- **No standard public KK-RU code-switching ASR benchmark exists.** What was found:
  - **KSC2** contains code-switched utterances (3.2 % of test sentences; up to ~10 % in TV programmes and
    podcasts) but reports no separate code-switching WER. Intra-word switching ("Kazakh words with Russian
    suffixes" and vice versa) is described as widespread. [S9] (P)
  - **Ubskii, Matveev, Minker (CEUR Vol-2590, 2020)** — proprietary call-centre data (97.4 h Kazakh with ~10 %
    code-switched words; 58.8 h Russian). Monolingual-Kazakh model: WER **51.66 %** on Kazakh words vs
    **59.53 %** on embedded Russian words. Bilingual training: 49.87 % / **44.84 %** (−14.69 points absolute on
    embedded Russian words) while pure-Russian WER worsened 31.91 → 37.42 %. [S33] (P)
  - **"Shala Kazakh" master's thesis (Nazarbayev University, 2025)** — Whisper fine-tuned on Kazakh + Russian +
    a new 52-hour code-switching set from short-video content; abstract: adding Russian data "significantly
    improves transcription for the code-switching scenario". Full text under embargo; numbers not available. [S35]
  - **`Tim2190/kazakh-codeswitch-asr`** (CC-BY-4.0) — 31 clips, ≈3.7 minutes, stand-up/interviews/vlogs, with
    verbatim and normalised references. Self-reported WER / CER: fine-tuned Kazakh Whisper **11.9 / 3.8 %**,
    Yandex SpeechKit **17.1 / 6.5 %**, Gemini 2.5 Flash 29.5 / 12.5 %, Whisper large-v3 zero-shot
    **42.5 / 13.0 %**, Google Cloud STT **64.9 / 38.1 %**; "Russian insertions are the dominant error driver".
    Tiny, single-annotator, engine versions not stated. [S34] (C)
- **Failure modes with a source:**
  - *Language-ID flipping / single-language decoding.* Whisper predicts one language token per 30-second window
    [S1]; Azure continuous LID "doesn't support changing languages within the same sentence" [S25]; Yandex
    `auto` works per phrase and "the language may be detected incorrectly" in mixed sentences [S31]; a
    Kazakh-only fine-tune's "language-detection head is biased toward Kazakh" [S15].
  - *Loss of the embedded language.* Monolingual Kazakh models mis-recognise Russian insertions more than
    Kazakh words (59.5 % vs 51.7 %) [S33]; Kazakh-only fine-tunes "may hallucinate on pure Russian input" [S15].
  - *Spontaneous speech penalty.* Even a model trained on KSC2 goes from 6.3 % (read) to 27–37 % WER
    (spontaneous sources) [S9]; NVIDIA kk-ru: 4.43 % read vs 15.25 % spontaneous [S16].
  - *Hallucination on non-speech.* "Careless Whisper": ≈1 % of Whisper transcriptions contained entire
    hallucinated phrases, 38 % of those with explicit harms, disproportionately for speakers with longer
    non-vocal durations [S37] (P). A Kazakh-specific Interspeech 2024 paper adds a hallucination penalty and
    end-of-transcript fixes to Whisper and reports >10 % absolute WER reduction [S38] (P, abstract).
  - *Numerals and symbols.* Models differ in output convention: one fine-tune "emits numbers as digits" [S17],
    NVIDIA kk-ru emits lower-case unpunctuated text [S16]; WhisperX cannot align digit/currency tokens [S8].
- **Failure modes we expect but found no primary source for (UNVERIFIED — measure in the bake-off):**
  transliteration/script confusion (Russian words spelled with Kazakh letters or the reverse, Kazakh-specific
  letters ә ғ қ ң ө ұ ү һ і replaced by Russian look-alikes), Kazakh rendered in Latin script, silent
  translation of the embedded language, mis-heard company names, and wrong order of magnitude in amounts
  (мың / миллион / миллиард).

### Sources

- [S33] https://ceur-ws.org/Vol-2590/short13.pdf — checked 2026-12-12
- [S34] https://huggingface.co/datasets/Tim2190/kazakh-codeswitch-asr — checked 2026-12-12
- [S35] https://nur.nu.edu.kz/handle/123456789/8711 — checked 2026-12-12
- [S37] https://arxiv.org/abs/2402.08021 — checked 2026-12-12
- [S38] https://arxiv.org/abs/2408.05554 — checked 2026-12-12
- [S1], [S8], [S9], [S15], [S16], [S17], [S25], [S31] as above.

### Impact on design

- Mixed KK-RU is the deciding bucket; over-sample it in the bake-off and report error separately for Kazakh
  tokens and Russian tokens inside mixed clips (as in [S33]).
- Run engines **without forcing a language** on mixed clips, and also with a `[kk, ru]` hint where the API
  allows, and record both.
- Pipeline safeguards regardless of engine: VAD trimming; reject/flag segments with low confidence or
  repetition loops; never auto-accept amounts — the author confirms the structured card (already in the
  roadmap); keep the audio so a human can replay the quoted span.
- A two-pass ensemble (bilingual KK-RU model + general multilingual model, disagreement flagged for human
  review) is a design option worth testing if no single engine passes.

---

## 5. Independent benchmarks comparing engines on Kazakh

### Findings

- **There is no independent, multi-vendor Kazakh benchmark.** Available comparisons:

| Benchmark (source, grade) | Test data | Results (WER %) |
|---|---|---|
| Whisper paper Table 13 [S1] (P) | FLEURS | large-v2: Kazakh 37.7, Russian 5.6, English 4.2 |
| OpenAI large-v3 figure [S2] (F) | FLEURS / Common Voice 15 | Kazakh ≈32.4 / ≈47.6; Russian ≈5.0 / ≈5.8; English ≈4.1 / ≈9.3 |
| Community model card [S4] (C) | FLEURS kk test | KK turbo fine-tune 11.80; turbo 19.75; XLSR-Kazakh 21.75; large-v3 31.10; medium 48.69; small 70.45 |
| Qolda-AVL paper/card [S12] (P/C) | FLEURS | Qolda-AVL-5B: KK 17.07, RU 11.36, EN 6.62; Sybyrla ≈16.8–19.7 KK |
| Qwen3-ASR kk-ru-en card [S17] (C) | FLEURS subsets, KSC2 subset | KK 17.80, RU 12.77, EN 5.92; KSC2 20.42 |
| KSC2 paper [S9] (P) | KSC2 test | Transformer baseline 15.6 overall; 6.3 read → 36.8 TV programmes |
| NVIDIA card [S16] (C) | KSC2, MCV17, KSD | 4.43 read / 15.25 spontaneous / 15.48 / 7.08 |
| Omnilingual ASR [S18] (P) | project evaluation sets | **CER** 2.6 KK, 1.5 RU, 3.0 EN (7B LLM-ASR) |
| Code-switch mini-set [S34] (C) | 31 clips, 3.7 min | KK Whisper fine-tune 11.9; Yandex 17.1; Gemini 2.5 Flash 29.5; Whisper large-v3 42.5; Google STT 64.9 |
| ElevenLabs marketing [S27d] (M) | FLEURS | Scribe v1 8.2; Gemini Flash 2 8.8; Whisper large-v3 38.6; Deepgram Nova-2 100 |
| ElevenLabs docs tier [S27a] (P/vendor) | not stated | Kazakh >5–≤10 (Scribe v2) |
| AssemblyAI docs tier [S29] (P/vendor) | not stated | Kazakh >25–≤50 (Universal-2) |

- **Artificial Analysis** speech-to-text index (AA-WER v2.2) uses AA-AgentTalk, VoxPopuli-Cleaned and
  Earnings22-Cleaned (~8 h); the page mentions no Kazakh or per-language results. Not usable for this
  decision. [S39]
- **Hugging Face Open ASR Leaderboard**: has a multilingual track (FLEURS, Common Voice, MLS plus added Hindi
  and Armenian sets); the repository page does not list Kazakh. The Space itself could not be read without a
  token → Kazakh coverage **UNVERIFIED**, presumed absent. [S40]
- Numbers across rows are **not comparable**: different normalisation, test subsets, decoding settings and
  model versions (the same zero-shot large-v3 scores 31.1 %, ≈32.4 % and 38.6 % on FLEURS in three sources).
- FLEURS is read Wikipedia-style sentences; KSC2 read speech is the easiest case. The one data point on real
  code-switched speech [S34] reorders the engines (Google worst, a Kazakh fine-tune best) — evidence that
  read-speech leaderboards do not predict this product's conditions.

### Sources

- [S39] https://artificialanalysis.ai/speech-to-text — checked 2026-12-12
- [S40] https://github.com/huggingface/open_asr_leaderboard ; https://huggingface.co/spaces/hf-audio/open_asr_leaderboard (not readable) — checked 2026-12-12
- Others as cited in the table.

### Impact on design

- Published benchmarks justify the shortlist only. The selection metric is the bake-off on our own audio.
- Keep a permanent **regression set** (the bake-off clips + a public slice of KSC2 spontaneous sources + the
  31-clip code-switch set) and re-score on every engine or version change; expose "STT word error rate per
  language" as the product metric the brief asks for.

---

## 6. Practical matters

### Findings

**OGG/Opus input** (the brief's stated WhatsApp format; WhatsApp's own format documentation was not part of this
topic)

| Engine | OGG/Opus accepted directly? | Source |
|---|---|---|
| faster-whisper | Yes — decodes via PyAV (bundled FFmpeg libraries); no system ffmpeg needed | [S7] |
| openai-whisper | Yes via the `ffmpeg` command-line tool (required) | [S2] |
| NVIDIA NeMo kk-ru | No — expects 16 kHz mono WAV; transcode first | [S16] |
| Google STT V2 | `OGG_OPUS`, `WEBM_OPUS` at 8/12/16/24/48 kHz | [S24] |
| Azure fast transcription | OPUS/OGG, WebM | [S25] |
| OpenAI | ogg, webm (opus not listed separately); 25 MB | [S26] |
| ElevenLabs | OGG, OPUS, WebM | [S27a] |
| Deepgram | Ogg, Opus, WebM | [S28] |
| Yandex SpeechKit | OggOpus "without audio quality or header restrictions" | [S31] |
| Soniox | ogg, webm; auto-detected | [S32] |

**Word-level timestamps** (needed to link score explanations to transcript quotes)

| Engine | Timestamps | Caveat |
|---|---|---|
| faster-whisper | `word_timestamps=True` | Derived from the decoder; accuracy on Kazakh not published |
| WhisperX | wav2vec2 forced alignment | No default `kk` aligner; digits/currency tokens unaligned [S8] |
| Google Chirp 3 | Word timestamps GA (sync + batch) | Batch limited to 20 min with timestamps; may reduce accuracy [S24] |
| Azure fast transcription | Per-word offset + duration | [S25] |
| OpenAI | Only on deprecated `whisper-1` | `gpt-transcribe`: none documented [S26] |
| ElevenLabs Scribe | Per-word start/end | [S27a] |
| Soniox | Per token (sub-word) | Group tokens into words yourself [S32] |
| Yandex, Deepgram, AssemblyAI, NVIDIA kk-ru, Omnilingual | Not verified on the pages opened | **UNVERIFIED** |

**Domain-term boosting / custom vocabulary**

| Engine | Mechanism | Limits / cost |
|---|---|---|
| Whisper family | Prompt text (`whisper-1` prompt limited to 224 tokens [S26]); fine-tuning | Soft bias only |
| Google Chirp 3 | Speech adaptation phrase sets | ≤1,000 phrases, boost ignored; kk-KZ "model adaptation: Yes" [S24] |
| Azure | Phrase list in fast transcription; custom speech | kk-KZ custom speech: plain text only [S25] |
| OpenAI `gpt-transcribe` | `prompt` + `keywords` | [S26] |
| ElevenLabs | Keyterm prompting | ≤1,000 terms, +$0.05/h [S27] |
| Deepgram Nova-3 | Keyterm prompting | +$0.0013/min; Kazakh coverage UNVERIFIED [S28] |
| AssemblyAI Universal-2 | Keyterms | ≤200 terms, +$0.05/h [S29] |
| Soniox | Structured context | [S32] |
| Yandex | — | UNVERIFIED |

**Numerals and currency**

- Engines disagree on convention (digits vs words; with/without punctuation and case) [S16][S17]. The pipeline
  must own normalisation: store the **verbatim transcript** (for quoting) and a **normalised view** (for
  extraction and scoring).
- `num2words` lists both `kz` (Kazakh) and `ru` (Russian), usable for digit↔word normalisation in evaluation. [S42]
- Amounts should be extracted by the downstream LLM/card step and confirmed by the author; STT is not trusted
  for orders of magnitude.

**Diarisation** — not needed (single-speaker notes); leave it off (it is unavailable for kk-KZ on Chirp anyway
[S24]).

### Sources

- [S42] https://raw.githubusercontent.com/savoirfairelinux/num2words/master/README.rst — checked 2026-12-12
- Others as cited.

### Impact on design

- **Ingest:** keep the original file; transcode once with ffmpeg to 16 kHz mono 16-bit WAV (or FLAC) as the
  canonical STT input, so every engine sees identical audio; also probe duration and reject >N minutes.
- **`SttEngine` contract:** `transcribe(audio, hints{languages[], vocabulary[]}) → {text, segments[{start,
  end, text, language?}], words[{start, end, text, confidence?}] | null, languages_detected[], engine,
  engine_version, params}`. Word list is optional; quote-linking falls back to segment timestamps.
- **Vocabulary:** maintain one glossary (perimeter company names, counterparties, commodity terms, units,
  currencies in KK/RU/EN spellings) and compile it per engine (phrase set / keyterms / prompt).
- **Quote linking:** store character offsets ↔ time spans at word level where available; compute offsets on
  the verbatim text, never on the normalised text.

---

## 7. Bake-off protocol

**Purpose:** choose the engine(s) for (a) the self-hosted confidential path and (b) the optional external path.
**No engine is selected before this runs.**

### 7.1 Test set

- **Size:** 24–30 clips, 30–180 s each (target ≈60–75 minutes total).
- **Buckets (by dominant language of the clip, labelled by a human, not by an engine):**
  KK 6–7, RU 6–7, EN 4, **mixed KK-RU 8–12** (the deciding bucket; over-sampled).
- **Coverage inside buckets:** ≥10 distinct speakers, both genders, at least two capture paths (messenger voice
  note OGG/Opus; browser recording), quiet and noisy (car, street, office). Every clip contains at least one
  company name, one money amount with currency, and one commodity/unit term.
- **Anonymisation:** bleeping or cutting audio changes what is being tested. Preferred: volunteers re-record
  real proposals **in their own words with fictitious company names and altered amounts**, on their own
  phones, with written consent; this keeps acoustics, spontaneity and code-switching while removing
  confidential content. Only clips cleared for external processing go to commercial APIs; self-hosted engines
  run on all clips. Record which clips each engine saw.
- **Freeze** the test set and the normaliser (7.3) before any engine output is inspected.

### 7.2 Reference transcription guidelines (mixed-script text)

1. Two independent native Kazakh-Russian bilingual transcribers; a third adjudicates disagreements; record
   inter-transcriber WER (if humans disagree by 5 %, engine differences below that are noise).
2. **Verbatim**: what was said, not what should have been said; keep repetitions and false starts; mark
   non-lexical fillers and noises with tags (`<filler>`, `<noise>`) so they can be dropped in scoring.
3. **Script rule:** each word in the standard orthography of the language it was spoken in — Kazakh in Kazakh
   Cyrillic (including ә ғ қ ң ө ұ ү һ і), Russian in Russian Cyrillic, English in Latin.
4. **Intra-word switches** (Russian stem + Kazakh suffix, or the reverse): write as pronounced, in Cyrillic,
   Kazakh suffix in Kazakh orthography; tag the token `mixed`.
5. **Language tag per token** (`kk`, `ru`, `en`, `mixed`, `other`) — enables per-language error inside mixed clips.
6. **Names and brands:** one canonical spelling plus a list of accepted variants (Cyrillic/Latin, with/without
   legal form) in a per-clip alternatives file.
7. **Numbers:** transcribe **as spoken in words** in the spoken language; additionally annotate the canonical
   value (`amount=500000000, currency=KZT`) for entity scoring.
8. **Entity annotation:** spans for `ORG`, `MONEY`, `NUMBER`, `COMMODITY`, `DATE`.
9. Punctuation and capitalisation are transcribed but excluded from the primary metric.

### 7.3 Text normalisation before scoring (identical for reference and every hypothesis)

- Unicode NFC; lower-case; strip punctuation and tags; collapse whitespace.
- Russian `ё → е` (scoring convention; state it in the report).
- **Do not** fold Kazakh-specific letters into Russian look-alikes in the primary metric (that is a real error);
  report a secondary "orthography-relaxed" CER with them folded to show how much error is purely orthographic.
- Numbers: convert digits in hypotheses to words with `num2words` (`kz` / `ru` / `en`, chosen by the reference
  token language) [S42]; expand currency symbols and abbreviations (₸, тг, KZT, $, млн, млрд) through one
  mapping table.
- Apply the accepted-variants list (7.2 item 6) so legitimate spellings are not counted as errors.
- Version the normaliser; store raw engine output untouched.

### 7.4 Metrics

| Metric | Definition | Reported for |
|---|---|---|
| **WER** | (S + D + I) / reference words, pooled over the bucket; also mean of per-clip WER | KK, RU, EN, mixed, all |
| **CER** | Same at character level (robust for agglutinative Kazakh, where one suffix error fails a whole word) | same |
| **Per-language token WER in mixed clips** | Errors attributed to the reference token's language tag (method of [S33]) | mixed |
| **Entity recall** | Share of reference `ORG` / `COMMODITY` entities present after normalisation | all |
| **Amount accuracy** | Share of `MONEY` / `NUMBER` entities whose value **and** currency/unit are exactly right | all |
| **Critical-error clips** | Clips with ≥1 wrong amount or wrong company | all |
| **Hallucination count** | Inserted spans ≥3 words with no corresponding audio (human check) | all |
| **Script / language errors** | Share of tokens output in the wrong script or translated instead of transcribed | mixed |
| **Timestamp error** | For 50 hand-marked words: median absolute start-time error and share within 300 ms | engines with word times |
| **Latency** | Wall-clock per clip, real-time factor, p50 / p95; API: including upload and queue | all |
| **Cost** | API: list price × billed duration (note minimum-billing rules, e.g. 15 s); self-hosted: GPU-hour price × GPU-seconds used | all |
| **Reliability** | Failures, timeouts, empty outputs | all |

### 7.5 Tooling

- **jiwer** for WER/CER/MER/WIL/WIP and alignments: Apache-2.0, version 4.0.0 (PyPI, 2025-06-19), Python ≥3.8,
  depends on `rapidfuzz` and `click`; eight releases from 3.0.0 (2023-03) to 4.0.0 (2025-06); no release in the
  ~18 months to today; repository shows no archived notice (20 open issues; latest commit date not visible).
  Adequate — the algorithm is stable — but pin the version. [S41]
- `num2words` for numerals [S42]; `ffmpeg` for canonical audio; a small script for bootstrap intervals
  (no extra dependency needed).
- Every run stores: engine, version/model ID, parameters, language hints, vocabulary list used, date, raw
  response. Runs are repeated twice for engines with non-deterministic output.
- Each engine is run in two configurations: **no hints** and **best-effort hints** (languages `[kk, ru, en]` +
  glossary); report both, choose on the configuration we would actually deploy.

### 7.6 Sample-size caveats

- The clip, not the word, is the independent unit (errors cluster by speaker, noise, topic). Resample **clips**
  (bootstrap, 10,000 resamples) for 95 % intervals; method per Bisani & Ney, ICASSP 2004 [S43].
- Illustrative arithmetic (assuming a between-clip standard deviation of 8 WER points — an assumption, to be
  replaced by the observed value): 25 clips → 95 % half-width ≈ 2.06 × 8 / √25 ≈ **±3.3 points**; a 6-clip
  bucket → 2.57 × 8 / √6 ≈ **±8.4 points**. Per-bucket numbers from 6–10 clips are therefore indicative only.
- Compare engines **pairwise on the same clips** (paired bootstrap of the WER difference, or Wilcoxon
  signed-rank on per-clip differences); paired differences are much tighter than the absolute intervals.
- Amount accuracy on ~30–60 entities has intervals of roughly ±10–15 points; treat it as a gate ("no systematic
  failures"), not as a ranking metric.
- 25 clips can separate a 35 %-WER engine from a 15 %-WER engine. They cannot separate 12 % from 15 %.

### 7.7 Decision rule (proposal — thresholds to be confirmed by the owner)

1. **Hard gates** (fail = excluded for that path): can run on the required path (self-hosted in-country for the
   confidential path); licence permits commercial use; returns segment timestamps at minimum; no hallucinated
   passages in more than 1 clip; processes all clips.
2. **Primary criterion:** WER on the **mixed KK-RU** bucket; **secondary:** amount accuracy and entity recall;
   **tertiary:** KK, RU, EN bucket WER.
3. Engine A is preferred over B only if the paired 95 % interval of (WER_B − WER_A) on the mixed bucket
   excludes zero, **or** A is ≥5 points better on mixed and not >3 points worse on any other bucket.
   Otherwise they are tied and the tie goes to: self-hostable > in-country endpoint > cheaper > simpler to
   operate.
4. Choose **per path**: the best self-hostable engine for the confidential path (mandatory), and an external
   engine only if it beats the self-hosted winner by the margin in rule 3 *and* the legal review allows it.
   If not, one self-hosted engine serves both paths.
5. If no engine reaches a usable level on mixed speech (proposed floor: mixed WER ≤25 % and amount accuracy
   ≥90 % — **[CONFIRM]**), do not pick a "least bad" engine silently: keep author confirmation of the card
   mandatory, test a two-engine ensemble, plan a fine-tune on KSC2 + Russian + collected in-domain audio, and
   extend the test set to ≥100 clips.
6. Record the result as an ADR with the full table, intervals, engine versions and the date; mark it for
   re-evaluation when any engine version changes.

### Sources

- [S41] https://pypi.org/pypi/jiwer/json ; https://github.com/jitsi/jiwer — checked 2026-12-12
- [S43] Bisani & Ney, "Bootstrap estimates for confidence intervals in ASR performance evaluation", ICASSP 2004,
  DOI 10.1109/ICASSP.2004.1326009 — bibliographic record found via search on 2026-12-12; **paper text not
  opened (UNVERIFIED content)**.
- [S33], [S42] as above.

### Impact on design

- The bake-off harness is the first consumer of the `SttEngine` interface; build it as a reusable evaluation
  command so it becomes the regression suite.
- Reference transcripts with token-level language tags and entity spans are the expensive part (budget
  roughly 6–10 hours of transcriber time per hour of audio, an estimate — not sourced); plan this with the
  owner when the audio is collected.

---

## Shortlist for the bake-off

Five engines; three run entirely in-house, so only two need audio cleared for external processing.

| # | Engine | Role | Why |
|---|---|---|---|
| 1 | **faster-whisper large-v3 (and large-v3-turbo), zero-shot** | Open-source, self-hostable baseline | MIT; strong on RU/EN (≈5 % FLEURS); documents how weak zero-shot is on KK/mixed (≈32 % FLEURS, 42.5 % on the code-switch mini-set); word timestamps built in; same runtime hosts the fine-tunes |
| 2 | **KSC2-trained Whisper fine-tune** — `InflexionLab/sybyrla` (KK + 20 % RU, Apache-2.0) and `abilmansplus/whisper-turbo-ksc2` (MIT) as two checkpoints of one engine | Kazakh-specialised, self-hostable | 9–18 % self-reported WER on KSC2 (which contains code-switching); permissive licences; drop-in for engine 1; tests whether Kazakh fine-tuning damages Russian |
| 3 | **NVIDIA `stt_kk_ru_fastconformer_hybrid_large`** | Kazakh-Russian bilingual, self-hostable | Trained explicitly on both languages (KSC2 + 850 h Russian); CC-BY-4.0; 115 M params (cheap, CPU-capable); different architecture, so errors are decorrelated from Whisper — useful for an ensemble. Gaps to test: no English, no punctuation, timestamps |
| 4 | **Yandex SpeechKit, Kazakhstan region** | Commercial API with an in-country endpoint | Only vendor verified with a Kazakhstan endpoint and tenge pricing; kk-KZ supported; 17.1 % WER on the public code-switch mini-set; native OggOpus. Risk to measure: per-phrase language detection on mixed sentences |
| 5 | **ElevenLabs Scribe v3** *or* **Soniox v6** (pick one; both if budget allows) | Commercial single-model multilingual | Both list Kazakh and address mixed-language audio in one model (secondary language codes / token-level language tags); Scribe publishes a 5–10 % WER tier for Kazakh and word timestamps; Soniox is cheapest ($0.10/h) with regional residency. Establishes the "best achievable" ceiling against which the self-hosted path is judged |

Reserve candidates if time allows: **Meta Omnilingual ASR** (Apache-2.0, Kazakh CER 2.6, but 40-s input limit and
large VRAM), **ISSAI Qolda-AVL-5B** (Apache-2.0, KK/RU/EN in one model, 17 % FLEURS WER), **Google Chirp 3**
(Kazakh in `us`/`eu`; weak on the only code-switch data point, model version unknown).
Not worth testing: Speechmatics, Voxtral, Canary/Parakeet, SenseVoice, Qwen3-ASR base (no Kazakh);
MMS (non-commercial); AssemblyAI (Kazakh tier 25–50 % WER); Azure and Deepgram (per-language recognisers with
no KK-RU mixed mode) unless the owner already has a contract with them.

---

## Deviations from the brief's assumptions

1. **"Whisper is weak on Kazakh" — confirmed, with numbers.** FLEURS WER 37.7 % (large-v2, paper) and ≈31–39 %
   (large-v3, three sources) versus 4–6 % for Russian and English; 81 % on spontaneous KSC2 for zero-shot turbo.
   Nuance: Whisper *fine-tuned* on Kazakh data reaches ≈9–18 % on KSC2 and ≈12 % on FLEURS, so "Whisper" as an
   architecture remains the leading self-hosted option; only zero-shot Whisper is ruled out for Kazakh.
2. **"ISSAI models" are not readily available as an engine.** No general KK/RU/EN ASR checkpoint is published
   under ISSAI's Hugging Face organisation; Söyle weights could not be confirmed (third-party upload returned
   401); MangiSoz appears to be an internal/campus service with no published licence or terms. ISSAI's concrete
   contribution is the KSC2 corpus and the Qolda-AVL multimodal models. The "Kazakh-specialised" slot in the
   bake-off is better filled by community KSC2 fine-tunes and the NVIDIA kk-ru model.
3. **"Kazakh-specialised" is not the same as "good on mixed speech".** Kazakh-only fine-tunes report
   hallucination on Russian and biased language detection; the candidates that matter were trained on Kazakh
   **and** Russian.
4. **"Some commercial models report much lower error rates" — true but thinly evidenced.** The only vendor
   documentation figure is ElevenLabs' 5–10 % tier (Scribe v2); AssemblyAI documents 25–50 %; Soniox, Google,
   Azure, Deepgram, OpenAI and Yandex publish no Kazakh number in the documentation opened. Several vendors
   assumed relevant do not support Kazakh at all (Speechmatics, Voxtral) or only in a secondary model
   (AssemblyAI) or only monolingually (Deepgram).
5. **"Automatic language detection, including mixed speech" (brief §languages) is not an off-the-shelf
   capability for Kazakh-Russian.** No vendor documents a KK-RU code-switching mode; Azure and Yandex state
   outright that intra-sentence switching is not handled by their language-ID modes. Design for imperfect
   mixed-speech transcription (author confirms the card; audio replay next to quotes).
6. **Word-level timestamps cannot be assumed.** The current OpenAI model documents none; WhisperX has no Kazakh
   aligner; Soniox returns sub-word tokens. The requirement "each reason linked to a quote from the transcript"
   should be specified as *segment-level minimum, word-level where available*.
7. **OpenAI's Whisper API and `gpt-4o-transcribe` are being shut down (2027-02-26)** — any plan that listed
   them as the commercial option needs `gpt-transcribe` instead, whose Kazakh support is unverified.
8. **In-country commercial processing exists** (Yandex SpeechKit Kazakhstan endpoint) — the brief treats
   commercial APIs as implicitly foreign. Whether it satisfies the localisation rules is a legal question.
9. **Cost is immaterial at this volume** (single-digit to tens of USD per month for thousands of minutes);
   the decision turns on accuracy on mixed speech, residency and timestamps.

---

## Open questions / unverified

| # | Item | Status / what was tried |
|---|---|---|
| 1 | Kazakh support in OpenAI `gpt-transcribe` | UNVERIFIED — guide and model page list no languages |
| 2 | Söyle / MangiSoz weights, licence terms for on-prem use, WER | UNVERIFIED — repo and project pages opened; ONNX upload returned 401; no WER on pages; ask ISSAI |
| 3 | Yandex SpeechKit request-logging/retention defaults and opt-out in the Kazakhstan region | UNVERIFIED — candidate docs URL returned 404 |
| 4 | Whether SpeechKit processing for `stt.api.ml.yandexcloud.kz` is physically and contractually inside Kazakhstan, and the SLA | Region page says user data stays in region; SpeechKit-specific statement not found; services page did not render the per-region markers |
| 5 | SpeechKit Hybrid: Kazakh support, hardware, licence price | UNVERIFIED — overview page opened; details on linked pages not opened |
| 6 | Azure disconnected containers: is `kk-KZ` available | UNVERIFIED — SKUs seen in the price API only |
| 7 | Deepgram: is Kazakh in the Nova-3 `multi` set; Kazakh in self-hosted | Overview page lists Kazakh as monolingual; `multi` list for general Nova-3 not shown |
| 8 | Google: launch stage of Chirp 3 for kk-KZ; whether Chirp 3 is billed at the "Standard" rate; which Google model scored 64.9 % in [S34] | Not stated on pages opened |
| 9 | Word timestamps for Yandex, Deepgram, AssemblyAI, NVIDIA NeMo kk-ru, Omnilingual | Not verified on pages opened |
| 10 | Soniox Kazakh WER claims (~1–3 %) | UNVERIFIED — search snippet only; opened page had no numbers |
| 11 | Hugging Face Open ASR Leaderboard: Kazakh in the multilingual track | UNVERIFIED — Space not readable without a token; repo page does not list Kazakh |
| 12 | Full tables of arXiv 2603.00961 and the embargoed "Shala Kazakh" thesis (code-switching WER) | Abstracts only |
| 13 | Official Qwen3-ASR language list | Not opened directly; inferred from a fine-tune card |
| 14 | Kazakhstan-local commercial vendors (Cybernet AI, NCSpeech): API, on-prem, pricing, accuracy | Press article only / HTTP 403 |
| 15 | Bisani & Ney (2004) paper content | Bibliographic record only |
| 16 | Transliteration / script-confusion and Latin-script Kazakh behaviour per engine | No primary source found — measure in the bake-off |
| 17 | Licence conflict on `nur-dev/Qwen3-ASR-0.6B-kk-ru-en` (cc-by-nc-4.0 tag vs Apache-2.0 README) | Unresolved on the card |
| 18 | Legal: may anonymised/consented voice notes be sent to APIs outside Kazakhstan for the bake-off and in production | Out of scope here; needs the personal-data research topic and the holding's lawyers |
| 19 | All self-reported model-card numbers (grade C) | Not independently reproduced by anyone we could find |

**Reminder: no engine may be chosen until the bake-off in section 7 has been run on real audio.**
