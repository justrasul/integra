# 13 — Stage 1 research track: speech and document spikes

Status: research note for [`../plans/stage-1.md`](../plans/stage-1.md), section "Research track". It
records the four spikes of that track: the speech source for testing, the speech bench, Docling with
or without torch, and scanned PDF pages. Each spike answers one question. Every check ran on
2026-12-14 (UTC) in the build container; every external fact below was read at its source on that day,
with the URL in §8. No product code was written. The plan names `12-stage-1-spikes.md` for these
results; they are kept in this separate note so that research 12 stays the record of checks made while
building.

**Read the figures as indicative only.** The machine is a shared 4-CPU virtual machine; other agents
ran builds and tests on it at the same time, and the load average before and after every run is
recorded next to the figure. The pilot host's hardware is not chosen, so none of the speed or memory
figures transfers to it. **Quality on real Kazakh voice notes and on mixed Kazakh-Russian speech is
not measured here**: the clips are read speech by adult speakers in a quiet room, and the word error
rates are sanity figures on 5 clips per language.

## 0. Answers in short

| Spike | Answer | Main caveat |
|---|---|---|
| 1. Speech source | **FLEURS works** as the run-time source: CC BY 4.0 (dataset metadata), revision `70bb2e8…`, 5 clips per language (Kazakh, Russian, English) fetched by streaming the first 3–12 MB of each archive, each clip pinned by SHA-256 (§2.3). Attribution can point to the dataset card for the creators' names. **Offline TTS works for Russian** (Piper `ru_RU-denis-medium`, `ru_RU-dmitri-medium`; espeak-ng) but **not as a quality source for Kazakh**: the Kazakh Piper voices (data CC BY 4.0) come back from Whisper turbo at 38–54% WER against 13.6% for real read speech | The sentences come from FLoRes-101, whose licence is not stated (FLORES-200 is CC BY-SA 4.0): keep transcript text out of tracked files, logs and artifacts. Both TTS engines are GPL-3.0-or-later |
| 2. Speech bench | faster-whisper **turbo int8** (converted here in 12 s; deterministic output) gave RTF 0.46, 2.0 GiB peak RSS, Kazakh WER 13.6%, Russian 4.1%, English 6.4%. small int8 is faster (RTF 0.33) but unusable for Kazakh (WER 66%) and mistakes it for Azerbaijani; large-v3 int8 is slower than real time (RTF 1.06, 4.0 GiB) and not better on these clips; float32 doubles time and triples memory for no gain. whisper.cpp through `pywhispercpp` was 4× slower than faster-whisper turbo int8 (RTF 1.8–1.9 against 0.46) | Shared 4-vCPU VM with other work running (1-minute load 0.9–4.4): indicative only, and not transferable to the pilot host. 5 clips of read speech per language: **quality on real Kazakh voice notes and on mixed Kazakh-Russian speech is not measured** |
| 3. Docling torch | CPU torch adds about 900 MB of packages and 669 MB of models, needs about 1.8 GiB and 1.1 s per page warm (10–15 s for the first document), and in exchange found 9/9 headings and 3/3 tables with 60/60 cells exact. The lite path takes about 20 ms per page in 240 MiB but gives lines only (0/9 headings, 0/3 tables). Proposal: keep lite as the default; adopt torch only if a requirement needs tables as tables | One generated 6-page fixture; no scanned pages, no complex layouts |
| 4. Scanned pages | Tesseract 5.3.4 `kaz+rus+eng`, one thread: render 0.05–0.14 s, recognition 0.7–1.3 s per full page with the packaged `tessdata_fast`, 1.3–3.4 s with `tessdata_best`, 0.1–0.4 s for a blank or heading-only page; CER at most 0.6% on rendered fixtures; `tessdata_best` keeps more Kazakh letters. **Draft `documents.ocrMinCharsPerPage` = 50 — draft, to be approved** (§5.4) | Fixtures are renders, not paper; real stray text layers were not available |

## 1. Method, machine and rules followed

| Item | Value | How it was read |
|---|---|---|
| CPU | 4 vCPUs (`nproc`), "Intel(R) Xeon(R) Processor @ 2.30GHz", KVM guest; flags include AVX-512, AVX-VNNI and AMX | `nproc`, `lscpu` |
| Memory | 16,087 MiB total, no swap | `free -m` |
| Disk | 46 GB free at the start; never below 15 GB during the work | `df -h /` before each large download |
| OS and tools | Ubuntu 24.04.5; Python 3.13.18; uv 0.11.32; ffmpeg 6.1.1; Tesseract 5.3.4 (Leptonica 1.82.0) | `--version` of each |
| Load average at the start | 0.03 | `/proc/loadavg` |

Rules followed:

- Everything ran in a scratch directory outside the repository, written `$R` below. Each download or
  extracted archive went into its own new, empty directory under `$R/downloads/`; scripts lived in
  `$R/scripts/`; Python always ran with `-I` and got paths as arguments. Nothing was installed into the
  system Python or the repository. Each tool had its own virtual environment `$R/venv-*`, created with
  `uv venv --python python3.13` and filled with `uv pip install --exclude-newer <cut-off>`.
- Release age: the cut-off was 2026-12-07 (`--exclude-newer 2026-12-07T00:00:00Z` for the
  faster-whisper, whisper.cpp and Piper environments, `2026-12-07T23:59:59Z` for the others). A
  scan of every installed version against PyPI's upload time found four packages younger than seven
  full days at run time: `docling-core` 2.110.0, `httpcore2` and `httpx2` 2.18.1 (all in the Docling
  environments) and `transformers` 5.27.0 (conversion only), each uploaded on 2026-12-07 after
  08:50 UTC. This is scratch use only; the slices that adopt these tools resolve again under the
  repository's rule (`docs/DEPENDENCIES.md`, `minimumReleaseAge: 10080`).
- CPU torch came only from the PyTorch CPU index (`--index-url https://download.pytorch.org/whl/cpu`,
  `torch==2.15.0+cpu`, `torchvision==0.29.2+cpu`), never from PyPI, whose Linux wheel pulls the CUDA
  13 stack (`cuda-toolkit` 13.2.2, `nvidia-cudnn-cu13`, …) and is 539,167,086 bytes on its own.
- Every benchmark ran under `nice -n 10`, one at a time, each repetition in a fresh process.
- Nothing touched the repository's databases, tests or ports.

Hosts. Reachable: `huggingface.co`, `pypi.org`, `files.pythonhosted.org`,
`download.pytorch.org`, `raw.githubusercontent.com`, `arxiv.org`, `dl.fbaipublicfiles.com`,
`www.openslr.org`, `creativecommons.org`, `issai.nu.edu.kz`, `archive.ubuntu.com` (through apt).
Not reachable from here, so nothing was read there:

| Host | Error |
|---|---|
| `github.com` | HTTP 400 from the proxy: `{"message":"Request path could not be canonicalized."}` |
| `api.github.com` | HTTP 403 |
| `cdn-lfs.huggingface.co` | no response (curl code 000) |
| `storage.googleapis.com` | HTTP 400 |

Files that live on GitHub were therefore read through `raw.githubusercontent.com` (repository
files only; release assets and the web pages were not reachable).

## 2. Spike 1 — speech source for testing

Question: which real or realistic speech can the bench and the nightly smoke use, under which
licence, pinned how?

### 2.1 FLEURS, re-read at the source

