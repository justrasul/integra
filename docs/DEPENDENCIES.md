# Dependencies — candidates, verification and decisions

**Status:** research of 2026-12-12. The owner approved the plan as proposed on 2026-12-12
(`OWNER_DECISIONS.md`). What Stage 0 actually installed, and where it differs from the research, is in
"Stage 0: as installed" at the end of this document.

**Verification date: 2026-12-12.** Nothing below is stated from memory. Each version, date and licence was read from a live primary source on that day; where that was not possible the item is marked **UNVERIFIED** and repeated in the last section with what was tried.

## Method and source legend

| Key | Source and exact method (all checked 2026-12-12) |
|---|---|
| [npm] | `npm view <pkg> version license time dist-tags deprecated repository.url engines peerDependencies --json` (run in an empty scratch directory). "N" in tables = number of stable releases in the previous 12 months, counted from the registry `time` map |
| [OSV] | `POST https://api.osv.dev/v1/query` with `{"package":{"ecosystem":"npm"|"Maven","name":...}}`; advisories published since 2025-06-01 (about 18 months) with their fixed versions |
| [raw] | `https://raw.githubusercontent.com/<owner>/<repo>/<default-branch>/{LICENSE*,README.md,CHANGELOG.md}` |
| [goproxy] | `https://proxy.golang.org/<module>/@latest` |
| [hub] | Docker Hub tags API `https://hub.docker.com/v2/repositories/<ns>/<image>/tags` |
| [pypi] / [crates] | `https://pypi.org/pypi/<pkg>/json`, `https://crates.io/api/v1/crates/<crate>` |
| [eol] | `https://endoflife.date/api/<product>.json` — secondary source, used only where stated |
| [docs] | Vendor documentation page; URL given inline |
| [search] | Web search result pointing at a vendor page that was not fetched directly — treated as secondary |

Limits of the method: `github.com` HTML and `api.github.com` returned HTTP 403 from the verification sandbox, so GitHub "archived" banners and release pages were not observed directly; repository facts come from raw files, registries and package proxies. OSV was queried for npm packages and for Keycloak (Maven) only; advisories of other server products (object stores, Valkey, Grafana stack, etc.) were **not** queried.

Licence policy used for flags: MIT, Apache-2.0, BSD, ISC, 0BSD and the PostgreSQL licence are accepted without comment. Everything else is flagged in the table and collected in the Licence watch-list.

---

## 1. Runtime

Sources: `https://nodejs.org/dist/index.json`; `https://raw.githubusercontent.com/nodejs/Release/main/schedule.json`; [npm] `bun`, `deno`; Anthropic news page on the Bun acquisition.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| Node.js 26 "Lithium" (Active LTS) | 26.15.0 | 2026-12-07 (security release) | MIT (licence header only read — see Unverified) | LTS since 2026-10-28; maintenance from 2027-10-20; EOL 2029-04-30 | Regular security releases; latest on 2026-12-07 | **Adopt** |
| Node.js 24 "Krypton" | 24.24.0 | — | as above | Maintenance since 2026-10-20; EOL 2028-04-30 | — | Fallback |
| Node.js 22 "Jod" | 22.24.0 | — | as above | EOL 2027-04-30 | — | Reject (too short) |
| Bun | 1.4.5 | 2026-11-19 | MIT | Acquired by Anthropic 2025-12-02 (stays MIT per announcement) | not queried | Reject for production runtime |
| Deno | 2.9.9 | 2026-12-09 | MIT | Active | not queried | Reject for production runtime |

**Recommendation:** Node.js 26 LTS, pinned by exact version in `.nvmrc`, `package.json#engines` and the container tag; move to the next even LTS within 6 months of its LTS date (Node 28 expected to follow the same schedule; Node 27 releases 2027-04-22 and is not an LTS line).

**Why:** Longest support window available today (to 2029-04-30), every candidate library declares Node support (`next` needs `>=20.9.0`, `pg-boss` needs `>=22.12`), and it is the only runtime with an independent foundation and a published multi-year schedule. Bun and Deno add compatibility risk with no benefit for this workload.

---

## 2. Web application and PWA

Sources: [npm]; [OSV]; `https://nextjs.org/docs/app/guides/self-hosting`; `https://nextjs.org/docs/app/guides/progressive-web-apps`; WebKit blog posts on MediaRecorder and on Safari 18.4; [eol] for Next.js support windows.

| Candidate | Version | Released | Licence | Maintenance | Advisories (since 2025-06) | Verdict |
|---|---|---|---|---|---|---|
| Next.js (`next`) | 16.5.1 (backport line 15.5.29) | 2026-12-07 | MIT | N=64; vendor-backed; [eol]: 16 supported to 2027-10-22, 15 to 2027-01-31 | **60 advisories.** Critical RCE: GHSA-9qr9-h5gf-34mp (React flight protocol; fixed 15.5.7/16.0.7), GHSA-2xp9-vwfh-vxw4 (image optimizer AVIF; 15.5.24/16.3.3), GHSA-vcvr-r3jv-pc5j (`next/og`; 16.3.6), GHSA-673q-mjm6-r5xr (`use cache`; 16.4.1), GHSA-2464-fhr4-w9xw (image optimizer SVG; 15.5.28/16.4.1). Middleware/Proxy bypass: CVE-2026-44573/-44574/-44575 (15.5.16/16.2.5), CVE-2026-45109, CVE-2026-64642. SSRF: CVE-2026-94483, CVE-2026-64649, CVE-2026-64645. Self-hosted cache poisoning: CVE-2026-94543, CVE-2026-94484 (15.5.27/16.3.8). Latest batch 2026-11-19 fixed in 15.5.29/16.4.5 | **Adopt with conditions** |
| React (`react`, `react-dom`) | 19.3.1 | 2026-10-14 | MIT | Active | RSC packages: CVE-2025-55182 critical RCE (fixed 19.0.1/19.1.2/19.2.1); CVE-2026-126187 critical unauthenticated RCE, 2026-11-10 (fixed 19.0.9/19.1.10/19.2.9/19.3.1); several DoS/source-exposure CVEs | Adopt (>= 19.3.1) |
| React Router (framework mode) | 8.5.4 | 2026-12-09 | MIT | N=36; v7 superseded by v8 | 24 advisories incl. CVE-2026-42211 unauthenticated RCE (fixed 7.14.2), CVE-2026-139996 (fixed 7.18.5/8.5.1) | **Alternative** |
| Remix 3 (`remix`) | 3.4.0 | 2026-12-04 | MIT | New framework; legacy `@remix-run/react` 2.17.5 | not queried | Reject (too new) |
| TanStack Start | 1.170.1 | 2026-12-05 | MIT | N=312 (very high churn) | CVE-2026-45321 — malware published in `@tanstack/*` on 2026-05-11; CVE-2026-102989 critical XSS (fixed 1.168.60) | Reject |
| SvelteKit | 3.5.2 | 2026-12-08 | MIT | N=59 | 18 advisories (e.g. CVE-2026-128118, fixed 3.1.1) | Reject (different ecosystem, no gain) |
| Nuxt | 4.7.1 | 2026-11-30 | MIT | N=29 | 26 advisories (e.g. CVE-2026-71320 RCE, fixed 4.5.1) | Reject (same) |
| Serwist (`serwist`, `@serwist/next`, `@serwist/turbopack`) | 9.6.0 | 2026-11-25 | MIT | N=24; named in the official Next.js PWA guide | none found | **Adopt** (offline cache only) |
| `next-pwa` | 5.6.0 | 2022-08-23 | MIT | N=0 — abandoned | — | Reject |
| `@ducanh2912/next-pwa` | 10.2.9 | 2024-09-18 | MIT | N=0 — stale | — | Reject |
| `vite-plugin-pwa` | 2.0.0 | 2026-10-03 | MIT | Active | — | Only with the React Router alternative |

