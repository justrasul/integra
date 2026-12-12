# 05 — Document parsing and OCR

Research date: **2026-12-12**. Every factual claim below was opened at the cited source on that date ("checked 2026-12-12"). Three kinds of evidence are used and marked:

- **[web]** — page fetched on the checked date.
- **[registry]** — PyPI JSON API / `npm view` queried on the checked date.
- **[source]** — package wheel downloaded with `pip download --no-deps` and the source files read (no code executed).

Anything not confirmed is marked **UNVERIFIED** with what was tried. Statements labelled *Design note* are this document's own reasoning, not sourced facts.

Scope reminder: attachments are PDF (digital + scanned), DOCX, XLSX (with formulas), PPTX, photos; languages Russian, Kazakh (Cyrillic, incl. Ә Ғ Қ Ң Ө Ұ Ү Һ І), English, mixed; up to ~100 MB; confidential files must be processed self-hosted in Kazakhstan; a Python worker is acceptable.

---

## 0. Comparison table

Latest release = newest version on the package registry (or vendor page) on 2026-12-12.

| Tool | Licence | Latest release (date) | Formats | Kazakh / Cyrillic OCR | Self-hostable | Notes / risks |
|---|---|---|---|---|---|---|
| **Docling** (`docling`, `docling-slim`) | MIT (code); model licences separate | 2.158.0 (2026-12-10) | PDF, DOCX/XLSX/PPTX, legacy DOC/XLS/PPT + RTF via LibreOffice, ODF, HTML, images, CSV, email, more | Depends on OCR backend (see §1, §3); no own recogniser | Yes, air-gapped supported | Very high release cadence; XLSX read with cached values only; hidden sheets/slides/Word-hidden text go to an `invisible` layer that default exports omit; DOCX has no page numbers |
| **docling-serve** | MIT | 1.42.0 (2026-12-10) | Same as Docling, over HTTP | — | Yes (CPU / CUDA images) | "Stable v1 API"; defaults: no file-size cap, 7-day document timeout, no API key |
| **Unstructured** (OSS library) | Apache-2.0 | 0.27.39 (2026-12-02) | 25+ types (PDF, Office, HTML, images, email…) | Via Tesseract language packs | Yes | Vendor docs: "Not designed for production scenarios", no GPU; telemetry on by default |
| **Tesseract** | Apache-2.0 (engine and tessdata) | 5.5.5 (26 Nov; year not shown on page) | Images (PDF via rasterisation) | `kaz`, `rus`, script `Cyrillic` traineddata exist | Yes, CPU | Only engine found with a dedicated Kazakh model; accuracy evidence mixed (§3) |
| **PaddleOCR** (PP-OCRv5 / v6, PaddleOCR-VL) | Apache-2.0 | 3.8.0 (2026-12-03) | Images, PDF | PP-OCRv5 `cyrillic` rec model lists `kk`; PP-OCRv6 does **not** cover Cyrillic; PaddleOCR-VL lists Kazakh in its Cyrillic group | Yes (CPU for PP-OCR; GPU for VL) | PaddleOCR-VL-1.8 "Kazakh" claim is in a Chinese minority-language context — script unverified |
| **RapidOCR** | Apache-2.0 (code and bundled models) | 3.10.1 (2026-12-08) | Images | Ships `cyrillic_PP-OCRv5_rec_mobile` and `eslav_PP-OCRv5_rec_mobile` (ONNX) | Yes, CPU-friendly | Models download from an external host on first use → must be baked into the image |
| **EasyOCR** | Apache-2.0 | 1.7.2 (2024-09-24) | Images | Russian yes; **Kazakh not in language list** | Yes | Stale: no release for >2 years, 476 open issues |
| **Surya** / **Marker** | Code Apache-2.0; **weights: modified AI Pubs Open RAIL-M** | surya-ocr 0.24.1 (2026-12-04); marker-pdf 2.2.1 (2026-11-27) | PDF, images, PPTX, DOCX, XLSX, HTML, EPUB | "90+ languages"; Russian 71.7 % pass rate in own multilingual table; Kazakh not mentioned | Yes (GPU recommended) | **Licence trap**: weights free only for research/personal/startups under $5M funding/revenue |
| **docTR** | Apache-2.0 | 1.2.0 (2026-11-24) | Images, PDF | UNVERIFIED (no Cyrillic statement found) | Yes | Not evaluated further |
| **MinerU** | "MinerU Open Source License" (Apache-2.0 + extra conditions) | 4.4.4 (2026-12-11) | PDF, images, Office, ODF, HTML, EPUB | UNVERIFIED (no language list found) | Yes (CPU tier to GPU tiers) | **Licence trap**: commercial licence needed above 100M MAU or USD 20M monthly revenue *including affiliates*; attribution duty for online services |
| **olmOCR** | Apache-2.0 (code) | olmocr 0.4.27 (2026-03-12) | PDF, PNG, JPEG | No language statement; English-oriented filter | Yes, GPU ≥ 12 GB | 7B VLM; no bounding boxes documented |
| **dots.ocr / dots.mocr** | MIT shown for repo; separate "LICENSE AGREEMENT" file — terms UNVERIFIED | dots.mocr 2026-03-19 | Images, PDF | "virtually any human script"; Russian sample shown; Kazakh not mentioned | Yes, GPU | 3B VLM; outputs layout boxes |
| **DeepSeek-OCR 2** | Apache-2.0 | paper 2026-01-28 | Images, PDF | Tagged "multilingual"; no list | Yes, GPU | ~3B VLM |
| **GOT-OCR 2.0** | Apache-2.0 | paper 2024-09-03 | Images | Tagged "multilingual"; no list | Yes, GPU | 0.7B; older |
| **Qwen3-VL (8B)** | Apache-2.0 | collection updated 2025-12-31 | Images | "32 languages" for OCR, list not on card | Yes, GPU | General VLM |
| **MarkItDown** | MIT | 0.1.10 (2026-12-03) | PDF, PPTX, DOCX, XLSX, images, HTML, ZIP… | OCR only through an LLM plugin or Azure services | Yes (without OCR) | README: "Do not pass untrusted input directly to MarkItDown"; page/slide provenance not documented |
| **Apache Tika** | Apache-2.0 (ASF project) | 4.3.0 (2026-12-08); 3.4.0 (2026-11-23) | Very broad | Via Tesseract | Yes (JVM) | Own security model: "not a security boundary"; 4.x parses each document in a separate JVM |
| **LibreOffice** (headless) | MPL-2.0 | 26.8.3 | Office ↔ PDF conversion, rendering | — | Yes | ~50 CVEs fixed in 2026 incl. macro-check bypasses and remote-resource loading; sandbox mandatory |
| **pdfplumber** | MIT | 0.11.11 (2026-11-21) | PDF (digital) | No OCR | Yes | Char-level objects with font, size, colour; slow on large files |
| **pypdfium2** | Apache-2.0 / BSD-3-Clause (PDFium BSD-style) | 5.15.2 (2026-11-09) | PDF render + text | No OCR | Yes | Default wheels are non-V8 (no PDF JavaScript engine); not thread-safe |
| **PyMuPDF** | **AGPL-3.0 or Artifex commercial** | 2.2 (2026-11-25) | PDF and more | Tesseract bridge | Yes | **Licence trap** for a closed internal product unless a commercial licence is bought |
| **openpyxl** | MIT | 3.1.5 (2024-06-28) | XLSX/XLSM | — | Yes | No release since mid-2024; needs `defusedxml` against XML bombs |
| **python-calamine** | MIT | 0.10.0 (2026-11-27) | XLS, XLSX, XLSB, ODS | — | Yes | Exposes sheet visibility + merged ranges; no formula API in the Python binding |
| **SheetJS** (`xlsx`) | Apache-2.0 | 0.20.3 (vendor CDN only); npm stuck at 0.18.5 (2022-03-24) | Spreadsheets (JS) | — | Yes | **Distribution trap**: npm package is outdated; current builds only from the vendor CDN |
| **ExcelJS** | MIT | 4.4.0 (2023-10-19) | XLSX (JS) | — | Yes | No release for 3 years; 673 open issues |
| **ClamAV** | GPL-2.0 | 1.5.5 (LTS 1.4.7) | AV scanning incl. Office, PDF, archives | — | Yes | Default `MaxFileSize`/`StreamMaxLength` = 100M — exactly our upper bound |
| **Claude API PDF input** | Commercial API | n/a | PDF only (DOCX/XLSX must be converted) | Model-dependent; no Kazakh OCR accuracy claim found | **No** | 600 pages / 128 MB per request; page-level citations only; non-confidential path only |
| **Azure Document Intelligence** | Commercial API | v4.0 GA | PDF, images, Office | Printed: Kazakh (Cyrillic) `kk-cyrl` and Russian listed; handwriting: Russian yes, Kazakh no | Hosted | Non-confidential path only |
| **Google Document AI** | Commercial API | n/a | PDF, images | Enterprise OCR table: Russian listed, **Kazakh not listed** | Hosted | Non-confidential path only |
| **AWS Textract** | Commercial API | n/a | PDF, images | Russian printed only; **Kazakh not listed** | Hosted | Non-confidential path only |
| **Mistral OCR** | Commercial API | OCR 4.1 (`mistral-ocr-4-1`) | PDF, images | No language claim on the page read | Hosted (on-prem UNVERIFIED) | Limits page returned 404 |
| **LlamaParse** | Commercial | n/a | "130+ file types" | UNVERIFIED | Hosted; docs list a "Self-Hosting & BYOC" section (terms UNVERIFIED) | Not hosted-only, contrary to common assumption |

