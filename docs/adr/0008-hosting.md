# ADR 0008 — Hosting: portable containers in Kazakhstan, cloud now, own servers later

- **Status:** Accepted — owner approved the plan on 2026-12-12
- **Date:** 2026-12-12
- **Evidence:** [`research/03-kazakhstan-law-and-hosting.md`](../research/03-kazakhstan-law-and-hosting.md) §1, §6, §9

## Context

The owner decided: cloud now, the holding's own servers later. Which cloud is in use today is not yet
known to the team. Law No. 94-V Art. 12(2) requires personal data to be stored in Kazakhstan and
binds owner, operator and third parties; the by-law requires restricted-access personal data to be
collected and processed in the country as well. No public-cloud region of a global hyperscaler was
found in Kazakhstan.

Providers whose own sites were checked on 2026-12-12:

| Provider | What its site shows | Gap |
|---|---|---|
| PS Cloud Services | Managed PostgreSQL, S3-compatible storage, Kubernetes, ISO 27001, PCI DSS, two cities | No GPU shown |
| Kazteleport | Managed Kubernetes, S3 storage, GPU cloud, Tier III-labelled sites | Managed PostgreSQL not shown |
| Yandex Cloud Kazakhstan | Fullest managed catalogue | Russian-origin group: sanctions and ownership clearance needed; weak GPU |

## Decision

1. **Everything runs in Kazakhstan**: database, object storage, backups, logs, the parsing and
   speech workers. Disaster-recovery copies stay in the country too (second city or provider).
2. **Portable by construction.** The system is a set of OCI containers plus PostgreSQL and an S3 API.
   No provider-specific managed service appears in the core path, so the later move to the holding's
   own servers is a redeploy and a data migration, not a rewrite.
3. **Deployment shape for the pilot: Docker Compose on virtual machines**, with PostgreSQL either as
   the provider's managed service or self-run with tested backups. Kubernetes manifests are added when
   scale or the holding's platform team requires them. A small team should not operate Kubernetes for
   a system with tens of users.
4. **Self-hosted model capacity** (speech-to-text, the confidential LLM path) is treated separately:
   owned GPU hardware on premises or in colocation is the only option that clearly satisfies the
   "local AI system" reading for restricted data; in-country GPU clouds are the interim option.
5. **Provider selection goes through a checklist** given to the security service: physical data-centre
   addresses, tier certificates rather than labels, ISO 27001 scope, location of the control plane and
   support staff, a data-processing agreement naming the provider as a third party under Law 94-V,
   and sanctions screening of the provider and its owners.

## Consequences

- We accept running more ourselves (queue, storage gateway, observability) in exchange for a move
  to own servers that takes days, not months.
- If today's cloud is outside Kazakhstan, real personal data must not enter the system until the
  environment is moved; demo and seed data are fictional and unaffected.

## Open

- Name and region of the cloud in use today.
- Security-service requirements (certified cryptography, network zoning, SOC integration).
- Whether any group company is an owner of a critical digital object, which would add duties.
