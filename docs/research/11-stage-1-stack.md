# 11 — Stage 1 stack: verification of external facts

Status: research note for [`../plans/stage-1.md`](../plans/stage-1.md). Every source below was opened on
**2026-12-12**, except section 14, opened on **2026-12-14**. Items that could not be checked are listed in
section 13 and stay *to verify*.

## Method

- **Registries.** npm: `npm view <pkg> … --json` against `https://registry.npmjs.org/<pkg>`. PyPI:
  `https://pypi.org/pypi/<pkg>/<version>/json` (first upload time of the version's files). Docker Hub:
  `https://hub.docker.com/v2/repositories/<ns>/<image>/tags?name=<prefix>` (`tag_last_pushed`, digest).
  Debian: `https://qa.debian.org/madison.php?package=<pkg>&text=on` and `https://tracker.debian.org/pkg/<pkg>/news/`.
  Hugging Face: `https://huggingface.co/api/models/<repo>?blobs=true` and the model card `README.md`.
- **Repository files** were read raw from each project's own repository (`raw.githubusercontent.com`).
  `github.com` HTML and `api.github.com` returned HTTP 403 from the verification sandbox (as already noted in
  `docs/DEPENDENCIES.md`), so GitHub release pages were not opened.
- **Vendor documentation** pages are named in each row.
- **Installed checks.** Candidate packages were installed in a scratch environment outside the repository:
  npm packages with pnpm, Python packages with `uv pip install --exclude-newer 2026-12-06T00:00:00Z` into a
  Python 3.13 virtual environment. The repository's installed `node_modules` (pg-boss, Next.js, Zod,
  Playwright) were read without changes. Test inputs were fictional text.
- **Release age** (`docs/DEPENDENCIES.md`, supply-chain rule 3: 7 days, also for images and extensions). On
  2026-12-12 a version is **eligible** if it was published on or before 2026-12-05.
- **Licence policy** (`licences.allow.json`): MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD and
  PostgreSQL pass. Anything else needs a per-package exception with a reason.
- **Verdicts.** *Pass*. *Pass, exception*: passes once a per-package exception with a reason is recorded.
  *Fail*: an alternative is given. *Wait*: passes once old enough (date given). *Info*: behaviour fact, no
  dependency decision.

All "Date" cells are the check date.

## 1. Node packages

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| `@anthropic-ai/sdk` licence | `LICENSE`, `LICENSE-MIT`, registry `license` | Apache-2.0. `LICENSE-MIT` says the licence changed from MIT to Apache-2.0 in 1.0.0; MIT still covers earlier versions. The plan's "expected MIT" is wrong. | Pass | https://raw.githubusercontent.com/anthropics/anthropic-sdk-typescript/main/LICENSE ; https://raw.githubusercontent.com/anthropics/anthropic-sdk-typescript/main/LICENSE-MIT | 2026-12-12 |
| `@anthropic-ai/sdk` version | registry `time`, `dist-tags` | Latest 1.20.0 (2026-12-10). Newest eligible **1.17.0** (2026-12-03). 1.18.0 was published 2026-12-07 and is eligible from 2026-12-14. 103 releases in 12 months. Unpacked size about 19.9 MB. `docs/DEPENDENCIES.md` lists 1.20.0, which is not eligible yet. | Pass at 1.17.0 | https://registry.npmjs.org/@anthropic-ai/sdk | 2026-12-12 |
| `@anthropic-ai/sdk` 1.17.0 dependencies | registry `dependencies`, scratch install (46 packages) | Runtime: `standardwebhooks` (>=1.0.0 <1.4.0), `json-schema-to-ts` ^3.1.1, `@opentelemetry/api` ^1.4.1. Optional peer: `zod` ^3.25 or ^4. Every installed licence is MIT, Apache-2.0, BSD-3-Clause, ISC or 0BSD, except the next row. | Info | https://registry.npmjs.org/@anthropic-ai/sdk/1.17.0 | 2026-12-12 |
| `fast-sha256` 1.3.0 (path: `@anthropic-ai/sdk` → `standardwebhooks` 1.3.0 (MIT) → `fast-sha256`) | registry `license`, `time.modified` | **Unlicense**; last modified 2022-06-17. Unlicense was removed from the global allowlist on 2026-12-12. | **Fail as-is**; Pass, exception (public-domain dedication; a hash function used for webhook verification, which we do not use) | https://registry.npmjs.org/fast-sha256 ; https://registry.npmjs.org/standardwebhooks | 2026-12-12 |
| SDK helpers in 1.17.0 | installed type definitions | `helpers/zod` exports `zodOutputFormat(schema)`, which converts with `z.toJSONSchema` from `zod/v4` and validates with `safeParse`. `helpers/json-schema` exports `jsonSchemaOutputFormat`. `messages.parse()` exists. `OutputConfig` has `effort?: 'low' \| 'medium' \| 'high' \| 'xhigh' \| 'max'` and `format?`. `CacheControlEphemeral` has `type: 'ephemeral'` and `ttl?: '5m' \| '1h'`. The `Model` type lists `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`, `claude-fable-5-2`. | Info | https://registry.npmjs.org/@anthropic-ai/sdk/-/sdk-1.17.0.tgz | 2026-12-12 |
| `@aws-sdk/client-s3` | registry | Apache-2.0. Latest 3.1189.0 (2026-12-10). Newest eligible **3.1185.0** (2026-12-04). 230 releases in 12 months. `engines` node >=20. | Pass at 3.1185.0 | https://registry.npmjs.org/@aws-sdk/client-s3 | 2026-12-12 |
| `@aws-sdk/lib-storage` | registry; README of the installed 3.1185.0 | Apache-2.0, same version train (3.1185.0 eligible). `Upload` performs multipart uploads and supports "streams of unknown size". `partSize` is "at least 5MB"; the README example uses `queueSize: 4`, so memory per upload is about `queueSize × partSize`. It pulls the browser polyfills `buffer` 5.6.0, `events`, `stream-browserify` and `readable-stream` (MIT or BSD). | Pass at 3.1185.0 | https://registry.npmjs.org/@aws-sdk/lib-storage/-/lib-storage-3.1185.0.tgz | 2026-12-12 |
| `openai` (OpenAI-compatible client for a self-hosted model) | registry | Apache-2.0. Latest 7.74.0 (2026-12-12). Newest eligible **7.71.0** (2026-12-05 04:31 UTC). No runtime dependencies (optional peers only). `engines` node >=22. `docs/DEPENDENCIES.md` lists 7.73.0, which is not eligible yet. Stage 1 has no self-hosted LLM adapter, so this is not added in Stage 1. | Pass at 7.71.0 (not needed in Stage 1) | https://registry.npmjs.org/openai | 2026-12-12 |
| `pg-boss` 12.41.0 (installed) | `package.json`, `dist/types.d.ts`, `dist/index.d.ts` | MIT. `send(name, data?, options?: SendOptions)`, where `SendOptions = JobOptions & QueueOptions & ConnectionOptions`. `JobOptions` has `id`, `priority`, `startAfter`, `singletonKey`, `singletonSeconds`, `singletonNextSlot`, `group` and `deadLetter`. `ConnectionOptions` is `{ db?: IDatabase }`, and `IDatabase.executeSql(text, values?)` returns `Promise<{ rows }>`. An optional `beginTransaction()` enables `work(name, { transactional: true }, …)`. Queues also accept `deadLetter`. Published 2026-12-04, so eligible. | Pass | https://registry.npmjs.org/pg-boss/-/pg-boss-12.41.0.tgz | 2026-12-12 |
| `next` 16.5.0 (installed) | `dist/server/app-render/action-handler.js`; docs shipped in the package | The Server Actions body limit defaults to **1 MB** (`defaultBodySizeLimit = '1 MB'`). It is changed with `experimental.serverActions.bodySizeLimit`. `app/manifest.ts` returning a `Manifest` object is a supported metadata route: a special Route Handler, cached by default. **`proxyClientMaxBodySize`** (experimental): when a `proxy.ts` is used, Next.js buffers the request body in memory, 10 MB by default. Beyond that it passes on only the first bytes, logs a warning and does not fail the request. The repository has no `proxy.ts` today. | Info | https://registry.npmjs.org/next/-/next-16.5.0.tgz (`dist/docs/app/api-reference/config/next-config-js/serverActions.md`, `proxyClientMaxBodySize.md`, `file-conventions/metadata/manifest.md`) | 2026-12-12 |
| `zod` 4.6.7 (installed) | ran `z.toJSONSchema` on a strict object | The function exists. Output carries `"$schema": "https://json-schema.org/draft/2020-12/schema"` and `additionalProperties: false`, keeps `maxLength`, and leaves optional keys out of `required`. | Pass | https://registry.npmjs.org/zod/-/zod-4.6.7.tgz | 2026-12-12 |
| `@playwright/test` 1.65.2 (installed) | installed version only | Present. The microphone permission API was not checked. | Info | https://registry.npmjs.org/@playwright/test | 2026-12-12 |

