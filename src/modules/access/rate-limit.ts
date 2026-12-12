import { createHmac } from 'node:crypto';
import { type Executor, sql } from '@/platform/db';

// Fixed-window rate limits in PostgreSQL (tema.auth_rate_limits, authentication role only).
//
// Why the database and not memory: the in-memory store of the authentication library is per process,
// so limits reset on every restart and multiply with every app instance; the library's own
// "database" storage needs a model of its own and several statements per check. Here one statement
// (tema.consume_rate_limit) checks and increments atomically, and every process and restart shares
// the counters. Keys are HMAC-SHA-256 with the server secret, so no client address is stored.

export interface RateLimitRule {
  /** Window length in seconds. */
  window: number;
  /** Requests allowed per window. */
  max: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds until the window frees up when not allowed, otherwise null. */
  retryAfter: number | null;
}

/** Same shape as the authentication library's `rateLimit.customStorage`. */
export interface RateLimitStore {
  consume(key: string, rule: RateLimitRule): Promise<RateLimitDecision>;
}

/** Rows older than this are deleted; windows are at most one day long (checked in SQL). */
const PRUNE_AFTER = '2 days';
const PRUNE_EVERY_MS = 10 * 60 * 1000;

/**
 * A store backed by tema.auth_rate_limits. `authDb` must run as the authentication role; `secret`
 * keys the HMAC that turns `purpose | address | path` keys into opaque row keys.
 */
export function createDbRateLimitStore(authDb: Executor, secret: string): RateLimitStore {
  if (secret.length < 32) throw new Error('rate-limit secret must be at least 32 characters');
  let lastPrune = 0;
  return {
    async consume(key, rule) {
      const digest = createHmac('sha256', secret).update(`tema.rate-limit\u0000${key}`, 'utf8').digest('hex');
      const r = await sql<{
        allowed: boolean;
        retry_after_seconds: number | null;
      }>`select allowed, retry_after_seconds from tema.consume_rate_limit(${digest}, ${Math.ceil(rule.window)}::integer, ${Math.floor(rule.max)}::integer)`.execute(
        authDb,
      );
      const now = Date.now();
      if (now - lastPrune > PRUNE_EVERY_MS) {
        lastPrune = now;
        await sql`delete from tema.auth_rate_limits where window_started_at < now() - ${PRUNE_AFTER}::interval`.execute(
          authDb,
        );
      }
      const row = r.rows[0];
      if (!row) throw new Error('consume_rate_limit returned no row');
      return { allowed: row.allowed, retryAfter: row.retry_after_seconds };
    },
  };
}