---

## 1. Docling

### Findings

**Version, licence, governance.** `docling` 2.158.0 was published 2026-12-10; `docling-core` 2.110.0 on 2026-12-07; licence MIT; Python ≥ 3.10 [registry]. The README states "The Docling codebase is under MIT license", that model licences are separate and "follow the original packages", and that "Docling is hosted as a project in the LF AI & Data Foundation"; it was started by IBM Research Zurich [web]. `docling` is now a thin meta-package that depends on `docling-slim[standard]==2.158.0`; the code lives in `docling-slim` [source].

**Formats.** Input: PDF; DOCX/XLSX/PPTX; legacy DOC/XLS/PPT and RTF ("requiring LibreOffice"); ODT/ODS/ODP; EPUB; Markdown; HTML/XHTML/MHTML; CSV; PNG/JPEG/TIFF/BMP/WEBP; audio/video (optional extras); email (.eml/.msg); XBRL, JATS, USPTO XML; and others. Output: lossless JSON (`DoclingDocument`), Markdown, HTML, plain text, DocTags, DocLang XML, chunk JSONL, LaTeX [web].

**Models.** The standard PDF pipeline uses a layout model (current specs in the source are `docling_layout_heron` and `docling_layout_egret_*`, hosted under `docling-project/…` on Hugging Face) and TableFormer for table structure, default mode `ACCURATE` (`FAST` also available) [source]. A VLM pipeline (GraniteDocling, `granite-docling-258M`) is an alternative [web]. Underlying libraries in the `standard` extra: `docling-parse`, `pypdfium2`, `python-docx`, `python-pptx`, `openpyxl`, `rapidocr`, `defusedxml` [source].

**OCR backends.** EasyOCR, Tesseract (via `tesserocr` binding), Tesseract CLI, RapidOCR, macOS OCR, Nemotron OCR (Linux x86_64, Python 3.12, CUDA 13 only), OnnxTR (plugin), and a KServe v2 remote option [web][source]. Important defaults and behaviours:

- Auto-selection (`OcrAutoOptions`) "never selects Tesseract"; if no selectable engine is installed, Docling logs "No OCR engine found" and converts **without OCR** [web].
- Default languages: EasyOCR `["en","es","fr","de"]`, RapidOCR `["ch"]`, Tesseract `["eng","spa","fra","deu"]`; "Conversion fails if one is not installed" for Tesseract [web][source]. **None of the defaults include Russian or Kazakh.**
- Languages are given as BCP-47 tags; "A language the selected engine has no model for raises an error rather than falling back to a different recognizer" [web].
- RapidOCR mapping in the source: `ru`/`uk`/`be` → PP-OCR `eslav`; any other Cyrillic-script tag (so `kk`) falls through to the script model `cyrillic`; the `cyrillic` model can also be requested by its native code [source: `docling/models/stages/ocr/rapid_ocr_model.py`].
- EasyOCR has no Kazakh recogniser (§3), so `kk` with EasyOCR errors out.
- OCR modes: `FULL_PAGE`, `LAYOUT_REGIONS`, `PDF_AWARE_LAYOUT_REGIONS` (default); `replace_broken_text_layer` re-reads a page with full-page OCR when its text layer is broken ("a font whose glyphs were not mapped to real characters") [source: `pipeline_options.py`].

**Provenance.** `ProvenanceItem` = `page_no`, `bbox`, `charspan`; applies "to documents with an explicit or implicit layout, such as PDF, HTML, docx, or pptx" [source: `docling_core/types/doc/common/reference.py`]. Per format, from the 2.158.0 source:

- **PDF**: page number + bounding box per item.
- **PPTX**: `page_no = slide index + 1`, shape bounding box; speaker notes are emitted in the `notes` content layer; slides marked `show="0"` are moved to the `invisible` layer.
- **XLSX**: each sheet becomes a "page" (1-based position among processed sheets) and a `SHEET` group with the sheet name; table items carry cell-grid coordinates as the bbox. The workbook is opened like `load_workbook(filename, data_only=True)` — **cached values only, formulas are not read**. Sheets whose `sheet_state` is not `visible` are tagged `ContentLayer.INVISIBLE`. No handling of hidden rows/columns was found (no `row_dimensions`/`column_dimensions` references).
- **DOCX**: no `page_no`/`ProvenanceItem` is produced in `msword_backend.py` (the format has no fixed pagination). Word-hidden runs (`w:vanish`) are placed in the `invisible` layer.
- Content layers are `body`, `furniture`, `background`, `invisible`, `notes`; **default export includes `body` only** (`DEFAULT_CONTENT_LAYERS = {ContentLayer.BODY}`) [source: `docling_core/types/doc/common/content_layer.py`]. Hidden sheets, hidden slides, Word-hidden text and speaker notes are therefore silently absent from default Markdown/JSON exports unless the caller asks for those layers.
- PDF backends recognise text render modes that paint no ink (invisible, clip-only) and filter them from the visible-cell view [source: `pypdfium2_backend.py`, `docling_parse_backend.py`]. White-on-white or tiny text is not covered by that filter.

**Limits.** `max_num_pages` and `max_file_size` default to `sys.maxsize` (no limit); generic ZIP input: 256 MiB per member, 1 GiB expanded, 10 000 members; the Excel backend clips merged-cell and hyperlink ranges (100 000 / 10 000 cells) and caps drawings (10 MB) and images (50 MB) [source: `datamodel/settings.py`, `backend/msexcel_backend.py`].

**Hardware and throughput** (official GPU page; Docling version not stated there) [web]:

| Pipeline | Dataset | L40S 48 GB (8 vCPU) | RTX 5090 | CPU-only |
|---|---|---|---|---|
| Standard, no OCR | 192-page PDF, 95 tables | 3.1 pages/s | 7.9 pages/s | 1.5 pages/s (16 PyTorch threads, Ryzen 7 9800); 1.2 on the second machine |
| Standard, with OCR | ViDoRe V3 HR (1 110 page images) | 1.6 pages/s | 1.1 pages/s | not published |
| VLM (GraniteDocling, inference server) | 192-page PDF | 2.4 pages/s | 3.8 pages/s | not published |

CPU-only install is documented (`--extra-index-url https://download.pytorch.org/whl/cpu`). Offline: "Docling is not using any remote service, hence it can run in completely isolated air-gapped environments"; PDF model weights are pre-fetched and pointed to with `artifacts_path`; DOCX/PPTX etc. need no weights [web]. No telemetry-related strings were found in the `docling-slim` wheel (grep for telemetry/analytics) [source].

**docling-serve.** MIT, 1.42.0 (2026-12-10) [registry]. README: "a stable v1 API"; images `docling-serve` (PyPI wheels, amd64+arm64), `docling-serve-cpu`, `docling-serve-cu13`/`cu132` (CUDA images need an explicit version tag); API on port 5001, `POST /v1/convert/source`; demo UI at `/ui` [web]. Configuration defaults: `DOCLING_SERVE_MAX_SYNC_WAIT=120` s; `MAX_FILE_SIZE` and `MAX_NUM_PAGES` unset; `ENG_KIND=local` (also `rq`, `ray`); `UVICORN_WORKERS=1`; `API_KEY` unset; `ENABLE_REMOTE_SERVICES=false`; `ALLOW_EXTERNAL_PLUGINS=false`; `MAX_DOCUMENT_TIMEOUT=604800` s (7 days); results removed after 300 s [web].

**Known limitations** (FAQ + source): text styles only from declarative backends (not PDF); embedded WMF images processed on Windows only; no formulas from XLSX; no pagination for DOCX; OCR quality is whatever the chosen engine delivers [web][source]. Docling does not appear on the OmniDocBench v1.6 leaderboard table (§3).

