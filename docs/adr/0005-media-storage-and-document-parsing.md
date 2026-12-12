# ADR 0005 — Media storage and document parsing

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/05-document-parsing-ocr.md`](../research/05-document-parsing-ocr.md), [`research/03-kazakhstan-law-and-hosting.md`](../research/03-kazakhstan-law-and-hosting.md) §5

## Context

Authors attach PDF (digital and scanned), DOCX, XLSX, PPTX and photos, in Russian, Kazakh, English
and mixtures. Score explanations must point to a place in a file. Files are untrusted: they can
carry malware, decompression bombs and hidden text aimed at the scoring model. Confidential files
may not leave Kazakhstan.

Research findings that shape the decision:

- **Docling** (MIT) is the strongest open parser but is not sufficient alone: it reads only cached
  values from XLSX, ignores hidden rows and columns, drops hidden slides and speaker notes from
  default exports, gives DOCX no page numbers, and its OCR defaults exclude Russian and Kazakh.
- **Unstructured** (open-source edition) is documented by its vendor as not designed for production.
- **No public benchmark exists for Kazakh printed-text OCR on real scans**; two synthetic studies
  disagree on Tesseract. The engine must be chosen by our own measurement.
- **Licence traps:** PyMuPDF (AGPL or commercial), Surya/Marker weights (revenue cap), MinerU
  (commercial licence above thresholds counted across affiliates), ClamAV (GPL-2.0).
- **Node-side spreadsheet libraries are stale**, so parsing belongs in a Python worker.
- ClamAV's default size limits equal our 100 MB cap and oversized files are skipped silently unless configured.

## Decision

1. **Storage.** Originals go to S3-compatible object storage in Kazakhstan, written once and never
   modified, addressed by SHA-256. Audio lives in a separate bucket with its own encryption key so
   it can be reclassified as restricted data without re-architecture. Derived artifacts (rendered
   PDFs, page images) are stored next to the original and reference its hash.
2. **A separate, sandboxed Python worker** does all parsing: no network access, non-root, memory,
   CPU and time limits. The TypeScript backend only uploads, enqueues and reads results.
3. **Pipeline:** type detection by content → antivirus (ClamAV as a separate service, limits raised
   and alerts on oversize) → pre-flight risk report (macros, bombs, external links, encryption) →
   LibreOffice headless renders DOCX and PPTX to PDF and page images → Docling for layout and tables
   with all content layers exported → per-page OCR fallback → own XLSX extractor (formulas and cached
   values, hidden sheets flagged) → hidden-text check → `DocumentChunk` rows with provenance.
4. **OCR engine is provisional.** Default Tesseract with Kazakh, Russian and English models;
   alternative RapidOCR with the PP-OCRv5 Cyrillic model. Chosen by a bake-off measuring character
   error rate on the Kazakh letters Ә Ғ Қ Ң Ө Ұ Ү Һ І. The engine and its version are recorded on
   every chunk, so a later switch can re-process selectively.
5. **Provenance wording is honest per format:** PDF page N; slide N; sheet and cell range;
   for DOCX "page N as rendered" plus the heading path, because Word files have no fixed pages.
6. **Hidden content is shown to the human and withheld from the scorer.** Hidden sheets, white or
   microscopic text and metadata instructions raise a flag on the topic.
7. **No voice biometrics, no emotion detection.** Audio is kept until the transcript is verified and
   a configurable dispute period ends, then deleted; the transcript remains.
8. **Excluded on licence grounds:** PyMuPDF, Surya/Marker, MinerU. ClamAV runs only as a separate
   service so its licence does not reach our code.

## Consequences

- A second runtime (Python) joins the stack; it is isolated behind a job queue and an object-storage
  contract, so it can be scaled or replaced independently.
- LibreOffice is the largest attack surface in the system and is confined to the sandbox.
- GPU is not required at launch; a slot is reserved in case scans need a vision model.

## Open

- Retention periods for audio and files (legal).
- Whether "page N as rendered" is acceptable to reviewers (product).
- Bake-off corpus of 60–100 real documents with ground truth.
