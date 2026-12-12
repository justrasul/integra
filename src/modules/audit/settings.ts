// Technical defaults of the audit module. These are engineering limits, not business rules: how often
// checkpoints run is the worker's schedule (ADR 0007: at least daily), and retention periods are
// still open (ADR 0007 "Open").

/** Most read events sealed into one Merkle batch. */
export const READ_BATCH_MAX_LEAVES = 10_000;

/**
 * How long a sealing transaction waits for in-flight read-event inserts before giving up (it is
 * retried at the next run). New read events wait behind the sealer at most this long.
 */
export const READ_SEAL_LOCK_TIMEOUT = '5s';

/** Largest page of the audit list screen. */
export const LIST_MAX_LIMIT = 200;
