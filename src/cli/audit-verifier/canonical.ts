// RFC 8785 (JCS) canonical JSON, the verifier's own copy. The verifier must not import application
// code (it may be the application that is wrong), so this is written separately from
// src/modules/audit/canonical.ts; a parity test checks that both produce the same text.

export function canonicalJson(value: unknown): string {
  return serialize(value, new Set());
}

function serialize(value: unknown, ancestors: Set<object>): string {
  if (value === null) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`JCS: ${value} is not a JSON number`);
    return JSON.stringify(value);
  }
  if (typeof value === 'string') return serializeString(value);
  if (typeof value !== 'object') throw new TypeError(`JCS: a ${typeof value} is not a JSON value`);
  if (ancestors.has(value)) throw new TypeError('JCS: circular structure');

  ancestors.add(value);
  let text: string;
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) throw new TypeError('JCS: sparse array');
      items.push(serialize(value[i], ancestors));
    }
    text = `[${items.join(',')}]`;
  } else {
    const proto: unknown = Object.getPrototypeOf(value);
    if ((proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError('JCS: only plain objects are JSON objects');
    }
    const entries = Object.entries(value as Record<string, unknown>);
    entries.sort(([a], [b]) => byCodeUnits(a, b));
    text = `{${entries.map(([k, v]) => `${serializeString(k)}:${serialize(v, ancestors)}`).join(',')}}`;
  }
  ancestors.delete(value);
  return text;
}

function serializeString(s: string): string {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new TypeError('JCS: lone surrogate');
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      throw new TypeError('JCS: lone surrogate');
    }
  }
  return JSON.stringify(s);
}

function byCodeUnits(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a.charCodeAt(i) !== b.charCodeAt(i)) return a.charCodeAt(i) - b.charCodeAt(i);
  }
  return a.length - b.length;
}
