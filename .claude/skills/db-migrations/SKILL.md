---
name: db-migrations
description: Creates, reviews and applies PostgreSQL schema migrations for this repository, including row-level security policies, pgvector indexes and audit tables. Use when adding or changing tables, columns, indexes, constraints or policies, when a migration fails, or when the user mentions migration, schema change, rollback or database upgrade.
---

# Database migrations

Model: `docs/DATA_MODEL.md`. Stack and tool choice: `docs/adr/0001-stack.md` and `docs/DEPENDENCIES.md`.

## Rules

1. **Forward-only, one concern per migration.** Fix a bad migration with a new one.
2. **Expand, migrate, contract.** Add the new shape, backfill, switch code, remove the old shape in a later release.
   Never rename or drop in the same release that code still reads the old name.
3. **Every business table has `company_id` and a row-level security policy** in the same migration that creates it.
   A table without a policy fails review.
4. **Money is `BIGINT` minor units plus an ISO 4217 currency column.** No floating point, no `NUMERIC` without a stated reason.
5. **Time is `timestamptz`.** IDs are UUIDv7 unless the table is an append-only sequence.
6. **Insert-only tables** (scores, decisions, stage transitions, money events, audit log) get triggers that reject
   UPDATE and DELETE, created in the same migration.
7. **Invariants live in the database** when the data model says so (two keys from different people, shares sum to
   10 000 basis points, rejection needs a reason, score total equals the weighted sum).
8. **Indexes on large tables are created concurrently**; vector indexes use HNSW and state their dimensions.
9. **No data loss without an explicit, reviewed statement** in the migration description of what is dropped and why.
10. **Audit tables:** additive changes only; see the `audit-log` skill.

## Workflow

```
- [ ] 1. Read docs/DATA_MODEL.md and the latest migrations for the affected tables
- [ ] 2. Write the migration with its row-level security policy and constraints
- [ ] 3. Apply to a fresh local database and to a copy with seed data
- [ ] 4. Run the cross-company isolation test and the audit-chain verification
- [ ] 5. Update docs/DATA_MODEL.md in the same change
```

## Review questions

- Can the application role do anything new that it should not?
- Does the change lock a large table? For how long?
- Is the down path "restore from backup" or a forward fix, and is that stated?
