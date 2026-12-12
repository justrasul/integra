// RFC 8785 JSON Canonicalization Scheme (JCS): the exact text that audit hashes are computed over.
// Input must already be I-JSON (RFC 7493): plain objects, arrays, strings, finite numbers, booleans
// and null. Anything else is rejected rather than dropped or coerced, because a silently different
// serialisation would make a valid entry look tampered with (or the reverse).
//
// The independent verifier keeps its own copy (src/cli/audit-verifier/canonical.ts); a parity test
// keeps the two in step. Never change the output of this function for existing input.

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export class CanonicalJsonError extends Error {
  constructor(path: string, problem: string) {
    super(`canonical JSON: ${path} ${problem}`);
    this.name = 'CanonicalJsonError';
  }
}

export function canonicalize(value: unknown): string {
  const out: string[] = [];
  write(value, '$', out, new Set());
  return out.join('');
}

function write(value: unknown, path: string, out: string[], open: Set<object>): void {
  switch (typeof value) {
    case 'boolean':
      out.push(value ? 'true' : 'false');
      return;
    case 'number':
      if (!Number.isFinite(value)) throw new CanonicalJsonError(path, `is ${value}, not allowed in JSON`);
      // ECMAScript Number::toString (RFC 8785 §3.2.2.3); JSON.stringify also turns -0 into 0.
      out.push(JSON.stringify(value));
      return;
    case 'string':
      out.push(quote(value, path));
      return;
    case 'object':
      if (value === null) {
        out.push('null');
        return;
      }
      break;
    default:
      throw new CanonicalJsonError(path, `is a ${typeof value}, not a JSON value`);
  }

  if (open.has(value)) throw new CanonicalJsonError(path, 'is a circular reference');
  open.add(value);
  if (Array.isArray(value)) {
    out.push('[');
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) throw new CanonicalJsonError(`${path}[${i}]`, 'is a hole in the array');
      if (i > 0) out.push(',');
      write(value[i], `${path}[${i}]`, out, open);
    }
    out.push(']');
  } else {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new CanonicalJsonError(path, 'is not a plain object');
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new CanonicalJsonError(path, 'has symbol keys');
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort(compareUtf16);
    out.push('{');
    keys.forEach((key, i) => {
      if (i > 0) out.push(',');
      out.push(quote(key, path));
      out.push(':');
      write(record[key], `${path}.${key}`, out, open);
    });
    out.push('}');
  }
  open.delete(value);
}

// JSON.stringify escapes exactly as RFC 8785 §3.2.2.2 requires (\b \t \n \f \r, \" \\, other
// controls as lower-case \u00hh, everything else as is) once lone surrogates are excluded.
function quote(s: string, path: string): string {
  if (!s.isWellFormed()) throw new CanonicalJsonError(path, 'contains a lone surrogate');
  return JSON.stringify(s);
}

// Property order: UTF-16 code units compared as unsigned integers (RFC 8785 §3.2.3).
export function compareUtf16(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a.charCodeAt(i) - b.charCodeAt(i);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}
