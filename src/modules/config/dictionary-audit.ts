import { canonicalize, type JsonValue } from '@/modules/audit';
import type { KindSpec } from './dictionary-kinds';

// What a dictionary change records in the audit log. Entries carry ids, codes, flags and numbers only:
// the localised name is never copied, a change to it is recorded as `label_changed: true`. The audit
// guard refuses keys named `code` or `name` (they usually mean access codes and personal names), so the
// permanent dictionary code is recorded under `key`.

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

/** The audited state of a new row: every non-text field, plus active and revision. */
export function createdState(spec: KindSpec, entry: Values): JsonObject {
  const after: JsonObject = {};
  for (const field of Object.keys(spec.columns)) {
    if (field !== 'name') after[auditKey(spec, field)] = json(entry[field]);
  }
  after.active = json(entry.active);
  after.revision = json(entry.revision);
  return after;
}

/** True if the field holds a different value in `patch` than in `current`. */
export function differs(field: string, current: Values, patch: Values): boolean {
  if (field === 'name') {
    return canonicalize(current.name as JsonValue) !== canonicalize(patch.name as JsonValue);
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
    if (field === 'name') {
      a.label_changed = true;
      continue;
    }
    const key = auditKey(spec, field);
    b[key] = json(before[field]);
    a[key] = json(after[field]);
  }
  return { before: b, after: a };
}