**Cyrillic/Kazakh.** Docling has no recogniser of its own. With Tesseract the caller sets `["kaz","rus","eng"]` (traineddata must be installed); with RapidOCR `kk` resolves to the PP-OCRv5 `cyrillic` model. No Docling-published accuracy figure for Russian or Kazakh was found — UNVERIFIED (searched Docling docs and FAQ).

### Sources

- https://pypi.org/pypi/docling/json, https://pypi.org/pypi/docling-core/json, https://pypi.org/pypi/docling-serve/json — checked 2026-12-12
- https://github.com/docling-project/docling — checked 2026-12-12
- https://docling-project.github.io/docling/usage/supported_formats/ — checked 2026-12-12
- https://docling-project.github.io/docling/getting_started/installation/ — checked 2026-12-12
- https://docling-project.github.io/docling/reference/pipeline_options/ — checked 2026-12-12
- https://docling-project.github.io/docling/faq/ — checked 2026-12-12
- https://docling-project.github.io/docling/usage/gpu/ — checked 2026-12-12
- https://docling-project.github.io/docling/concepts/docling_document/ — checked 2026-12-12
- https://github.com/docling-project/docling-serve and https://github.com/docling-project/docling-serve/blob/main/docs/configuration.md — checked 2026-12-12
- https://arxiv.org/abs/2408.09869 (Docling technical report, v5 2024-12-09) — checked 2026-12-12
- Wheels `docling_slim-2.158.0`, `docling_core-2.110.0` from PyPI, files named inline — checked 2026-12-12

### Impact on design

- Use Docling **as a library inside our own Python worker**, not as the system of record: we need non-default behaviour in several places (explicit OCR languages, all content layers, our own XLSX path, hard limits).
- Always export with **all content layers** and map `invisible`/`notes` to `hidden_text_flag` / a `layer` field; never rely on default Markdown export.
- Set `max_file_size`, `max_num_pages`, `document_timeout` explicitly; defaults are unlimited.
- "Page N of file X" works natively for PDF and PPTX (slide N). For **DOCX it does not exist** in the parser output — see §8 for the rendered-PDF approach.
- XLSX through Docling loses formulas and ignores hidden rows/columns → dedicated extractor (§6).
- Pin exact versions (`docling-slim`, `docling-parse`, `docling-ibm-models`, models) and keep a regression corpus: the project ships releases every few days (2.158 minor versions).
- CPU-only is feasible for digital PDFs (~1.2–1.5 pages/s published); scanned material at volume needs a GPU or patience. Capacity planning must use our own bake-off numbers.

---

## 2. Unstructured (open-source library vs. paid platform)

### Findings

- **Licence and maintenance.** `unstructured` 0.27.39, published 2026-12-02, Apache-2.0, Python ≥ 3.11 [registry]. Repo shows 195 open issues / 307 open PRs; README: "The open-source library is, and will stay, completely free." [web]. Actively released.
- **Positioning by the vendor.** Docs: the OSS library is "designed as a starting point for quick prototyping"; limits section: "Not designed for production scenarios"; "Significantly decreased performance on document and table extraction"; no access to the vendor's VLM / fine-tuned OCR models; no by-page / by-similarity chunking; no image extraction, "less sophisticated document hierarchy detection"; "GPU usage is not supported"; user manages Poppler/Tesseract dependencies [web]. README benchmark (vendor-run): OSS 0.426 table-cell content / 0.715 text accuracy versus 0.866 / 0.878 for the paid "Transform" API [web].
- **Format coverage.** OSS: 25+ file types; paid API: 45+ [web]. System dependencies: `libmagic-dev`, `poppler-utils`, `tesseract-ocr` (+ language packs), `libreoffice` for MS Office documents [web].
- **Page metadata.** `page_number` is documented for DOCX, PDF, PPT, XLSX; `page_name` is the sheet name for XLSX; `coordinates` (points + coordinate system) when the source provides them; `text_as_html` for tables [web]. Conditions under which DOCX gets a page number are not stated on that page — UNVERIFIED.
- **Telemetry.** Enabled by default: a ping on import and one per top-level partition call to `packages.unstructured.io/python-telemetry`; opt-out via `DO_NOT_TRACK` or `SCARF_NO_ANALYTICS` [web].

### Sources

- https://pypi.org/pypi/unstructured/json — checked 2026-12-12
- https://github.com/Unstructured-IO/unstructured — checked 2026-12-12
- https://docs.unstructured.io/open-source/introduction/overview — checked 2026-12-12
- https://docs.unstructured.io/open-source/concepts/document-elements — checked 2026-12-12

### Impact on design

- Not the primary parser: the vendor itself steers production users to the paid hosted API, which the confidential path cannot use; the best models are API-only.
- If used at all (fallback for odd formats), set `DO_NOT_TRACK=1` and run with no network — outbound telemetry from a worker that handles confidential files is unacceptable.
- Its element model (`page_number`, `page_name`, `coordinates`) confirms our `DocumentChunk` locator shape is conventional.

---

## 3. OCR engines for Cyrillic + Kazakh

### Findings

**Tesseract.** Apache-2.0; Leptonica BSD-2-clause; v5 line since 5.0.0 (2021-11-30); releases page lists 5.5.5 (26 Nov), 5.5.4 (28 Oct), 5.5.3 (24 Jul) — the page omits the year, which on GitHub means the current year (inferred 2026) [web]. LSTM line recogniser; ">100 languages". The official data-files table lists `kaz` (Kazakh, since 3.04) and `rus` in `tessdata`, `tessdata_best` and `tessdata_fast`, plus a script-level `Cyrillic` model since 4.0.0 [web]. `tessdata_best` is Apache-2.0 and contains `kaz.traineddata` [web]. No official per-language accuracy numbers were found — UNVERIFIED (looked at tessdoc and the tessdata_best README).

**PaddleOCR.** Apache-2.0; `paddleocr` 3.8.0 (2026-12-03) [registry]. Model generations [web]:
- **PP-OCRv6** (released with 3.7.0, 2026-06-11): one unified model for 50 languages — "Chinese, English, Japanese, and 46 Latin-script languages". **No Cyrillic.**
- **PP-OCRv5 multilingual**: `cyrillic_PP-OCRv5_mobile_rec` (80.27 % on its own test set) lists `ru, be, uk, …, kk, ky, tg, …`; `eslav_PP-OCRv5_mobile_rec` (81.6 %) covers `ru, be, uk, en` only. Accuracy figures are per-model datasets and not comparable across models.
- **PaddleOCR-VL** (0.9B; original 2025-10-16, 109 languages): docs list a Cyrillic group that includes Kazakh. v1.5 (2026-01-29, 111 languages), v1.6 (2026-05-28), **v1.8** (2026-12-03; Apache-2.0; 97.44 overall on OmniDocBench v1.6; 4.34 pages/s on one A100 80 GB at the highest tested concurrency; served via vLLM). The v1.8 card mentions Kazakh among "eight Chinese ethnic-minority languages … six scripts"; it does not say which script. *Design note:* Kazakh in China is conventionally written in Arabic script, so this claim must not be read as Cyrillic-Kazakh evidence — UNVERIFIED either way.

**RapidOCR.** Apache-2.0 for code and bundled PaddleOCR-derived models; `rapidocr` 3.10.1 (2026-12-08) [registry][web]. Converts PaddleOCR models to ONNX; engines: ONNX Runtime, OpenVINO, MNN, PaddlePaddle, TensorRT, PyTorch [web]. The wheel's `default_models.yaml` contains `cyrillic_PP-OCRv5_rec_mobile` and `eslav_PP-OCRv5_rec_mobile`, downloaded from `modelscope.cn` URLs [source].

**EasyOCR.** Apache-2.0; 1.7.2 released 2024-09-24, no release since; 476 open issues, 75 open PRs; the project auto-closes old issues "citing limited resources" [registry][web]. Official language list: Russian, Ukrainian, Belarusian, Bulgarian, Mongolian, Tajik, Uyghur, Uzbek and several Caucasus languages are present; **Kazakh (`kk`) is not** [web].

**Surya / Marker.** `surya-ocr` 0.24.1 (2026-12-04) and `marker-pdf` 2.2.1 (2026-11-27); PyPI metadata says Apache-2.0 [registry]. READMEs: code Apache-2.0, but "The model weights use a modified AI Pubs Open Rail-M license" — "free for research, personal use, and startups under $5M funding/revenue"; broader commercial use needs a paid licence [web]. Surya 2.5 is a 689M-parameter model; "90+ languages"; own multilingual table: 74.9 % overall pass rate across 91 languages, Russian 71.7 %; Kazakh not mentioned; 4.52 pages/s on one H100 [web]. Marker converts PDF/image/PPTX/DOCX/XLSX/HTML/EPUB, outputs JSON blocks with polygons; scores 78.44 overall on OmniDocBench v1.6 [web].

