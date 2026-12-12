# TEMA — Architecture

Status: **approved 2026-12-12**; implemented from Stage 0. Decisions are recorded in [`adr/`](adr/); this
document shows how they fit together. Evidence is in [`RESEARCH.md`](RESEARCH.md).

## 1. Shape in one paragraph

TEMA is a **modular monolith in TypeScript** (one web process, one background worker, same code)
with **PostgreSQL** as the single source of truth for data, vectors, job queue and audit log, an
**S3-compatible object store** for originals, and one **sandboxed Python worker** for document
parsing and speech-to-text. Everything external — messenger, speech engine, language model,
storage, identity provider — sits behind a port, so each can be swapped without touching the core.
All of it runs in containers inside Kazakhstan and can be moved from a cloud to the holding's own
servers by redeploying.

## 2. System context

```mermaid
flowchart TB
  author([Author<br/>partner or employee])
  staff([Curator, department,<br/>top executive])
  office([Protocol office,<br/>auditor, finance])

  subgraph KZ[Inside Kazakhstan]
    tema[TEMA]
    idp[Holding identity provider<br/>Stage 5]
    selfllm[Self-hosted models<br/>speech, confidential LLM]
  end

  wa[WhatsApp Cloud API<br/>Stage 2]
  llm[External model API<br/>redacted text only]
  tsa[Timestamp authority and<br/>write-once storage<br/>hashes only]

  author -- web form / PWA --> tema
  author -. WhatsApp .-> wa -.-> tema
  staff -- web cabinet --> tema
  office -- web cabinet --> tema
  tema --> idp
  tema --> selfllm
  tema -- redaction gateway --> llm
  tema -- daily checkpoint --> tsa
```

## 3. Containers

```mermaid
flowchart LR
  subgraph edge[Edge]
    proxy[Reverse proxy<br/>TLS, rate limits]
  end
  subgraph app[TypeScript monolith]
    web[Web process<br/>UI, API, webhooks]
    worker[Worker process<br/>jobs, schedules, agent]
  end
  subgraph py[Sandbox: no network]
    docs[Python worker<br/>parsing, OCR, speech]
    av[Antivirus service]
  end
  pg[(PostgreSQL<br/>data, vectors, queue, audit)]
  s3[(Object storage<br/>originals, audio, renders)]
  gw[Redaction gateway<br/>and transfer ledger]

  proxy --> web
  web --> pg
  web --> s3
  worker --> pg
  worker --> s3
  worker --> gw
  docs --> s3
  docs --> av
  worker -- jobs via PostgreSQL --> docs
```

The web process never calls a model or parses a file; it stores, enqueues and reads. Slow and risky
work happens in the workers.

## 4. Modules and their boundaries

| Module | Responsibility | May depend on |
|---|---|---|
| `channels/` | `ChannelAdapter` port; web and WhatsApp adapters; outbound messages and templates | `i18n`, `audit` |
| `intake/` | Channel-neutral submission dialogue, consent, clarifications, card confirmation, topic ID issue | `channels`, `stt`, `documents`, `scoring`, `audit` |
| `stt/` | `SttEngine` port and client to the speech service | — |
| `documents/` | Attachment storage, scan and parse orchestration, `DocumentChunk` | — |
| `scoring/` | Tema-meter: card extraction, criterion scoring, quote verification, totals, duplicates, evals | `llm`, `documents`, `stt` |
| `llm/` | `LlmProvider` port, routing by task and confidentiality, redaction gateway, transfer ledger, cost telemetry | — |
| `routing/` | Proposal of company, line, curator and department from dictionaries | `scoring` |
| `pipeline/` | Stages, transitions, SLAs, decisions, two keys, conflict declarations | `access`, `audit` |
| `agent/` | Reminders, escalations, digests, briefs, status answers | `pipeline`, `channels`, `llm` |
| `money/` | Money events, attribution, ratings, levels | `pipeline`, `audit` |
| `analytics/` | Dashboards, funnel, time-savings measurement, calibration report | read models only |
| `access/` | Authentication, access codes, policy module, row-level security context | `audit` |
| `audit/` | Append-only log, hash chains, checkpoints, verifier | — |
| `i18n/` | Catalogs, locale registry, formatting, content translation cache | `llm` |
| `config/` | Versioned dictionaries, weights, SLAs, formulas, AI data policy | `audit` |

Rules: modules talk through exported functions, never through each other's tables; `audit` and
`access` depend on nothing in the business layer; a dependency check in CI enforces the table above.

## 5. Ports