## 2. Anthropic API (used only when the foreign path is enabled)

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| Current model IDs | models overview | `claude-fable-5-2`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`. Every ID is a pinned snapshot; there are no date suffixes from 4.6 on. All four have a 1M-token context and 128K maximum output. Reliable knowledge cutoff: June 2026. | Info | https://platform.claude.com/docs/en/about-claude/models/overview | 2026-12-12 |
| Default effort | models overview | Medium for Opus 5.5 and Haiku 5.5; high for Sonnet 5.5 and Fable 5.2. Pin effort per task in code. | Info | same | 2026-12-12 |
| Retirement | models overview | Not sooner than: Haiku 5.5 on 2027-10-07, Sonnet 5.5 on 2027-09-28, Opus 5.5 on 2027-09-22. | Info | same | 2026-12-12 |
| List prices (USD per million tokens) | pricing page | **Haiku 5.5**, prompts up to 100,000 tokens: input 0.10, 5-minute cache write 0.125, 1-hour cache write 0.20, cache hit 0.01, output 0.50. Prompts **over 100,000 tokens**: input 0.50, cache writes 0.625 and 1, cache hit 0.05, output 2.50. **Sonnet 5.5**: input 2, cache writes 2.50 and 4, cache hit 0.10, output 10. **Opus 5.5**: input 4, cache writes 5 and 8, cache hit 0.20, output 20. Batch is 50 % off. `inference_geo: "us"` costs 1.1×. Tool use adds a 286-token system prompt on the 5.5 models. The tokenizer from 4.7 on produces about 30 % more tokens. No free tier. | Info | https://platform.claude.com/docs/en/about-claude/pricing | 2026-12-12 |
| Structured outputs | structured outputs page | GA as `output_config.format: { type: "json_schema", schema }`, with no beta header. The old `output_format` needs beta `structured-outputs-2025-11-13`. Strict tool input is `strict: true`. Available on all models. `additionalProperties` must be `false`. **Not supported:** recursive schemas, `oneOf`, `not`, numeric and string constraints (`minimum`, `maximum`, `multipleOf`, `minLength`, `maxLength`; the SDK helpers remove them and validate locally), array constraints other than `minItems` 0 or 1, external `$ref`. Limits: 20 strict tools, 24 optional parameters and 16 union-typed parameters per request; 180 s compile timeout; "Schema is too complex" returns 400. The grammar is cached for 24 h; **changing the format invalidates the prompt cache**. Incompatible with citations (400) and with prefill. Works with batch, streaming and token counting. Enum casing is not guaranteed. A refusal or `max_tokens` stop can break the schema. ZDR: yes (qualified); only the schema is cached, for up to 24 h. | Info | https://platform.claude.com/docs/en/build-with-claude/structured-outputs | 2026-12-12 |
| Prompt caching | prompt caching page | Minimum cacheable prompt: 512 tokens for Opus 5.5, Sonnet 5.5, Haiku 5.5 (and Fable 5.x); 4,096 for Haiku 4.5. TTL 5 minutes by default; `ttl: "1h"` costs 2× on write. At most 4 breakpoints; 20-block lookback. Caches are isolated per organization and per workspace. ZDR-eligible, except Covered Models. | Info | https://platform.claude.com/docs/en/build-with-claude/prompt-caching | 2026-12-12 |
| Data retention and ZDR | API and data retention page | By default, conversation content is not retained, **except for Covered Models** (Fable 5.2/5.1/5 and Mythos 5.2/5.1/5), which need 30-day retention. Data is not used for training without express permission. Legacy ZDR is set per organization by request to sales; another ZDR arrangement is in beta. **Not ZDR-eligible:** Batch (29-day retention), Files API, code execution, MCP connector, Managed Agents, message threads. Prompt caching is ZDR-eligible. Flagged content may be kept up to 2 years whatever the arrangement. ZDR organizations cannot call the API from a browser (CORS). | Info | https://platform.claude.com/docs/en/manage-claude/api-and-data-retention | 2026-12-12 |

## 3. Database: PostgreSQL 18 and pgvector

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| pgvector licence | `LICENSE` | PostgreSQL licence. | Pass | https://raw.githubusercontent.com/pgvector/pgvector/master/LICENSE | 2026-12-12 |
| pgvector versions | `CHANGELOG.md` | 1.0.0 released 2026-12-08: eligible from 2026-12-15 (DEPENDENCIES.md also asks for 30 days and a patch release before adopting 1.0). 0.8.7 released 2026-10-01: eligible. 1.0.0 enables iterative HNSW index scans by default, changes the IVFFlat default probes, drops PostgreSQL 13 and 14, and switches Docker tags to Debian trixie. | Pass at **0.8.7** | https://raw.githubusercontent.com/pgvector/pgvector/master/CHANGELOG.md | 2026-12-12 |
| Trusted extension? | `vector.control` at tag v0.8.7 and on master | Neither file has a `trusted` line, so `vector` is **not trusted**. `CREATE EXTENSION vector` needs a superuser; the plan's bootstrap-as-admin is right. | Info | https://raw.githubusercontent.com/pgvector/pgvector/v0.8.7/vector.control ; https://raw.githubusercontent.com/pgvector/pgvector/master/vector.control | 2026-12-12 |
| HNSW, operators, limits | `README.md` (current) | HNSW index with operator classes such as `vector_cosine_ops`, `vector_l2_ops`, `vector_ip_ops`. Operators: `<->` L2, `<#>` negative inner product, `<=>` cosine distance, `<+>` L1. HNSW indexes `vector` up to 2,000 dimensions, `halfvec` up to 4,000 (1,024 fits as plain `vector`). Defaults: `m` 16, `ef_construction` 64, `hnsw.ef_search` 40. Storage: `vector` takes 4 × dimensions + 8 bytes; `halfvec` 2 × dimensions + 8. **1.0 upgrade note:** with iterative scans on, a query with a distance filter in `WHERE` can regress. Write such queries as a `MATERIALIZED` CTE with the filter outside, or set `hnsw.iterative_scan = off`. | Info | https://raw.githubusercontent.com/pgvector/pgvector/master/README.md | 2026-12-12 |
| pgvector image | Docker Hub tags | `pgvector/pgvector:0.8.7-pg18-trixie`, pushed 2026-11-12, digest `sha256:ab49524d18df7200b74ac9a475e1db6297fc1eb57da4c214c63d10ecc4b754fa`. `0.8.7-pg18` (bookworm), pushed 2026-11-12, digest `sha256:38681dc6eaf55308e2a4c6de392d131652dcfac70e1263e35cd9b5ea3fe39782`. `1.0.0-pg18-trixie`, pushed 2026-12-08 (not eligible). | Pass at `0.8.7-pg18-trixie` by digest | https://hub.docker.com/v2/repositories/pgvector/pgvector/tags?name=0.8.7-pg18 | 2026-12-12 |
| Local apt (Ubuntu 24.04, PGDG) | `apt-cache madison postgresql-18-pgvector` | PGDG offers `1.0.0-1.pgdg24.04+1` (the default candidate), `0.8.7-2.pgdg24.04+1` and `0.8.7-1.pgdg24.04+2`. Install `0.8.7-2.pgdg24.04+1` explicitly. | Pass at 0.8.7 | https://apt.postgresql.org/pub/repos/apt (noble-pgdg) | 2026-12-12 |
| `pgvector` npm helper | registry | 0.3.1 (2026-11-04), MIT. Not required: SQL literals work. | Pass (optional) | https://registry.npmjs.org/pgvector | 2026-12-12 |