**docTR.** Apache-2.0, 1.2.0 (2026-11-24), PyTorch [registry][web]. Cyrillic/Kazakh vocabulary support: UNVERIFIED (README has no language statement; model/vocab docs not opened).

**Vision-language OCR models.**

| Model | Licence | Size | Language claims | Notes |
|---|---|---|---|---|
| PaddleOCR-VL 1.x | Apache-2.0 | 0.9B | 109–111 languages; Kazakh in Cyrillic group (original docs) | Top of OmniDocBench v1.6 (97.43) |
| MinerU (VLM tiers) | MinerU Open Source License | — | not found | MinerU2.5-Pro 95.75; MinerU pipeline 86.47 on OmniDocBench v1.6 |
| dots.ocr / dots.mocr | MIT (repo) + separate licence-agreement file (UNVERIFIED) | 1.7B / 3B | "virtually any human script" | dots.ocr 90.77 on OmniDocBench v1.6; outputs layout bboxes |
| DeepSeek-OCR 2 | Apache-2.0 | ~3B | "multilingual" tag only | 90.25 on OmniDocBench v1.6 |
| olmOCR 2 (7B) | Apache-2.0 (code); model licence not stated on README | 7B | none stated | 85.74 on OmniDocBench v1.6; ≥ 12 GB GPU; "< $200 per million pages" (vendor claim) |
| GOT-OCR 2.0 | Apache-2.0 | 0.7B | "multilingual" tag only | Not on the v1.6 leaderboard table |
| Qwen3-VL-8B | Apache-2.0 | ~9B | "Supports 32 languages" (unlisted) | Qwen3-VL-235B: 89.78 on OmniDocBench v1.6 |

**Benchmarks.**
- **OmniDocBench** (v1.7 dataset, leaderboard labelled v1.6_full; last leaderboard addition 2026-12-07): page languages are English, Simplified Chinese and mixed — "Text evaluation currently covers only Chinese and English" [web]. It ranks general document parsing, **not** Cyrillic. Top: PaddleOCR-VL-1.8 97.43; general VLMs: Gemini 3 Pro 92.91, GPT-5.2 86.59; pipeline tools: MinerU-Pipeline 86.47, Marker 78.44; Mistral OCR 85.66. Docling, PP-StructureV3, Unstructured are not in that table.
- **KazakhOCR** (arXiv 2603.13238): 7 219 synthetic images in Arabic, Cyrillic and Latin Kazakh; 200 images per script evaluated. Cyrillic results: **Tesseract CER 4.3 % / WER 30.3 %**; Qwen2.5-VL-7B CER 5.3 % / WER 13.4 %; Llama-3.2-11B-Vision 18.2 % / 49.8 %; Gemma-3-12B 25.7 % / 42.9 %. Synthetic rendering, small sample; no per-letter analysis for the Kazakh-specific letters [web].
- **Third-party model card** (TurkicOCR-SVTRv2-B, Apache-2.0, a line recogniser trained on synthetic data): claims Kazakh CER 1.71 % for itself vs PaddleOCR Server 4.82 %, EasyOCR 6.94 %, Tesseract 5 (rus+kaz) 14.2 %. Test set, hardware and baseline configuration are not specified; EasyOCR has no Kazakh model, so its row cannot be a like-for-like configuration. Treat as an unverified vendor-style claim [web].
- **KOHTD** (arXiv 2110.04075): Kazakh/Russian offline **handwriting**, 3 000 exam papers, >140 000 segmented images; best baseline (Flor) CER 6.52 % / WER 24.52 %; a later SVTR paper reports CER 4.59 % [web, via search summary — paper pages not opened individually]. Handwriting only; not a printed-document benchmark.
- No public benchmark was found that measures printed Kazakh-Cyrillic OCR on real scans across Tesseract, PP-OCRv5 and VLMs — UNVERIFIED that none exists (two searches).

### Sources

- https://github.com/tesseract-ocr/tesseract and https://github.com/tesseract-ocr/tesseract/releases — checked 2026-12-12
- https://tesseract-ocr.github.io/tessdoc/Data-Files-in-different-versions.html — checked 2026-12-12
- https://github.com/tesseract-ocr/tessdata_best — checked 2026-12-12
- https://github.com/PaddlePaddle/PaddleOCR — checked 2026-12-12
- https://www.paddleocr.ai/latest/en/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.html — checked 2026-12-12
- https://www.paddleocr.ai/latest/en/version3.x/algorithm/PaddleOCR-VL/PaddleOCR-VL.html — checked 2026-12-12
- https://huggingface.co/PaddlePaddle/PaddleOCR-VL-1.8 — checked 2026-12-12
- https://github.com/RapidAI/RapidOCR; wheel `rapidocr-3.10.1` (`default_models.yaml`) — checked 2026-12-12
- https://github.com/JaidedAI/EasyOCR and https://www.jaided.ai/easyocr/ — checked 2026-12-12
- https://github.com/datalab-to/surya and https://github.com/datalab-to/marker — checked 2026-12-12
- https://github.com/mindee/doctr — checked 2026-12-12
- https://github.com/opendatalab/MinerU and https://github.com/opendatalab/MinerU/blob/master/LICENSE.md — checked 2026-12-12
- https://github.com/allenai/olmocr — checked 2026-12-12
- https://github.com/rednote-hilab/dots.ocr — checked 2026-12-12
- https://huggingface.co/deepseek-ai/DeepSeek-OCR-2 — checked 2026-12-12
- https://huggingface.co/stepfun-ai/GOT-OCR2_0 — checked 2026-12-12
- https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct — checked 2026-12-12
- https://github.com/opendatalab/OmniDocBench — checked 2026-12-12
- https://arxiv.org/html/2603.13238v1 (KazakhOCR) — checked 2026-12-12
- https://huggingface.co/alenisaw/turkicocr-svtrv2-b — checked 2026-12-12
- https://arxiv.org/abs/2110.04075 (KOHTD; figures from search result summary) — checked 2026-12-12
- PyPI JSON for `paddleocr`, `rapidocr`, `easyocr`, `surya-ocr`, `marker-pdf`, `python-doctr`, `mineru`, `olmocr` — checked 2026-12-12

### Impact on design

- Only two classical, CPU-capable, permissively licensed options have a documented Kazakh-Cyrillic path: **Tesseract (`kaz+rus+eng`, tessdata_best)** and **PP-OCRv5 `cyrillic` (via RapidOCR/PaddleOCR)**. Published evidence about which is better conflicts (4.3 % vs 14.2 % CER for Tesseract in two synthetic studies). The choice must come from our own bake-off (§8), and the OCR engine must be a pluggable setting.
- Do **not** route Kazakh pages to PP-OCRv6 or to the `eslav` model (no Kazakh letters), and do not use EasyOCR (no Kazakh, unmaintained).
- GPU tier candidate with a clean licence and a Cyrillic-Kazakh statement: PaddleOCR-VL. Other VLMs need a Kazakh test before consideration.
- Surya/Marker weights and MinerU are licence-restricted for a corporate group (§0, §4) — exclude unless legal clears them.
- OmniDocBench rankings must not be used to argue Kazakh quality; it has no Cyrillic text evaluation.
- Word-level error is much higher than character-level (Tesseract WER 30 % at CER 4 %): downstream search and scoring should tolerate OCR noise, and the UI must show the page image next to OCR text.

---

## 4. Other parsers and hosted services

### Findings

