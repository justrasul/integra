import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import {
  formatTopicId,
  MAX_TOPIC_NUMBER,
  parseTopicId,
  TOPIC_ID_RE,
  topicYear,
} from '../src/modules/pipeline';
import { createDb, type Db, sql, withActor } from '../src/platform/db';
import { InMemoryJobQueue } from '../src/platform/jobs';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import {
  addAuthor,
  addSettingsVersion,
  confirmInTx,
  type OpenSubmission,
  openSubmission,
  type Person,
  registeredTopic,
  type TopicWorld,
  topicWorld,
} from './topic-fixtures';

// The topic ID T-YYYY-NNNNNN (docs/plans/stage-1.md §B.3, slice 1.3 "Tests"; migration
// 20261214170000_topics.sql; unit and DB, runs here):
//   - the same string in TypeScript (formatTopicId) and SQL (tema.format_topic_id);
//   - six digits zero-padded; five refused by the CHECK; a seventh digit accepted;
//   - gapless numbers under 24 concurrent confirmations, a quarter of them rolled back after the
//     number was taken;
//   - the year is the calendar year in the settings time zone: it turns at local midnight, also after
//     a new settings version names a second time zone; one counter per year.
// All people, companies and texts are fictional; the settings values are test values.

let t: TestDatabase;
let world: TopicWorld;
let author: Person;

beforeAll(async () => {
  t = await createTestDatabase();
  world = await topicWorld(t);
  await addSettingsVersion(world, DRAFT_SETTINGS_V2);
  author = await addAuthor(t, 'author-a', world.coA);
});
afterAll(async () => {
  await t?.close();
});

async function sqlFormat(year: number, n: number): Promise<string> {
  const { rows } = await sql<{ id: string }>`select tema.format_topic_id(${year}, ${n}) as id`.execute(
    t.owner,
  );
  return rows[0]?.id as string;
}

async function sqlYear(at: Date | string): Promise<number> {
  const iso = typeof at === 'string' ? at : at.toISOString();
  const { rows } = await sql<{ y: number }>`select tema.topic_year(${iso}::timestamptz) as y`.execute(
    t.owner,
  );
  return rows[0]?.y as number;
}

/** The instant of local midnight on 1 January of `year` in `timeZone`, from the database's tz data. */
async function localNewYear(year: number, timeZone: string): Promise<Date> {
  const { rows } = await sql<{ at: Date }>`
    select (make_timestamp(${year}, 1, 1, 0, 0, 0) at time zone ${timeZone}) as at`.execute(t.owner);
  return rows[0]?.at as Date;
}

describe('formatTopicId and tema.format_topic_id', () => {
  const cases: Array<[number, number]> = [
    [2026, 1],
    [2026, 42],
    [2026, 99_999],
    [2026, 100_000],
    [2026, 999_999],
    [2026, 1_000_000],
    [2027, 1_234_567],
    [9999, MAX_TOPIC_NUMBER],
    [1000, 7],
  ];

  it.each(cases)('gives the same string for %i / %i', async (year, n) => {
    const ts = formatTopicId(year, n);
    expect(await sqlFormat(year, n)).toBe(ts);
    expect(ts).toMatch(TOPIC_ID_RE);
    expect(parseTopicId(ts)).toEqual({ year, n });
  });

  it('pads to six digits and grows past them without a format change', () => {
    expect(formatTopicId(2026, 1)).toBe('T-2026-000001');
    expect(formatTopicId(2026, 999_999)).toBe('T-2026-999999');
    expect(formatTopicId(2026, 1_000_000)).toBe('T-2026-1000000');
  });

  it('refuses what is not an ID, in both encodings', async () => {
    for (const [year, n] of [
      [999, 1],
      [10_000, 1],
      [2026, 0],
      [2026, -1],
    ] as const) {
      expect(() => formatTopicId(year, n)).toThrow(RangeError);
      await expect(sqlFormat(year, n)).rejects.toMatchObject({ code: '22023' });
    }
    expect(() => formatTopicId(2026, 1.5)).toThrow(RangeError);
    for (const bad of [
      'T-2026-00001',
      'T-2026-0000001',
      'T-26-000001',
      't-2026-000001',
      'T-2026-000000',
      '',
    ]) {
      expect(parseTopicId(bad), bad).toBeNull();
    }
  });
});