## 4. Object store and antivirus

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| SeaweedFS licence | `LICENSE` | Apache-2.0. | Pass | https://raw.githubusercontent.com/seaweedfs/seaweedfs/master/LICENSE | 2026-12-12 |
| SeaweedFS image (dev compose and CI) | Docker Hub tags of the official image named in the project README | `4.57` was pushed 2026-12-07 (eligible from 2026-12-14). **`4.56`**, pushed 2026-11-30, digest `sha256:01e431db4f26c46be5c9a038e52931e7a067066b4d1fa3cbf08f720481f8466d`: eligible. `latest` moves (2026-12-08). | Pass at 4.56 by digest | Docker Hub tags API (`[hub]` in DEPENDENCIES.md) for the SeaweedFS image | 2026-12-12 |
| ClamAV licence | `COPYING.txt` | GPL-2.0. It runs as a separate container reached over TCP and is not linked into our code. Record it as a container-level exception. | Pass, exception (separate service) | https://raw.githubusercontent.com/Cisco-Talos/clamav/main/COPYING.txt | 2026-12-12 |
| clamd `INSTREAM` | `clamd.8` man page | The command needs the prefix `n` or `z` (`zINSTREAM\0`). Data follows on the same socket in chunks of `<length><data>`, where the length is a **4-byte unsigned integer in network byte order**. A zero-length chunk ends the stream. Exceeding `StreamMaxLength` makes clamd reply `INSTREAM size limit exceeded` and close the connection. `VERSION` prints the program and database versions (it can be disabled with `EnableVersionCommand`). `IDSESSION` lets one socket carry several commands. | Info | https://raw.githubusercontent.com/Cisco-Talos/clamav/main/docs/man/clamd.8.in | 2026-12-12 |
| clamd limits | `clamd.conf.sample` | Defaults: `StreamMaxLength` 100M, `MaxFileSize` 100M, `MaxScanSize` 400M, `MaxRecursion` 17 (maximum 100), `MaxFiles` 10000. ClamAV cannot scan files over 2 GB. The `TCPSocket` default is off; the image listens on 3310. | Info | https://raw.githubusercontent.com/Cisco-Talos/clamav/main/etc/clamd.conf.sample | 2026-12-12 |
| ClamAV image | Docker docs; Docker Hub tags | `clamav/clamav:<x.y.z>` includes signature databases, and that tag **is re-pushed when signatures change**. `<x.y.z>_base` has no database and changes only when the image is rebuilt for base-distribution CVEs (the rebuild gets a build-number suffix and the unsuffixed tag then points to it), so pin by digest. The container runs freshclam and clamd by default; clamd listens on TCP 3310, unencrypted. Persist `/var/lib/clamav` in a volume. `1.5.5_base` was pushed 2026-11-30, digest `sha256:548d1393f9623108e24867107d0efe13ff29b9bff6a2a52efe7d9541f8d10a2b`: eligible. The `1.5.5-debian`/`-debian13-slim` variants were pushed 2026-12-07 (not eligible). Debian trixie itself packages clamav 1.4.6. | Pass at `1.5.5_base` by digest | https://docs.clamav.net/manual/Installing/Docker.html ; https://hub.docker.com/v2/repositories/clamav/clamav/tags?name=1.5 ; https://qa.debian.org/madison.php?package=clamav&text=on | 2026-12-12 |