**Recommendation:** Next.js 16 (>= 16.4.5; today 16.5.1) with `output: 'standalone'`, run with Node behind our own reverse proxy; React 19.3.1+. PWA: `app/manifest.ts` + our own service worker per the official guide, Serwist only if offline caching is needed. Fallback if the conditions below prove too costly: React Router 8 framework mode on Vite.

Conditions attached to adopting Next.js (they are requirements, not advice):

1. Authorisation is enforced in the data-access layer on every request. Proxy (formerly "middleware") is never the only gate — it has been bypassed repeatedly.
2. Image Optimization is disabled or restricted to a fixed allow-list of local sources; no remote patterns, no SVG.
3. `use cache` / Cache Components are not used for any user- or tenant-specific data.
4. Critical framework advisories are patched within 48 hours, high within 7 days; the dependency bot watches `next`, `react`, `react-dom`, `react-server-dom-*`.
5. Self-hosting specifics from the official guide are implemented: `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` set and stable across instances, `deploymentId`/`generateBuildId` for version skew, custom `cacheHandler` before running more than one instance, `X-Accel-Buffering: no` for streaming, `public` and `.next/static` copied into the standalone image.
6. The WhatsApp webhook and job workers live in plain Node modules that do not import framework internals, so the framework can be replaced without touching them.

**Why:** Largest hiring pool and ecosystem, a documented self-hosting path with no dependency on a foreign platform, first-class PWA guidance, and the vendor back-ports security fixes to the previous major. The advisory record is the worst of all candidates, which is why adoption is conditional on a small attack surface and a patch SLA. React Router 8 is a credible alternative with a smaller server surface but also had an unauthenticated RCE in 2026; no candidate is clean.

**Voice notes (MediaRecorder on iOS Safari):** Per WebKit, Safari originally recorded MP4 (H.264/AAC) only; Safari 18.4 added WebM with Opus. Rule: feature-detect with `MediaRecorder.isTypeSupported()`, prefer `audio/webm;codecs=opus`, fall back to `audio/mp4`; the server accepts both and stores the declared MIME type. Web push on iOS works only for home-screen-installed apps (iOS 16.4+), so push is an enhancement, never the only notification channel.

---

## 3. UI kit and charts

Sources: [npm]; [OSV]; shadcn changelog `https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default` ([search]).

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| shadcn/ui (CLI `shadcn`) | 4.24.1 | 2026-12-04 | MIT | N=66; components are copied into our repo, not a runtime dependency | none found | **Adopt** |
| Base UI (`@base-ui/react`) | 1.9.0 | 2026-10-09 | MIT | N=10; old name `@base-ui-components/react` is deprecated ("renamed") | none found | **Adopt** (shadcn default base since 2026-07 per changelog) |
| Radix (`radix-ui`) | 1.8.4 | 2026-12-07 | MIT | N=15; changelog says "not being deprecated" | none found | Accept (still a supported base) |
| Tailwind CSS | 4.3.5 | 2026-11-06 | MIT | N=11 | none found | **Adopt** |
| Recharts | 3.11.3 | 2026-11-29 | MIT | N=13 | none found | **Adopt** |
| Apache ECharts (`echarts`) | 6.1.0 | 2026-05-19 | Apache-2.0 | N=1; Apache project | CVE-2026-45249 XSS (fixed 6.1.0) | Alternative for dense dashboards |
| visx (`@visx/visx`) | 4.0.0 | 2026-06-11 | MIT | N=1 | none found | Reject (low cadence, more code to own) |
| Tremor (`@tremor/react`) | 3.18.7 | 2025-01-13 | Apache-2.0 | N=0 — no release in 23 months | — | Reject (stale) |

**Recommendation:** shadcn/ui on Base UI + Tailwind CSS 4 + Recharts.

**Why:** Component source lives in our repository, so a registry outage, an abandoned upstream or a compromised release cannot change the running UI; all parts are MIT and actively released. Recharts is sufficient for pipeline and SLA charts; ECharts is the fallback if volumes outgrow SVG.

---

## 4. Database

Sources: `https://www.postgresql.org/support/versioning/`; [raw] pgvector `README.md`, `CHANGELOG.md`, `LICENSE`; [npm].

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| PostgreSQL 18 | 18.7 | first release 2025-09-25 | PostgreSQL | 5-year policy; EOL 2030-11-14 | not queried | **Adopt** |
| PostgreSQL 19 | 19.0 | 2026-11-19 | PostgreSQL | EOL 2031-11-19 | not queried | Later (after 19.2) |
| PostgreSQL 17 / 16 | 17.12 / 16.16 | — | PostgreSQL | EOL 2029-11-08 / 2028-11-09 | — | Acceptable if the host only offers these |
| pgvector (extension) | **1.0.0** (previous 0.8.7 of 2026-10-01) | **2026-12-08** | PostgreSQL | Active; supports Postgres 15+ | not queried | **Adopt, pin 0.8.7 first** |
| `pg` (node-postgres) | 8.23.1 | 2026-09-30 | MIT | Active | none found | **Adopt** |
| `pgvector` (npm helper) | 0.3.1 | 2026-11-04 | MIT | Active | none found | Adopt |
| `postgres` (porsager) | 4.3.0 | 2026-12-08 | **Unlicense** (flag) | Active | none found | Reject (non-standard licence, no need) |

**Recommendation:** PostgreSQL 18 + pgvector, driver `pg`. Start on pgvector 0.8.7; move to 1.0.x once it is at least 30 days old and a patch release exists.

**Why:** One database covers relational data, queues (section 6) and vector search, which keeps the in-country operational footprint to a single stateful service. pgvector 1.0.0 was four days old on the verification date, which is younger than our own minimum-age rule. Embedding size must respect the index limits in the README: `vector` up to 2,000 dimensions, `halfvec` up to 4,000 (HNSW and IVFFlat).

---

## 5. ORM, query builder and migrations