- **MarkItDown** (Microsoft): MIT; 0.1.10 (2026-12-03); Python 3.10–3.14 [registry][web]. Converts PDF, PowerPoint, Word, Excel, images, audio, HTML, CSV/JSON/XML, ZIP, EPUB to Markdown. OCR only through the `markitdown-ocr` plugin (needs an LLM client) or Azure Document Intelligence / Content Understanding. README warns: "MarkItDown performs I/O with the privileges of the current process" and "Do not pass untrusted input directly to MarkItDown" [web]. Page/slide/sheet provenance for built-in converters is not documented — UNVERIFIED.
- **Apache Tika**: 4.3.0 (2026-12-08) current; 3.4.0 (2026-11-23) on the supported 3.x line; 2.x and 1.x end-of-life [web]. Security model: "Assume a hostile file may crash, hang, or take over the parsing process"; "Tika is not, however, a security boundary"; 4.x "parses each document in its own JVM with configurable timeouts and memory limits"; operators should "run Tika with sandboxing, network isolation, resource limits, and least privilege" [web]. The `tika` PyPI client (3.4.0, Apache-2.0) exists [registry].
- **LibreOffice headless**: MPL-2.0; latest stable 26.8.3 [web]. Needed for rendering PPTX/DOCX/XLSX to PDF/page images and by Docling for legacy DOC/XLS/PPT/RTF. Security advisories 2026 list ~50 CVEs, including macros executed regardless of the macro security level (CVE-2026-101930, CVE-2026-84443, CVE-2026-101352, fixed 26.2.7 / 26.8.2), linked content fetched during load (CVE-2026-5202, CVE-2026-63267), local-file reads, and several memory-corruption bugs in importers [web].
- **pdfplumber**: MIT; 0.11.11 (2026-11-21); built on pdfminer.six; char-level objects with font name, size and fill colour (`non_stroking_color`); table extraction; no OCR; README notes PyMuPDF is much faster and cached page data can use a lot of memory [registry][web].
- **pypdfium2**: Apache-2.0/BSD-3-Clause, PDFium BSD-style; 5.15.2 (2026-11-09); renders pages, extracts text; "PDFium is inherently not thread-safe"; default wheels use "the regular (non-V8) binaries" (JavaScript/XFA builds are opt-in) [registry][web].
- **PyMuPDF**: 2.2 (2026-11-25); "available under both, open-source AGPL and commercial license agreements"; "If you determine you cannot meet the requirements of the AGPL, please contact Artifex" [registry][web]. Vendor benchmark: 8.0 s vs 227 s (PDFMiner) text extraction over 7 031 pages [web].
- **MinerU**: 4.4.4 (2026-12-11); "MinerU Open Source License, based on Apache 2.0 with additional conditions": a separate commercial licence is required if "you and your Affiliates" exceed 100 million MAU **or** USD 20 million total monthly revenue; online services built on it must state that MinerU is used; non-compliance terminates the licence automatically [registry][web]. Inputs: PDF, images, DOC/DOCX, PPT/PPTX, XLS/XLSX, ODF, EPUB, HTML. Hardware tiers from CPU-only (2 GB RAM, ONNX) to GPU ≥ 8 GB VRAM [web].
- **LlamaParse**: commercial; "130+ file types"; documentation navigation includes "Self-Hosting & BYOC (Bring Your Own Cloud)" with an Azure guide, plus "EU Data Protection" pages [web]. Terms, pricing and language coverage not opened — UNVERIFIED.
- **Hosted OCR/IDP — non-confidential path only:**
  - **Azure Document Intelligence** v4.0 (GA): printed text — "Kazakh (Cyrillic) `kk-cyrl`", "Kazakh (Latin) `kk-latn`", Russian `ru`; handwritten — 12 languages incl. Russian, **not** Kazakh; language detection includes `kk` (page updated 2026-10-19) [web].
  - **Google Document AI**: Enterprise Document OCR table lists Russian (`ru`, Cyrl, handwriting yes); Kazakh appears only in the Custom Extractor table, not in the OCR table (as read by the fetch tool; the page is long — worth a manual re-check) [web].
  - **AWS Textract**: printed-text languages include Russian, Ukrainian, Belarusian, Bulgarian, Serbian Cyrillic; Kazakh not listed; handwriting and Queries are English-only; forms/tables limited to six Western languages [web].
  - **Mistral OCR**: models `mistral-ocr-2512` (OCR 3) and `mistral-ocr-4-1`; returns Markdown per page, image bounding boxes, optional block boxes and confidence scores; no language claim on the page; limits page returned HTTP 404; on-prem availability UNVERIFIED [web].

### Sources

- https://github.com/microsoft/markitdown; https://pypi.org/pypi/markitdown/json — checked 2026-12-12
- https://tika.apache.org/ and https://tika.apache.org/security-model.html — checked 2026-12-12
- https://www.libreoffice.org/download/download-libreoffice/; https://www.libreoffice.org/about-us/licenses/; https://www.libreoffice.org/about-us/security/advisories/ — checked 2026-12-12
- https://github.com/jsvine/pdfplumber; https://github.com/pypdfium2-team/pypdfium2; https://pymupdf.readthedocs.io/en/latest/about.html — checked 2026-12-12
- https://github.com/opendatalab/MinerU; https://github.com/opendatalab/MinerU/blob/master/LICENSE.md — checked 2026-12-12
- https://developers.llamaindex.ai/python/cloud/llamaparse/ — checked 2026-12-12
- https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/language-support/ocr — checked 2026-12-12
- https://docs.cloud.google.com/document-ai/docs/languages — checked 2026-12-12
- https://aws.amazon.com/textract/faqs/ — checked 2026-12-12
- https://docs.mistral.ai/capabilities/document_ai/basic_ocr/ (limits page https://docs.mistral.ai/capabilities/document_ai/known_limitations/ → 404) — checked 2026-12-12

### Impact on design

- PDF low-level layer: **pypdfium2 + pdfplumber** (permissive); **avoid PyMuPDF** unless a commercial licence is bought.
- LibreOffice is required but is the highest-risk component: pinned patched version (≥ 26.8.3 today), its own sandbox, no network, fresh profile per job, patch SLA.
- MarkItDown and Tika are not chosen: MarkItDown lacks OCR/provenance and warns against untrusted input; Tika adds a JVM stack without better Kazakh OCR. Tika 4.x's "one JVM per document" design is, however, the isolation pattern to copy.
- For the non-confidential path, Azure Document Intelligence is the only hosted OCR that documents printed Kazakh-Cyrillic; Textract and Google Enterprise OCR do not list it.

---

## 5. LLM-native reading: Claude API PDF support

### Findings

- **Limits** (official docs): maximum request size "128 MB on the first-party Claude API (varies by platform)"; maximum pages per request "600 (100 when the request's context window is under 1M tokens)"; "Standard PDF (no passwords/encryption)". "Dense PDFs … can fill the context window before reaching the page limit"; large PDFs can fail before the page limit even via the Files API; splitting is advised [web].
- **Processing.** "The system converts each page of the document into an image" and "extracts the text from each page and provides it alongside that page's image"; Claude receives "a combination of text and images" [web].
- **Token cost.** "Each page typically uses 1,500–3,000 tokens" of text, and "Each page's image uses at most 1,568 visual tokens on every model"; no extra PDF fee [web]. Claude 4.7+ models use a tokenizer producing "approximately 30% more tokens for the same text" [web].
- **Ways to send.** URL, base64, or Files API `file_id`; Amazon Bedrock and Google-managed Vertex: base64 only [web]. "Binary formats such as .xlsx or .docx are not supported in document blocks, so convert them to text or PDF first" [web].
- **Citations.** For PDFs, citations return `page_location` with `start_page_number` (1-indexed) and exclusive `end_page_number`; text is chunked into sentences; "Claude can't cite images, so it can't cite a PDF that is a scan of a document and has no extractable text"; `cited_text` does not count toward output tokens; "Citations cannot be used together with structured outputs" (400 error) [web].
- **Pricing** (per million tokens, input / output): Opus 5.5 $4 / $20; Sonnet 5.5 $2 / $10; Haiku 5.5 $0.10 / $0.50 for prompts ≤ 100 000 tokens and $0.50 / $2.50 above; Fable 5.2 $8 / $40; Batch API 50 % discount; `inference_geo` supports US-only at 1.1× — no Kazakhstan option [web].
- **Retention.** PDF support and citations are marked ZDR-eligible, excluding "Covered Models" [web].