## 5. Document parsing

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| Docling packaging | PyPI JSON | `docling` 2.158.0 (2026-12-10) is now a meta-package for `docling-slim[standard]`. **`docling-slim` 2.156.0** (2026-12-02) is eligible, MIT. Its base dependencies are torch-free. Extras: `format-pdf`, `format-office`, `format-xlsx`, `convert-core`, `models-local` (torch), `models-onnxruntime` (onnxruntime-gpu on Linux), `standard` (torch, torchvision, rapidocr, docling-ibm-models). `docling-core` 2.109.0, `docling-parse` 7.28.0 and `docling-ibm-models` 4.0.5 are MIT; `docling-ibm-models` requires torch and transformers. | Pass at docling-slim 2.156.0 | https://pypi.org/pypi/docling-slim/2.156.0/json ; https://pypi.org/pypi/docling/json | 2026-12-12 |
| Docling without torch | installed `docling-slim[format-pdf,format-office,format-xlsx,convert-core]==2.156.0`, converted a fictional one-page PDF | The default `DocumentConverter` fails with `No module named 'torch'`. The ONNX layout path (`layout_heron_default` with the ONNX Runtime engine) also fails: it needs `transformers`, and then `decide_device()` imports torch unconditionally. **`NativePdfPipeline` runs without torch**. In 0.07 s it gave text items with page provenance, including the Kazakh letters Ә Ғ Қ Ө Ұ Ү Һ І and Russian. Its docstring says no layout, OCR or table model runs, and "the document has no reading order, headings or tables". `packaging` is imported but not declared. Installed size: 329 MB; 454 MB with onnxruntime and huggingface-hub; 543 MB with transformers. The ONNX layout model is Apache-2.0. | **Fail** for layout and tables without torch. Torch-free Docling equals the lite path. | local install; model card https://huggingface.co/api/models/docling-project/docling-layout-heron-onnx | 2026-12-12 |
| torch (CPU) for full Docling | PyTorch CPU wheel index; PyPI | torch 2.15.0; the CPU-only wheel for CPython 3.13 is 209,528,982 bytes to download. The default PyPI wheel brings CUDA dependencies (about 539 MB plus CUDA). Installed size not measured. | Info (decided by the 1.2 spike) | https://download.pytorch.org/whl/cpu/ ; https://pypi.org/pypi/torch/json | 2026-12-12 |
| pypdfium2 | PyPI JSON, wheel contents | 5.15.2 (2026-11-09), eligible. Licence field: "BSD-3-Clause, Apache-2.0, dependency licenses". The wheel bundles a `BUILD_LICENSES` folder for PDFium's third-party code, which includes CC-BY-4.0 text. | Pass, exception (record the compound licence) | https://pypi.org/pypi/pypdfium2/5.15.2/json | 2026-12-12 |
| python-docx | PyPI JSON | 1.2.0 (2025-06-16), MIT. No release in the last 12 months. | Pass (stale) | https://pypi.org/pypi/python-docx/1.2.0/json | 2026-12-12 |
| python-pptx | PyPI JSON | 1.0.2 (2024-08-07), MIT. No release in 12 months. Depends on Pillow, XlsxWriter (BSD-2-Clause) and lxml (BSD-3-Clause). | Pass (stale) | https://pypi.org/pypi/python-pptx/1.0.2/json | 2026-12-12 |
| openpyxl | PyPI JSON; installed source | 3.1.5 (2024-06-28), MIT, with `et-xmlfile` (MIT). No release in 12 months. `load_workbook(data_only=False)` returns formulas, and `data_only=True` returns "the value stored the last time Excel read the sheet". So formulas and cached values need **two loads**. `keep_links` defaults to `True`; set it to `False`. | Pass (stale) | https://pypi.org/pypi/openpyxl/3.1.5/json | 2026-12-12 |
| python-calamine | PyPI JSON; installed API | 0.10.0 (2026-11-27), MIT, 9 releases in 12 months. It reads xlsx, xlsb, xls and ods values. The sheet API (`to_python`, `iter_rows`, `merged_cell_ranges`) shows no formula access. | Pass (alternative for values only) | https://pypi.org/pypi/python-calamine/0.10.0/json | 2026-12-12 |
| filetype | PyPI JSON | 1.2.0 (2022-11-02), MIT, no dependencies. Stale. `python-magic` 0.4.27 (2022) is equally stale. | Pass (stale; back it with our own magic-byte checks) | https://pypi.org/pypi/filetype/1.2.0/json | 2026-12-12 |
| pydantic | PyPI JSON; installed tree | 2.14.4 (2026-11-19), MIT, with `pydantic-core` 2.50.5 (MIT). It pulls **`typing_extensions` 4.16.0 (PSF-2.0)**. | Pass, exception (typing_extensions) | https://pypi.org/pypi/pydantic/2.14.4/json ; https://pypi.org/pypi/typing-extensions/4.16.0/json | 2026-12-12 |
| LibreOffice licence | licence page | MPL-2.0; it also includes code under many other open-source licences. | Pass, exception (system package in the sandbox image, MPL-2.0 like lightningcss) | https://www.libreoffice.org/about-us/licenses/ | 2026-12-12 |
| LibreOffice patched floor | security advisories | The latest advisory (CVE-2026-126796, announced 2026-11-30) is fixed in **26.8.3**. Three more from 2026-11-30 are fixed in 26.8.2. The 2026-11-16 batch (macro-execution and code-execution issues among them) is fixed in 26.2.7 and 26.8.2. So the floor on 2026-12-12 is **26.8.3**. The local Ubuntu 24.04 package is 24.2, below the floor. | Info | https://www.libreoffice.org/about-us/security/advisories/ | 2026-12-12 |
| LibreOffice in Debian trixie | Debian madison and package news | trixie: `4:25.2.3-2+deb13u9`. **trixie-security: `4:26.8.3.1-0+deb13u1`**, accepted 2026-11-30, which meets the floor and is eligible. Debian version strings differ from upstream, so the floor check reads `soffice --version`. | Pass at 26.8.3.1 (trixie-security) | https://qa.debian.org/madison.php?package=libreoffice&text=on ; https://tracker.debian.org/pkg/libreoffice/news/ | 2026-12-12 |
| LibreOffice headless flags | help, 26.8 | `--headless`, `--norestore`, `--nologo`, `--nodefault`, `--nolockcheck`. `--convert-to ext[:filter[:params]] --outdir <dir>`. `-env:UserInstallation=file:///…` sets a separate profile, one per job. | Info | https://help.libreoffice.org/latest/en-US/text/shared/guide/start_parameters.html | 2026-12-12 |
| LibreOffice macro and link settings | configuration schema (`officecfg`) | `org.openoffice.Office.Common/Security/Scripting`: `DisableMacrosExecution` (default false; true disables Basic, BeanShell, JavaScript and Python scripts and ignores the level), `MacroSecurityLevel` (0–3, default 2), `BlockUntrustedRefererLinks` (default false), `DisableActiveContent` (default false; disables embedded OLE and DDE). Link updates on load: `org.openoffice.Office.Calc/Content/Update/Link` (0 always, **1 never**, 2 on request; default 2) and `org.openoffice.Office.Writer/Content/Update/Link` (0 always, 1 on request, **2 never**; default 1). | Info | https://raw.githubusercontent.com/LibreOffice/core/master/officecfg/registry/schema/org/openoffice/Office/Common.xcs ; …/Calc.xcs ; …/Writer.xcs | 2026-12-12 |

