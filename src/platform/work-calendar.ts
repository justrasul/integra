import { z } from 'zod';

// Working days for deadlines (docs/plans/stage-1.md §D.2 "WorkCalendar"; ARCHITECTURE §5 "Clock and
// WorkCalendar"). Pure: built from the settings' time zone and a calendar document, the content of a
// config_versions row of kind 'calendar' (migration 20261213130000; read by the config module).
//
// No date is built in here. Which weekdays are days off, which dates are public holidays or transferred
// days off, and which weekend dates are transferred working days all come from the calendar document,
// which is "draft — to be approved" until a second person approves it. The official Kazakhstan source for
// the holiday data is still to verify (docs/plans/stage-1.md §M); the demo seed carries fictional dates.
//
// Days are counted in the holding's time zone: an instant belongs to the local date it has there.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(value: string): boolean {
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

const isoDate = z.string().refine(isValidIsoDate, 'a calendar date YYYY-MM-DD');

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The content of a calendar version (config_versions.kind = 'calendar'). */
export const calendarDocumentSchema = z
  .strictObject({
    /** Shape of this document; a new shape is a new number. */
    schemaVersion: z.literal(1),
    /** ISO weekdays (1 = Monday … 7 = Sunday) that are days off every week. */
    weekendDays: z
      .array(z.int().min(1).max(7))
      .max(6)
      .refine((d) => new Set(d).size === d.length, 'each weekday once'),
    /** Dates that are days off although they fall on a working weekday. */
    daysOff: z.array(
      z.strictObject({ date: isoDate, kind: z.enum(['public_holiday', 'transferred_day_off']) }),
    ),
    /** Dates that are working days although they fall on a weekend day (transferred working days). */
    workingDays: z.array(z.strictObject({ date: isoDate })),
    /** Where the dates come from. `fictional` is for demos and tests only. */
    source: z.strictObject({
      kind: z.enum(['fictional', 'official']),
      /** For `official`: the URL of the act or announcement, checked on `checkedOn`. */
      reference: z.url().optional(),
      checkedOn: isoDate.optional(),
    }),
  })
  .superRefine((c, ctx) => {
    const off = new Set(c.daysOff.map((d) => d.date));
    if (off.size !== c.daysOff.length)
      ctx.addIssue({ code: 'custom', path: ['daysOff'], message: 'a date twice' });
    const on = new Set(c.workingDays.map((d) => d.date));
    if (on.size !== c.workingDays.length) {
      ctx.addIssue({ code: 'custom', path: ['workingDays'], message: 'a date twice' });
    }
    for (const date of on) {
      if (off.has(date))
        ctx.addIssue({ code: 'custom', path: ['workingDays'], message: `${date} is also a day off` });
    }
    if (c.source.kind === 'official' && (!c.source.reference || !c.source.checkedOn)) {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: 'an official source needs a reference and a date',
      });
    }
  });

export type CalendarDocument = z.infer<typeof calendarDocumentSchema>;

export type DurationUnit = 'minutes' | 'working_days' | 'calendar_days';

export interface WorkCalendar {
  readonly timeZone: string;
  /** Whether a local date (YYYY-MM-DD) is a working day. */
  isWorkingDay(localDate: string): boolean;
  /** The local date of an instant in the calendar's time zone. */
  localDate(at: Date): string;
  /**
   * `minutes` adds elapsed time. `calendar_days` and `working_days` move the local date and keep the local
   * time of day: Friday 10:00 plus one working day is the next working day at 10:00. A start on a day off
   * counts from that day, so Saturday 10:00 plus one working day is Monday 10:00 (with a Saturday and
   * Sunday weekend).
   */
  add(from: Date, d: { value: number; unit: DurationUnit }): Date;
  /**
   * Working days d with localDate(from) < d <= localDate(to): the number of working days `to` is past
   * `from`, so that workingDaysBetween(x, add(x, n working days)) is n. Negative when `to` is earlier.
   */
  workingDaysBetween(from: Date, to: Date): number;
}

/** Most working days a single step may move: a guard against a calendar with no working day. */
const MAX_SCAN_DAYS = 3660;

