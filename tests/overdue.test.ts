import { describe, expect, it } from 'vitest';
import { classifyOverdue, type OverdueFacts, type OverdueRules } from '../src/modules/analytics';
import { type CalendarDocument, createWorkCalendar } from '../src/platform/work-calendar';

// The overdue rules of the Today screen (docs/plans/stage-1.md slice 1.5; src/modules/analytics/overdue.ts),
// unit, runs here: stage SLA, escalation response, rework and "no update", counted with the work calendar
// across a weekend, a holiday and a time-zone edge. The calendar, the time zone and every duration are
// fictional test values, not Kazakhstan's calendar and not the draft settings.

/** Saturday and Sunday off; Wednesday 2031-01-15 and Thursday 2031-01-16 off; Saturday 2031-01-18 worked. */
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

/** UTC+5 with no daylight saving (the POSIX sign of the Etc names is inverted). */
const TZ = 'Etc/GMT-5';
const calendar = createWorkCalendar({ timeZone: TZ, calendar: FICTIONAL });

/** A local time in UTC+5 as an instant. */
const local = (isoLocal: string) => new Date(`${isoLocal}+05:00`);

const RULES: OverdueRules = {
  timeZone: TZ,
  calendar,
  deadlines: {
    authorRework: { value: 1, unit: 'working_days' },
    escalationResponse: { value: 2, unit: 'working_days' },
    stuckWithoutUpdate: { value: 30, unit: 'calendar_days' },
  },
  deadlinesStatus: 'draft',
};

const SLA = { id: '00000000-0000-7000-8000-00000000051a', value: 1, unit: 'working_days' } as const;

function facts(over: Partial<OverdueFacts> = {}): OverdueFacts {
  return {
    state: 'active',
    escalation: null,
    clockStartedAt: null,
    lastActivityAt: null,
    sla: null,
    ...over,
  };
}

const reasons = (f: OverdueFacts, now: Date, rules: OverdueRules = RULES) =>
  classifyOverdue(f, rules, now).breaches.map((b) => b.reason);

describe('overdue: stage SLA in working days', () => {
  it('skips the weekend: Friday plus one working day is due on Monday at the same local time', () => {
    // 2031-01-10 is a Friday.
    const f = facts({ clockStartedAt: local('2031-01-10T10:00:00'), sla: SLA });
    expect(reasons(f, local('2031-01-12T23:59:00'))).toEqual([]);
    expect(reasons(f, local('2031-01-13T10:00:00'))).toEqual([]);
    const at = classifyOverdue(f, RULES, local('2031-01-13T10:00:01'));
    expect(at.breaches).toEqual([
      {
        reason: 'stage_sla',
        dueAt: local('2031-01-13T10:00:00'),
        rule: { source: 'sla', slaId: SLA.id, value: 1, unit: 'working_days', status: 'draft' },
      },
    ]);
    expect(at.calendarMissing).toBe(false);
  });

  it('skips a holiday and a transferred day off, and counts a transferred working Saturday', () => {
    // Tuesday 2031-01-14; Wednesday and Thursday are off: due Friday 2031-01-17.
    const f = facts({ clockStartedAt: local('2031-01-14T09:00:00'), sla: SLA });
    expect(reasons(f, local('2031-01-16T12:00:00'))).toEqual([]);
    expect(reasons(f, local('2031-01-17T09:00:01'))).toEqual(['stage_sla']);
    // Friday plus one working day is the transferred working Saturday 2031-01-18.
    const g = facts({ clockStartedAt: local('2031-01-17T15:00:00'), sla: SLA });
    expect(reasons(g, local('2031-01-18T15:00:01'))).toEqual(['stage_sla']);
    expect(reasons(g, local('2031-01-18T14:59:59'))).toEqual([]);
  });

  it('counts days in the configured time zone, not in UTC', () => {
    // 19:30 UTC on Thursday is 00:30 on Friday in UTC+5: plus one working day is Monday 00:30 local.
    const f = facts({ clockStartedAt: new Date('2031-01-09T19:30:00Z'), sla: SLA });
    const due = new Date('2031-01-12T19:30:00Z');
    // Counted in UTC the clock would have started on Thursday and been due on Friday.
    expect(reasons(f, new Date('2031-01-10T20:00:00Z'))).toEqual([]);
    expect(reasons(f, new Date(due.getTime() - 1))).toEqual([]);
    expect(classifyOverdue(f, RULES, new Date(due.getTime() + 1)).breaches[0]?.dueAt).toEqual(due);
  });

  it('applies the stage SLA to active topics only', () => {
    const now = local('2031-02-01T00:00:00');
    expect(
      reasons(facts({ state: 'returned', clockStartedAt: local('2031-01-31T09:00:00'), sla: SLA }), now),
    ).toEqual([]);
    expect(
      reasons(facts({ state: 'rejected', clockStartedAt: local('2031-01-02T09:00:00'), sla: SLA }), now),
    ).toEqual([]);
  });

  it('applies minutes and calendar days as elapsed and local time', () => {
    const minutes = facts({
      clockStartedAt: local('2031-01-11T10:00:00'),
      sla: { ...SLA, unit: 'minutes', value: 15 },
    });
    expect(reasons(minutes, local('2031-01-11T10:15:00'))).toEqual([]);
    expect(reasons(minutes, local('2031-01-11T10:15:01'))).toEqual(['stage_sla']);
    const days = facts({
      clockStartedAt: local('2031-01-10T10:00:00'),
      sla: { ...SLA, unit: 'calendar_days', value: 2 },
    });
    // Two calendar days run over the weekend.
    expect(reasons(days, local('2031-01-12T10:00:01'))).toEqual(['stage_sla']);
  });
});