| Fact | Value | Source (read 2026-12-14) |
|---|---|---|
| Dataset | `google/fleurs` on Hugging Face, not gated | `https://huggingface.co/api/datasets/google/fleurs` |
| Revision pinned | `refs/heads/main` = `70bb2e84b976b7e960aa89f1c648e09c59f894dd`, last modified 2026-05-15 | `https://huggingface.co/api/datasets/google/fleurs/refs` |
| Last change to the Kazakh, Russian and English data files | commit `4683b04af03d2d9549064c7d72060a9a94bb6046` (2023-02-07) | tree API with `expand=true` (below) |
| Licence (metadata) | `cardData.license: ["cc-by-4.0"]`, tag `license:cc-by-4.0` | the same API answer |
| Licence (card text) | "All datasets are licensed under the Creative Commons license (CC-BY)", linking to the general Creative Commons page, with no version | `https://huggingface.co/datasets/google/fleurs/raw/70bb2e84b976b7e960aa89f1c648e09c59f894dd/README.md` |
| What the text is | The card: "Fleurs is the speech version of the FLoRes machine translation benchmark", 2009 n-way parallel sentences. The paper (arXiv 2205.12446, itself CC BY 4.0) says FLEURS is "built on top of the machine translation FLoRes-101 benchmark" | the card; `https://arxiv.org/abs/2205.12446` |
| Licence of the sentences' source | The FLORES repository's README lists FLORES-200 as CC-BY-SA 4.0 and does not list FLORES-101; its root holds `LICENSE_CC-BY-SA`. The FLORES-101 README and the README inside the FLORES-101 archive (sha256 `49fa8020…cba6`, 13,083,441 bytes, deleted after reading) state no licence | `https://raw.githubusercontent.com/facebookresearch/flores/main/README.md`, `…/previous_releases/flores101/README.md`, `https://dl.fbaipublicfiles.com/flores101/dataset/flores101_dataset.tar.gz` |
| Other branches | `refs/convert/parquet` = `d5f215a4…` (Hugging Face's automatic conversion, about 200 MB of parquet per language test split) and `streaming` = `fe329515…` | refs API |

The audio and the transcripts come per language as one archive and one TSV (seven columns: id, file
name, raw transcription, normalised transcription, characters, number of samples, gender):

| Language | Path at `70bb2e8…` | Size (bytes) | SHA-256 |
|---|---|---|---|
| kk | `data/kk_kz/audio/test.tar.gz` | 628,328,020 | `f29331a9731a00f544e2cb7d1dbcbb5a4258fd200323811ec837d15dd3c2e8a0` (Git LFS) |
| ru | `data/ru_ru/audio/test.tar.gz` | 433,142,634 | `8a0d6a0d23c3421f50c575bcf65d875cd19dadae2f7cabb415024f81b65178b1` (Git LFS) |
| en | `data/en_us/audio/test.tar.gz` | 289,851,356 | `d9c2e37b41aacd41bc283554a0a82b5476b36887049774ecb2819dcaaa55a356` (Git LFS) |
| kk | `data/kk_kz/test.tsv` | 787,758 | `16b40d7a3c0a3be482f3bea949d3297ccdd13e42042683ffd298f8b6e469508a` (computed) |
| ru | `data/ru_ru/test.tsv` | 735,258 | `cd54f261220f49afbb4c128633a737eca4a22f6c0a8233d3cc891478d06676e6` (computed) |
| en | `data/en_us/test.tsv` | 367,864 | `74c046239374deeb60fa63f258f907388093a32bcaa3140965f70ef05c79f7ca` (computed) |

### 2.2 Fetching a few clips without the whole archive

The archives are 290–628 MB, so the fetch streams the archive and stops early. Command (one language;
`fleurs_take.py` reads the tar stream from standard input in `r|gz` mode, keeps the first N members
named `<digits>.wav` that are listed in the TSV and last between the two bounds, parses the RIFF
header itself and writes a JSON record per clip):

```sh
REV=70bb2e84b976b7e960aa89f1c648e09c59f894dd
curl -sL "https://huggingface.co/datasets/google/fleurs/resolve/$REV/data/kk_kz/audio/test.tar.gz" \
  | python3 -I "$R/scripts/fleurs_take.py" "$R/downloads/fleurs-tsv/kk_kz.test.tsv" \
      "$R/downloads/fleurs-kk_kz" 5 7 16 "$R/results/fleurs-kk_kz.json"
```

Result: 5 clips per language between 7 and 16 seconds. The stream stopped after 16 archive members
and 12,093,440 compressed bytes for Kazakh, 8 members and 3,891,200 bytes for Russian, 8 members and
2,949,120 bytes for English. Every clip is a RIFF WAVE with format tag 3 (IEEE float), mono, 16 kHz,
32 bits; Python's `wave` module refuses format tag 3 ("unknown format: 3"), so the reader must parse
the header itself or use a library that supports float WAV. Every duration equals the TSV's sample
count divided by 16,000. Totals: Kazakh 63.36 s, Russian 45.72 s, English 53.00 s, 162.08 s.

Because the fetch stops early, the archive's own SHA-256 cannot be checked; the pin is the commit
(whose Git LFS pointer fixes the archive) plus one SHA-256 per member. The clips were kept in scratch
only and deleted at the end.

### 2.3 The manifest to pin

Common to every row: dataset `google/fleurs` on Hugging Face; revision
`70bb2e84b976b7e960aa89f1c648e09c59f894dd`; download URL
`https://huggingface.co/datasets/google/fleurs/resolve/<revision>/<archive>`; licence CC BY 4.0
(`https://creativecommons.org/licenses/by/4.0/`); attribution text A (§2.4). The reference text of
each clip is the "raw transcription" column of the pinned TSV row with the given id; it is read at run
time and is not copied into the repository or into this note.

| # | Dataset @ revision | File path (archive → member) | SHA-256 of the member | Duration | Language | TSV id | Licence | Attribution |
|---|---|---|---|---|---|---|---|---|
| 1 | `google/fleurs` @ `70bb2e8` | `data/kk_kz/audio/test.tar.gz` → `test/10021401141536914918.wav` | `dd15ff8d2a19ecf7bc4a64afc849e02af801a630b92186c23ba07a67beb93301` | 14.88 s | kk | 1788 | CC BY 4.0 | text A |
| 2 | `google/fleurs` @ `70bb2e8` | `data/kk_kz/audio/test.tar.gz` → `test/10061467512061153556.wav` | `13433ff7ae3df78c5bf662c86ce0f238062c16cd42850aabbb662faa3f7a1318` | 11.82 s | kk | 1846 | CC BY 4.0 | text A |
| 3 | `google/fleurs` @ `70bb2e8` | `data/kk_kz/audio/test.tar.gz` → `test/1010591069197116474.wav` | `b5903cce23dd40a6a16ccc81ee6e276418dac0ed750330e97dc2f64229fab70f` | 13.56 s | kk | 1956 | CC BY 4.0 | text A |
| 4 | `google/fleurs` @ `70bb2e8` | `data/kk_kz/audio/test.tar.gz` → `test/10194127518101306753.wav` | `c58c70b75132845059fe99227495bddddc3426d4dcf505b51209e1e46abfcd32` | 10.44 s | kk | 1886 | CC BY 4.0 | text A |
| 5 | `google/fleurs` @ `70bb2e8` | `data/kk_kz/audio/test.tar.gz` → `test/10326227790083580354.wav` | `11321564c30af70c72c1a3ae81832a2505b0082eb93e8f7e3b057069c8674e9d` | 12.66 s | kk | 1691 | CC BY 4.0 | text A |
| 6 | `google/fleurs` @ `70bb2e8` | `data/ru_ru/audio/test.tar.gz` → `test/10002861505982796062.wav` | `81673ad2f0eb6a463e13fd9d5a442d1469e745f9a67565a3b9d20fbff395599a` | 11.52 s | ru | 1781 | CC BY 4.0 | text A |
| 7 | `google/fleurs` @ `70bb2e8` | `data/ru_ru/audio/test.tar.gz` → `test/10008070632189747443.wav` | `78e9c886fbfc247dc7743f9dc7473006b7a50b9401f1db9af16926cf9dae0d04` | 8.64 s | ru | 1926 | CC BY 4.0 | text A |
| 8 | `google/fleurs` @ `70bb2e8` | `data/ru_ru/audio/test.tar.gz` → `test/10011799110630615565.wav` | `d327393251ecdea82bf7b09be85715b068b4ab1fabd2709be698ede923646a72` | 7.92 s | ru | 1917 | CC BY 4.0 | text A |
| 9 | `google/fleurs` @ `70bb2e8` | `data/ru_ru/audio/test.tar.gz` → `test/10021068571959461962.wav` | `0917a419b13b5feb194181cd1cf2dc486cca80710a49a7147c12e3b1147bf36c` | 10.44 s | ru | 1704 | CC BY 4.0 | text A |
| 10 | `google/fleurs` @ `70bb2e8` | `data/ru_ru/audio/test.tar.gz` → `test/10024935581249406669.wav` | `2866329aac3f03a28dde4826d910a06c191df3c7921155b3431ec5b3d0b77e8a` | 7.20 s | ru | 1692 | CC BY 4.0 | text A |
| 11 | `google/fleurs` @ `70bb2e8` | `data/en_us/audio/test.tar.gz` → `test/1003119935936341070.wav` | `33aca50159ec2e3cbcc894eb26faa916d6badb1b49fb75994973561540a7f012` | 10.56 s | en | 1904 | CC BY 4.0 | text A |
| 12 | `google/fleurs` @ `70bb2e8` | `data/en_us/audio/test.tar.gz` → `test/10052240106321793346.wav` | `7603cae3294309ef70d234180cefccc3b13865ee525262228a636069b9b62841` | 8.76 s | en | 1675 | CC BY 4.0 | text A |
| 13 | `google/fleurs` @ `70bb2e8` | `data/en_us/audio/test.tar.gz` → `test/10167324587744183095.wav` | `260bdd1a15e1d35bcc5d91667516ca3bc659285e10f94872182715bcd7880398` | 11.46 s | en | 1950 | CC BY 4.0 | text A |
| 14 | `google/fleurs` @ `70bb2e8` | `data/en_us/audio/test.tar.gz` → `test/10235738076911595987.wav` | `3802ffc3e69c66e0d2e66652015bff0c6b1b8498bfb8670623eb4e34bc9e008d` | 11.42 s | en | 1938 | CC BY 4.0 | text A |
| 15 | `google/fleurs` @ `70bb2e8` | `data/en_us/audio/test.tar.gz` → `test/10323357556845456822.wav` | `6b3081a29a5bb6fc6434e8525690edc26b23844841e119c916183f4ba1863372` | 10.80 s | en | 1876 | CC BY 4.0 | text A |

The machine-readable manifest, `evals/speech/manifest.json`, belongs to slice 1.11. It should carry
the TSV pins of §2.1 as well, so that the reference text is verified like the audio.

### 2.4 Licence, attribution and what follows

- **Licence.** CC BY 4.0 for the dataset (metadata tag; the card's prose says only "CC-BY"). Its
  conditions apply when the material is shared (CC BY 4.0 legal code, section 3(a)). Fetching clips at
  run time into a scratch directory and printing only figures shares nothing. If a transcript or a clip
  is ever published (a CI log, an artifact, a screenshot), section 3(a)(1) asks for the creators'
  identification as supplied, a notice that refers to the licence, a link to the material and an
  indication of changes; section 3(a)(2) allows this "by providing a URI or hyperlink to a resource
  that includes the required information".
- **The sentences.** FLEURS reads FLoRes-101 sentences. The FLORES repository puts its current
  release (FLORES-200) under CC BY-SA 4.0 and states nothing for FLORES-101. Whether the transcripts
  carry a share-alike condition is therefore open. It does not matter while no transcript text enters
  the repository, a log or an artifact; keep it that way (the nightly smoke records numbers, not
  text).
- **Attribution text A** (draft, for the manifest and any report that shows results):
  "Speech clips: FLEURS (`google/fleurs` on Hugging Face, revision `70bb2e8`), CC BY 4.0,
  https://creativecommons.org/licenses/by/4.0/. Creators and citation: see the dataset card,
  https://huggingface.co/datasets/google/fleurs, and arXiv:2205.12446. Sentences from FLoRes-101
  (arXiv:2106.03193). Clips used unmodified." Pointing to the card for the creators' names keeps
  people's names out of tracked files (`CLAUDE.md`, rule 6) and is the form section 3(a)(2) allows.
- **Rule-6 record.** Not needed for this spike: nothing was added to the repository. Slice 1.11,
  which adds the manifest and the bench, writes it; a draft is in §7.
- **A point for the `kz-data-compliance` review.** The clips are recordings of real people's voices,
  published under an open licence. They are not user data and contain no data about the holding, but
  the nightly smoke would process them on GitHub-hosted runners abroad. That looks harmless; list it
  so the review says so explicitly.

### 2.5 Option 2: offline text-to-speech

Question: is there an engine with an acceptable licence and usable Russian and Kazakh voices?

Engines, read at the source:

| Engine | Version checked | Licence | Russian | Kazakh | Source |
|---|---|---|---|---|---|
| Piper (`piper-tts` on PyPI) | 1.9.0 (2026-12-03; 1.9.1 of 2026-12-11 was too young) | GPL-3.0-or-later (PyPI metadata; `COPYING` of the `OHF-Voice/piper1-gpl` repository is GPL v3). The earlier `rhasspy/piper` repository is MIT and says "Development has moved" to `piper1-gpl` | neural voices (below) | neural voices (below) | `https://pypi.org/pypi/piper-tts/1.9.0/json`; `https://raw.githubusercontent.com/OHF-Voice/piper1-gpl/main/COPYING`; `https://raw.githubusercontent.com/rhasspy/piper/master/README.md` |
| espeak-ng | 1.51 (Ubuntu 24.04 package `1.51+dfsg-12build1`, not installed; unpacked into scratch with `apt-get download` and `dpkg -x`) | GPL version 3 or later (`COPYING`, README) | `zle/ru` | `trk/kk`, marked "status testing" | `https://raw.githubusercontent.com/espeak-ng/espeak-ng/master/README.md`, `…/docs/languages.md`, `…/espeak-ng-data/lang/trk/kk` |

Piper "embeds espeak-ng" for phonemisation (piper1-gpl README); the `piper-tts` wheel carries its own
`espeak-ng-data`. Both engines are GPL; they are test tools that would run at test time only, never
inside the delivered product, so their licence matters only if one is shipped (§L item 19 already
asks the lawyers about GPL programs in the sandbox image).

Piper voices: `rhasspy/piper-voices` on Hugging Face, revision
`8906ee338f2b6ae9049217f711d93875525f4eb6` (last modified 2026-12-13; repository tag `mit`). Piper's
own licensing page says the project "makes no license grant of its own over voice models"; each
voice's `MODEL_CARD` names the licence of that voice's own dataset only, and whether a model is a
derivative of its recordings is "an unsettled legal question" (`docs/LICENSING.md` of piper1-gpl).
Its `docs/COMMERCIAL_USE.md` lists voices whose whole training chain uses recordings that permit
commercial use.

| Voice | Dataset and its licence (at the dataset's source) | Trained | On Piper's commercial-use list | Verdict |
|---|---|---|---|---|
| `kk_KZ-issai-high` (6 speakers, 22.05 kHz) | IS2AI Kazakh_TTS; MODEL_CARD "CC-BY-4.0"; the dataset repository's `LICENSE.md` is the CC BY 4.0 text (the Hugging Face copy `issai/KazakhTTS` has no licence field) | from scratch | yes | usable, with attribution |
| `kk_KZ-iseke-x_low` (1 speaker, 16 kHz) | the same | from scratch | yes | usable, with attribution |
| `kk_KZ-raya-x_low` (1 speaker, 16 kHz) | the same | from scratch | yes | usable, with attribution (not run) |
| `ru_RU-denis-medium` (22.05 kHz) | OHF-Voice voice-datasets, CC0 ("These datasets are licensed under CC0") | fine-tuned from the `rdh` base (Flemish, CC0 per MODEL_CARD) | yes | usable |
| `ru_RU-dmitri-medium` (22.05 kHz) | the same, CC0 | fine-tuned from the `hifi_tts_92` base: Hi-Fi TTS (OpenSLR 109), CC BY 4.0 | yes, with Hi-Fi TTS attribution | usable, with attribution |
| `ru_RU-irina-medium` | RHVoice, licence "Unknown" | fine-tuned from `hifi_tts_92` | no ("no documented license") | not usable |
| `ru_RU-ruslan-medium` | RUSLAN corpus, CC BY-NC-SA 4.0 (MODEL_CARD) | fine-tuned from `rdh` | no (non-commercial) | not usable |

Downloaded voice files (each SHA-256 matched the hub's Git LFS SHA-256):

| File | Bytes | SHA-256 |
|---|---|---|
| `kk/kk_KZ/issai/high/kk_KZ-issai-high.onnx` | 127,864,258 | `4dee767c893e8535da821447d12cb030e3569e11254c14030a1da5d8b2222c16` |
| `kk/kk_KZ/iseke/x_low/kk_KZ-iseke-x_low.onnx` | 28,130,791 | `dcf526e1c089823c9f896f8f7fddd9b05d538752e139c8a2b4cf4fba41c9715c` |
| `ru/ru_RU/denis/medium/ru_RU-denis-medium.onnx` | 63,221,984 | `879bc365cb14d1380e3f5ed6044162ccf54c99f6161871569b7f830aec3ce841` |
| `ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx` | 63,221,984 | `9ed9941bac7373f2ec1be36627e0e71a349a59ca5522d4363fd50701db05193a` |

Round trip, to see whether the voices are usable for testing. A fictional text of four sentences per
language, with no digits (Russian 38 words, Kazakh 37 words; taken from the fixture texts about solar
panels on a warehouse roof), was synthesised by each voice, resampled to 16 kHz with
`ffmpeg -ac 1 -ar 16000 -c:a pcm_s16le`, and transcribed once by faster-whisper with the language
given (the §3.2 settings), with the same normalisation as §3.2. Commands (`tts_round.sh`):

```sh
nice -n 10 $R/venv-piper/bin/python -I -m piper -m <voice>.onnx -c <voice>.onnx.json -s <speaker> -i <lang>.txt -f out.wav
LD_LIBRARY_PATH=<unpacked>/usr/lib/x86_64-linux-gnu nice -n 10 <unpacked>/usr/bin/espeak-ng \
  --path=<unpacked>/usr/lib/x86_64-linux-gnu -v <ru|kk> -f <lang>.txt -w out.wav
```

| Voice | Native rate | Audio | Synthesis wall time (process start included) | WER / CER, turbo int8 | large-v3 int8 | small int8 | Language found by turbo |
|---|---|---|---|---|---|---|---|
| Piper `ru_RU-denis-medium` | 22.05 kHz | 20.5 s | 1.69 s | 7.9% / 1.5% | 7.9% / 1.2% | 15.8% / 4.0% | ru (1.00) |
| Piper `ru_RU-dmitri-medium` | 22.05 kHz | 18.6 s | 1.14 s | 2.6% / 0.3% | 2.6% / 0.3% | 10.5% / 3.1% | ru (1.00) |
| espeak-ng `ru` | 22.05 kHz | 18.9 s | 0.04 s | 5.3% / 0.9% | 5.3% / 0.9% | 63.2% / 26.4% | ru (1.00) |
| Piper `kk_KZ-issai-high`, speaker 0 | 22.05 kHz | 19.2 s | 3.29 s | 40.5% / 8.2% | 45.9% / 11.7% | 75.7% / 20.6% | kk (0.98) |
| Piper `kk_KZ-issai-high`, speaker 3 | 22.05 kHz | 18.4 s | 3.30 s | 37.8% / 8.2% | 48.6% / 9.6% | 75.7% / 20.3% | kk (0.98) |
| Piper `kk_KZ-iseke-x_low` | 16 kHz | 24.0 s | 1.02 s | 54.1% / 8.9% | 54.1% / 10.7% | 91.9% / 25.4% | kk (0.98) |
| espeak-ng `kk` | 22.05 kHz | 18.7 s | 0.02 s | 118.9% / 36.1% | 70.3% / 15.1% | 105.4% / 29.9% | en (0.61) |

The transcription runs: turbo int8 RTF 0.53, large-v3 int8 1.32, small int8 0.40 over the 138.4 s of
synthetic audio; 1-minute load average 3.54 → 2.81 across the three runs.

Answer for option 2:

- **Russian: usable.** `ru_RU-denis-medium` (CC0 chain) and `ru_RU-dmitri-medium` (CC0 data, base
  trained on CC BY 4.0 data) come back from turbo at 2.6–7.9% WER, close to read human speech (§3.3).
  espeak-ng Russian is robotic but also comes back at 5.3% with turbo and large-v3.
- **Kazakh: voices exist and their data licence is acceptable (CC BY 4.0), but the synthetic speech
  is poorly recognised**: 37.8–54.1% WER with turbo, against 13.6% on FLEURS read speech with the same
  model. The hypotheses show mispronounced words (for example the first word, "Автор", comes back as
  "Афтыр", "Афтар" or "Ақтар"), so the figure measures the voice as much as the recogniser. Piper
  phonemises through espeak-ng, whose Kazakh voice is marked "testing"; espeak-ng's own Kazakh output
  is not recognised as Kazakh at all.
- So synthetic Kazakh can exercise the pipeline (a Cyrillic Kazakh transcript comes back, and the
  language is identified as `kk` with probability 0.98) but gives no quality figure. It does not
  replace FLEURS, which stays the first candidate. Both engines are GPL; both voice families need their
  `MODEL_CARD` kept with them, and the Kazakh voices and `dmitri` need attribution.

### 2.6 Option 3

A fictional text read by a consenting team member needs a person. Not attempted, as instructed.

## 3. Spike 2 — speech bench

Question: what CPU real-time factor and peak memory do faster-whisper and whisper.cpp reach by model
and quantisation, and does each give sane text in Kazakh, Russian and English?

### 3.1 Engines and models

| Engine | Package (PyPI) | Licence | Notes |
|---|---|---|---|
| faster-whisper | `faster-whisper` 1.2.1 (2025-10-31) with `ctranslate2` 4.9.2 (2026-12-04; 4.9.3 of 2026-12-12 too young) | MIT, MIT | Environment 376 MB: also `av` 19.0.2 (PyAV, which bundles FFmpeg; research 11 §7), `onnxruntime` 1.32.0, `numpy` 2.5.5, `tokenizers` 0.23.3, `huggingface-hub` 2.6.0 |
| whisper.cpp | `pywhispercpp` 1.5.1 (2026-08-22), the only route here because `github.com` is unreachable | MIT | The cp313 manylinux wheel (4,675,987 bytes) bundles `libwhisper.so.1.8.5` and ggml 0.13.1; environment 70 MB (with `numpy`, `requests`, `tqdm`, `platformdirs`) |

Model files (each SHA-256 computed here matched the Git LFS SHA-256 the hub reports):

| Model | Repository @ revision | File | Bytes | SHA-256 | Licence (hub metadata) |
|---|---|---|---|---|---|
| small, CTranslate2 | `Systran/faster-whisper-small` @ `536b0662742c02347bc0e980a01041f333bce120` | `model.bin` | 483,546,902 | `3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671` | MIT |
| large-v3, CTranslate2 | `Systran/faster-whisper-large-v3` @ `edaa852ec7e145841d8ffdb056a99866b5f0a478` | `model.bin` | 3,087,284,237 | `69f74147e3334731bc3a76048724833325d2ec74642fb52620eda87352e3d4f1` | MIT |
| turbo, Transformers (converted here, §3.6) | `openai/whisper-large-v3-turbo` @ `41f01f3fe87f28c78e2fbf8b568835947dd65ed9` | `model.safetensors` | 1,617,824,864 | `542566a422ae4f3fd23f1ba11add198fca01bbf82e66e6a2857b3f608b1eb9d1` | MIT |
| small, ggml f16 | `ggerganov/whisper.cpp` @ `5359861c739e955e79d9a303bcbc70fb988958b1` | `ggml-small.bin` | 487,601,967 | `1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b` | MIT |
| turbo, ggml f16 | the same | `ggml-large-v3-turbo.bin` | 1,624,555,275 | `1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69` | MIT |
| turbo, ggml q5_0 | the same | `ggml-large-v3-turbo-q5_0.bin` | 574,041,195 | `394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2` | MIT |
| large-v3, ggml q5_0 | the same | `ggml-large-v3-q5_0.bin` | 1,081,140,203 | `d75795ecff3f83b5faa89d1900604ad8c780abd5739fae406de19f23ecd98ad1` | MIT |

The original OpenAI model cards differ from the conversions: `openai/whisper-small` and
`openai/whisper-large-v3` carry `apache-2.0` in their metadata, `openai/whisper-large-v3-turbo`
carries `mit`. The plan's "large-v3: Apache-2.0" (slice 1.11) follows the original card; the
CTranslate2 conversion's card says MIT. Slice 1.11 records both.

### 3.2 How the bench ran

- One fresh process per repetition, three repetitions per configuration, under `nice -n 10`, one
  configuration at a time (`bench_queue.sh`). Command per run:
  `nice -n 10 $R/venv-fw/bin/python -I $R/scripts/stt_run.py fw <model_dir> <int8|float32> $R/results/clips.json <out.json> [lid]`
  and `… $R/venv-wcpp/bin/python -I $R/scripts/stt_run.py wcpp <ggml file> ggml …`.
- The script reads each WAV itself and hands both engines the same 16 kHz float32 array, so no audio
  decoder is timed. 4 threads for both engines (`cpu_threads=4`; `n_threads=4`).
- faster-whisper: `WhisperModel(model, device="cpu", compute_type=…, cpu_threads=4, num_workers=1)`,
  `transcribe(audio, language=<clip language>, beam_size=5, vad_filter=False)`, other options at their
  defaults (temperature fallback on).
- whisper.cpp through pywhispercpp: `Model(path, n_threads=4, params_sampling_strategy=1,
  beam_search={"beam_size": 5, "patience": -1.0})`, `transcribe(audio, language=<clip language>)`,
  other parameters at the wrapper's defaults.
- Real-time factor (RTF) = transcription seconds / audio seconds over the 15 clips (162.08 s of audio);
  below 1 is faster than real time. Model load time is reported separately. Peak RSS is the process's
  `ru_maxrss`. The load average and `MemAvailable` were read before the model load and after the last
  clip of every run.
- The first repetition of each faster-whisper configuration also ran language identification
  (`detect_language` on each clip, timed separately, outside the RTF).

Word error rate: reference = the "raw transcription" column of the pinned TSV. Reference and
hypothesis are normalised the same way for every engine (`wer.py`): Unicode NFKC; case-folded;
`ё` → `е`; every character whose Unicode category is punctuation (P…) or symbol (S…) becomes a space;
whitespace collapsed. Digits stay digits, so "1990" against a spelled-out number counts as errors.
WER = word edits / reference words, pooled per language over its 5 clips (Kazakh 88 words, Russian 73,
English 109); CER the same on characters, spaces included. With 73–109 words per language, one word is
about 1 percentage point: read the WER as a sanity figure only.

### 3.3 Results

| Engine | Model | Weights | Runs | RTF median (min–max) | RTF kk / ru / en | Load s median | Peak RSS MiB | WER kk | WER ru | WER en | CER kk / ru / en |
|---|---|---|---|---|---|---|---|---|---|---|---|
| faster-whisper | small | int8 | 3 | 0.33 (0.30–0.34) | 0.46 / 0.28 / 0.21 | 1.0 | 867 | 65.9% | 6.8% | 9.2% | 15.0 / 1.2 / 2.2% |
| faster-whisper | small | float32 | 3 | 0.51 (0.47–0.52) | 0.70 / 0.43 / 0.33 | 1.4 | 2107 | 75.0% | 6.8% | 10.1% | 17.4 / 1.2 / 2.5% |
| faster-whisper | turbo (converted here) | int8 | 3 | 0.46 (0.45–0.57) | 0.43 / 0.53 / 0.42 | 2.6 | 2024 | 13.6% | 4.1% | 6.4% | 2.8 / 0.6 / 1.7% |
| faster-whisper | turbo (converted here) | float32 | 3 | 0.90 (0.89–1.17) | 0.92 / 0.95 / 0.83 | 5.0 | 6659 | 12.5% | 4.1% | 5.5% | 2.5 / 0.6 / 1.7% |
| faster-whisper | large-v3 | int8 | 3 | 1.06 (1.01–1.10) | 1.31 / 1.00 / 0.75 | 5.8 | 4135 (4110–4135) | 25.0% | 4.1% | 3.7% | 4.3 / 0.8 / 0.8% |
| faster-whisper | large-v3 | float32 | 3 | 2.01 (1.94–2.08) | 2.59 / 1.88 / 1.42 | 8.8 | 12714 (12707–12719) | 25.0% | 4.1% | 3.7% | 4.3 / 0.8 / 0.8% |
| whisper.cpp | small | f16 | 3 | 0.53 (0.52–0.54) | 0.59 / 0.56 / 0.43 | 0.4 | 800 | 71.6% | 6.8% | 10.1% | 15.6 / 1.0 / 2.5% |
| whisper.cpp | turbo | q5_0 | 3 | 1.93 (1.91–1.94) | 1.74 / 2.17 / 1.89 | 0.4 | 843 | 11.4% | 4.1% | 7.3% | 2.4 / 0.6 / 1.9% |
| whisper.cpp | turbo | f16 | 3 | 1.82 (1.81–1.86) | 1.66 / 2.06 / 1.78 | 1.0 | 1851 | 12.5% | 4.1% | 5.5% | 2.5 / 0.6 / 1.7% |
| whisper.cpp | large-v3 | q5_0 | 3 | 3.06 (3.02–3.13) | 3.76 / 2.98 / 2.38 | 0.8 | 2028 (2027–2028) | 26.1% | 2.7% | 2.8% | 4.5 / 0.4 / 0.6% |

What the figures say (on this machine, for these 15 clips):

- **faster-whisper turbo int8 is the best balance here**: RTF 0.46, 2.0 GiB peak RSS, Kazakh WER
  13.6%, Russian 4.1%, English 6.4%. It needs the conversion of §3.6.
- **small** is the fastest (int8 RTF 0.33, 0.85 GiB) and fine for Russian and English (6.8% and 9.2%),
  but **not usable for Kazakh** (WER 65.9–75.0%, CER 15–17%): the words are recognisable but most are
  misspelt. It also misidentifies Kazakh as Azerbaijani (§3.4).
- **large-v3** is slower than real time even at int8 (RTF 1.06, 4.0 GiB) and, on these five Kazakh
  clips, worse than turbo (25.0%): it writes some numbers as digits where the reference spells them
  out, and misspells more words. With 88 Kazakh reference words this ranking is a hint, not a result.
- **float32 buys nothing measurable**: large-v3 gave the same text for all 15 clips at int8 and
  float32; turbo differs by one word in Kazakh and one in English; small float32 is worse than int8
  in Kazakh (75.0% against 65.9%). Meanwhile float32 is about twice as slow and takes three times the
  memory (large-v3 float32: 12.4 GiB peak RSS on a 15.7 GiB machine).
- **whisper.cpp through `pywhispercpp` 1.5.1 is slower than faster-whisper for the same weights**,
  except for small: turbo RTF 1.82 (f16) and 1.93 (q5_0) against 0.46 for faster-whisper int8;
  large-v3 q5_0 RTF 3.06. It uses less memory (turbo q5_0: 0.82 GiB). For the same weights the text
  quality matches (turbo f16 gives the same WER as faster-whisper turbo float32). The wheel's ggml
  CPU backend reports `SSE3 SSSE3 AVX AVX2 F16C FMA BMI2 OPENMP REPACK` and no AVX-512
  (`whisper_print_system_info()`); CTranslate2 reports "Selected ISA: AVX2" with Intel MKL as its
  GEMM backend and resolves `int8` to `int8_float32` (`CT2_VERBOSE=1`). Why the gap is this large was
  not established; a native whisper.cpp build was not possible here (`github.com` unreachable).
- Kazakh clips run slower per second of audio than Russian and English with most configurations
  (for example small int8: 0.46 against 0.28 and 0.21).
- Every configuration produced identical text in its three repetitions, so the WER is per
  configuration, not per run.

### 3.4 Language identification

| Model (faster-whisper, first run) | kk clips: detected (probability) | ru: lowest probability | en: lowest probability |
|---|---|---|---|
| small int8 | kk (0.48), kk (0.40), az (0.58), kk (0.48), az (0.84) | 0.89, all `ru` | 0.96, all `en` |
| small float32 | kk (0.48), kk (0.39), az (0.55), kk (0.47), az (0.84) | 0.91, all `ru` | 0.96, all `en` |
| turbo (converted here) int8 | kk (0.99), kk (0.99), kk (0.99), kk (0.99), kk (0.99) | 0.81, all `ru` | 1.00, all `en` |
| turbo (converted here) float32 | kk (0.99), kk (0.99), kk (0.99), kk (0.99), kk (0.99) | 0.77, all `ru` | 1.00, all `en` |
| large-v3 int8 | kk (0.97), kk (0.96), kk (0.98), kk (0.97), kk (0.95) | 0.84, all `ru` | 0.96, all `en` |
| large-v3 float32 | kk (0.98), kk (0.97), kk (0.98), kk (0.98), kk (0.97) | 0.87, all `ru` | 0.97, all `en` |

- **small** identified 2 of the 5 Kazakh clips as Azerbaijani (`az`, 0.55–0.84) and the other 3 as
  Kazakh with probability below 0.5. turbo and large-v3 found Kazakh for all 5 at 0.95–0.99.
  Russian and English were always identified, but one Russian clip stayed between 0.77 and 0.91 with
  every model.
- Language identification is not free: one call took 0.8–1.3 s per clip with small int8, 3.4–5.4 s
  with turbo int8, 3.8–5.5 s with large-v3 int8 (timed apart from the RTF).
- So the transcription should not rely on small's language identification for Kazakh. With turbo
  it worked on these clips; slice 1.11 decides how the language is chosen.

### 3.5 Load and memory during the runs

Every run's 1-minute load average and `MemAvailable`, read before the model load and after the last
clip. Other agents' builds and tests account for most of the load; this machine has 4 vCPUs, so a
load near 4 means the bench shared the CPU with other work.

| Engine | Model | Weights | Load average before → after (1-min), per run | MemAvailable MiB before → after, per run | Same text in every run |
|---|---|---|---|---|---|
| faster-whisper | small | int8 | 0.94 → 2.08; 2.08 → 2.84; 2.84 → 2.69 | 15080 → 14185; 14839 → 14059; 14473 → 14180 | yes |
| faster-whisper | small | float32 | 2.69 → 3.31; 3.31 → 2.98; 3.06 → 3.14 | 14397 → 13218; 14791 → 13108; 14499 → 13019 | yes |
| faster-whisper | turbo (converted here) | int8 | 2.17 → 2.91; 2.91 → 4.41; 4.41 → 2.92 | 14477 → 12128; 13459 → 12811; 13993 → 12912 | yes |
| faster-whisper | turbo (converted here) | float32 | 2.92 → 3.77; 3.77 → 4.17; 4.17 → 3.34 | 14346 → 10671; 14905 → 10495; 14540 → 10480 | yes |
| faster-whisper | large-v3 | int8 | 3.14 → 3.26; 3.26 → 2.97; 2.97 → 3.04 | 14313 → 10687; 14471 → 10715; 14326 → 10996 | yes |
| faster-whisper | large-v3 | float32 | 3.04 → 3.59; 3.59 → 2.96; 2.96 → 3.07 | 14625 → 5972; 14776 → 6012; 14764 → 5733 | yes |
| whisper.cpp | small | f16 | 3.34 → 4.26; 4.26 → 4.30; 4.30 → 4.12 | 14189 → 14285; 15053 → 14328; 15090 → 14318 | yes |
| whisper.cpp | turbo | q5_0 | 4.12 → 4.08; 4.08 → 4.03; 4.03 → 4.16 | 15072 → 14333; 15109 → 14280; 15078 → 14319 | yes |
| whisper.cpp | turbo | f16 | 4.16 → 4.02; 4.02 → 4.42; 4.42 → 4.15 | 15100 → 13289; 15107 → 13132; 14903 → 13278 | yes |
| whisper.cpp | large-v3 | q5_0 | 4.15 → 4.01; 4.01 → 4.05; 4.05 → 4.12 | 15085 → 13108; 15092 → 13017; 15034 → 13098 | yes |

Peak RSS is the measured `ru_maxrss` of the process (table above); the drop in `MemAvailable` also
includes the page cache of the model file. Two short probes ran during the second whisper.cpp turbo q5_0
run (reading the build flags of both engines, about one second each), and this spike's own package
installs and model downloads overlapped the first faster-whisper small runs; both may have slowed
those runs slightly.

### 3.6 Converting turbo to CTranslate2 ourselves

Tools, in a separate environment of 1.1 GB: `torch==2.15.0+cpu` from the PyTorch CPU index,
`transformers` 5.27.0 and `ctranslate2` 4.9.2 (`uv pip install --exclude-newer 2026-12-07T23:59:59Z
"transformers==5.27.0" "ctranslate2==4.9.2"`). Not tried without torch. Input: the files of
`openai/whisper-large-v3-turbo` at `41f01f3…` (`model.safetensors` above, plus `config.json`,
`generation_config.json`, `preprocessor_config.json`, `tokenizer.json`, `tokenizer_config.json`,
`vocab.json`, `merges.txt`, `added_tokens.json`, `special_tokens_map.json`, `normalizer.json`).
Command:

```sh
nice -n 10 $R/venv-conv/bin/python -I -c '
import resource, sys
from ctranslate2.converters import TransformersConverter
c = TransformersConverter(sys.argv[1], copy_files=["tokenizer.json", "preprocessor_config.json"])
c.convert(sys.argv[2], quantization="float16", force=True)
print("peak_rss_mib", round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024))
' $R/models/hf-turbo $R/models/fw-turbo
```

| Run | Wall time | Peak RSS | Load average before |
|---|---|---|---|
| first (cold page cache) | 12.2 s | 2,329 MiB | 2.39 |
| repeat, into a new directory | 4.4 s | 2,311 MiB | 3.79 |

Output (identical in both runs, so the conversion is deterministic with these versions):

| File | Bytes | SHA-256 |
|---|---|---|
| `model.bin` (float16 weights) | 1,617,884,929 | `e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da` |
| `config.json` | 2,263 | `b0253ea6c0d3bea6b1e19e91a02acfd3b53f4467362efcb5a3e6b16c9b3a9b7e` |
| `preprocessor_config.json` | 340 | `7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711` |
| `tokenizer.json` | 2,710,337 | `297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd` |
| `vocabulary.json` | 1,068,114 | `c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1` |

faster-whisper loads this directory as is and quantises at load time (`compute_type` int8 or
float32). So the tool requirement is modest (a CPU-only environment of about 1.1 GB, 2.3 GiB of
memory, seconds of CPU), and the result can be pinned by these checksums: slice 1.11 can either commit
the recipe and verify the output, or convert once and store the output where the other model files
live. Converting with newer `transformers` or `ctranslate2` versions may change the bytes; re-check the
checksums when either is upgraded.

### 3.7 What the bench cannot say

- It does not measure quality on real voice notes in Kazakh or on mixed Kazakh-Russian speech: the
  clips are read sentences by adult speakers, recorded cleanly, 5 per language. The label "Kazakh and
  mixed speech: quality not measured" stays (plan §A.2, §N item 5).
- Its speed and memory figures belong to this shared 4-vCPU virtual machine with other work running;
  they do not transfer to the pilot host, whose hardware is not chosen.
- Five clips per language are too few to rank models whose WER differs by a few points.

## 4. Spike 3 — Docling with or without torch

Question: what does CPU torch add to Docling (installed size, speed, table quality) against the lite
path, `NativePdfPipeline`?

### 4.1 What was installed

| Environment | Install command | Packages (`uv pip list`) | Size on disk |
|---|---|---|---|
| lite | `uv pip install --exclude-newer 2026-12-07T23:59:59Z "docling-slim[format-pdf,format-office,format-xlsx,convert-core]==2.156.0"` | 54 lines | 330 MB |
| torch | first `uv pip install --index-url https://download.pytorch.org/whl/cpu "torch==2.15.0+cpu" torchvision` (resolved `torchvision==0.29.2+cpu`), then `uv pip install --exclude-newer 2026-12-07T23:59:59Z "docling-slim[standard]==2.156.0"` | 109 lines | 1,234 MB |

`docling-slim` 2.156.0 (2026-12-02, MIT) was the newest version at least seven days old; 2.158.0
(2026-12-10) is the latest. The torch environment also holds `docling-core` 2.110.0,
`docling-ibm-models` 4.0.5, `docling-parse` 7.28.0, `rapidocr` 3.10.0 and `accelerate` 1.16.0. Its
largest parts (`du -sm`): `torch` 747 MB, OpenCV 93 + 79 MB, SciPy 81 + 30 MB, `transformers` 62 MB,
`pandas` 45 MB, `docling_parse` 35 MB, `rapidocr` 32 MB, `sympy` 30 MB. So CPU torch and what comes
with the `standard` extra add about 900 MB to the environment, plus the models below. torch 2.15.0 is
"Apache-2.0 AND Apache-2.0 WITH LLVM-exception AND BSD-2-Clause AND BSD-3-Clause AND BSL-1.0 AND ISC AND
MIT AND Zlib" (PyPI `license_expression`); torchvision 0.29.2 is BSD.

Models, fetched with `HF_HOME=$R/hf-home docling-tools models download layout tableformer -o $R/models/docling-artifacts`
(669 MB in all):

| Repository | Commit downloaded | Size | Licence (hub metadata) |
|---|---|---|---|
| `docling-project/docling-layout-heron` | `8f39ad3c0b4c58e9c2d2c84a38465abf757272d8` | 164 MB | apache-2.0 |
| `docling-project/docling-layout-heron-onnx` | `40bde044036bb181c130ddf6c51792187268748f` | 164 MB | apache-2.0 (downloaded by the `layout` choice; not used by the run below) |
| `docling-project/docling-models` (TableFormer: `accurate` 203 MB, `fast` 139 MB) | `fc0f2d45e2218ea24bce5045f58a389aed16dc23` | 342 MB | card `cdla-permissive-2.0`; tags `cdla-permissive-2.0` and `apache-2.0` |

### 4.2 How it was measured

Fixture: one generated PDF (`make_fixtures.py`, ReportLab 5.1.3, DejaVu Sans) of 6 A4 pages, two per
language (Russian, Kazakh, English): a page with a title, a section heading and two paragraphs, and a
page with a section heading, a ruled 5 × 4 budget table and a paragraph. All text is fictional (solar
panels on a fictional warehouse). Text-layer characters per page (non-whitespace): 690, 357, 676, 384,
619, 330.

```sh
nice -n 10 $R/venv-dl-lite/bin/python -I $R/scripts/docling_bench.py native docling.pdf truth.json out.json 3
HF_HOME=$R/hf-home HF_HUB_OFFLINE=1 nice -n 10 $R/venv-dl-torch/bin/python -I $R/scripts/docling_bench.py \
  standard docling.pdf truth.json out.json 3 $R/models/docling-artifacts
```

`native` = `NativePdfPipeline` with `NativePdfPipelineOptions()`. `standard` = the default PDF
pipeline with `PdfPipelineOptions(do_ocr=False, do_table_structure=True)`, TableFormer `ACCURATE`,
`AcceleratorOptions(num_threads=4, device=CPU)`, models from the local artifacts path. Each mode ran in
three fresh processes; each process timed the converter construction, a first (cold) conversion and
three warm conversions. Quality: headings found among the 9 drawn, tables found among the 3 drawn,
tables with the drawn shape, and table cells equal to the drawn text after collapsing whitespace.

### 4.3 Results

| Path | Cold conversion, 6 pages (3 processes) | Warm conversion per page, median of each process | Peak RSS | Items found | Headings | Tables | Cells exact |
|---|---|---|---|---|---|---|---|
| lite (`NativePdfPipeline`) | 0.12–0.38 s | 0.017–0.022 s | 239–249 MiB | 115 `text` items (one per line) | 0/9 | 0/3 | 0/60 |
| torch (layout + TableFormer accurate) | 9.3–14.8 s | 1.05–1.10 s | 1,760–1,886 MiB | 9 `section_header`, 7 `text`, 3 `table` | 9/9 | 3/3 (all 5 × 4) | 60/60 |

Load average (1 minute) 2.81 → 2.53 during the lite runs and 2.53 → 3.64 during the torch runs.
For scale, reading the text layer alone with pypdfium2 5.15.2 took 0.43 ms per page on the same file
(median of 5, `textlayer_bench.py`).

Text coverage (`docling_text.py`, one more process per path): 8 of the 9 drawn paragraphs came out
verbatim (whitespace collapsed) in `export_to_text()` on both paths; the ninth is the same Russian
paragraph on both, where the em dash "—" came out as a hyphen "-" (checked for the lite path by
substituting the hyphen). The torch path rendered all 9 headings as Markdown headings, all at the
same level (`##`, the title included), and joined paragraphs in places (7 `text` items for the 9
drawn paragraphs; on the first Russian page the two paragraphs became one item); the lite path gives
no headings. In this Docling version the heron layout model also declares an ONNX Runtime engine
(`docling/datamodel/stage_model_specs.py`; the default engine is Transformers); whether layout runs
without torch through it was not tested.

### 4.4 Answer

- The lite path is fast (about 20 ms per page) and small (330 MB), but gives lines of text only: no
  headings, no tables, no reading order beyond the line order. That matches research 11 §5.
- CPU torch adds about 900 MB of packages and 669 MB of models (506 MB without the ONNX copy of the
  layout model, which this run did not use), takes about 1.1 s per page warm and about 10–15 s for
  the first document of a process, and needs about 1.8 GiB of memory. In exchange it found every
  heading and reproduced every table cell exactly on these fixtures.
- Recommendation for slice 1.9: keep the lite path as the default, as the plan says, because the card
  and the scorer need page text, not layout, in Stage 1. Adopt torch only if a requirement needs tables
  as tables (for example budget figures read into fields); if so, run it as a separate sandbox task
  with its own image and memory limit, warm (one process for many documents), and pin the three model
  commits above. This is a proposal for the slice, not a decision.
- Not measured: scanned pages through Docling, OCR inside Docling, complex real-world layouts
  (multi-column, merged cells, tables across pages).

## 5. Spike 4 — scanned PDF pages

Question: how long does it take to rasterise and recognise a scanned page with the provisional engine
(Tesseract, `kaz+rus+eng`), how much text comes back, and what draft follows for
`documents.ocrMinCharsPerPage`?

### 5.1 Set-up

- Engine: the local `tesseract 5.3.4` (Leptonica 1.82.0), Ubuntu packages `tesseract-ocr-kaz`, `-rus`,
  `-eng` `1:4.1.0-2`. Their changelog names `https://github.com/tesseract-ocr/tessdata_fast.git` as the
  source, and the file sizes equal the `tessdata_fast` files (kaz 4,734,644, rus 3,861,738, eng
  4,113,088 bytes), so **the packaged data is `tessdata_fast`**. For comparison, `tessdata_best` was
  fetched from `raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/` (licence file: Apache
  2.0): kaz 7,528,853 bytes, SHA-256 `34cbd9204b1ff3cc813d50b29e3c0ae3752bcc201f261a4a393ceca3895aea9d`;
  rus 15,301,764, `b617eb6830ffabaaa795dd87ea7fd251adfe9cf0efe05eb9a2e8128b7728d6b6`; eng 15,400,601,
  `8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba`. The image of slice 1.10 is
  Debian trixie with Tesseract 5.5.0 (research 11 §6), not run here.
- Fixtures (`make_fixtures.py`, fictional text, DejaVu Sans, body 11 pt, A4): one full page each in
  Russian, Kazakh (with all of ә ғ қ ң ө ұ ү һ і), English, and a mixed Kazakh-Russian page; plus a
  blank page, a page holding only the heading "Приложение 2", and a two-page file whose second page
  holds only the page number. Text-layer characters per page (non-whitespace, pypdfium2): Russian
  1,223, Kazakh 1,205, English 1,095, mixed 962, heading-only 11, page-number page 1, blank 0.
- "Scans": each text page rendered at 300 dpi in greyscale and saved as an image-only PDF (no text
  layer), plus a degraded copy (rotated 0.8°, Gaussian blur 0.8, random grey-level noise of up to ±90
  at 2% of pixel positions, JPEG quality 60, fixed seed). The blank and heading-only pages were
  turned into image-only PDFs too.
- Per scan, resolution (150, 200, 300 dpi) and data set (fast, best), three repetitions: pypdfium2
  5.15.2 renders the page to greyscale, then
  `OMP_THREAD_LIMIT=1 tesseract page.png stdout -l kaz+rus+eng --psm 3` (one process per page, so the
  time includes starting Tesseract and loading three language models). Accuracy: character error rate
  against the drawn text after collapsing whitespace; for Kazakh, the share of Kazakh-specific letters
  that the optimal alignment leaves unchanged. Command:
  `nice -n 10 $R/venv-fix/bin/python -I $R/scripts/ocr_bench.py fixtures work out.json $R/downloads/tessdata_best`.
- Load average (1 minute) 3.64 at the start, 1.95 at the end (10:37–10:42 UTC).

### 5.2 Results

Median of three, seconds per page; CER in percent; characters are non-whitespace.

| Page | Variant | dpi | Render s | OCR s, fast | OCR s, best | Chars recognised fast / best (drawn) | CER fast / best | Kazakh letters kept fast / best |
|---|---|---|---|---|---|---|---|---|
| Russian | clean | 150 | 0.06–0.06 | 0.89 | 2.41 | 1223 / 1223 (1223) | 0.1 / 0.0 | – / – |
| Russian | clean | 200 | 0.07–0.07 | 0.92 | 3.20 | 1223 / 1223 (1223) | 0.0 / 0.0 | – / – |
| Russian | clean | 300 | 0.10–0.10 | 1.23 | 3.39 | 1223 / 1224 (1223) | 0.0 / 0.2 | – / – |
| Russian | degraded | 150 | 0.05–0.07 | 0.83 | 2.67 | 1223 / 1224 (1223) | 0.0 / 0.2 | – / – |
| Russian | degraded | 200 | 0.07–0.07 | 0.87 | 2.85 | 1223 / 1223 (1223) | 0.0 / 0.1 | – / – |
| Russian | degraded | 300 | 0.09–0.12 | 1.21 | 3.25 | 1223 / 1224 (1223) | 0.0 / 0.2 | – / – |
| Kazakh | clean | 150 | 0.05–0.08 | 0.89 | 1.40 | 1205 / 1205 (1205) | 0.4 / 0.1 | 168/173 / 171/173 |
| Kazakh | clean | 200 | 0.07–0.07 | 0.98 | 1.47 | 1206 / 1206 (1205) | 0.5 / 0.3 | 168/173 / 171/173 |
| Kazakh | clean | 300 | 0.09–0.10 | 1.18 | 1.85 | 1205 / 1205 (1205) | 0.4 / 0.1 | 168/173 / 171/173 |
| Kazakh | degraded | 150 | 0.06–0.06 | 0.88 | 1.25 | 1207 / 1206 (1205) | 0.6 / 0.5 | 171/173 / 171/173 |
| Kazakh | degraded | 200 | 0.07–0.07 | 0.92 | 1.38 | 1202 / 1205 (1205) | 0.6 / 0.3 | 167/173 / 171/173 |
| Kazakh | degraded | 300 | 0.09–0.11 | 1.25 | 1.81 | 1204 / 1204 (1205) | 0.2 / 0.5 | 171/173 / 171/173 |
| English | clean | 150 | 0.06–0.07 | 0.71 | 2.27 | 1095 / 1095 (1095) | 0.0 / 0.0 | – / – |
| English | clean | 200 | 0.07–0.08 | 0.79 | 2.72 | 1095 / 1095 (1095) | 0.0 / 0.0 | – / – |
| English | clean | 300 | 0.10–0.11 | 0.98 | 3.34 | 1095 / 1095 (1095) | 0.0 / 0.0 | – / – |
| English | degraded | 150 | 0.06–0.06 | 0.69 | 2.34 | 1095 / 1095 (1095) | 0.0 / 0.0 | – / – |
| English | degraded | 200 | 0.07–0.07 | 0.78 | 2.29 | 1095 / 1095 (1095) | 0.0 / 0.0 | – / – |
| English | degraded | 300 | 0.13–0.14 | 1.09 | 2.79 | 1095 / 1095 (1095) | 0.0 / 0.0 | – / – |
| Mixed kk/ru | clean | 150 | 0.05–0.06 | 0.80 | 1.85 | 962 / 962 (962) | 0.3 / 0.2 | 40/43 / 43/43 |
| Mixed kk/ru | clean | 200 | 0.06–0.07 | 0.85 | 2.30 | 962 / 962 (962) | 0.4 / 0.0 | 40/43 / 43/43 |
| Mixed kk/ru | clean | 300 | 0.09–0.10 | 1.13 | 2.27 | 962 / 963 (962) | 0.3 / 0.3 | 40/43 / 43/43 |
| Mixed kk/ru | degraded | 150 | 0.06–0.06 | 0.70 | 2.09 | 962 / 962 (962) | 0.2 / 0.2 | 43/43 / 43/43 |
| Mixed kk/ru | degraded | 200 | 0.07–0.07 | 0.83 | 2.16 | 962 / 962 (962) | 0.4 / 0.3 | 39/43 / 42/43 |
| Mixed kk/ru | degraded | 300 | 0.09–0.10 | 1.08 | 2.29 | 962 / 962 (962) | 0.5 / 0.3 | 39/43 / 42/43 |
| Blank | clean | 150 | 0.05–0.06 | 0.12 | 0.19 | 0 / 0 (0) | – / – | – / – |
| Blank | clean | 200 | 0.06–0.07 | 0.15 | 0.19 | 0 / 0 (0) | – / – | – / – |
| Blank | clean | 300 | 0.10–0.10 | 0.22 | 0.32 | 0 / 0 (0) | – / – | – / – |
| Heading only | clean | 150 | 0.05–0.05 | 0.13 | 0.19 | 11 / 11 (11) | 0.0 / 0.0 | – / – |
| Heading only | clean | 200 | 0.06–0.08 | 0.17 | 0.26 | 11 / 11 (11) | 0.0 / 0.0 | – / – |
| Heading only | clean | 300 | 0.09–0.09 | 0.25 | 0.31 | 11 / 11 (11) | 0.0 / 0.0 | – / – |

Every scan had 0 text-layer characters, as intended. On the blank page Tesseract returned nothing;
on the heading-only page it returned the 11 characters of the heading exactly.

### 5.3 What this says

- **Time per page**: rendering takes 0.05–0.14 s; recognition with `tessdata_fast` 0.7–1.3 s for a
  full page, with `tessdata_best` 1.3–3.4 s, on one thread; 0.1–0.4 s for a blank or heading-only
  page. A 300 dpi full page costs 1.1–1.3 s (fast) or 1.9–3.5 s (best) end to end. So a
  100-page scanned document is roughly 2–6 minutes on one core at 300 dpi; pages are independent and
  can run in parallel.
- **Accuracy on these fixtures is near perfect at every resolution** (CER at most 0.6%), even on the
  degraded copies, because the pages are clean renders of a standard font. It says nothing about
  photographed or faxed paper (§N item 7).
- **`tessdata_best` keeps more Kazakh letters**: 171 of 173 on the Kazakh page at every setting,
  against 167–171 with the packaged fast data; on the mixed page 42–43 of 43 against 39–43. It costs
  1.4–3.5 times the recognition time. For a Kazakh-first holding this favours shipping `tessdata_best`
  for `kaz` at least, pinned by the checksums above (research 05 already recommends it). Slice 1.10
  decides.
- **Resolution**: 150 dpi was as accurate as 300 dpi here and took 10–39% less time per page
  (render plus recognition), but these fixtures were rendered from vector text at 300 dpi, so they
  flatter low resolutions. Keep 300 dpi until real scans say otherwise.

### 5.4 Draft for `documents.ocrMinCharsPerPage` — draft, to be approved

**Proposed draft value: 50** non-whitespace characters of text layer per page (current plan default:
`1`, "only pages with no text at all"). Labelled "draft — to be approved" (plan §L item 30); the owner
approves it with the other technical limits.

Reasoning, from the figures above:

1. The two errors are not equal. A threshold that is too low lets a scanned page with a few stray
   text-layer characters (a stamp, a page number, a scanner's footer) skip recognition, and its
   content is silently missing from the card and the scorer: the known weak case of §N item 7. A
   threshold that is too high only sends a sparse digital page to recognition.
2. Sending a sparse page to recognition is cheap and harmless here: 0.1–0.4 s for a blank or
   heading-only page, and the heading came back exactly. A full page costs 0.7–3.5 s.
3. Real content pages are far above 50: the full text pages here hold 962–1,223 characters, and the
   lightest page of the Docling fixture (a table page) 330. The sparse digital pages are far below
   it: heading-only 11, page number 1.
4. So 50 sits about an order of magnitude below the lightest real page measured and catches any
   stray layer shorter than about one line of text. What real stray layers hold was not measured
   (no sample documents); 50 is a judgement on that point, not a measurement.

Two conditions for slice 1.10 to consider with it, not measured here: when a page is recognised
although it has a text layer, keep the text layer and add the recognised text only if it is longer,
so that a sparse digital page never loses text; and count a page that is mostly covered by one image
as a scan whatever its text layer holds (the ink-coverage idea of research 05). The OCR bake-off on
sample documents replaces this draft.

## 6. What could not be checked, and why

| Item | Why not | What closes it |
|---|---|---|
| Quality on real Kazakh voice notes and on mixed Kazakh-Russian speech | No cleared real audio (ROADMAP Stage −1); agents cannot record speech; FLEURS is read speech in a quiet room | Cleared real voice notes and the STT bake-off (§N item 5) |
| Speed and memory on the pilot host | Its hardware is not chosen; this machine is a shared 4-vCPU VM with other agents running | The bench re-run on the chosen host |
| whisper.cpp `large-v3` at f16 (`ggml-large-v3.bin`, 3,095,033,483 bytes) | Left out to save disk and time; `large-v3-q5_0` and the f16 turbo were run instead | One more bench row when the host is known |
| The whisper.cpp command-line build from source | `github.com` unreachable (HTTP 400); only the PyPI wheel `pywhispercpp` 1.5.1 was used | Slice 1.11, if whisper.cpp is chosen: build or wheel, pinned by checksum |
| The upstream conversion of turbo to CTranslate2 | No CTranslate2 conversion of turbo exists under the vendor's organization (research 11 §7); this note converted it here (§3.6) | Slice 1.11 commits the conversion recipe and pins the result by checksum |
| Releases and web pages on GitHub (espeak-ng releases, `IS2AI/Kazakh_TTS` web page, `OHF-Voice/voice-datasets` releases) | `github.com` unreachable; repository files were read through `raw.githubusercontent.com` | Re-read when reachable, if a slice needs more than the repository files |
| The FLORES-101 sentence licence | The FLORES repository states no licence for FLORES-101 (only CC BY-SA 4.0 for FLORES-200) | Keep transcript text out of tracked files, logs and artifacts; ask the lawyers only if text must be published |
| Real scans (paper photographed or scanned) | No sample documents (ROADMAP Stage −1); the "scans" here are rendered fixtures, some degraded on purpose | Sample documents and the OCR bake-off (§N item 7) |
| RapidOCR (the alternative engine of research 05) | Out of this spike's scope; only Tesseract was measured | The OCR bake-off |
| Tesseract 5.5 in the trixie image | Only the local 5.3.4 was run; the image is built in CI only (no Docker daemon here) | Slice 1.10's `sandbox` job |
| Docling with OCR, and Docling on scanned pages | The spike measured digital PDFs with OCR off, as the plan asks; OCR is the Tesseract path of §5 | Slice 1.10, if torch is adopted |

## 7. Draft rule-6 record for slice 1.11 (to copy after re-checking)

The supply-chain policy's rule 6 asks for purpose, licence, maintainer or backing, 12-month release
count, open advisories and transitive dependency count. For a dataset fetched at run time the record
would read:

| Field | Draft |
|---|---|
| Item | FLEURS speech clips and test TSVs, `google/fleurs` on Hugging Face, revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd` |
| Purpose | Real read speech for `pnpm stt:bench` and the nightly smoke: speed, memory and a sanity word error rate. Never for quality claims about voice notes |
| What is fetched | 15 WAV members (5 per language, §2.3) streamed from three archives, and three TSVs; each verified by SHA-256 before use |
| Where it lives | In memory or a temporary directory of the run; never in the repository, an image, a cache that outlives the job, or the seed |
| Licence | CC BY 4.0 (dataset metadata). Outside `licences.allow.json`, which covers packages; recorded as a run-time data exception. Sentences from FLoRes-101, whose licence is not stated (§2.4) |
| Attribution | Text A of §2.4, in the manifest and in any report that shows results |
| Maintainer or backing | Published by Google on Hugging Face; no change to these files since 2023-02-07 |
| Release count, advisories, transitive dependencies | Not applicable to a fixed dataset revision; the fetch needs only HTTPS and the streaming reader |
| Failure mode | A missing host or a checksum mismatch fails the job loudly; nothing is skipped (§N item 10) |

If option 2 is also adopted (Piper voices), the same record is needed for `piper-tts` (GPL-3.0-or-later,
a test tool only) and for each voice file, with the voice's `MODEL_CARD` kept next to it, as Piper's own
commercial-use page asks.

## 8. Sources (all read on 2026-12-14)

Speech data and licences:

- FLEURS dataset metadata, refs and file tree: `https://huggingface.co/api/datasets/google/fleurs`,
  `https://huggingface.co/api/datasets/google/fleurs/refs`,
  `https://huggingface.co/api/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/kk_kz?recursive=true&expand=true`
  (and the same for `ru_ru` and `en_us`).
- FLEURS dataset card at the pinned revision:
  `https://huggingface.co/datasets/google/fleurs/raw/70bb2e84b976b7e960aa89f1c648e09c59f894dd/README.md`.
- FLEURS files: `https://huggingface.co/datasets/google/fleurs/resolve/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/<lang>/audio/test.tar.gz`
  and `…/data/<lang>/test.tsv`.
- FLEURS paper page: `https://arxiv.org/abs/2205.12446`. FLoRes-101 paper page: `https://arxiv.org/abs/2106.03193`.
- FLORES licences: `https://raw.githubusercontent.com/facebookresearch/flores/main/README.md`,
  `https://raw.githubusercontent.com/facebookresearch/flores/main/LICENSE_CC-BY-SA`,
  `https://raw.githubusercontent.com/facebookresearch/flores/main/previous_releases/flores101/README.md`,
  `https://dl.fbaipublicfiles.com/flores101/dataset/flores101_dataset.tar.gz`,
  `https://raw.githubusercontent.com/openlanguagedata/flores/main/README.md`.
- CC BY 4.0 legal code: `https://creativecommons.org/licenses/by/4.0/legalcode.en`.

Text-to-speech:

- `https://pypi.org/pypi/piper-tts/json`, `https://pypi.org/pypi/piper-tts/1.9.0/json`.
- `https://raw.githubusercontent.com/OHF-Voice/piper1-gpl/main/README.md`, `…/COPYING`,
  `…/docs/LICENSING.md`, `…/docs/COMMERCIAL_USE.md`.
- `https://raw.githubusercontent.com/rhasspy/piper/master/README.md`, `…/LICENSE.md`.
- `https://huggingface.co/api/models/rhasspy/piper-voices?blobs=true`;
  `https://huggingface.co/rhasspy/piper-voices/resolve/8906ee338f2b6ae9049217f711d93875525f4eb6/<path>`
  (README.md, each voice's `MODEL_CARD`, `.onnx` and `.onnx.json`).
- Kazakh_TTS: `https://raw.githubusercontent.com/IS2AI/Kazakh_TTS/master/README.md`, `…/LICENSE.md`;
  `https://huggingface.co/api/datasets/issai/KazakhTTS`,
  `https://huggingface.co/datasets/issai/KazakhTTS/raw/main/README.md`; `https://issai.nu.edu.kz/tts2-eng/`.
- `https://raw.githubusercontent.com/OHF-Voice/voice-datasets/master/README.md`.
- Hi-Fi TTS: `https://www.openslr.org/109/`.
- espeak-ng: `https://raw.githubusercontent.com/espeak-ng/espeak-ng/master/README.md`, `…/COPYING`,
  `…/docs/languages.md`, `…/espeak-ng-data/lang/trk/kk`, `…/espeak-ng-data/lang/zle/ru`; the Ubuntu
  package through `apt-get download espeak-ng espeak-ng-data libespeak-ng1 libpcaudio0 libsonic0`
  (`archive.ubuntu.com`, noble).

Speech engines and models:

- `https://pypi.org/pypi/faster-whisper/json`, `https://pypi.org/pypi/ctranslate2/json`,
  `https://pypi.org/pypi/pywhispercpp/json`, `https://pypi.org/pypi/transformers/json`.
- `https://huggingface.co/api/models/Systran/faster-whisper-small?blobs=true`,
  `https://huggingface.co/api/models/Systran/faster-whisper-large-v3?blobs=true`,
  `https://huggingface.co/api/models/openai/whisper-large-v3-turbo?blobs=true`,
  `https://huggingface.co/api/models/ggerganov/whisper.cpp?blobs=true`,
  `https://huggingface.co/api/models/openai/whisper-large-v3`, `https://huggingface.co/api/models/openai/whisper-small`;
  files through `https://huggingface.co/<repo>/resolve/<revision>/<file>`.

Documents and OCR:

- `https://pypi.org/pypi/docling-slim/2.156.0/json`, `https://pypi.org/pypi/torch/2.15.0/json`,
  `https://pypi.org/pypi/torchvision/0.29.2/json`, `https://download.pytorch.org/whl/cpu/torch/`,
  `https://download.pytorch.org/whl/cpu/torchvision/`.
- Docling model repositories through `docling-tools models download layout tableformer` and
  `https://huggingface.co/api/models/docling-project/docling-layout-heron`,
  `…/docling-layout-heron-onnx`, `…/docling-models`.
- `https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/{kaz,rus,eng}.traineddata` and
  `…/LICENSE`; sizes of `tessdata` and `tessdata_fast` from the same host; the Ubuntu
  `tesseract-ocr-{kaz,rus,eng}` package changelog (`/usr/share/doc`).
- `https://pypi.org/pypi/pypdfium2/5.15.2/json`, `https://pypi.org/pypi/reportlab/5.1.3/json`,
  `https://pypi.org/pypi/rapidfuzz/3.14.7/json`, `https://pypi.org/pypi/pillow/13.0.0/json`.