Sources: [npm]; [OSV]; [goproxy] for Atlas and dbmate; [hub] for Flyway.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| Kysely | 0.29.9 | 2026-11-12 | MIT | N=22 | 4 high in 2026: CVE-2026-32763, -33442, -33468, -44635 (all fixed by 0.28.17; mainly MySQL / JSON-path helpers) | **Adopt** |
| dbmate (migrations, plain SQL) | v2.39.0 | 2026-12-09 | MIT | Active; single Go binary | not queried | **Adopt** |
| Drizzle ORM | 0.45.4 (`rc` 1.0.0-rc.6) | 2026-10-08 | Apache-2.0 | N=3 stable in 12 months; 1.0 not GA; migration folder format changes in v1 | CVE-2026-39356 SQL injection via identifiers (fixed 0.45.2) | Alternative after 1.0 GA |
| drizzle-kit | 0.31.11 | 2026-09-21 | MIT | as above | — | with Drizzle |
| Prisma (`prisma`, `@prisma/client`) | client 7.10.1; **CLI dist-tag `latest` = 8.0.0-rc.43** | 2026-10-15 / 2026-12-11 | Apache-2.0 | N=15; v7 (2025-11) replaced the Rust engine; v8 is a second rewrite, still RC | none in OSV | Reject for now |
| node-pg-migrate | 9.0.1 | 2026-12-03 | MIT | N=2 | none found | Acceptable substitute for dbmate |
| Atlas | v1.4.0 | 2026-11-17 | Apache-2.0 (source) | Active; binary licence terms not checked | not queried | Reject (see Unverified) |
| Flyway | 13.14.0 | 2026-12-10 | Apache-2.0 | Vendor-backed; needs a JVM | not queried | Reject (JVM for no gain) |

**Recommendation:** Kysely for typed queries on top of `pg`, forward-only plain-SQL migrations run by dbmate, schema types generated from the live database in CI.

**Why:** SQL stays the source of truth, which matters for a system meant to live 5+ years: pgvector operators, partial indexes, row-level constraints and queue tables need no ORM support, and the migration files survive any change of TypeScript library. Kysely has the healthiest release cadence of the three; Drizzle has shipped three stable releases in a year while its 1.0 changes the migration layout; Prisma currently publishes a release candidate under the `latest` tag, which is a supply-chain hazard in itself (`npm install prisma` yields an RC).

---

## 6. Jobs and schedules

Sources: [npm]; [OSV]; [raw] licence files of Redis, Valkey, Inngest, Temporal, Hatchet; [goproxy]; vendor self-hosting docs (`trigger.dev`, `docs.temporal.io`, `docs.hatchet.run`).

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| pg-boss | 12.41.0 | 2026-12-04 | MIT | N=71; needs Node >= 22.12, PostgreSQL >= 13; a commercial "Pro" edition exists | none found | **Adopt** |
| Graphile Worker | 0.18.1 | 2026-12-02 | MIT | N=6; sponsor-funded | none found | **Alternative** |
| BullMQ | 6.7.13 | 2026-12-06 | MIT | N=147; needs Redis-compatible store | none found | Only with Valkey |
| Redis | 8.12.2 | — | **RSALv2 / SSPLv1 / AGPLv3** (flag) from 8.0; 7.2 and earlier BSD-3 | Vendor | not queried | Reject |
| Valkey | 9.2.2 | 2026-12-08 | BSD-3-Clause | Active | not queried | Accept if a Redis-protocol store is ever required |
| Inngest (server) | v1.55.0 | 2026-12-10 | **SSPL with delayed Apache-2.0** (flag); SDK 4.27.0 is Apache-2.0 | Vendor; self-hosting carries no support guarantee | SDK CVE-2026-42047 (fixed 3.54.0) | Reject |
| Trigger.dev | SDK 4.9.7 | — | MIT (SDK) / Apache-2.0 (platform) | Vendor; self-hosted mode lacks warm starts, auto-scaling, checkpoints; "v3 is end of life" | not queried | Reject for v1 (operational weight) |
| Temporal | server v1.32.3; `@temporalio/client` 1.28.0 | 2026-12-07 | MIT | N=33; four server services | not queried | Reject for v1 (operational weight) |
| Hatchet | v0.124.6; TS SDK 1.50.0 | 2026-12-11 | MIT | Pre-1.0 server; Postgres-based | not queried | Watch |

**Recommendation:** pg-boss on the application database: queues, retries with back-off, dead-letter queues, cron and RRULE schedules for reminders, SLA escalations and digests.

**Why:** No extra stateful service to run in-country; jobs are enqueued in the same transaction as the business change (no lost or phantom reminders); MIT and very actively released. The open-core "Pro" edition is a watch item — if scheduling features move behind it, Graphile Worker is a drop-in class of replacement because job handlers are written against our own `JobQueue` port. Durable-workflow engines are deferred until a concrete multi-day workflow justifies running one.

---

## 7. Authentication, SSO and 2FA

Sources: [npm]; [OSV] (npm and Maven `org.keycloak:keycloak-services`); [raw] READMEs and licence files; Better Auth and Auth.js blog posts.

| Candidate | Version | Released | Licence | Maintenance | Advisories (since 2025-06) | Verdict |
|---|---|---|---|---|---|---|
| Better Auth | 1.7.30 | 2026-12-07 | MIT | N=90; company joined a large platform vendor (blog 2026-07-07); plugin docs exist for 2FA, SSO, passkey, admin, organization | **22 advisories.** Critical: CVE-2026-67337 (2FA bypass via cookie cache; fixed 1.4.9), CVE-2026-53512 (1.6.11), CVE-2026-110862 / -114607 (1.7.7). High: CVE-2025-61928 (1.3.26), CVE-2026-67327 (1.6.22), CVE-2026-110864 (1.7.7) | **Adopt with conditions** |
| Keycloak | 26.8.2 | 2026-11-05 | Apache-2.0 | About quarterly minors (26.5 to 26.8 during 2026) | **65 advisories** incl. CVE-2026-18963 critical unauthenticated account takeover (fixed 26.4.15/26.6.6/26.7.2), CVE-2026-11800 high | **Alternative** |
| `openid-client` | 6.9.1 | — | MIT | N=10 | none found | Adopt with the Keycloak alternative |
| Auth.js (`next-auth`) | 4.24.15 (v5 still `beta` 5.0.0-beta.32) | 2026-07-20 | ISC | N=2; README: project is now part of Better Auth and new projects should start there | CVE-2026-73421 critical, CVE-2026-73420 critical, CVE-2026-73418, -73419 (July 2026) | Reject (maintenance-only) |
| authentik | 2026.8.7 | — | MIT core + **separate enterprise licence** for `authentik/enterprise/` (flag) | Vendor, open-core | not queried | Reject |
| Zitadel | UNVERIFIED | — | **AGPL-3.0** (flag) | Vendor | not queried | Reject |
| Ory Kratos / Hydra | v1.3.1 / v2.3.0 | 2024-10-28 / 2025-01-17 | Apache-2.0 | Slow open-source cadence | not queried | Reject |