## 6. OCR and images

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| Tesseract licence and version | `LICENSE`, `VERSION` | Apache-2.0. The development tree's `VERSION` file reads 5.5.5. | Pass | https://raw.githubusercontent.com/tesseract-ocr/tesseract/main/LICENSE | 2026-12-12 |
| Tesseract packages | Debian and Ubuntu archives | Debian trixie: `tesseract-ocr` 5.5.0-1+b1 and `tesseract-ocr-kaz` 1:4.1.0-2. Ubuntu 24.04 (local): 5.3.4-1build5 and `tesseract-ocr-kaz` 1:4.1.0-2. | Pass | https://qa.debian.org/madison.php?package=tesseract-ocr&text=on ; https://qa.debian.org/madison.php?package=tesseract-ocr-kaz&text=on | 2026-12-12 |
| `kaz`, `rus`, `eng` traineddata | raw file requests; `LICENSE` of each data repository | `kaz.traineddata`, `rus.traineddata` and `eng.traineddata` are present (HTTP 200) in `tessdata`, `tessdata_fast` and `tessdata_best`. All three repositories are Apache-2.0. | Pass | https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/LICENSE ; https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/kaz.traineddata | 2026-12-12 |
| Pillow | PyPI JSON | 13.0.0 (2026-10-16), licence **MIT-CMU**, which is not on the allowlist. | Pass, exception (permissive historical licence) | https://pypi.org/pypi/pillow/13.0.0/json | 2026-12-12 |

