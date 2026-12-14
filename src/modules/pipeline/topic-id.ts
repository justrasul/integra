// The public topic ID T-YYYY-NNNNNN (docs/plans/stage-1.md §B.3; docs/DATA_MODEL.md §1). The database
// assigns it at registration (tema.topics_register: tema.topic_year, tema.next_topic_number,
// tema.format_topic_id, migration 20261214170000_topics.sql); these functions give the same string and
// the same year, for display, parsing and tests (tests/topic-id.test.ts compares them with SQL).

/** Six digits zero-padded; a seventh digit and more without a format change. */
export const TOPIC_ID_RE = /^T-(\d{4})-(\d{6,})$/;

/** The largest number the counter holds (a PostgreSQL integer). */
export const MAX_TOPIC_NUMBER = 2_147_483_647;

/** `T-<year>-<number padded to six digits>`, as tema.format_topic_id. */
export function formatTopicId(year: number, n: number): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999)
    throw new RangeError('topic ID: year out of range');
  if (!Number.isInteger(n) || n < 1 || n > MAX_TOPIC_NUMBER)
    throw new RangeError('topic ID: number out of range');
  return `T-${year}-${String(n).padStart(6, '0')}`;
}

/** The year and number of a topic ID, or null when the string is not one. */
export function parseTopicId(value: string): { year: number; n: number } | null {
  const m = TOPIC_ID_RE.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const n = Number(m[2]);
  if (year < 1000 || !Number.isSafeInteger(n) || n < 1 || n > MAX_TOPIC_NUMBER) return null;
  // A number below 1 000 000 is always written with six digits: "T-2026-0000001" is not an ID.
  if (formatTopicId(year, n) !== value) return null;
  return { year, n };
}

/**
 * The calendar year of `at` in `timeZone` (an IANA name, the settings value `timeZone`), from the tz
 * database: the year of a topic registered at that instant. Throws RangeError for an unknown zone.
 */
export function topicYear(at: Date, timeZone: string): number {
  const year = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', era: 'short' })
    .formatToParts(at)
    .find((p) => p.type === 'year')?.value;
  const n = Number(year);
  if (!Number.isInteger(n)) throw new RangeError('topic year: no year for this instant');
  return n;
}