| Port | Purpose | First adapter | Later adapters |
|---|---|---|---|
| `ChannelAdapter` | Receive and send messages and media | Web form | WhatsApp, Telegram, e-mail |
| `SttEngine` | Audio to text with segments and confidence | Open baseline (provisional) | Bake-off winner |
| `DocumentParser` | File to chunks with provenance | Python worker pipeline | — |
| `LlmProvider` | Structured generation, by task | Anthropic API | Self-hosted OpenAI-compatible endpoint; other providers |
| `Embedder` | Text to vector | Self-hosted multilingual model | — |
| `ObjectStore` | S3 API | Cloud provider's S3 | SeaweedFS on own servers |
| `IdentityProvider` | Staff sign-in | Local accounts with 2FA | Holding's OpenID Connect |
| `Witness` | External anchor for log checkpoints | Write-once bucket and auditor mailbox | Timestamp authority |
| `Clock` and `WorkCalendar` | Time and working days | System clock, configured calendar | Test clock for demos |

## 6. Main scenario: a topic from voice note to decision

```mermaid
sequenceDiagram
  autonumber
  actor A as Author
  participant W as Web / channel
  participant I as Intake
  participant P as Python worker
  participant S as Scoring
  participant L as LLM gateway
  participant D as Database + audit
  actor C as Curator

  A->>W: Access code, consent, voice note, files
  W->>D: Store submission, originals to object storage
  W->>P: Job: scan, parse, transcribe
  P-->>D: Transcript segments, document chunks, risk report
  I->>L: Extract card (redacted, labelled data)
  L-->>I: Structured card
  I->>A: Up to 3 questions, then "here is how we understood you"
  A->>I: Confirms or edits
  I->>D: Topic created, public ID issued (audited)
  S->>L: Criterion levels with quotes, several runs
  S->>S: Verify quotes, compute total, band, confidence
  S->>D: Score, flags, duplicates (audited)
  D-->>C: Routing proposal, card in cabinet, notification
  C->>D: Conflict declaration, then decision with reason
  D-->>A: Status, decision and reason in the author's language
```

## 7. Data and AI boundaries

Three questions decide where a piece of content may go: its confidentiality level, whether it
contains personal data, and whether the destination is in Kazakhstan.

| Content | C1 Normal | C2 Confidential | C3 Strictly confidential |
|---|---|---|---|
| Raw audio, original files | In-country only | In-country only | In-country only |
| Redacted text to an external model | Allowed (owner decision 6), logged in the transfer ledger | Only if lawyers and the owner allow; default self-hosted | Never |
| Speech-to-text | In-country | In-country | In-country, self-hosted |
| Embeddings | Self-hosted, one model for all levels | Same | Same |
| Messenger content | Short card | ID, title, link | Link only |

The redaction gateway replaces names, ID numbers, phones, e-mails, addresses and bank details with
tokens before any external call; the token map stays in Kazakhstan; every outbound call is recorded
with topic ID, destination, model and a redaction report. See ADR 0004.

## 8. Security architecture in brief

- **Identity:** access codes for authors (ADR 0010); staff through the identity provider with a
  second factor; database-backed sessions.
- **Authorisation:** one policy module plus row-level security for company isolation and the
  confidentiality ceiling (ADR 0006).
- **Integrity:** insert-only business records; hash-chained audit log with external checkpoints (ADR 0007).
- **Untrusted input:** files parsed in a sandbox with no network; model input treated as data; the
  scoring model has no tools; outputs validated and rendered as plain text (ADR 0005, 0011).
- **Secrets:** environment-injected, never in the repository; separate keys for audio, documents and backups.
- **Encryption:** TLS everywhere; storage encryption; certified cryptography if the security service requires it.
- **Operations:** backups with a restore drill, error tracking and metrics self-hosted, breach
  runbook with the one-working-day notification in mind.

## 9. Deployment

- **Pilot:** Docker Compose on virtual machines in a Kazakhstan cloud: reverse proxy, web, worker,
  Python worker, antivirus, PostgreSQL (managed or self-run), object storage (provider S3).
- **Later:** the same images on the holding's servers; SeaweedFS replaces provider S3; GPU node for
  speech and the confidential model path.
- **Environments:** local (one command), staging with fictional seed data, production. Real personal
  data only in production, only in Kazakhstan.

## 10. Quality attributes and how they are tested

| Attribute | Mechanism | Test |
|---|---|---|
| Company isolation | Row-level security | Integration test that tries to read across companies and must fail |
| Log integrity | Hash chain and checkpoints | Verifier in CI; tamper test that must be detected |
| Scoring stability | Criterion levels, medians, code-computed totals | Eval set as a release gate |
| Injection resistance | Layered defence | Injection pairs in the eval set |
| Language quality | Catalog lint, pseudo-locale, screenshots | CI checks in EN, RU, KK and one right-to-left locale |
| Portability | Containers, S3 API, plain PostgreSQL | Staging runs on a second provider or bare VM before go-live |
| Speed for the executive | Server rendering, read models | End-to-end test: three taps from queue to decision on a phone viewport |

## 11. What is deliberately not built

Microservices, Kubernetes for the pilot, a separate search engine, a separate vector database, a
message broker, native mobile apps, model fine-tuning. Each can be added when a measured need appears.