## 7. Speech to text (provisional engine)

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| faster-whisper | PyPI JSON; `LICENSE`; `README.md` | 1.2.1 (2025-10-31), MIT. **No release in the last 12 months.** Dependencies: `ctranslate2` <5, `huggingface-hub`, `tokenizers`, `onnxruntime` (Silero VAD), `av` >=11, `tqdm`. The README says FFmpeg need not be installed because audio is decoded with **PyAV, which bundles the FFmpeg libraries**. The only CPU benchmark is for the **small** model: 13 minutes of audio, 8 threads, Intel Core i7-12700K. fp32 took 2 min 37 s with 2,257 MB; int8 took 1 min 42 s with 1,477 MB; int8 with batch size 8 took 51 s. There are **no CPU figures for large-v3 or turbo**. | Pass (stale; bench needed) | https://pypi.org/pypi/faster-whisper/1.2.1/json ; https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/README.md ; https://raw.githubusercontent.com/SYSTRAN/faster-whisper/master/LICENSE | 2026-12-12 |
| CTranslate2 | PyPI JSON; `LICENSE`; `README.md` | MIT. 4.9.3 was published 2026-12-12 (eligible 2026-12-19). **4.9.2** (2026-12-04) is eligible. The wheel is about 28 MB and bundles `libgomp` (auditwheel SBOM). The README lists INT8, INT16, FP16, BF16 and AWQ on x86-64 and ARM64 CPUs. | Pass at 4.9.2 | https://pypi.org/pypi/ctranslate2/4.9.2/json ; https://raw.githubusercontent.com/OpenNMT/CTranslate2/master/LICENSE | 2026-12-12 |
| PyAV (`av`), pulled by faster-whisper | PyPI JSON; wheel contents and `av` library metadata | 19.0.2 (2026-10-21) is eligible; 19.1.0 (2026-12-12) is not. The binding is BSD-3-Clause. The wheel bundles FFmpeg libraries (libavcodec 63) that report "LGPL version 3 or later" and were configured with `--enable-version3 --enable-libx264 --enable-libx265`. The wheel also ships the **libx264 and libx265** shared libraries. FFmpeg's `LICENSE.md` lists libx264 and libx265 as **GPL version 2** libraries. Our sandbox code would load these in-process. | **Fail as-is**: needs a legal review and a recorded exception, or an alternative | https://pypi.org/pypi/av/19.0.2/json ; https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/LICENSE.md | 2026-12-12 |
| ffmpeg (Debian package in the sandbox image) | Debian build rules; FFmpeg `LICENSE.md` | trixie 7:7.1.5-0+deb13u1; trixie-security 7:7.1.6-0+deb13u1. Configured with `--enable-gpl` and `--enable-version3`, which makes the build **GPL v3 or later** under FFmpeg's licence rules. It is called as a separate program (subprocess). | Pass, exception (system program in the sandbox image; separate process) | https://sources.debian.org/data/main/f/ffmpeg/7:7.1.6-0+deb13u1/debian/rules ; https://qa.debian.org/madison.php?package=ffmpeg&text=on | 2026-12-12 |
| whisper.cpp (alternative engine without PyAV) | `LICENSE`; model repository metadata | MIT; GGML model files under MIT. It runs as a separate binary on WAV input prepared by ffmpeg, so there is no in-process FFmpeg. Not benchmarked. | Pass (alternative to bench) | https://raw.githubusercontent.com/ggml-org/whisper.cpp/master/LICENSE | 2026-12-12 |
| Whisper weights | Hugging Face API and model cards | `openai/whisper-large-v3`: **Apache-2.0**, `model.safetensors` 3,087 MB, 99 languages including kk and ru. `openai/whisper-large-v3-turbo`: **MIT**, 1,618 MB, 99 languages including kk and ru. CTranslate2 conversions under the faster-whisper vendor's organization: `Systran/faster-whisper-large-v3` (MIT, `model.bin` 3,087 MB), `Systran/faster-whisper-medium` (MIT, 1,528 MB), `Systran/faster-whisper-small` (MIT, 484 MB). The vendor's organization has **no turbo conversion**; only third-party accounts publish one (MIT, 1,618 MB). | Pass (pin by revision and SHA-256) | https://huggingface.co/api/models/openai/whisper-large-v3 ; https://huggingface.co/api/models/openai/whisper-large-v3-turbo ; https://huggingface.co/api/models/Systran/faster-whisper-large-v3 | 2026-12-12 |
| Speech sample for the bench | Hugging Face dataset card | FLEURS (`google/fleurs`, 102 languages, tagged `kaz`) is CC-BY-4.0. That is not on the allowlist; usable only uncommitted, with attribution, under a recorded exception. Other corpora were not checked. | Info | https://huggingface.co/api/datasets/google/fleurs | 2026-12-12 |
| Installed footprint | scratch virtual environment | faster-whisper 1.2.1 with its dependencies (ctranslate2 4.9.2, av 19.0.2, onnxruntime 1.32.0, tokenizers 0.23.3, huggingface-hub 2.6.0, numpy 2.5.5): 376 MB. Adding the lite document set (section 5) gives 432 MB. Model files are extra. | Info | local install | 2026-12-12 |

## 8. Embeddings (1,024 dimensions, CPU)

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| `intfloat/multilingual-e5-large` | Hugging Face API, model card, `config.json` | MIT. 94 language tags, including kk and ru. XLM-RoBERTa, 24 layers, hidden size **1,024**, `max_position_embeddings` 514 (the card tokenizes with `max_length=512`). Every input must start with `query: ` or `passage: `. The card warns that low-resource languages may see degraded performance. ONNX files are in the repository: `onnx/model.onnx` with `model.onnx_data` (2,235 MB, fp32) and `onnx/model_qint8_avx512_vnni.onnx` (562 MB, int8). Last modified 2026-04-02. | Pass (provisional default) | https://huggingface.co/api/models/intfloat/multilingual-e5-large ; https://huggingface.co/intfloat/multilingual-e5-large/raw/main/README.md | 2026-12-12 |
| `BAAI/bge-m3` | Hugging Face API, model card | MIT. 1,024 dimensions, inputs up to 8,192 tokens, "more than 100 working languages"; no language tags. ONNX files are in the repository (`onnx/model.onnx` with `model.onnx_data`, 2,267 MB). Last modified 2024-07-03. | Pass (bench candidate) | https://huggingface.co/api/models/BAAI/bge-m3 ; https://huggingface.co/BAAI/bge-m3/raw/main/README.md | 2026-12-12 |
| `Qwen/Qwen3-Embedding-0.6B` | Hugging Face API | Apache-2.0, 1,192 MB, **no ONNX files** in the repository. | Not chosen | https://huggingface.co/api/models/Qwen/Qwen3-Embedding-0.6B | 2026-12-12 |
| ONNX Runtime | PyPI JSON | `onnxruntime` 1.32.0 (2026-11-13), MIT, wheel 27.8 MB. It pulls `protobuf` 7.36.2 (BSD-3-Clause) and `flatbuffers` (Apache-2.0). | Pass | https://pypi.org/pypi/onnxruntime/1.32.0/json | 2026-12-12 |
| Tokenizer | PyPI JSON | `tokenizers` 0.23.3 (2026-10-09), Apache-2.0. It reads the model's `tokenizer.json`. | Pass | https://pypi.org/pypi/tokenizers/0.23.3/json | 2026-12-12 |
| numpy | PyPI JSON | 2.5.5 (2026-11-15), licence "BSD-3-Clause AND 0BSD AND MIT AND Zlib AND **CC0-1.0**". Zlib and CC0-1.0 are not on the allowlist. | Pass, exception | https://pypi.org/pypi/numpy/2.5.5/json | 2026-12-12 |
| Other runtimes | PyPI JSON | `fastembed` 0.9.1 is Apache-2.0 and ONNX-based; its model list was not checked. `sentence-transformers` 6.3.0 needs torch. | Not needed | https://pypi.org/pypi/fastembed/json | 2026-12-12 |