**Recommendation:** Better Auth inside the application, storing sessions in PostgreSQL, with staff sign-in through OIDC SSO against the group's identity provider and TOTP 2FA (passkeys optional) for any local accounts.

Conditions:

1. Patch SLA as in section 2 (critical 48 h, high 7 days); the library averaged more than one advisory a month.
2. Session `cookieCache` stays disabled (the 2FA-bypass advisory was in that feature); sessions are validated against the database on every request.
3. Only the plugins in use are installed; each added plugin is a recorded decision.
4. Authentication sits behind our own `AuthService` port; route handlers never call the library directly.
5. If the group already operates a corporate IdP with enforced MFA, the application is a pure OIDC relying party and 2FA is enforced at the IdP. This is an owner decision.

**Why:** It is the only actively developed TypeScript library covering sessions, 2FA and SSO, and the former default (Auth.js) now directs new projects to it. It avoids operating a JVM identity server for a single application. The cost is a poor advisory record and a recent change of ownership; if either worsens, the fallback is Keycloak (Apache-2.0, self-hosted, standards-based) with `openid-client` — heavier to operate and with its own long advisory list, but independent of the JavaScript ecosystem.

---

## 8. Authorisation

Sources: [npm]; [OSV]; [goproxy] for Cerbos and OpenFGA.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| CASL (`@casl/ability`) | 7.1.4 | 2026-12-01 | MIT | N=17 | CVE-2026-1774 critical prototype pollution (fixed 6.7.5) | **Adopt** |
| Cerbos (PDP) | v0.58.0; `@cerbos/grpc` 0.29.4 | 2026-11-23 | Apache-2.0 | Active; separate service | not queried | **Alternative** |
| Cedar (`@cedar-policy/cedar-wasm`) | 4.15.0 | 2026-11-16 | Apache-2.0 | N=12 | GHSA-c33x-vcv4-vg3g (low) | Alternative |
| Casbin (`casbin`) | 5.51.1 | 2026-06-25 | Apache-2.0 | N=10; now an Apache incubating project | none found | Alternative |
| OpenFGA | v1.23.1; `@openfga/sdk` 0.9.8 | 2026-12-10 | Apache-2.0 | Active; relationship-based service | not queried | Reject (more than needed) |