*Design note — cost arithmetic from the figures above (ours, not the vendor's):* a page costs roughly 3 000–4 600 input tokens (text + image). Per 100 pages ≈ 0.3–0.46 M input tokens → about $0.6–0.9 on Sonnet 5.5, $1.2–1.8 on Opus 5.5, $0.15–0.23 on Haiku 5.5 (the >100K-token rate applies), before output tokens; half of that via Batch. Every additional question about the same file pays again unless prompt caching is used.

**Comparison with a pre-parsing pipeline**

| Aspect | Pre-parse (self-hosted) | Claude reads the PDF |
|---|---|---|
| Confidential files | Allowed (in-country) | Not allowed (external API, no KZ residency) |
| Provenance | Page + bounding box + layer; sheet/cell for XLSX | Page range only, and only when a text layer exists |
| Scanned PDFs | OCR text with boxes and confidence | Readable through vision, but **not citable** |
| Formats | PDF, DOCX, PPTX, XLSX, images | PDF only; others must be converted first |
| Tables/charts | TableFormer structure; charts weak | Strong on charts and visual layout |
| Cost | Fixed infrastructure; near-zero marginal | ~3 000–4 600 input tokens per page per read |
| Injection exposure | Text is stored as data; hidden text can be flagged before any model sees it | Model receives both the hidden text layer and the page image in one step; no pre-filter |
| Determinism / audit | Same chunks reused by every later step | Re-read each time; output varies |
| Structured output | Free | Cannot combine citations with structured outputs |

### Sources

- https://platform.claude.com/docs/en/build-with-claude/pdf-support — checked 2026-12-12
- https://platform.claude.com/docs/en/build-with-claude/citations — checked 2026-12-12
- https://platform.claude.com/docs/en/about-claude/pricing — checked 2026-12-12

### Impact on design

- Pre-parsing is mandatory for every file (it is the only path for confidential files and the only one that yields bounding boxes, sheet/cell locators and hidden-text flags). `DocumentChunk` is the single source for scoring explanations.
- LLM-native PDF reading is an **optional enrichment for non-confidential files only**: chart/diagram understanding and complex tables, sent per page range, with answers linked back to our own page locators (not to the model's citations, which fail on scans).
- Even on the non-confidential path, run AV + hidden-text detection first and pass extracted text to the model as clearly delimited untrusted data.
- A 100 MB deck may exceed practical limits well before 600 pages; split by page range.

---

## 6. XLSX specifics

### Findings

- **openpyxl** (MIT, 3.1.5, 2024-06-28; docs are for 3.1.3 generated 2024-05-29) [registry][web]:
  - `data_only` decides whether a formula cell yields the formula or "the value stored the last time Excel read the sheet"; one load cannot return both → load twice (formulas, cached values) [web].
  - `read_only=True`: lazy loading with "(near) constant memory consumption"; workbook must be closed explicitly; relies on the creating application for sheet dimensions (`reset_dimensions()` when wrong) [web]. Which attributes (merged cells, row/column dimensions) are unavailable in read-only mode is not listed on that page — UNVERIFIED.
  - `keep_vba`: "preserve vba content (this does NOT mean you can use it)"; `keep_links` (external workbook links) defaults to True [web].
  - Security: "By default openpyxl does not guard against quadratic blowup or billion laughs xml attacks. To guard against these attacks install defusedxml." [web].
  - Sheet visibility is exposed as `sheet_state` (Docling's own backend relies on `Worksheet.SHEETSTATE_VISIBLE`) [source].
- **python-calamine** (MIT, 0.10.0, 2026-11-27; wraps the Rust `calamine` crate): reads xls, xlsx, xlsb, ods; type stubs expose `SheetMetadata.visible` (`Visible` / `Hidden` / `VeryHidden`), `SheetTypeEnum`, `merged_cell_ranges`, tables and workbook properties; **no formula accessor** appears in the stubs; errors include `PasswordError`, `ZipError`, `XmlError` [registry][source]. Performance figures not stated on the README — UNVERIFIED.
- **SheetJS**: vendor docs — "the registry is out of date. The latest version on that registry is 0.18.5"; current version 0.20.3 installs from `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`; a prototype-pollution finding is "resolved in version 0.19.3" per the tool the vendor disputes [web]. npm confirms `xlsx` = 0.18.5 published 2022-03-24, Apache-2.0 [registry].
- **ExcelJS**: MIT; npm latest 4.4.0 published 2023-10-19; 673 open issues, 166 open PRs [registry][web]. Formula/hidden-state API not verified from the page — UNVERIFIED.
- **Docling's XLSX backend**: cached values only, hidden sheets → `invisible` layer, no hidden row/column handling, per-sheet "page" numbering (§1) [source].
- **Formula recalculation candidates**: `formulas` (PyPI 1.3.4) and LibreOffice headless; `hyperformula` on npm is 4.0.0 with licence field "SEE LICENSE IN LICENSE.txt" (not a standard permissive identifier — terms not read, UNVERIFIED) [registry].

*Design notes (ours):*
- Cached values are attacker-controlled data: a workbook can store any "last calculated" number next to a formula that would compute something else, or have no cached values at all when produced by a non-Excel tool. A financial model must therefore be stored as **formula + cached value + (optionally) recomputed value**, with a mismatch flag.
- Integrity/injection surfaces to extract and flag: `hidden`/`veryHidden` sheets, hidden rows and columns, zero-width columns, white-on-white font, cell comments/notes, defined names, external links (`xl/externalLinks`), data connections, embedded OLE objects, `vbaProject.bin` (XLSM), DDE formulas.
- Large workbooks: iterate in read-only/streaming mode, cap cells per sheet and total cells, chunk by used range (e.g. row blocks of a table) and keep an A1 range in each chunk's locator.

### Sources

- https://pypi.org/pypi/openpyxl/json; https://openpyxl.readthedocs.io/en/stable/; https://openpyxl.readthedocs.io/en/stable/optimized.html; https://openpyxl.readthedocs.io/en/stable/api/openpyxl.reader.excel.html — checked 2026-12-12
- https://github.com/dimastbk/python-calamine; wheel `python_calamine-0.10.0` (`_python_calamine.pyi`) — checked 2026-12-12
- https://docs.sheetjs.com/docs/getting-started/installation/nodejs/; `npm view xlsx version license time` — checked 2026-12-12
- https://github.com/exceljs/exceljs; `npm view exceljs time` — checked 2026-12-12
- `npm view hyperformula version license`; `pip index versions formulas` — checked 2026-12-12
- Wheel `docling_slim-2.158.0` (`docling/backend/msexcel_backend.py`) — checked 2026-12-12

### Impact on design

- XLSX gets a **dedicated extractor in the Python worker** (openpyxl ×2 passes + `defusedxml`; python-calamine as a fast cross-check for values and sheet visibility). Neither Node library is suitable (SheetJS distribution, ExcelJS staleness), and Docling drops formulas.
- `DocumentChunk.locator` for spreadsheets = sheet name + sheet index + A1 range; chunk payload carries cell value, formula text, number format, and flags (`hidden_sheet`, `hidden_row_or_col`, `cached_value_missing`, `recalc_mismatch`, `external_link`).
- Score explanations cite "sheet 'Model', cells B12:F20 of file X", not a page.
- XLSM is accepted only as data: macros are never executed, their presence is recorded and surfaced.

---

## 7. Security of parsing untrusted files

### Findings

- **General upload guidance (OWASP File Upload Cheat Sheet).** Allow-list extensions; validate file signature but "This should not be used on its own"; the Content-Type header is "trivial to spoof"; generate stored filenames server-side; size limits, with archives measured after decompression; AV or sandbox scanning; apply CDR to PDF/DOCX; store on a separate host [web].
- **Server-side conversion guidance (OWASP Server Side Document and Media Rendering Cheat Sheet).** "Run each job in a fresh container or worker as a non-root user"; "Deny outbound traffic by default"; enforce egress "with a firewall, network policy or egress proxy rather than a URL check in the application"; "Set a wall-clock timeout and CPU, memory, process and output size limits" and kill the whole process tree; "Limiting input size isn't enough"; use a fresh LibreOffice user profile per conversion; "Documents can link to external data and URLs"; tell the engine which format to expect; keep engines patched [web].
- **Parsers are not security boundaries.** Tika: "Assume a hostile file may crash, hang, or take over the parsing process" [web]. MarkItDown: "Do not pass untrusted input directly" [web]. LibreOffice: 2026 advisories include code execution, macro-check bypasses, local-file disclosure and SSRF-style loads during document open (§4) [web].
- **Zip bombs / decompression.** Python docs: "decompression bombs (aka ZIP bomb) apply to zipfile library that can cause disk volume exhaustion" [web]. OOXML files are ZIP containers; Docling applies archive limits (member count, per-member and total bytes) in its backends [source]; openpyxl needs `defusedxml` for XML entity bombs [web].
- **Macros, embedded objects, links.** `oletools` (BSD-style; GitHub shows v0.60.3 of 2025-05-22, PyPI serves 0.60.2 of 2024-07-02 — discrepancy noted) provides `olevba` (extract/analyse VBA), `mraptor` (malicious macro detection), `msodde` (DDE links), `oleobj`/`rtfobj` (embedded objects), `oleid`; single maintainer, 469 open issues [web][registry]. `msoffcrypto-tool` 6.1.0 and `pikepdf` 10.18.4 exist on PyPI for encrypted-Office detection and PDF structure inspection [registry]; their licences were not read — UNVERIFIED.
- **PDF JavaScript.** pypdfium2's default wheels are built without V8, i.e. no JavaScript execution engine [web]. Detecting `/JavaScript`, `/OpenAction`, `/Launch`, `/EmbeddedFile` entries needs a structural check — *design note*, tool choice (pikepdf/qpdf) not verified.
- **ClamAV.** GPL-2.0; maintained by Cisco (Talos); latest stable 1.5.5, LTS 1.4.7 (download files dated 2026-11-17); multi-threaded daemon `clamd`, signature updater, scans inside archives, Office documents and PDF; "not a traditional anti-virus or endpoint security suite"; recommended ≥ 3 GiB RAM [web]. `clamd.conf` defaults: `MaxScanSize 400M`; `MaxFileSize 100M` ("Files larger than this limit won't be scanned"); `StreamMaxLength 100M`; `MaxRecursion 17`; `MaxFiles 10000`; `MaxScanTime 120000` ms; `AlertExceedsMax no`; `AlertOLE2Macros no`; `AlertEncrypted no` [web].
- **File-type sniffing.** `magika` 1.0.3 (Apache-2.0, 2026-05-04) on PyPI; `file-type` 22.3.0 (MIT) on npm [registry]. Unstructured relies on `libmagic` [web]. Accuracy claims not verified.
- **Prompt injection via documents (OWASP LLM01).** "Indirect prompt injections occur when an LLM accepts input from external sources, such as websites or files"; "These inputs can affect the model even if they are imperceptible to humans"; example: "An attacker uploads a resume with split malicious prompts"; mitigations: segregate and identify external content, least privilege, human approval for privileged actions, input/output filtering [web].
- **Hidden-text signals available from the parsers.** Docling tags Word `w:vanish` text, hidden slides and non-visible sheets as `invisible`, and identifies PDF text objects in invisible/clip render modes [source]. pdfplumber exposes per-character font size and fill colour [web]. None of these catch white-on-white or text covered by an image → comparing the text layer with OCR of the rendered page is still needed (*design note*).

### Sources

- https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html — checked 2026-12-12
- https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Document_and_Media_Rendering_Cheat_Sheet.html — checked 2026-12-12
- https://genai.owasp.org/llmrisk/llm01-prompt-injection/ — checked 2026-12-12
- https://tika.apache.org/security-model.html — checked 2026-12-12
- https://www.libreoffice.org/about-us/security/advisories/ — checked 2026-12-12
- https://docs.python.org/3/library/zipfile.html (Python 3.15.3 docs) — checked 2026-12-12
- https://github.com/decalage2/oletools; https://pypi.org/pypi/oletools/json — checked 2026-12-12
- https://docs.clamav.net/; https://www.clamav.net/downloads; https://raw.githubusercontent.com/Cisco-Talos/clamav/main/etc/clamd.conf.sample — checked 2026-12-12
- https://pypi.org/pypi/magika/json; `npm view file-type version license` — checked 2026-12-12
- https://github.com/pypdfium2-team/pypdfium2 — checked 2026-12-12

### Impact on design

- **Isolation model**: the parsing worker is a separate container image with: non-root user, read-only root filesystem, size-capped tmpfs scratch, **no network at all** (models and tessdata baked in; RapidOCR/Docling/Hugging Face downloads disabled), CPU/memory/PID limits, wall-clock timeout per stage with process-tree kill, one document per short-lived process, a fresh LibreOffice profile per conversion. Input arrives and output leaves through object storage / a queue only; the worker has no database credentials beyond writing its own result.
- **ClamAV as a separate daemon** (network/socket boundary keeps GPL-2.0 code out of our codebase — confirm with legal). Raise `MaxFileSize` and `StreamMaxLength` above our 100 MB cap (defaults sit exactly on it), keep `MaxScanSize` ≥ that, and set `AlertExceedsMax yes`, `AlertOLE2Macros yes`, `AlertEncrypted yes` so that "not scanned" is never silently "clean". AV-clean is a gate, not a guarantee.
- **Pre-flight structural checks** before any heavy parser: magic-byte type vs extension vs declared MIME; OOXML container inspection (member count, total uncompressed size, compression ratio, `vbaProject.bin`, external relationships, embedded OLE); PDF encryption and active-content keys; encrypted Office files → reject with a clear message (Claude and most parsers cannot read them anyway).
- **Hidden-text detection is a first-class output** (`hidden_text_flag` already exists in the data model): union of (a) parser layer signals, (b) style heuristics (font size < threshold, fill colour ≈ background, off-page coordinates), (c) text-layer-vs-OCR diff on the rendered page. Flagged text is kept (auditors need it) but excluded from model context by default and shown to reviewers.
- Extracted text is always stored and passed as untrusted data; nothing extracted is ever interpreted as an instruction, file path or URL to fetch.

---

## 8. Recommended pipeline

All steps run in the isolated Python worker (§7). Node/TypeScript backend only uploads, enqueues, and reads `DocumentChunk` rows. Defaults are provisional until the bake-off confirms them.

| # | Step | Default | Alternative | Notes |
|---|---|---|---|---|
| 0 | Intake | Backend stores original immutably, SHA-256, size cap 100 MB, server-generated name | — | Original never modified; all derivatives reference its hash |
| 1 | Type detection | Magic-byte sniffing (`magika`) + OOXML/PDF container inspection; allow-list: pdf, docx, xlsx, xlsm (data only), pptx, png, jpeg, tiff, webp | `libmagic`; `file-type` (npm) as an early check in the backend | Reject on mismatch between extension, MIME and content |
| 2 | AV scan | ClamAV `clamd` (separate container), tuned limits (§7) | Commercial AV engine if the security team requires one | Quarantine on hit or on "limits exceeded" |
| 3 | Pre-flight | Zip/XML bomb limits, macro/OLE/external-link/encryption/PDF-active-content report (`oletools` + own checks) | — | Produces a `file_risk_report` stored with the attachment |
| 4 | Conversion / rendering | LibreOffice headless 26.8.x → PDF for DOCX/PPTX (and legacy formats); pypdfium2 renders every page/slide to PNG (e.g. 150–200 dpi) | Docling's built-in LibreOffice path for legacy formats | Rendered PDF + page images are stored artifacts: they give DOCX a page numbering and give the UI something to show |
| 5 | Text-layer extraction + layout | Docling standard pipeline (docling-parse + layout model), all content layers exported | pypdfium2 + pdfplumber only (no ML) for a minimal CPU path | PDF and PPTX natively; DOCX parsed natively for structure **and** via rendered PDF for page numbers |
| 6 | OCR fallback (per page) | Trigger when text layer is empty, has too few characters for the page's ink coverage, or fails a garble check; engine **Tesseract 5.5.x `kaz+rus+eng` (tessdata_best)** driven by Docling | **RapidOCR with PP-OCRv5 `cyrillic`** (CPU/ONNX); GPU tier: PaddleOCR-VL | Photos and image-only slides always go through OCR; store per-line confidence |
| 7 | Tables | Docling TableFormer (`ACCURATE`) → cell grid + HTML | pdfplumber for ruled digital tables | Numeric cells also kept as parsed numbers |
| 8 | XLSX | Own extractor: openpyxl (formulas pass + cached-values pass) + `defusedxml`; visibility flags | python-calamine for speed/cross-check; LibreOffice recalculation for mismatch detection | Not routed through Docling |
| 9 | Hidden-text check | Layer signals + style heuristics + text-layer-vs-OCR diff on rendered pages | — | Sets `hidden_text_flag` and a reason code |
| 10 | Normalise | Write `DocumentChunk` rows (below) | — | Idempotent per (attachment hash, parser version) |
| 11 | Optional enrichment (non-confidential only) | Claude API on selected page ranges for charts/complex tables | Azure Document Intelligence for hard Kazakh scans | Never for confidential files |

**`DocumentChunk` shape** (extends the existing data-model entry: `id`, `attachment_id`, `locator`, `text`, `extraction_method`, `hidden_text_flag`):

- `locator`: `{ kind: "page" | "slide" | "sheet", index (1-based), label (sheet name / slide title), bbox {l,t,r,b, origin, page_width, page_height} | cell_range ("B12:F20"), char_span }`
- `locator_basis`: `"native"` (PDF page, slide, sheet) or `"rendered_pdf"` (DOCX page number from our LibreOffice render) with the rendered artifact id.
- `element_type`: paragraph, heading, list item, table, table cell block, picture caption, speaker notes, formula cell, comment.
- `extraction_method`: `text_layer` | `ocr` | `ooxml_native` | `spreadsheet_cells`; plus `ocr_engine`, `ocr_languages`, `ocr_confidence`.
- `layer`: body, furniture, notes, invisible; `hidden_text_flag` + `hidden_reason` (hidden_sheet, hidden_slide, word_hidden_run, invisible_render_mode, color_or_size_heuristic, not_visible_in_render).
- `table`: HTML and/or cell matrix; for spreadsheets `value`, `formula`, `number_format`, `recalc_mismatch`.
- `language` (ru / kk / en / mixed), `parser` (name + exact version + model versions), `source_sha256`.

**DOCX page references (decision needed).** DOCX has no fixed pages and the parser emits none. Proposal: the citation target is "page N of the rendered PDF of file X" (stored artifact), computed by matching native paragraphs to the rendered PDF's text layer; the UI opens the rendered page. LibreOffice pagination can differ from Microsoft Word's, so the wording should be "page N (as rendered)" and the paragraph/heading path is kept as a second locator.

**Bake-off (small, on real documents) — what must be measured**

Corpus (≈ 60–100 files, with ground truth): digital PDFs in ru/kk/en and mixed; the same documents printed and scanned at 200/300 dpi; phone photos (skew, shadows); documents with stamps/signatures over text; pitch decks with image-only slides and charts; DOCX with tables; XLSX models with formulas, hidden sheets and stale cached values; a seeded set with hidden/white text and macro/zip-bomb samples. Printing digital-born originals gives exact ground truth cheaply.

1. **Text accuracy**: CER and WER per language; **CER restricted to Ә Ғ Қ Ң Ө Ұ Ү Һ І** with a confusion matrix against look-alikes (Қ→К, Ң→Н, Ұ/Ү→У, Ө→О, Ә→А/Э, Һ→Н/h, Cyrillic І→Latin I); mixed-script line accuracy. Engines: Tesseract `kaz+rus+eng` (best vs fast), RapidOCR PP-OCRv5 `cyrillic`, PaddleOCR-VL (GPU), optionally one hosted reference (Azure DI) on non-confidential samples.
2. **Table fidelity**: TEDS / cell-level exact match, numeric-cell exact match (financial tables), merged-cell handling, multi-page tables.
3. **Provenance correctness**: page/slide/sheet index right in 100 % of sampled chunks; bounding box overlaps the cited text; DOCX rendered-page mapping accuracy.
4. **Throughput and footprint**: pages/s and peak RAM on the target CPU node and on one GPU, per stage; time for a 100 MB / 300-page scan; cold-start time; LibreOffice conversion time per slide deck.
5. **Robustness**: failure/timeout rate, behaviour on encrypted, corrupt and oversized files; sandbox limits actually enforced.
6. **Hidden-text detection**: recall/precision on the seeded set; false-positive rate on OCR'd "sandwich" PDFs (whose entire text layer is invisible by design).
7. **XLSX**: formulas preserved, hidden sheets/rows/columns flagged, cached-vs-recomputed mismatch detected, memory on a large workbook.
8. **OCR trigger quality**: share of pages wrongly skipped (garbled text layer accepted) and wrongly OCR'd.

Exit criteria should be set before the run (e.g. Kazakh-letter CER threshold on 300 dpi scans; zero wrong page references).

### Sources

All facts used here are sourced in §§1–7; this section is the design proposal.

### Impact on design

- One Python worker service + ClamAV container + object storage for originals and rendered artifacts; PostgreSQL holds `DocumentChunk` and the per-file risk report.
- OCR engine, languages and triggers are configuration, versioned in each chunk, so a later engine switch can re-process selectively.
- GPU is optional at launch (digital PDFs dominate cost little); reserve a slot for a GPU node if the bake-off shows scans need a VLM.

---

## Deviations from the brief's assumptions

The brief lists "Docling, Unstructured, Tesseract OCR" for document parsing.

1. **Unstructured (OSS) should not be a primary tool.** Its vendor documents it as "Not designed for production scenarios", without GPU support, with markedly lower table/text quality than the paid API, and with telemetry enabled by default. Docling covers the same ground under MIT without those caveats.
2. **Docling is the core, but not sufficient alone.** It reads XLSX cached values only (no formulas), ignores hidden rows/columns, omits hidden/notes layers from default exports, gives DOCX no page numbers, and auto-OCR never selects Tesseract nor defaults to Russian/Kazakh. A custom XLSX extractor, LibreOffice rendering, explicit OCR configuration and all-layer export are required.
3. **Tesseract is a candidate, not a settled choice.** It is the only engine with a dedicated `kaz` model, but public evidence on Kazakh accuracy conflicts; PP-OCRv5 `cyrillic` (via RapidOCR) must be tested against it. EasyOCR — often paired with Docling — has no Kazakh model and is unmaintained.
4. **"Page N of file X" is not universally available.** Native for PDF and PPTX (slide N); for XLSX the natural reference is sheet + cell range; for DOCX it must be derived from a rendered PDF and worded as such.
5. **Additional components the brief does not name are required**: LibreOffice headless (rendering/legacy formats — and the largest attack surface), ClamAV, a sandboxed worker, file-type sniffing, pre-flight macro/zip checks, hidden-text detection.
6. **Node-side spreadsheet parsing is not viable**: SheetJS's npm package is frozen at an old version (current builds only from the vendor CDN) and ExcelJS has had no release since 2023 — parsing belongs in the Python worker.
7. **Licence traps among popular alternatives**: PyMuPDF (AGPL/commercial), Surya/Marker model weights (revenue/funding cap of $5M), MinerU (commercial licence above revenue/MAU thresholds counted across affiliates; attribution duty), ClamAV (GPL-2.0 — use only as a separate service).
8. **ClamAV defaults collide with the 100 MB file cap**: `MaxFileSize` and `StreamMaxLength` default to 100M and oversized files are skipped, not flagged, unless configured.
9. **LLM-native PDF reading cannot replace parsing**: it is external (excluded for confidential files), PDF-only, page-level in provenance, and cannot cite scanned pages.

---

## Open questions / unverified

1. **Kazakh OCR accuracy on real scans** — no public printed-Kazakh-Cyrillic benchmark on real documents found (two searches; KazakhOCR is synthetic, KOHTD is handwriting). Must be measured in the bake-off.
2. **Tesseract `kaz` model quality and training data** — no official per-language accuracy; tessdata_best README says nothing on training data. `rus.traineddata` and `script/Cyrillic.traineddata` presence in `tessdata_best` confirmed only via the tessdoc table, not by listing the repo.
3. **Tesseract 5.5.5 release year** — releases page shows "26 Nov" without a year; assumed 2026.
4. **PaddleOCR-VL-1.8 Kazakh support** — which script (Cyrillic vs Arabic) is not stated on the model card; the 109-language list with Kazakh under Cyrillic is for the original PaddleOCR-VL. Technical report not opened.
5. **Licences of Docling's model weights** (layout Heron/Egret, TableFormer, GraniteDocling) — README says they follow their original packages; individual model cards not opened.
6. **dots.ocr / dots.mocr weight licence** — repo shows MIT plus a separate "dots.ocr LICENSE AGREEMENT" file whose terms were not read.
7. **MinerU thresholds** — read via an automated summary of LICENSE.md; legal should read the full text (affiliate aggregation is decisive for a corporate group). MinerU OCR language list not found.
8. **Surya/Marker licence text** — only the README summary was read, not the full modified OpenRAIL-M licence.
9. **docTR Cyrillic vocabularies**, **ExcelJS formula/hidden-state API**, **openpyxl read-only mode feature gaps**, **python-calamine performance** — not verified.
10. **`hyperformula`, `pikepdf`, `msoffcrypto-tool`, `formulas` licences** — versions checked on the registries, licence terms not read.
11. **oletools version discrepancy** — GitHub shows v0.60.3 (2025-05-22), PyPI serves 0.60.2 (2024-07-02); which to pin is open. Low release cadence, single maintainer.
12. **Google Document AI Kazakh support** — read as "not in the Enterprise OCR table" through an automated extraction of a long page; re-check manually before relying on it.
13. **Mistral OCR** limits, language coverage and self-hosting; **LlamaParse** self-hosting terms; **Azure Document Intelligence** disconnected containers — not verified (Mistral limits page returned 404).
14. **MarkItDown and Unstructured DOCX page-number behaviour** — not documented on the pages read.
15. **Docling OCR-path throughput on CPU** — vendor publishes CPU numbers only without OCR; "with OCR" cells are partly "tba".
16. **Docling release dates on GitHub** — the releases panel did not render; versions/dates are from PyPI. GitHub API access was blocked in this environment, so stars/issue counts come from rendered pages only.
17. **GPL-2.0 boundary for ClamAV** and AGPL avoidance are engineering readings, not legal advice.
18. **Whether DOCX "rendered page" citations are acceptable to reviewers** — product decision (see §8).
19. **KOHTD figures** were taken from a search-result summary of the paper, not from the paper page itself.
