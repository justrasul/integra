import { describe, expect, it } from 'vitest';
import {
  type CalendarDocument,
  calendarDocumentSchema,
  createWorkCalendar,
} from '../src/platform/work-calendar';

// The work calendar (docs/plans/stage-1.md §D.2 "WorkCalendar"): weekends, days off, transferred working
// days and the time-zone boundary. Every date below is fictional test data, not Kazakhstan's calendar.

/** A Saturday-and-Sunday weekend; Wednesday 2031-01-15 off; Saturday 2031-01-18 a working day. */
const FICTIONAL: CalendarDocument = {
  schemaVersion: 1,
  weekendDays: [6, 7],
  daysOff: [
    { date: '2031-01-15', kind: 'public_holiday' },
    { date: '2031-01-16', kind: 'transferred_day_off' },
  ],
  workingDays: [{ date: '2031-01-18' }],
  source: { kind: 'fictional' },
};

// A fixed offset with no daylight saving: UTC+5 (POSIX sign is inverted in the Etc zone names).
const PLUS_FIVE = 'Etc/GMT-5';

const cal = (calendar: CalendarDocument = FICTIONAL, timeZone = PLUS_FIVE) =>
  createWorkCalendar({ timeZone, calendar });

describe('work calendar: which days are working days', () => {
  it('treats the weekend days as days off and the other weekdays as working days', () => {
    const c = cal();
    // 2031-01-06 is a Monday.
    expect(['06', '07', '08', '09', '10'].map((d) => c.isWorkingDay(`2031-01-${d}`))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(c.isWorkingDay('2031-01-11')).toBe(false);
    expect(c.isWorkingDay('2031-01-12')).toBe(false);
  });

  it('treats a public holiday and a transferred day off as days off', () => {
    const c = cal();
    expect(c.isWorkingDay('2031-01-15')).toBe(false);
    expect(c.isWorkingDay('2031-01-16')).toBe(false);
    expect(c.isWorkingDay('2031-01-17')).toBe(true);
  });

  it('treats a transferred working day on a weekend as a working day', () => {
    const c = cal();
    expect(c.isWorkingDay('2031-01-18')).toBe(true);
    expect(c.isWorkingDay('2031-01-19')).toBe(false);
  });

  it('takes the weekend from the document, not from a built-in rule', () => {
    const c = cal({ ...FICTIONAL, weekendDays: [5, 6], daysOff: [], workingDays: [] });
    expect(c.isWorkingDay('2031-01-10')).toBe(false); // Friday
    expect(c.isWorkingDay('2031-01-12')).toBe(true); // Sunday
  });

  it('refuses a malformed date', () => {
    expect(() => cal().isWorkingDay('2031-02-30')).toThrow(/not a date/);
  });
});

describe('work calendar: adding durations', () => {
  it('adds working days past the weekend and keeps the local time of day', () => {
    const c = cal();
    // Friday 2031-01-10 10:00 local = 05:00Z; plus 1 working day is Monday 10:00 local.
    const friday = new Date('2031-01-10T05:00:00Z');
    expect(c.add(friday, { value: 1, unit: 'working_days' }).toISOString()).toBe('2031-01-13T05:00:00.000Z');
  });

  it('skips the holiday and the transferred day off, and counts the transferred working day', () => {
    const c = cal();
    // Tuesday 2031-01-14 09:30 local: Wed and Thu are off, Fri is day 1, Saturday (transferred) day 2.
    const tuesday = new Date('2031-01-14T04:30:00Z');
    expect(c.add(tuesday, { value: 1, unit: 'working_days' }).toISOString()).toBe('2031-01-17T04:30:00.000Z');
    expect(c.add(tuesday, { value: 2, unit: 'working_days' }).toISOString()).toBe('2031-01-18T04:30:00.000Z');
    expect(c.add(tuesday, { value: 3, unit: 'working_days' }).toISOString()).toBe('2031-01-20T04:30:00.000Z');
  });

  it('counts from a day off as from that day', () => {
    const c = cal();
    // Sunday 2031-01-12 10:00 local; plus one working day is Monday 10:00.
    const sunday = new Date('2031-01-12T05:00:00Z');
    expect(c.add(sunday, { value: 1, unit: 'working_days' }).toISOString()).toBe('2031-01-13T05:00:00.000Z');
  });

  it('adds minutes as elapsed time and calendar days as local dates', () => {
    const c = cal();
    const at = new Date('2031-01-10T05:00:00Z');
    expect(c.add(at, { value: 90, unit: 'minutes' }).toISOString()).toBe('2031-01-10T06:30:00.000Z');
    expect(c.add(at, { value: 3, unit: 'calendar_days' }).toISOString()).toBe('2031-01-13T05:00:00.000Z');
    expect(c.add(at, { value: 0, unit: 'working_days' }).toISOString()).toBe(at.toISOString());
  });

  it('refuses a negative or fractional duration', () => {
    const at = new Date('2031-01-10T05:00:00Z');
    expect(() => cal().add(at, { value: -1, unit: 'working_days' })).toThrow(/whole number/);
    expect(() => cal().add(at, { value: 1.5, unit: 'minutes' })).toThrow(/whole number/);
  });

  it('refuses a calendar with no working day at all instead of looping', () => {
    const none = cal({ ...FICTIONAL, weekendDays: [1, 2, 3, 4, 5, 6], daysOff: [], workingDays: [] });
    // Six weekend days still leave Sunday; a seventh is refused by the schema.
    expect(none.isWorkingDay('2031-01-12')).toBe(true);
    expect(
      calendarDocumentSchema.safeParse({ ...FICTIONAL, weekendDays: [1, 2, 3, 4, 5, 6, 7] }).success,
    ).toBe(false);
  });
});

describe('work calendar: the time-zone boundary', () => {
  it('puts an instant on the local date of the calendar time zone, not of UTC', () => {
    const c = cal();
    // 19:30Z on Friday is 00:30 on Saturday at UTC+5: a weekend day there.
    const lateFridayUtc = new Date('2031-01-10T19:30:00Z');
    expect(c.localDate(lateFridayUtc)).toBe('2031-01-11');
    // 18:59Z is still Friday 23:59 local.
    expect(c.localDate(new Date('2031-01-10T18:59:00Z'))).toBe('2031-01-10');
  });

  it('counts working days from the local date', () => {
    const c = cal();
    // Saturday 00:30 local: plus one working day is Monday 00:30 local = Sunday 19:30Z.
    const lateFridayUtc = new Date('2031-01-10T19:30:00Z');
    expect(c.add(lateFridayUtc, { value: 1, unit: 'working_days' }).toISOString()).toBe(
      '2031-01-12T19:30:00.000Z',
    );
    // The same instant in UTC itself is still Friday: plus one working day is Monday 19:30Z.
    const utc = cal(FICTIONAL, 'UTC');
    expect(utc.add(lateFridayUtc, { value: 1, unit: 'working_days' }).toISOString()).toBe(
      '2031-01-13T19:30:00.000Z',
    );
  });

  it('keeps the local wall time across a daylight-saving change', () => {
    // Europe/Berlin moves from UTC+1 to UTC+2 on 2031-03-30 (Sunday). Friday 09:00 local + 1 working day
    // is Monday 09:00 local: 08:00Z before, 07:00Z after.
    const berlin = cal({ ...FICTIONAL, daysOff: [], workingDays: [] }, 'Europe/Berlin');
    const friday = new Date('2031-03-28T08:00:00Z');
    expect(berlin.add(friday, { value: 1, unit: 'working_days' }).toISOString()).toBe(
      '2031-03-31T07:00:00.000Z',
    );
  });

  it('counts working days between two instants by their local dates', () => {
    const c = cal();
    const friday = new Date('2031-01-10T05:00:00Z');
    const monday = new Date('2031-01-13T05:00:00Z');
    expect(c.workingDaysBetween(friday, monday)).toBe(1);
    expect(c.workingDaysBetween(monday, friday)).toBe(-1);
    expect(c.workingDaysBetween(friday, friday)).toBe(0);
    // Across the days off: Tue 14 -> Mon 20 is Fri 17, Sat 18 (transferred) and Mon 20.
    expect(c.workingDaysBetween(new Date('2031-01-14T05:00:00Z'), new Date('2031-01-20T05:00:00Z'))).toBe(3);
    // A step over the local midnight is a new date even a minute later.
    expect(c.workingDaysBetween(new Date('2031-01-13T18:59:00Z'), new Date('2031-01-13T19:00:00Z'))).toBe(1);
  });

  it('is the inverse of adding working days', () => {
    const c = cal();
    const start = new Date('2031-01-09T03:15:00Z');
    for (let n = 0; n <= 12; n++) {
      expect(c.workingDaysBetween(start, c.add(start, { value: n, unit: 'working_days' }))).toBe(n);
    }
  });
});

describe('calendar document', () => {
  it('accepts the fictional document and refuses malformed ones', () => {
    expect(calendarDocumentSchema.safeParse(FICTIONAL).success).toBe(true);
    const bad: unknown[] = [
      { ...FICTIONAL, schemaVersion: 2 },
      { ...FICTIONAL, weekendDays: [0] },
      { ...FICTIONAL, weekendDays: [6, 6] },
      { ...FICTIONAL, daysOff: [{ date: '2031-13-01', kind: 'public_holiday' }] },
      { ...FICTIONAL, daysOff: [{ date: '2031-01-15', kind: 'holiday' }] },
      { ...FICTIONAL, daysOff: [...FICTIONAL.daysOff, { date: '2031-01-15', kind: 'public_holiday' }] },
      { ...FICTIONAL, workingDays: [{ date: '2031-01-15' }] },
      { ...FICTIONAL, source: { kind: 'official' } },
      { ...FICTIONAL, extra: true },
    ];
    for (const doc of bad)
      expect(calendarDocumentSchema.safeParse(doc).success, JSON.stringify(doc)).toBe(false);
    expect(
      calendarDocumentSchema.safeParse({
        ...FICTIONAL,
        source: { kind: 'official', reference: 'https://example.test/act', checkedOn: '2031-01-01' },
      }).success,
    ).toBe(true);
  });

  it('refuses an unknown time zone', () => {
    expect(() => createWorkCalendar({ timeZone: 'Mars/Olympus', calendar: FICTIONAL })).toThrow(/time zone/);
  });
});