describe('the CHECK on tema.topics.public_id', () => {
  /** Inserts a topic row with `publicId` as the owner, with the registration trigger off, and rolls back. */
  async function tryPublicId(publicId: string): Promise<'accepted' | { code: string }> {
    const open = await openSubmission(t, author, { companyId: world.coA });
    const ROLLBACK = new Error('rollback');
    try {
      await t.owner.transaction().execute(async (tx) => {
        await sql`alter table tema.topics disable trigger topics_register`.execute(tx);
        await sql`
          insert into tema.topics (public_id, submission_id, author_id, author_company_id, company_id, stage_id,
                                   state, confidentiality, assessment_mode, original_language, language_source,
                                   card_version_id, revision)
          values (${publicId}, ${open.submissionId}::uuid, ${author.id}::uuid, ${world.coA}::uuid,
                  ${world.coA}::uuid, ${world.stages.new}::uuid, 'active', 1, 'pending', 'en', 'detected',
                  gen_random_uuid(), 1)`.execute(tx);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error === ROLLBACK) return 'accepted';
      return { code: (error as { code: string }).code };
    }
    return 'accepted';
  }

  it('refuses five digits and accepts six and seven', async () => {
    expect(await tryPublicId('T-2026-00001')).toEqual({ code: '23514' });
    expect(await tryPublicId('T-2026-000001')).toBe('accepted');
    expect(await tryPublicId('T-2026-1234567')).toBe('accepted');
    expect(await tryPublicId('X-2026-000001')).toEqual({ code: '23514' });
  });
});

describe('gapless numbers', () => {
  it('stay contiguous under 24 concurrent confirmations, a quarter rolled back after taking a number', async () => {
    const authors = await Promise.all(
      Array.from({ length: 6 }, (_, i) => addAuthor(t, `racer-${i}`, i % 2 === 0 ? world.coA : world.coB)),
    );
    const opens: Array<{ who: Person; open: OpenSubmission }> = [];
    for (let i = 0; i < 24; i += 1) {
      const who = authors[i % authors.length] as Person;
      const companyId = authors.indexOf(who) % 2 === 0 ? world.coA : world.coB;
      opens.push({ who, open: await openSubmission(t, who, { companyId }) });
    }
    // A pool wide enough that all 24 transactions are open at once and queue on the counter row.
    const wide: Db = createDb(t.urls.app, { max: 24 });
    const ROLLBACK = new Error('forced rollback');
    try {
      const results = await Promise.allSettled(
        opens.map(({ who, open }, i) =>
          withActor(wide, { userId: who.id }, async (tx) => {
            const topic = await confirmInTx(tx, who, open, new InMemoryJobQueue());
            // Hold the counter's row lock a little, so the others wait on it.
            await sql`select pg_sleep(0.01)`.execute(tx);
            if (i % 4 === 1) throw ROLLBACK;
            return topic.publicId;
          }),
        ),
      );
      const committed = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
      expect(failed.every((e) => e === ROLLBACK)).toBe(true);
      expect(committed).toHaveLength(18);
    } finally {
      await wide.destroy();
    }
    const { rows } = await sql<{ public_id: string }>`select public_id from tema.topics`.execute(t.owner);
    const byYear = new Map<number, number[]>();
    for (const r of rows) {
      const p = parseTopicId(r.public_id);
      expect(p, r.public_id).not.toBeNull();
      if (!p) continue;
      byYear.set(p.year, [...(byYear.get(p.year) ?? []), p.n]);
    }
    for (const [year, numbers] of byYear) {
      const sorted = [...numbers].sort((a, b) => a - b);
      expect(sorted, `year ${year}`).toEqual(sorted.map((_, i) => i + 1));
    }
    // The rolled-back confirmations left their submissions open and no topic behind.
    const open = await t.owner
      .selectFrom('tema.submissions')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('state', '=', 'draft')
      .where(
        'id',
        'in',
        opens.filter((_, i) => i % 4 === 1).map((o) => o.open.submissionId),
      )
      .executeTakeFirstOrThrow();
    expect(Number(open.n)).toBe(6);
  });

  it('keeps one counter per year', async () => {
    const next = async (year: number) =>
      (await sql<{ n: number }>`select tema.next_topic_number(${year}) as n`.execute(t.owner)).rows[0]?.n;
    expect(await next(3001)).toBe(1);
    expect(await next(3001)).toBe(2);
    expect(await next(3002)).toBe(1);
    expect(await next(3001)).toBe(3);
  });
});

describe('the year of a topic ID', () => {
  it('is the registration year in the settings time zone', async () => {
    const topic = await registeredTopic(t, author, { companyId: world.coA });
    const row = await t.owner
      .selectFrom('tema.topics')
      .select(['public_id', 'created_at'])
      .where('id', '=', topic.topicId)
      .executeTakeFirstOrThrow();
    expect(parseTopicId(row.public_id)?.year).toBe(topicYear(row.created_at, DRAFT_SETTINGS_V2.timeZone));
  });

  it('turns at local midnight in the configured time zone, and in a second one after a new version', async () => {
    for (const timeZone of [DRAFT_SETTINGS_V2.timeZone, 'America/Los_Angeles']) {
      if (timeZone !== DRAFT_SETTINGS_V2.timeZone) {
        await addSettingsVersion(world, { ...DRAFT_SETTINGS_V2, timeZone });
      }
      const midnight = await localNewYear(2027, timeZone);
      const before = new Date(midnight.getTime() - 1_000);
      expect(await sqlYear(before), `${timeZone} one second before`).toBe(2026);
      expect(await sqlYear(midnight), `${timeZone} at midnight`).toBe(2027);
      // TypeScript reads the same tz data the same way.
      expect(topicYear(before, timeZone)).toBe(2026);
      expect(topicYear(midnight, timeZone)).toBe(2027);
      // Midnight UTC is not the turn of the year in either zone.
      const utcNewYear = '2027-01-01T00:00:00Z';
      expect(await sqlYear(utcNewYear)).toBe(topicYear(new Date(utcNewYear), timeZone));
    }
    // The two zones disagree about the same instant: the setting decides.
    const between = new Date('2027-01-01T03:00:00Z');
    expect(topicYear(between, DRAFT_SETTINGS_V2.timeZone)).toBe(2027);
    expect(topicYear(between, 'America/Los_Angeles')).toBe(2026);
    expect(await sqlYear(between)).toBe(2026);
  });

  it('refuses to register without a time zone in the settings in force (TT001)', async () => {
    const { timeZone: _dropped, ...noZone } = DRAFT_SETTINGS_V2;
    await expect(
      t.owner.transaction().execute(async (tx) => {
        await sql`
          insert into tema.config_versions (kind, company_id, version, content, created_by)
          values ('settings', null, 999, ${JSON.stringify(noZone)}::jsonb, ${world.office.id}::uuid)`.execute(
          tx,
        );
        await sql`
          insert into tema.config_approvals (config_version_id, approved_by)
          select id, ${world.approverId}::uuid from tema.config_versions where version = 999 and kind = 'settings'`.execute(
          tx,
        );
        await sql`select tema.topic_year(now())`.execute(tx);
      }),
    ).rejects.toMatchObject({ code: 'TT001' });
  });
});