describe('overdue: the overlays of deadlines.*', () => {
  it('rework: a returned topic past deadlines.authorRework from its return', () => {
    // Returned on Friday 2031-01-10 16:00; one working day: Monday 16:00.
    const f = facts({ state: 'returned', clockStartedAt: local('2031-01-10T16:00:00') });
    expect(reasons(f, local('2031-01-13T15:59:59'))).toEqual([]);
    const at = classifyOverdue(f, RULES, local('2031-01-13T16:00:01'));
    expect(at.breaches).toEqual([
      {
        reason: 'rework',
        dueAt: local('2031-01-13T16:00:00'),
        rule: { source: 'deadline', key: 'authorRework', value: 1, unit: 'working_days', status: 'draft' },
      },
    ]);
  });

  it('escalation response: the stored due time when there is one, else the raise time plus the deadline', () => {
    const stored = facts({
      escalation: { raisedAt: local('2031-01-06T09:00:00'), dueAt: local('2031-01-07T09:00:00') },
    });
    expect(classifyOverdue(stored, RULES, local('2031-01-07T09:00:01')).breaches).toEqual([
      { reason: 'escalation_response', dueAt: local('2031-01-07T09:00:00'), rule: { source: 'escalation' } },
    ]);
    // Raised on Tuesday 2031-01-14 without a due time: two working days skip Wednesday and Thursday off.
    const computed = facts({ escalation: { raisedAt: local('2031-01-14T11:00:00'), dueAt: null } });
    expect(reasons(computed, local('2031-01-17T11:00:00'))).toEqual([]);
    const at = classifyOverdue(
      computed,
      { ...RULES, deadlinesStatus: 'approved' },
      local('2031-01-18T11:00:01'),
    );
    expect(at.breaches).toEqual([
      {
        reason: 'escalation_response',
        dueAt: local('2031-01-18T11:00:00'),
        rule: {
          source: 'deadline',
          key: 'escalationResponse',
          value: 2,
          unit: 'working_days',
          status: 'approved',
        },
      },
    ]);
  });

  it('no update: an open topic with no transition and no meeting mark for deadlines.stuckWithoutUpdate', () => {
    const quiet = facts({
      state: 'returned',
      clockStartedAt: null,
      lastActivityAt: local('2031-01-01T12:00:00'),
    });
    expect(reasons(quiet, local('2031-01-31T12:00:00'))).toEqual([]);
    expect(reasons(quiet, local('2031-01-31T12:00:01'))).toEqual(['no_update']);
    // A newer meeting mark is activity: the clock starts again from it.
    expect(
      reasons({ ...quiet, lastActivityAt: local('2031-01-20T12:00:00') }, local('2031-01-31T12:00:01')),
    ).toEqual([]);
    expect(reasons({ ...quiet, state: 'rejected' }, local('2031-03-01T00:00:00'))).toEqual([]);
  });

  it('lists every rule a topic breaks, oldest due time first', () => {
    const f = facts({
      clockStartedAt: local('2031-01-06T09:00:00'),
      lastActivityAt: local('2031-01-06T09:00:00'),
      sla: SLA,
      escalation: { raisedAt: local('2031-01-06T09:00:00'), dueAt: local('2031-01-20T09:00:00') },
    });
    expect(reasons(f, local('2031-03-01T00:00:00'))).toEqual([
      'stage_sla',
      'escalation_response',
      'no_update',
    ]);
  });

  it('skips an unset deadline', () => {
    const rules = {
      ...RULES,
      deadlines: { authorRework: null, escalationResponse: null, stuckWithoutUpdate: null },
    };
    const f = facts({
      state: 'returned',
      clockStartedAt: local('2031-01-06T09:00:00'),
      lastActivityAt: local('2031-01-06T09:00:00'),
      escalation: null,
    });
    expect(reasons(f, local('2031-06-01T00:00:00'), rules)).toEqual([]);
  });
});

describe('overdue: without a stored work calendar', () => {
  const NO_CALENDAR: OverdueRules = { ...RULES, calendar: null };

  it('skips working-day rules and says so; minutes and calendar days still apply', () => {
    const f = facts({
      state: 'returned',
      clockStartedAt: local('2031-01-06T09:00:00'),
      lastActivityAt: local('2031-01-06T09:00:00'),
    });
    expect(classifyOverdue(f, NO_CALENDAR, local('2031-03-01T00:00:00'))).toMatchObject({
      breaches: [{ reason: 'no_update' }],
      calendarMissing: true,
    });
    const minutes = facts({
      clockStartedAt: local('2031-01-06T09:00:00'),
      sla: { ...SLA, unit: 'minutes', value: 15 },
    });
    expect(classifyOverdue(minutes, NO_CALENDAR, local('2031-01-06T09:30:00'))).toMatchObject({
      breaches: [{ reason: 'stage_sla' }],
      calendarMissing: false,
    });
  });
});
