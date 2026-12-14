import { createHash } from 'node:crypto';
import { canonicalize, type JsonValue } from '@/modules/audit';
import type { KindSpec } from './dictionary-kinds';

// What a dictionary change records in the audit log. Entries carry ids, codes, flags and numbers only:
// the localised name is never copied. It is bound into the chain as `label_sha256`, the SHA-256 of its
// canonical JSON (RFC 8785), so rewriting what a rejection reason says, even together with its stored
// revisions, no longer matches the anchored log (entry version 2 of dictionary.created and
// dictionary.updated). The audit guard refuses keys named `code` or `name` (they usually mean access
// codes and personal names), so the permanent dictionary code is recorded under `key`. A business
// line's routing keywords (slice 1.4) are localised text as well: they are bound the same way, as
// `keywords_sha256`.

/** Localised fields bound by hash instead of copied. */
const HASHED: Readonly<Record<string, string>> = { name: 'label_sha256', keywords: 'keywords_sha256' };

type JsonObject = { [key: string]: JsonValue };
type Values = Record<string, unknown>;

function auditKey(spec: KindSpec, field: string): string {
  if (field === 'code') return 'key';
  if (field === 'active') return 'active';
  const column = spec.columns[field];
  if (!column) throw new Error(`${spec.kind}.${field} is not a column`);
  return column;
}

function json(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  throw new Error('a dictionary audit value must be a string, number, boolean or null');
}

/** SHA-256 (hex) of the canonical JSON of a localised label, as recorded in `label_sha256`. */
export function labelHash(name: unknown): string {
  return createHash('sha256')
    .update(canonicalize(name as JsonValue), 'utf8')
    .digest('hex');
}

/** The audited state of a new row: every non-text field, the label's hash, active and revision. */
export function createdState(spec: KindSpec, entry: Values): JsonObject {
  const after: JsonObject = {};
  for (const field of Object.keys(spec.columns)) {
    const hashed = HASHED[field];
    if (hashed) after[hashed] = labelHash(entry[field]);
    else after[auditKey(spec, field)] = json(entry[field]);
  }
  after.active = json(entry.active);
  after.revision = json(entry.revision);
  return after;
}

/** True if the field holds a different value in `patch` than in `current`. */
export function differs(field: string, current: Values, patch: Values): boolean {
  if (HASHED[field]) {
    return canonicalize(current[field] as JsonValue) !== canonicalize(patch[field] as JsonValue);
  }
  return current[field] !== patch[field];
}

/** Before and after of a change, limited to the changed fields (and the revision). */
export function changeStates(
  spec: KindSpec,
  before: Values,
  after: Values,
  fields: readonly string[],
): { before: JsonObject; after: JsonObject } {
  const b: JsonObject = { revision: json(before.revision) };
  const a: JsonObject = { revision: json(after.revision) };
  for (const field of fields) {
    const hashed = HASHED[field];
    if (hashed) {
      b[hashed] = labelHash(before[field]);
      a[hashed] = labelHash(after[field]);
      continue;
    }
    const key = auditKey(spec, field);
    b[key] = json(before[field]);
    a[key] = json(after[field]);
  }
  return { before: b, after: a };
}
