// Calls to the authentication endpoints (/api/auth/...) from the browser. Same origin, JSON, cookies
// included; the library checks the Origin header of every POST.

export interface AuthAnswer<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  /** The library's error code, e.g. INVALID_CODE. */
  code: string | null;
}

export async function authCall<T = Record<string, unknown>>(
  path: string,
  body?: Record<string, unknown>,
): Promise<AuthAnswer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/auth${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, status: 0, data: null, code: null };
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const code =
    !response.ok && data && typeof data === 'object' && typeof (data as { code?: unknown }).code === 'string'
      ? (data as { code: string }).code
      : null;
  return { ok: response.ok, status: response.status, data: response.ok ? (data as T) : null, code };
}