## 9. Python licence summary (installed candidate set)

Set: pypdfium2, python-docx, python-pptx, openpyxl, python-calamine, pydantic, filetype, onnxruntime,
tokenizers, Pillow, faster-whisper. Resolved with `--exclude-newer 2026-12-06T00:00:00Z`; licences read from
the installed metadata; checked 2026-12-12.

| Outside the allowlist | Licence | Pulled by | Proposed handling |
|---|---|---|---|
| `av` 19.0.2 | BSD-3-Clause binding; bundled FFmpeg reports LGPL-3.0-or-later and ships GPL libx264/libx265 | faster-whisper | Legal review, then an exception or whisper.cpp (section 7) |
| `numpy` 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | onnxruntime, faster-whisper | Exception |
| `pillow` 13.0.0 | MIT-CMU | python-pptx; OCR task | Exception |
| `pypdfium2` 5.15.2 | BSD-3-Clause, Apache-2.0 and bundled dependency licences | PDF task | Exception after reading `BUILD_LICENSES` |
| `tqdm` 4.70.1 | MPL-2.0 AND MIT | faster-whisper, huggingface-hub | Exception (file-level copyleft, used unmodified) |
| `typing_extensions` 4.16.0 | PSF-2.0 | pydantic | Exception |

Everything else in the set is MIT, Apache-2.0, BSD-2-Clause or BSD-3-Clause: annotated-types, anyio,
click, ctranslate2, et_xmlfile, faster-whisper, filelock, filetype, flatbuffers, fsspec, h11, hf-xet,
httpcore2, httpx2, huggingface_hub, idna, lxml, onnxruntime, openpyxl, packaging (Apache-2.0 OR
BSD-2-Clause), protobuf, pydantic, pydantic_core, python-calamine, python-docx, python-pptx, PyYAML,
tokenizers, truststore, typing-inspection, xlsxwriter. `pnpm licences:check` covers npm only, so the sandbox
needs its own check against the same `licences.allow.json`.

## 10. Browser recording and test flags

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| Safari | WebKit release post (2025-03-31) | Safari 18.4 MediaRecorder can write **WebM with Opus** (and VP8 or VP9 video) and fragmented MP4, plus ALAC or PCM audio. Safari 18.4 also added Ogg support for Opus and Vorbis. | Info | https://webkit.org/blog/16574/webkit-features-in-safari-18-4/ | 2026-12-12 |
| Chrome | release notes | Chrome 126: "Adds support for muxing audio and video into MP4 containers with MediaRecorder." (A search result also attributes HEVC codec strings and a Matroska muxer to Chrome 136; that page was not opened.) | Info | https://developer.chrome.com/release-notes/126 | 2026-12-12 |
| `isTypeSupported` | MDN | `MediaRecorder.isTypeSupported(mimeType)` returns a Boolean. `true` does not guarantee that recording succeeds. Baseline, widely available since April 2021. | Info | https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static | 2026-12-12 |
| Firefox formats | — | Not checked. | to verify | — | 2026-12-12 |
| Chromium fake media | Chromium source | `--use-fake-device-for-media-stream` replaces the camera and microphone. `--use-file-for-fake-audio-capture=<path>` plays a WAV file; add the `%noloop` suffix to play it once; it must be combined with the fake device. `--use-fake-ui-for-media-stream` auto-accepts the prompt, and the source says to prefer `--auto-accept-camera-and-microphone-capture`. | Info | https://raw.githubusercontent.com/chromium/chromium/main/media/base/media_switches.cc ; https://raw.githubusercontent.com/chromium/chromium/main/content/public/common/content_switches.cc | 2026-12-12 |

## 11. Platform

| Item | Checked | Finding | Verdict | Source | Date |
|---|---|---|---|---|---|
| tmpfs-backed named volume | Docker CLI reference | Local driver: `--opt type=tmpfs --opt device=tmpfs --opt o=size=100m,uid=1000`. The options follow mount(8). Compose `driver_opts` uses the same keys; the Compose reference page was not opened. | Info | https://docs.docker.com/reference/cli/docker/volume/create/ | 2026-12-12 |
| Layer cache in GitHub Actions | Docker build cache docs (`gha` backend) | The `gha` backend needs `ACTIONS_RUNTIME_TOKEN` and `ACTIONS_RESULTS_URL`. From an inline `run:` step they "must be manually exposed", and the docs point to a third-party action for that. `docker/build-push-action` fills them in automatically. So with no third-party actions, `type=gha` is not usable as documented. | Info | https://docs.docker.com/build/cache/backends/gha/ | 2026-12-12 |
| GitHub-hosted runner | GitHub docs | Linux runners have **passwordless sudo**. `ubuntu-latest` is Ubuntu 24.04. Public repositories get 4 CPUs, 16 GB RAM and a **14 GB SSD**; private repositories get 2 CPUs, 8 GB RAM and a 14 GB SSD. | Info | https://docs.github.com/en/actions/reference/runners/github-hosted-runners | 2026-12-12 |
| Sandbox base image | Docker Hub tags | `python:3.13-slim-trixie`, pushed 2026-11-28, digest `sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7`: eligible. Its Debian base supplies LibreOffice (trixie-security), Tesseract and ffmpeg as above. | Pass by digest | https://hub.docker.com/v2/repositories/library/python/tags?name=3.13-slim-trixie | 2026-12-12 |
| `Asia/Almaty` offset | Node 26 `Intl`; IANA tz `NEWS` | Node v26.15.0 ships tz data 2026e. It reports GMT+05:00 on 2026-12-12 and GMT+06:00 on 2024-02-01. tz 2024a: "Kazakhstan unifies on UTC+5 beginning 2024-03-01" (Asia/Almaty, Asia/Qostanay). | Info | https://data.iana.org/time-zones/tzdb/NEWS | 2026-12-12 |

## 12. Notes

- **Anthropic schema subset.** The scoring schema in the plan uses `z.int().min(0).max(4)`, string
  `.min()`/`.max()` and arrays with `.max(3)`. The structured-outputs API does not support these constraints.
  `zodOutputFormat` removes them from the schema sent to the API and validates locally. So the strict Zod
  validation in the gateway (step 8) stays the authority, and a violation maps to `schema_invalid`.
