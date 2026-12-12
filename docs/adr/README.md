# Architecture Decision Records

All records are **accepted** (owner approved the plan on 2026-12-12). A record is changed by adding a new one that
supersedes it, never by rewriting history.

| # | Decision | One line |
|---|---|---|
| [0001](0001-stack.md) | Technology stack | TypeScript modular monolith, PostgreSQL, sandboxed Python worker |
| [0002](0002-intake-channels.md) | Intake channels | Web form first; WhatsApp prepared as Stage 2 |
| [0003](0003-speech-to-text.md) | Speech-to-text | Interface now; engine only after a bake-off on real audio |
| [0004](0004-llm-and-data-policy.md) | Models and AI data policy | Claude primary; three paths by confidentiality; open-weight models self-hosted |
| [0005](0005-media-storage-and-document-parsing.md) | Media storage and document parsing | Write-once originals in Kazakhstan; sandboxed parsing pipeline |
| [0006](0006-permissions.md) | Permissions | One typed policy module, row-level security as backstop |
| [0007](0007-audit-log.md) | Audit log | Hash-chained, externally witnessed, tamper-evident |
| [0008](0008-hosting.md) | Hosting | Portable containers in Kazakhstan; cloud now, own servers later |
| [0009](0009-i18n.md) | Languages | English default; EN, RU, KK reviewed; any other locale machine-translated and labelled |
| [0010](0010-author-onboarding-by-access-code.md) | Author onboarding | Single-use access codes with a sponsor |
| [0011](0011-tema-meter-scoring-design.md) | Tema-meter design | Model gives criterion levels; code computes totals; people are never scored by AI |