interface LocalParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  ms: number;
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function partsOf(fmt: Intl.DateTimeFormat, at: Date): LocalParts {
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(at)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return {
    y: p.year ?? 0,
    mo: p.month ?? 0,
    d: p.day ?? 0,
    h: p.hour ?? 0,
    mi: p.minute ?? 0,
    s: p.second ?? 0,
    ms: at.getUTCMilliseconds(),
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const dateString = (y: number, mo: number, d: number) => `${pad(y, 4)}-${pad(mo)}-${pad(d)}`;

/** The date `days` after a local date, as a local date (plain calendar arithmetic, no time zone). */
function shiftDate(localDate: string, days: number): string {
  const m = ISO_DATE.exec(localDate);
  if (!m) throw new Error(`not a date: ${localDate}`);
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return dateString(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** ISO weekday of a local date: 1 = Monday … 7 = Sunday. */
function isoWeekday(localDate: string): number {
  const m = ISO_DATE.exec(localDate);
  if (!m) throw new Error(`not a date: ${localDate}`);
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return day === 0 ? 7 : day;
}

/** The local date (YYYY-MM-DD) of an instant in a time zone, without a calendar document. */
export function localDateIn(at: Date, timeZone: string): string {
  if (!isTimeZone(timeZone)) throw new Error(`unknown time zone: ${timeZone}`);
  const p = partsOf(formatterFor(timeZone), at);
  return dateString(p.y, p.mo, p.d);
}

/** Whether a string is a valid calendar date written YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && isValidIsoDate(value);
}

export function createWorkCalendar(input: { timeZone: string; calendar: CalendarDocument }): WorkCalendar {
  if (!isTimeZone(input.timeZone)) throw new Error(`unknown time zone: ${input.timeZone}`);
  const calendar = calendarDocumentSchema.parse(input.calendar);
  const timeZone = input.timeZone;
  const fmt = formatterFor(timeZone);
  const weekend = new Set(calendar.weekendDays);
  const daysOff = new Set(calendar.daysOff.map((d) => d.date));
  const workingDays = new Set(calendar.workingDays.map((d) => d.date));

  const localParts = (at: Date) => partsOf(fmt, at);
  const localDate = (at: Date) => {
    const p = localParts(at);
    return dateString(p.y, p.mo, p.d);
  };

  /** The instant at which the local wall-clock time `p` occurs (the later one around a backward shift). */
  const instantOf = (p: LocalParts): Date => {
    const wall = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s, p.ms);
    let guess = wall;
    for (let i = 0; i < 3; i++) {
      const q = localParts(new Date(guess));
      const shown = Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi, q.s, p.ms);
      const next = guess + (wall - shown);
      if (next === guess) break;
      guess = next;
    }
    return new Date(guess);
  };

  const isWorkingDay = (date: string): boolean => {
    if (!isValidIsoDate(date)) throw new Error(`not a date: ${date}`);
    if (workingDays.has(date)) return true;
    if (daysOff.has(date)) return false;
    return !weekend.has(isoWeekday(date));
  };

  const withDate = (from: Date, date: string): Date => {
    const p = localParts(from);
    const m = ISO_DATE.exec(date);
    if (!m) throw new Error(`not a date: ${date}`);
    return instantOf({ ...p, y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) });
  };

  const add: WorkCalendar['add'] = (from, { value, unit }) => {
    if (!Number.isInteger(value) || value < 0) throw new Error('a duration is a whole number, not negative');
    if (unit === 'minutes') return new Date(from.getTime() + value * 60_000);
    const start = localDate(from);
    if (unit === 'calendar_days') return withDate(from, shiftDate(start, value));
    let date = start;
    let counted = 0;
    let scanned = 0;
    while (counted < value) {
      date = shiftDate(date, 1);
      if (isWorkingDay(date)) counted++;
      if (++scanned > MAX_SCAN_DAYS * Math.max(1, value)) throw new Error('the calendar has no working day');
    }
    return withDate(from, date);
  };

  const workingDaysBetween: WorkCalendar['workingDaysBetween'] = (from, to) => {
    let a = localDate(from);
    const b = localDate(to);
    if (a === b) return 0;
    const sign = a < b ? 1 : -1;
    const end = sign === 1 ? b : a;
    a = sign === 1 ? a : b;
    let n = 0;
    while (a < end) {
      a = shiftDate(a, 1);
      if (isWorkingDay(a)) n++;
    }
    return sign * n;
  };

  return { timeZone, isWorkingDay, localDate, add, workingDaysBetween };
}