- **Prompt cache and schema versions.** Changing the output format invalidates the prompt cache. Schema
  versions should change only with prompt versions, which already invalidate it.
- **Batch API.** Batch is not ZDR-eligible (29-day retention). The foreign path must not use it while
  retention matters.
- **Fable models** require 30-day retention (Covered Models). They must not be enabled for C1 data.
- **Upload size and S3.** `PutObject` with a stream needs the length in advance. Ciphertext length is only
  known once the stream ends, unless it is derived from a trusted declared size. `@aws-sdk/lib-storage`
  `Upload` takes streams of unknown size, with bounded memory (`queueSize × partSize`, part at least 5 MB).
- **Next.js proxy.** Any future `proxy.ts` must exclude the upload route. Otherwise bodies over 10 MB are
  silently truncated before the handler sees them. The route already hashes and sizes the stream, which would
  catch truncation only if the client's declared size is compared.
- **ClamAV in CI.** The `_base` image has no signatures. freshclam downloads the full set at each start
  unless a database volume is cached. The tag that includes databases is mutable, so pin it by digest if it is used.
- **pgvector 1.0.** Write distance-filtered nearest-neighbour queries as a `MATERIALIZED` CTE now, so the
  later move to 1.0 (iterative scans on by default) does not regress them.

## 13. Not verified in this run (still *to verify*)

| Item | Why not | Who or when |
|---|---|---|
| Kazakhstan public holidays and transferred working days for 2027 (official source) | No official Kazakhstan legal source was opened in this run | Protocol office or lawyer; slice 1.1 |
| IIN and BIN structure and checksum algorithm (official description) | Same | Lawyer or official standard; slice 1.6 |
| Kazakhstan personal-data and AI-law items (consent content, cross-border transfer, data-subject deadlines, the right to an explanation) | Legal reading, not a technical fact. The text of the explanation right was read on 2026-12-14 (§14); whether it applies to this system, and the deadline, stay with the lawyers | Lawyers (`kz-data-compliance` questions; research 03 §11 items 12 and 28) |
| Whether `unshare -n` works on a GitHub-hosted runner (Ubuntu 24.04 AppArmor rules on user namespaces) | Passwordless sudo is verified; the command itself was not run on a runner | Slice 1.1 CI run |
| Compose `driver_opts` syntax for tmpfs volumes; BuildKit `type=local` cache with `actions/cache` | Compose and local-cache pages not opened | Slices 1.1 and 1.9 |
| faster-whisper (or whisper.cpp) CPU speed and memory for turbo and large-v3 on our hardware; Kazakh accuracy | No published CPU figures | `pnpm stt:bench` in the 1.2 spike |
| Docling with CPU torch: installed size, speed and table quality | Not installed with torch | 1.2 spike |
| Embedding quality for Kazakh, Russian and English duplicates; speed of the int8 ONNX file on the target CPU (the file name says AVX-512 VNNI) | Needs a bench on fictional pairs | Slice 1.13 bench |
| Delivering the LibreOffice settings above through a per-job `registrymodifications.xcu` in `-env:UserInstallation` | Mechanism not checked at source | 1.9 spike (test that a macro document does not run) |
| Whether ClamAV detects the EICAR string with the `_base` image plus freshclam data, and the database download size | Not run | Slice 1.8 |
| Converting `openai/whisper-large-v3-turbo` to CTranslate2 ourselves (converter tool requirements) | Converter docs not opened | 1.2 spike |
| `pypdfium2` `BUILD_LICENSES` contents in detail | Listed, not read file by file | Slice 1.9 licence check |
| Firefox MediaRecorder formats; Playwright microphone permission | Not opened | Slice 1.11 |
| Image digests at implementation time | Digests change; re-read on the day of pinning | Each slice |

## 14. The legal basis of the request for an explanation (checked 2026-12-14)

Slice 1.2 offers a request of kind `explanation` in the rights register, and the plan (§H, "Data-subject
requests") marked its legal basis *to verify*. Read on **2026-12-14** on the mirror `zakon.uchet.kz`, as in
research 03; `adilet.zan.kz` returned only the site shell again (no law text), so the official site was not
read and counsel should re-check the articles there (research 03 §12 item 1). This is the text of the law,
not a legal opinion.

| Source | Edition shown on the page | Finding |
|---|---|---|
| Law No. 230-VIII "On Artificial Intelligence", https://zakon.uchet.kz/rus/docs/Z2500000230 | "с изменениями на 25.08.2026" | Art. 7(2): a user about whom decisions are taken with AI systems may be informed of the automated processing and its consequences, may object, and may learn how to protect their rights. Art. 16(1)(4): a user may get from the owner or holder of an AI system explanations of the results of its work (within the user agreement and the law). Art. 16(1)(5): may request information on the data a decision of the AI system was based on, within limits. Art. 16(1)(6): may refuse to interact with an AI system unless a law makes it mandatory |
| Law No. 94-V "On Personal Data and Their Protection", https://zakon.uchet.kz/rus/docs/Z1300000094 | "с изменениями на 14.09.2026" | Art. 19-1(1): automated processing that creates, changes or ends a person's rights or legitimate interests is prohibited without the person's consent, unless a law provides otherwise. Art. 19-1(2): the owner, operator or third party must explain the procedure and possible consequences of the automated processing, the right to object and how to protect one's rights. Art. 19-1(3): an objection is considered within three working days and the person is told the result. No period is set for answering a request for an explanation |
| `adilet.zan.kz/rus/docs/Z2500000230` | — | Site shell only; no text |

What this changes:
- The kind `explanation` has a textual basis (AI Law Art. 16(1)(4)–(5) and Law 94-V Art. 19-1(2)); it stays.
- The objection period of three working days matches research 03 (checked 2026-12-12). No period exists in
  these articles for an explanation, so `dataSubjectRequests.responseDays` stays null, and the register shows
  "Due date not set — legal input pending" (plan §L item 5).
- Still open for the lawyers: whether an advisory score with a human decision is "automated processing" that
  changes rights or legitimate interests (research 03 §11 item 12), and which period applies to an explanation
  (§11 item 28).
