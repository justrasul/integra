# ADR 0001 — Technology stack

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`DEPENDENCIES.md`](../DEPENDENCIES.md) (versions, licences, maintenance and advisories checked 2026-12-12)

## Context

Constraints that drive the choice: the system must run entirely inside Kazakhstan and later move to
the holding's own servers; it is security-sensitive and long-lived; the team is small; the owner
wants to start small and change fast. So: few moving parts, permissive licences, nothing that needs
a foreign service to function, and SQL kept visible because access rules and the audit log live in
the database.

## Decision

**Shape: a modular monolith in TypeScript** — one web process and one worker process from the same
codebase — plus one sandboxed Python worker for documents and speech. PostgreSQL is the only
stateful service besides object storage.

| Need | Choice | Why | Fallback |
|---|---|---|---|
| Runtime | Node.js, current LTS line | Long support window | — |
| Web app and PWA | Next.js, standalone build, behind our reverse proxy | Server rendering for mobile speed, mature i18n support, large talent pool | React Router in framework mode |
| Offline / install | Serwist service worker | Maintained successor to older PWA plugins | — |
| UI | shadcn/ui components, Tailwind CSS, Recharts | Components are copied into the repo, so no runtime vendor lock-in; logical properties for right-to-left | — |
| Database | PostgreSQL 18 with pgvector | One database for data, vectors, queue and audit log; version 19 is weeks old and waits | — |
| Queries and migrations | Kysely (typed SQL builder) and plain SQL migrations with dbmate | Row-level security, triggers and constraints are first-class in SQL files; no generated magic over the audit tables | Drizzle once its 1.0 is released |
| Jobs and schedules | pg-boss | Runs on PostgreSQL; no Redis to operate or license | Graphile Worker |
| Authentication | Better Auth, exact version pinned, minimal plugins | In-app, self-hosted, supports passkeys and OpenID Connect | Keycloak as a dedicated identity provider |
| Authorisation | Own typed policy module with PostgreSQL row-level security (ADR 0006) | Small, testable, no extra service | Cerbos sidecar |
| Object storage | S3 API everywhere: the cloud provider's S3 now; SeaweedFS on own servers | Portable; MinIO is excluded (community edition unmaintained, AGPL) | Ceph |
| Validation | Zod 4 | Also defines the model's output schemas | — |
| LLM access | Official Anthropic TypeScript SDK behind our `LlmProvider` port; separate adapter for OpenAI-compatible self-hosted models | Thin port keeps provider switches cheap and testable | — |
| WhatsApp | Direct HTTPS calls to the Graph API | The official SDK is archived | — |
| Documents and speech | Python worker: Docling, LibreOffice, OCR, speech engine (ADR 0003, 0005) | Best tools are Python; isolation is a security requirement | — |
| Tests | Vitest, Playwright, Testcontainers, MSW | Real PostgreSQL in tests, real browser for end-to-end | — |
| Observability | pino logs, OpenTelemetry, Prometheus, GlitchTip for errors | All self-hostable; Sentry's server licence is not open source | — |
| Tooling | pnpm, TypeScript, Biome | One fast formatter and linter | ESLint if a rule we need is missing |
| Containers | Slim Node image to build, distroless non-root image to run | Small attack surface | — |

## Risks we accept and how we contain them

- **Next.js has a heavy advisory history** (dozens in 18 months, several allowing remote code
  execution). Containment: exact version pinning, critical patches within 48 hours, the app is never
  exposed without the reverse proxy, every server action checks permissions itself, and the fallback
  framework is kept viable by keeping business logic out of framework-specific code.
- **Better Auth also has a long advisory list.** Containment: pinned version, minimal plugins, staff
  second factor enforced at the identity provider, fallback identified.
- **Open-core components** (pg-boss, SeaweedFS): we use only the open parts and keep the fallback named.
- **Two runtimes** (TypeScript and Python): the boundary is a job queue and object storage, nothing else.

## Supply-chain rules (summary; full list in `DEPENDENCIES.md`)

Lockfile committed and installs frozen in CI; new package versions wait a minimum age before they
can be installed; no install scripts by default; dependency audit in CI; licence check that fails on
AGPL, SSPL and source-available licences in our code path; update bot with human review.

## Excluded on licence or maintenance grounds

MinIO, Redis 8 and later, Inngest server, self-hosted Sentry, PyMuPDF, Surya/Marker, MinerU, the
archived WhatsApp SDK, Auth.js (maintenance only), Prisma (release candidate published as latest).