**Recommendation:** Policies as code with CASL, evaluated in-process, combined with mandatory SQL-side scoping (every query filtered by the caller's company/role scope) and an append-only decision log for sensitive actions.

**Why:** The permission model is role plus attribute (company, stage, ownership), which an in-process library handles without another network service to secure and keep available. Enforcing the same scope in SQL means a missed check in application code cannot leak rows. If policies must later be edited or audited outside the codebase, Cerbos is the upgrade path; the `can(user, action, resource)` port stays the same.

---

## 9. Object storage (S3-compatible)

Sources: [raw] READMEs and licence files; [hub]; [goproxy]; [crates]; Garage S3-compatibility page at `garagehq.deuxfleurs.fr`; [npm]; AWS SDK documentation on default checksums.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| SeaweedFS | 4.57 | commits on 2026-12-11 | Apache-2.0 | Very active; an Enterprise edition exists | not queried | **Adopt** |
| Garage | v2.6.0 | 2026-11-24 | **AGPL-3.0** (flag) | Active; docs: no object versioning yet | not queried | **Alternative** |
| RustFS | 1.0.7 | 2026-11-26 | Apache-2.0 | 1.0 reached only in 2026 ([search]) | not queried | Watch |
| Ceph (RGW) | 21.2.0 | 2026-10-26 ([eol]) | multi-licence — UNVERIFIED | Foundation-backed; heavy | not queried | Only if the group already runs Ceph |
| MinIO (community) | — | last commit 2026-02-12 | **AGPL-3.0** (flag) | README: "THIS REPOSITORY IS NO LONGER MAINTAINED"; successor is a commercial product | not queried | **Reject** |
| `@aws-sdk/client-s3` | 3.1189.0 | 2026-12-10 | Apache-2.0 | N=230 | none found | **Adopt** (client) |

**Recommendation:** SeaweedFS with its S3 gateway, versioning and Object Lock enabled for deal documents; client `@aws-sdk/client-s3` behind our own `ObjectStore` port.

Client settings required for non-AWS servers: `forcePathStyle: true`, `requestChecksumCalculation: "WHEN_REQUIRED"`, `responseChecksumValidation: "WHEN_REQUIRED"` (the SDK enables CRC32 checksums by default since 3.729.0, which several S3-compatible servers reject).

**Why:** It is the only maintained, permissively licensed S3-compatible server whose README documents versioning, Object Lock and lifecycle rules. Garage is simpler to operate but is AGPL and has no versioning, so it cannot provide immutable document history on its own. MinIO, the former default choice, is unmaintained in its open-source form and must not be introduced.

---

## 10. LLM access

Sources: [npm]; [OSV]; [pypi] `vllm`.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| `@anthropic-ai/sdk` | 1.20.0 | 2026-12-10 | Apache-2.0 (per registry metadata) | N=103; vendor SDK | CVE-2026-34451 (fixed 0.81.0), CVE-2026-41686 (fixed 0.91.1) — both in the local memory-tool helper, moderate | **Adopt** |
| Vercel AI SDK (`ai`) | 7.1.4; `@ai-sdk/anthropic` 4.0.119 | 2026-12-09 | Apache-2.0 | N=702 — extreme release churn | CVE-2025-48985 (low) | Alternative |
| `openai` (client for OpenAI-compatible servers) | 7.73.0 | — | Apache-2.0 | Vendor SDK | none found | Adopt only for the self-hosted adapter |
| vLLM (self-hosted inference server) | 0.35.0 | 2026-12-08 | Apache-2.0 | Active | not queried | Candidate for in-country models |

**Recommendation:** One internal `LlmClient` port with two adapters: the official `@anthropic-ai/sdk` for Claude models, and a separate OpenAI-compatible adapter for models hosted in-country (for example on vLLM). Claude is never called through an OpenAI-compatible shim. Model identifiers and limits live in configuration and are read from the provider's current documentation, never typed from memory.

**Why:** The hosted API is a foreign service, so by the project's own rule no core function may depend on it: intake, routing, reminders and search must work with the LLM switched off, with LLM output treated as a suggestion that a person confirms. The port makes the provider a deployment choice and gives a single place for redaction, logging, cost limits and prompt-injection defences. The Vercel AI SDK would add a fast-moving abstraction (roughly two releases a day) for which we have no need.

---

## 11. WhatsApp Cloud API

Sources: [npm] `whatsapp`; its README; Meta developer documentation for webhooks.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| Official Node SDK (`whatsapp`) | 0.0.5-Alpha | 2023-04-11 | **Custom Meta platform licence** ("SEE LICENSE IN LICENSE FILE") (flag) | README: "THIS PROJECT IS ARCHIVED" | — | **Reject** |
| Direct HTTPS to the Graph API (built-in `fetch`) | n/a | n/a | n/a | Platform API; On-Premises API client expired 2025-10-23 | n/a | **Adopt** |

**Recommendation:** A thin in-house client: built-in `fetch`, Zod schemas for every inbound and outbound payload, webhook verification (GET `hub.challenge` handshake; POST `X-Hub-Signature-256` = HMAC-SHA256 of the **raw** request body with the app secret, compared in constant time), idempotent processing keyed by message id, and the Graph API version pinned in configuration.

**Why:** The only official SDK is archived and under a non-standard licence; the surface we need is a handful of endpoints. WhatsApp is also a foreign service: inbound messages are persisted before any processing, outbound sends go through the job queue with retries, and the web/PWA intake path must work without it. The current Graph API version number is UNVERIFIED and must be read from Meta's changelog at implementation time.

---

## 12. Validation

Sources: [npm]; [OSV]; `https://zod.dev/json-schema`.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| Zod | 4.6.7 | 2026-10-12 | MIT | N=26 | GHSA-mrhx-c7xc-m3w5 (fixed 4.6.6) | **Adopt** |
| Valibot | 1.6.0 | 2026-12-04 | MIT | N=7 | CVE-2025-66020 (fixed 1.2.0), CVE-2026-59952 (fixed 1.4.2) | Alternative |
| ArkType | 3.0.6 | 2026-12-09 | MIT | N=18 | none found | Alternative |
| `zod-to-json-schema` | 3.25.2 | — | ISC | Superseded by Zod 4's native `z.toJSONSchema()` | — | Not needed |

**Recommendation:** Zod 4 at every trust boundary (HTTP input, webhook payloads, job payloads, LLM structured output, environment variables), using native `z.toJSONSchema()` where a JSON Schema is required.

**Why:** De facto standard, accepted directly by the auth, LLM and form libraries above, and JSON Schema generation is built in, removing one dependency.

---

## 13. Tests

Sources: [npm]; [OSV].

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| Vitest | 5.1.2 | 2026-11-25 | MIT | N=28 | CVE-2026-47429 critical (UI/API server; fixed 3.2.6/4.1.0), CVE-2026-84373 (fixed 4.1.11/5.0.0-rc.2) | **Adopt** |
| Playwright (`@playwright/test`) | 1.66.0 | 2026-12-10 | Apache-2.0 | N=17 | CVE-2025-59288 (fixed 1.55.1) | **Adopt** |
| Testcontainers (`testcontainers`, `@testcontainers/postgresql`) | 12.2.2 | 2026-11-19 | MIT | N=13 | none found | **Adopt** |
| MSW (`msw`) | 3.0.10 | 2026-12-08 | MIT | N=37 | none found | **Adopt** |

**Recommendation:** Vitest for unit and integration tests, Testcontainers for a real PostgreSQL + pgvector per test run, MSW to fake the WhatsApp and LLM HTTP APIs, Playwright for end-to-end and PWA checks including WebKit.

**Why:** Integration tests against the real database engine are what protect migrations, queue behaviour and authorisation scoping; mocking PostgreSQL would hide exactly those defects. The Vitest UI/API server is never exposed beyond localhost (source of its critical advisory).

---

## 14. Observability

Sources: [npm]; [OSV]; OpenTelemetry JavaScript status page on `opentelemetry.io`; [raw] licence files; [hub]/[goproxy] for server versions.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| OpenTelemetry JS (`@opentelemetry/api`, `sdk-node`, `auto-instrumentations-node`) | 1.10.0 / 0.302.0 / 0.84.1 | 2026-10-20 / 2026-12-02 | Apache-2.0 | Foundation project; traces stable, metrics stable, **logs in development**; `sdk-trace-base` is deprecated in favour of `@opentelemetry/sdk-trace` | CVE-2026-44902 (Prometheus exporter crash; fixed `sdk-node` 0.217.0) | **Adopt** (traces, metrics) |
| pino | 10.4.0 | 2026-10-02 | MIT | N=6 | none found | **Adopt** (logs) |
| Prometheus | 3.16.0 (LTS 3.13.7) | — | Apache-2.0 | Foundation project | not queried | **Adopt** |
| Grafana | 13.3.3 | — | **AGPL-3.0** (flag) | Vendor | not queried | Adopt as an unmodified separate service |
| Loki / Tempo | 3.7.11 / 3.1.2 | — | **AGPL-3.0** (flag) | Vendor | not queried | Later, same containment |
| GlitchTip | 7.0.1 | 2026-12-07 | MIT | Active | not queried | **Adopt** (error tracking) |
| Sentry self-hosted | 26.11.0; `@sentry/node` 11.27.0 (MIT) | — | Server: **FSL-1.1-Apache-2.0** (flag) | Vendor | SDK CVE-2025-65944 (fixed 10.27.0) | Alternative |
| SigNoz | v0.154.0 | 2026-12-09 | MIT core + **separate licence for `ee/`** (flag) | Vendor, open-core | not queried | Alternative |
| OpenObserve | v1.2.0 | — | **AGPL-3.0** (flag) | Vendor | not queried | Reject |

**Recommendation:** Structured JSON logs with pino (with redaction of personal data and secrets) carrying trace ids; OpenTelemetry for traces and metrics; Prometheus + Grafana for metrics and alerting; GlitchTip for error tracking. All of it runs inside the same in-country environment.

**Why:** Instrumentation is vendor-neutral (OTLP), so any back end can be replaced without touching application code. The OpenTelemetry logs signal is not yet stable in JavaScript, so logs stay with pino. AGPL components are used only as unmodified, separately deployed services reached over the network and are never linked into or bundled with our code.

---

## 15. Tooling

Sources: [npm]; [OSV]; `https://pnpm.io/supply-chain-security`; TypeScript release announcement ([search]).

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| pnpm | 12.29.0 | 2026-12-10 | MIT | N=144; pnpm 10 and 11 EOL 2027-04-30 | 28 advisories (e.g. CVE-2025-69262/-69263/-69264, CVE-2026-82392/-82393/-101043; fixed 10.34.5/11.11.0) | **Adopt** |
| npm CLI | 12.2.3 | — | **Artistic-2.0** (flag; tool only) | Vendor | not queried | Fallback (has `min-release-age`) |
| TypeScript | 7.0.2 (`latest`; native Go port, GA 2026-07-08); last 6.x is 6.0.3 | 2026-07-08 | Apache-2.0 | Vendor | none found | **Adopt 6.0.3 now; 7.x after a spike** |
| Biome (`@biomejs/biome`) | 2.6.10 | 2026-12-03 | MIT OR Apache-2.0 | N=51 | none found | **Adopt** |
| ESLint + typescript-eslint | 10.17.0 / 8.75.0 | — | MIT | Active; **typescript-eslint peer range is `typescript >=4.8.4 <6.1.0`** — TypeScript 7 unsupported | none found | Alternative (forces TS <= 6.0) |
| Prettier | 3.10.2 | — | MIT | Active | none found | Not needed with Biome |
| oxlint | 1.97.0 | — | MIT | Active | none found | Watch |
| Turborepo (`turbo`) | 2.11.14 | — | MIT | Vendor | CVE-2026-45773, -45772 (fixed 2.9.14) | Not needed (single deployable) |
| tsx | 4.23.15 | — | MIT | Active | none found | Adopt (scripts only) |

**Recommendation:** pnpm 12 pinned through `packageManager` (with integrity hash) and Corepack; Biome for lint and format; TypeScript pinned to 6.0.3 until a short spike confirms that `next build`, Vitest and editor tooling work on 7.0.x.

**Why:** pnpm ships the strongest default supply-chain controls of any package manager (release-age delay, build-script allow-list, blocked exotic sub-dependencies). Biome is one dependency instead of a plugin tree and does not constrain the TypeScript version. TypeScript 7 is a rewrite whose programmatic API is still settling; whether the framework's build-time type-check supports it is UNVERIFIED, so the conservative pin comes first.

---

## 16. CI and containers

Sources: [hub] `library/node`; distroless image list; GitHub Actions security-hardening documentation; [goproxy] `osv-scanner`; [npm] `renovate`; CISA alert of 2025-09-23; Microsoft security blog of 2025-12-09; advisory GHSA-g7cv-rxg3-hmpx.

| Candidate | Version | Released | Licence | Maintenance | Advisories | Verdict |
|---|---|---|---|---|---|---|
| Build image `node:26-slim` (Debian) | tags `26.15.0-slim`, `26-trixie-slim`, `26-bookworm-slim` exist | — | per image contents | Official image | — | **Adopt** (digest-pinned) |
| Runtime image `gcr.io/distroless/nodejs26-debian13` | tags `latest`, `nonroot`, `debug` | — | Apache-2.0 (project) | Vendor | — | **Adopt** (`nonroot`, digest-pinned) |
| `node:26-alpine` | tag exists | — | — | musl libc differences | — | Reject |
| OSV-Scanner | v2.7.1 | 2026-11-09 | Apache-2.0 | Vendor | — | **Adopt** |
| Renovate (self-hosted CLI) | 45.30.2 | — | **AGPL-3.0-only** (flag; tool only) | Very active | 8 advisories | Adopt as a separate tool, or use the forge's built-in updater |
| GitHub Actions workflows | n/a | n/a | n/a | — | — | Adopt with the rules below |

**Recommendation:** Multi-stage build (`node:26-slim` builder, distroless `nonroot` runtime, both pinned by digest), CI as thin wrappers around `pnpm` scripts so the pipeline can move to an in-country runner without rewriting, and the supply-chain policy below enforced in CI.

**Why:** The 2025–2026 npm worm incidents exploited install scripts, freshly published versions and CI token theft; the May 2026 incident published malicious versions through a legitimate trusted publisher with valid provenance, so provenance alone is not a control. The defences that worked were time delay, script blocking and least-privilege CI.

---

## Licence watch-list

| Item | Licence | Where it would appear | How we avoid or contain it |
|---|---|---|---|
| Redis >= 8.0 | RSALv2 / SSPLv1 / AGPLv3 | Queue or cache store | Not used. PostgreSQL queues; Valkey (BSD-3-Clause) if a Redis-protocol store is ever needed |
| MinIO community | AGPL-3.0, unmaintained | Object storage | Not used. SeaweedFS (Apache-2.0) |
| Garage | AGPL-3.0 | Object storage alternative | Only as an unmodified separate service reached over S3; no code linked or modified |
| Grafana, Loki, Tempo | AGPL-3.0 | Dashboards, logs, traces | Unmodified separate services; dashboards and config are data, not derivative code; never bundled into our image |
| OpenObserve, Zitadel | AGPL-3.0 | — | Not used |
| Renovate | AGPL-3.0-only | Dependency bot | Runs as a stand-alone tool in CI; not a library dependency. Or use the forge's built-in updater |
| Inngest server | SSPL with delayed Apache-2.0 | Job engine | Not used |
| Sentry server / self-hosted | FSL-1.1-Apache-2.0 | Error tracking | Not used; GlitchTip (MIT). If chosen later: internal use only is permitted by FSL, but record the decision |
| authentik, SigNoz, pg-boss, SeaweedFS | Permissive core plus commercial edition (open-core) | Identity, observability, queue, storage | Use only the permissively licensed tree; never import `enterprise/` or `ee/` paths; re-check the licence on every major upgrade; keep our own ports so a replacement is possible |
| `whatsapp` SDK | Custom platform licence, archived | WhatsApp client | Not used; direct HTTPS |
| `postgres` driver | Unlicense | DB driver | Not used; `pg` (MIT) |
| npm CLI | Artistic-2.0 | Build tool only | Not distributed with the product; pnpm is the default |
| Ceph | Multi-licence (UNVERIFIED) | Storage | Not used unless the group already operates it |
| Prisma, Better Auth, Bun, Tremor | Permissive, but ownership or direction changed (rewrites; acquisitions) | — | Not a licence problem today; listed so that a licence or policy change is noticed. CI fails on any dependency whose licence is outside the allow-list |

Enforcement: `pnpm licences:check` runs in CI against the allow-list in `licences.allow.json` (MIT, Apache-2.0, BSD-2/3-Clause, ISC, PostgreSQL, 0BSD). Anything else, including BlueOak-1.0.0, Python-2.0, CC0-1.0 and Unlicense, needs a per-package exception with a reason in the same file, reviewed when the package changes (2026-12-12: CC0-1.0 and Unlicense were removed from the global list; no installed package used them).

## Supply-chain policy

Package installation

1. One package manager (pnpm 12), pinned in `packageManager`; the lockfile is committed and reviewed like code. CI and the Dockerfile download two tarballs, the pnpm package and the native binary that runs every pnpm command (`@pnpm/exe.linux-x64`, and `linux-arm64` in the Dockerfile), and check each against a pinned SHA-512 (the lockfile's integrity for that version, in hex) before installing them, the same way Node.js is checked against its SHA-256. npm installs exactly these two, offline and without lifecycle scripts; pnpm's own `install.js`, inside the pinned tarball, then links the verified binary in place of the shebang-less placeholder bin (security check SC-F01, fixed 2026-12-13). A pnpm upgrade changes `packageManager`, `PNPM_VERSION`, `PNPM_SHA512` and `PNPM_EXE_LINUX_X64_SHA512` in `.github/workflows/ci.yml` and the matching `ARG`s in the Dockerfile together; `tests/supply-chain.test.ts` checks they agree with the lockfile.
2. CI and image builds install with `pnpm install --frozen-lockfile` only. No `latest`, no ranges without a lockfile, no installs from git URLs or tarball URLs (`blockExoticSubdeps` stays on).
3. `minimumReleaseAge: 10080` (7 days; the pnpm default is 1 day). A younger version is allowed only to fix a published advisory, by a recorded exception. The same rule applies to container base images and to database extensions.
4. Dependency build scripts are denied by default (`strictDepBuilds`); the `allowBuilds` list names each package allowed to run scripts, with a reason. As installed in Stage 0, no package may run its scripts: `sharp`, `esbuild`, `@swc/core` and `@parcel/watcher` are listed as `false` with a reason, and the browser test runner downloads its browser in a separate step (below).
5. `trustPolicy: no-downgrade` — an update that loses provenance or trusted-publisher status compared with the previous version is blocked.
6. Every new direct dependency needs: purpose, licence, maintainer/backing, 12-month release count, open advisories, and transitive dependency count, recorded in the pull request. Prefer the platform (`fetch`, `crypto`, `Intl`) over a package.
7. Dist-tags are not trusted: a version is chosen explicitly and checked not to be a pre-release (one candidate publishes a release candidate under `latest`).

Continuous checks

8. OSV-Scanner and `pnpm audit` run on every pull request and nightly against the lockfile and the built image; a critical or high finding in a production dependency blocks merge.
9. Patch SLA: critical 48 hours, high 7 days, others in the monthly update round. Updates are grouped and arrive through a bot with the release-age delay applied.
10. A software bill of materials is generated for every release image and stored with it.

CI hardening

11. Third-party CI actions are pinned to a full commit SHA; the bot updates the pins.
12. Workflows declare minimal `permissions`; the default token is read-only. No workflow runs untrusted fork code with secrets (`pull_request_target` is banned for build or test jobs), and caches are never shared between untrusted and release jobs.
13. No long-lived registry or cloud tokens in CI; short-lived OIDC credentials scoped to the one job that needs them. Nothing in this project publishes to a public registry.
14. Release images are built from a clean checkout, pinned by digest, run as non-root with a read-only root filesystem, and signed; production pulls by digest only.

Developer machines

15. The same pnpm settings apply locally (committed `pnpm-workspace.yaml`); global installs of project tooling are not used.
16. Secrets never live in the repository or in agent-readable files; a secret scanner runs pre-commit and in CI.
17. Tool telemetry stays off. `NEXT_TELEMETRY_DISABLED=1` is set by the `dev`, `build` and `start` scripts, in `.env.example`, in CI and in the Dockerfile (`tests/supply-chain.test.ts` checks the scripts and `.env.example`); authentication telemetry is refused at start-up (`BETTER_AUTH_TELEMETRY`). A machine that ran Next.js without it before can also run `pnpm exec next telemetry disable` once.

Agent tooling

18. Claude Code plugins, skills and MCP servers are dependencies: installed at project scope from a pinned marketplace reference, reviewed before enabling (they can run hooks and commands), and listed in `docs/research/08-claude-code-skills-format.md`.

The exact YAML spelling of the pnpm settings above must be copied from `https://pnpm.io/settings` when the workspace file is created; only the setting names and defaults were verified here.

## Unverified items

| Item | What was tried | Effect on decisions |
|---|---|---|
| GitHub "archived" status of any repository (MinIO, WhatsApp SDK) | `github.com` and `api.github.com` returned 403; relied on README text via raw files and on secondary reports for dates | None — README statements are sufficient to reject both |
| MinIO timeline details (removal of console features, end of binaries, archive dates) | Secondary sources only | None |
| Zitadel current version | Go proxy returned a stale tag; endoflife.date has no entry | None (rejected on licence) |
| Ceph licence text and version | `COPYING` not read in full; version from endoflife.date only | None unless Ceph is proposed |
| RustFS 1.0 GA date | Secondary source | Watch item only |
| WhatsApp Graph API current version | Only saw a version in documentation examples | Read Meta's changelog at implementation |
| Next.js support windows (16 to 2027-10-22, 15 to 2027-01-31) | endoflife.date (secondary); vendor support-policy page not fetched | Re-check before the first production release |
| `next build` type-check with TypeScript 7 | Not tested | Reason for the TypeScript 6.0.3 pin |
| TypeScript 7.1 programmatic-API timing | Secondary source | None |
| shadcn/ui: Base UI as default base; charts built on Recharts | Official changelog seen through search result only; chart claim not re-read | Low — both bases are supported |
| Tremor acquisition details | Only the vendor page title was confirmed | None (rejected as stale) |
| Node.js licence | Only the licence file header was read | None |
| Prisma 8 GA date | Not published in the sources read | None (rejected for now) |
| Better Auth: internal query layer, full adapter list, behaviour with a plain `pg` pool | Only `peerDependencies` were read (`pg ^8`, `drizzle-orm`, `prisma`) | **Resolved in Stage 0:** works with a plain `pg` pool; see "Better Auth spike outcome" below |
| Keycloak foundation status; release date source | Version from the npm admin client and search; governance not checked | None |
| authentik version source and advisories | Version from a registry tag; OSV not queried | None (rejected) |
| Trigger.dev and Inngest self-hosting component lists | Vendor docs read partially | None (rejected for v1) |
| Atlas binary licence terms (source is Apache-2.0) | Not checked | Reason it is rejected rather than listed as alternative |
| Sentry self-hosted footprint; SigNoz storage requirements; GlitchTip compatibility with Sentry SDKs | Not re-read | Confirm GlitchTip SDK compatibility in a spike before wiring error reporting |
| vLLM OpenAI-compatible server behaviour | PyPI metadata only; docs not re-read | Confirm when an in-country model is selected |
| Advisories for non-npm server products (SeaweedFS, Garage, Valkey, PostgreSQL, pgvector, Grafana stack, Prometheus, GlitchTip, Cerbos, Temporal, Hatchet) | OSV not queried for these ecosystems | Query each vendor's security page before first deployment |
| `kysely-codegen` or equivalent type generator | Not checked | Choose and verify at implementation |
| Exact pnpm YAML syntax for `allowBuilds` and for release-age exceptions | Setting names and defaults read from `pnpm.io/supply-chain-security`; settings reference not captured | Copy from `pnpm.io/settings` when creating the workspace file |
| Distroless image licence and exact digest | Image names and tags confirmed; licence from project README not re-read | Digest pinned in Stage 0 (below); licence still not re-read |

## Stage 0: as installed (2026-12-12)

Read from `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `licences.allow.json`, the `Dockerfile`,
`compose.yaml` and `.github/workflows/ci.yml` on 2026-12-12. Versions are exact (`saveExact`).

### Direct dependencies

| Package | Installed | Researched above | Licence |
|---|---|---|---|
| `next` | 16.5.0 | 16.5.1 (2026-12-07) | MIT |
| `react`, `react-dom` | 19.3.1 | 19.3.1 | MIT |
| `better-auth`, `@better-auth/passkey` | 1.7.29 | 1.7.30 (2026-12-07) | MIT |
| `kysely` | 0.29.9 | 0.29.9 | MIT |
| `pg` | 8.23.1 | 8.23.1 | MIT |
| `pg-boss` | 12.41.0 | 12.41.0 | MIT |
| `zod` | 4.6.7 | 4.6.7 | MIT |
| `pino` | 10.4.0 | 10.4.0 | MIT |
| `next-intl` | 4.16.3 | 4.17.2 (2026-12-10, research 06) | MIT |
| `intl-messageformat` | 12.2.1 | — | BSD-3-Clause |
| `@formatjs/icu-messageformat-parser` | 3.5.23 | — | MIT |
| `@fontsource/geologica`, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono` | 5.3.0 | — | OFL-1.1 (exception) |
| dev: `typescript` | 6.0.3 | 6.0.3 | Apache-2.0 |
| dev: `@biomejs/biome` | 2.6.10 | 2.6.10 | MIT OR Apache-2.0 |
| dev: `vitest` | 5.1.2 | 5.1.2 | MIT |
| dev: `@playwright/test` | 1.65.2 | 1.66.0 (2026-12-10) | Apache-2.0 |
| dev: `dbmate` | 2.38.2 | v2.39.0 (2026-12-09) | MIT |
| dev: `tailwindcss`, `@tailwindcss/postcss` | 4.3.5 | 4.3.5 | MIT |
| dev: `postcss` | 8.5.34 | — | MIT |
| dev: `tsx` | 4.23.15 | 4.23.15 | MIT |
| dev: `@types/node`, `@types/pg`, `@types/react`, `@types/react-dom` | 26.6.11, 8.23.1, 19.3.3, 19.3.0 | — | MIT |
| dev: `three` | 0.187.0 | — | MIT |

`three` (released 2026-10-30, no dependencies) is used only by the architecture page in
`design/architecture/`, design tooling that copies it into its static build; it was added on 2026-12-12,
after which `pnpm licences:check` passed for 195 packages.

Where the installed version is older than the researched one, the researched release was younger than
seven days on 2026-12-12, so `minimumReleaseAge` kept the previous release. Packages marked "—" were not
in the research tables; their licences were read from the installed `package.json` and pass the licence
check. `pnpm licences:check` passes for the 194 packages installed on linux-x64; `pnpm deps:audit`
reported no known vulnerabilities on 2026-12-12. `better-auth` 1.7.29 itself depends on all of its
database adapters (Kysely, Drizzle, Prisma, MongoDB, memory) and on its telemetry package; only the
Kysely path is used, and telemetry is refused at start-up.

Supply-chain settings in `pnpm-workspace.yaml`: `minimumReleaseAge: 10080`, `strictDepBuilds: true` with
the four `allowBuilds: false` entries above, `trustPolicy: no-downgrade`, `blockExoticSubdeps: true`,
`saveExact: true`.

Outside pnpm's release-age check: Node.js 26.15.0 (security release of 2026-12-07) and pnpm 12.29.0
(2026-12-10) were adopted when younger than seven days. Both are pinned by checksum (Node.js SHA-256,
pnpm SHA-512) in CI and in the Dockerfile. Supply-chain rule 3 asks for a recorded exception for such
cases; none is recorded yet.

### Container images (pinned by digest, looked up 2026-12-12)

| Use | Image |
|---|---|
| Build and tools stages (`Dockerfile` `BUILD_IMAGE`) | `node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818` |
| Application runtime (`Dockerfile` `RUNTIME_IMAGE`) | `gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9` |
| Database (`compose.yaml` and the CI service) | `postgres:18.7-trixie@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328` |

The images have not been built or pulled from the build environment (no container runtime there), and no
test compares the digests with the registries; the CI database service uses the same digest as `compose.yaml`.

### Better Auth spike outcome

Recorded from the access module (`src/modules/access/auth.ts`) and its tests (`tests/access-*.test.ts`),
2026-12-12. This closes the "plain `pg` pool" item in Unverified items.

- **Plain `pg` pool works.** `database` is a `pg` pool for the `tema_auth` role with `search_path=tema`;
  no ORM. The library's models are mapped onto our snake_case tables (`users`, `auth_sessions`,
  `auth_accounts`, `auth_verifications`, `auth_two_factors`, `auth_passkeys`), and ids are UUIDv7 from our
  generator.
- **Sessions** live in PostgreSQL; the cookie cache is off so a revoked session ends at once.
- **Plugins used:** two-factor (TOTP and backup codes) and passkey (user verification required).
- **HTTP surface:** only an allowlist of endpoints answers (`HTTP_ENDPOINTS`); everything else is 404.
  Sign-up is not reachable over HTTP; accounts are created only by the server during access-code redemption.
- **Rate limits** use our own PostgreSQL store (`tema.auth_rate_limits`, HMAC keys, no addresses stored).
- **Hooks are not transactional.** The library gives hooks no connection and creates a session in a single
  autocommit statement. So account-security changes are logged by database triggers in the library's own
  transaction; `auth.signed_in` is written right after the session exists, and the session is deleted if
  that write fails; failed sign-ins and sign-out annotations are best effort (ADR 0007, Amendments).
- **Limit found:** 1.7.29 stores no last-used time step, so a TOTP code can be reused within its window.
  Mitigated by the two-factor cookie, rate limits and lock-out; an upstream fix or a wrapper is open.
- **Telemetry** is refused at start-up if `BETTER_AUTH_TELEMETRY` switches it on.

### Licence exceptions (`licences.allow.json`)

| Package | Licence | Reason recorded |
|---|---|---|
| `@fontsource/geologica`, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono` | OFL-1.1 | Font files self-hosted and served unmodified |
| `caniuse-lite` | CC-BY-4.0 | Browser-support data at build time only |
| `graceful-fs` | BlueOak-1.0.0 | Permissive; development tooling |
| `lightningcss`, `lightningcss-linux-x64-gnu` | MPL-2.0 | Build-time CSS tool used unmodified; file-level copyleft |
| `@img/sharp-libvips-linux-x64` | LGPL-3.0-or-later | Optional dependency of `next`, not used (image optimisation off, builds blocked); candidate for removal |

### Playwright browser download

The end-to-end tests need Chromium. CI runs `pnpm exec playwright install --with-deps chromium`, and a
developer runs `pnpm exec playwright install chromium` once. This downloads the browser build from Playwright's
servers and, in CI, its operating-system (apt) dependencies. These downloads are not
pinned by a checksum of ours and are not covered by `minimumReleaseAge`; they run only in the `e2e` job,
never in the image build, and the browser never ships with the product.
