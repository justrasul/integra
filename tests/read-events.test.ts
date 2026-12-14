import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDsr, getDsr, grantConsent, listDsrRegister } from '../src/modules/access';
import type { Actor } from '../src/modules/access/types';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import {
  confirmSubmission,
  createSubmission,
  editCard,
  getOwnSubmission,
  getTopicSources,
  markReadyForConfirmation,
  submitTypedText,
} from '../src/modules/intake';
import { getOwnTopic, listRoutingQueue } from '../src/modules/pipeline';
import { sql } from '../src/platform/db';
import { InMemoryJobQueue } from '../src/platform/jobs';
import { actorFor, addCompany, addPerson, type Grant } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { addAuthor, addSettingsVersion, addStages, type Person } from './topic-fixtures';

// Read-lane conventions (docs/plans/stage-1.md §F.0.2): every loader of the table there records exactly
// one read event with its subject_type and scope, in the transaction of the read and before the content
// returns; when the event cannot be written, the loader returns nothing. Slice 1.2 adds the first two
// loaders (Office → Requests and one request); slice 1.3 the author's topic page, the segment viewer
// and the routing queue; slice 1.4's loaders are in tests/funnel-read-events.test.ts. DB; runs here.
// Fictional people and companies.

let t: TestDatabase;
let holding = '';
let coA = '';
let office: Actor;
let officeId = '';
let auditor: Actor;
let auditorId = '';
let requestId = '';

async function person(label: string, grants: Grant[]): Promise<{ id: string; actor: Actor }> {
  const id = await addPerson(t, label, grants, { secondFactor: true });
  return { id, actor: await actorFor(t, id, grants, `req-${label}`) };
}

async function eventsOf(actorId: string) {
  return t.owner
    .selectFrom('audit.read_events')
    .select(['subject_type', 'subject_id', 'scope', 'company_id', 'actor_role'])
    .where('actor_id', '=', actorId)
    .orderBy('id')
    .execute();
}

/** Makes every insert into audit.read_events fail until afterEach drops the trigger. */
async function failReadEvents(): Promise<void> {
  await sql`create function audit.tests_fail_read() returns trigger language plpgsql as $$
    begin raise exception 'read event refused by the test'; end $$`.execute(t.owner);
  await sql`create trigger zz_tests_fail_read before insert on audit.read_events
    for each row execute function audit.tests_fail_read()`.execute(t.owner);
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  coA = await addCompany(t, 'co-a', holding);
  const o = await person('office', [{ role: 'protocol_office', companyId: holding }]);
  office = o.actor;
  officeId = o.id;
  const a = await person('auditor', [{ role: 'auditor', companyId: coA }]);
  auditor = a.actor;
  auditorId = a.id;
  const author = await person('author', [{ role: 'author', companyId: coA }]);
  await grantConsent(t.app, author.actor, { personalData: true, aiProcessing: false, locale: 'en' });
  requestId = (await createDsr(t.app, author.actor, { kind: 'access' })).id;
});
afterEach(async () => {
  await sql`drop trigger if exists zz_tests_fail_read on audit.read_events`.execute(t.owner);
  await sql`drop function if exists audit.tests_fail_read()`.execute(t.owner);
});
afterAll(async () => {
  await t?.close();
});

describe('dsr.register_viewed: Office → Requests', () => {
  it('records one list event for the scope company', async () => {
    const before = (await eventsOf(officeId)).length;
    const rows = await listDsrRegister(t.app, office, { companyId: holding });
    expect(rows.map((r) => r.id)).toContain(requestId);
    const events = (await eventsOf(officeId)).slice(before);
    expect(events).toEqual([
      {
        subject_type: 'dsr_register',
        subject_id: holding,
        scope: 'list:subtree',
        company_id: holding,
        actor_role: 'protocol_office',
      },
    ]);
  });

  it('returns nothing when the read event cannot be written', async () => {
    await failReadEvents();
    await expect(listDsrRegister(t.app, office, { companyId: holding })).rejects.toThrow(
      /read event refused by the test/,
    );
  });
});

describe('dsr.viewed: one request opened', () => {
  it('records one detail event per request, by the reach of the role', async () => {
    const before = (await eventsOf(officeId)).length;
    const row = await getDsr(t.app, office, requestId);
    expect(row.id).toBe(requestId);
    expect((await eventsOf(officeId)).slice(before)).toEqual([
      {
        subject_type: 'data_subject_request',
        subject_id: requestId,
        scope: 'detail:subtree',
        company_id: coA,
        actor_role: 'protocol_office',
      },
    ]);
    const auditorBefore = (await eventsOf(auditorId)).length;
    await getDsr(t.app, auditor, requestId);
    expect((await eventsOf(auditorId)).slice(auditorBefore)).toEqual([
      {
        subject_type: 'data_subject_request',
        subject_id: requestId,
        scope: 'detail:company',
        company_id: coA,
        actor_role: 'auditor',
      },
    ]);
  });

  it('returns nothing when the read event cannot be written', async () => {
    const before = (await eventsOf(officeId)).length;
    await failReadEvents();
    let returned: unknown;
    await expect(
      getDsr(t.app, office, requestId).then((r) => {
        returned = r;
        return r;
      }),
    ).rejects.toThrow(/read event refused by the test/);
    expect(returned).toBeUndefined();
    expect((await eventsOf(officeId)).length).toBe(before);
  });
});

describe('slice 1.3: the topic page, the segment viewer and the routing queue', () => {
  // A topic proposed for company A and an unrouted one (company: the holding), made through the intake
  // module by a fictional author of company A.
  const TEXT = 'We could share one rail siding between two plants and save a loading crew.';
  let author: Person;
  let officeA: { id: string; actor: Actor };
  let routed = { topicId: '', submissionId: '' };
  let unrouted = { topicId: '', submissionId: '' };

  async function topicOf(proposedCompanyId: string | null) {
    const created = await createSubmission(t.app, author.actor, { companyId: coA, inputLocale: 'en' });
    const id = created.submissionId;
    await submitTypedText(t.app, author.actor, { submissionId: id, text: TEXT });
    await markReadyForConfirmation(t.app, author.actor, { submissionId: id });
    let revision = 1;
    if (proposedCompanyId) {
      const own = await getOwnSubmission(t.app, author.actor, id);
      revision = (
        await editCard(t.app, author.actor, {
          submissionId: id,
          expectedRevision: 1,
          fields: { ...own.card?.fields, proposed_company_id: proposedCompanyId },
        })
      ).revision;
    }
    const topic = await confirmSubmission(t.app, author.actor, {
      submissionId: id,
      expectedRevision: revision,
      jobs: new InMemoryJobQueue(),
    });
    return { topicId: topic.topicId, submissionId: id };
  }

  beforeAll(async () => {
    await addStages(t);
    const approverId = await addPerson(t, 'approver', [{ role: 'top_executive', companyId: holding }]);
    await addSettingsVersion({ t, office: { id: officeId, actor: office }, approverId }, DRAFT_SETTINGS_V2);
    author = await addAuthor(t, 'topic-author', coA);
    officeA = await person('office-a', [{ role: 'protocol_office', companyId: coA }]);
    routed = await topicOf(coA);
    unrouted = await topicOf(null);
  });

  describe('topic.viewed: the author’s own topic page', () => {
    it('records one own-card event on the submission company', async () => {
      const before = (await eventsOf(author.id)).length;
      const page = await getOwnTopic(t.app, author.actor, routed.topicId);
      expect(page.texts.title).toBe(TEXT);
      expect((await eventsOf(author.id)).slice(before)).toEqual([
        {
          subject_type: 'topic',
          subject_id: routed.topicId,
          scope: 'own_card:own',
          company_id: coA,
          actor_role: 'author',
        },
      ]);
    });

    it('returns nothing when the read event cannot be written', async () => {
      await failReadEvents();
      await expect(getOwnTopic(t.app, author.actor, routed.topicId)).rejects.toThrow(
        /read event refused by the test/,
      );
    });
  });

  describe('topic.sources_viewed: the segment viewer', () => {
    it('records one segments event per open, by the reader and the reach', async () => {
      const authorBefore = (await eventsOf(author.id)).length;
      const own = await getTopicSources(t.app, author.actor, routed.topicId);
      expect(own.segments.map((s) => [s.sourceKind, s.ordinal, s.text])).toEqual([['typed', 1, TEXT]]);
      expect((await eventsOf(author.id)).slice(authorBefore)).toEqual([
        {
          subject_type: 'submission',
          subject_id: routed.submissionId,
          scope: 'segments:own',
          company_id: coA,
          actor_role: 'author',
        },
      ]);

      const officeBefore = (await eventsOf(officeId)).length;
      await getTopicSources(t.app, office, routed.topicId);
      await getTopicSources(t.app, office, unrouted.topicId);
      expect((await eventsOf(officeId)).slice(officeBefore)).toEqual([
        {
          subject_type: 'submission',
          subject_id: routed.submissionId,
          scope: 'segments:subtree',
          company_id: coA,
          actor_role: 'protocol_office',
        },
        {
          subject_type: 'submission',
          subject_id: unrouted.submissionId,
          scope: 'segments:company',
          company_id: holding,
          actor_role: 'protocol_office',
        },
      ]);

      const officeABefore = (await eventsOf(officeA.id)).length;
      await getTopicSources(t.app, officeA.actor, routed.topicId);
      expect((await eventsOf(officeA.id)).slice(officeABefore)).toEqual([
        {
          subject_type: 'submission',
          subject_id: routed.submissionId,
          scope: 'segments:company',
          company_id: coA,
          actor_role: 'protocol_office',
        },
      ]);
      // The unrouted topic sits with the holding: outside company A's office.
      const hidden = await getTopicSources(t.app, officeA.actor, unrouted.topicId).catch(
        (e: { code?: string }) => e,
      );
      expect(hidden).toMatchObject({ code: expect.stringMatching(/^errors\.(not_found|forbidden)$/) });
      expect((await eventsOf(officeA.id)).length).toBe(officeABefore + 1);
    });

    it('returns nothing when the read event cannot be written', async () => {
      await failReadEvents();
      await expect(getTopicSources(t.app, author.actor, routed.topicId)).rejects.toThrow(
        /read event refused by the test/,
      );
      await expect(getTopicSources(t.app, office, unrouted.topicId)).rejects.toThrow(
        /read event refused by the test/,
      );
    });
  });

  describe('routing.queue_viewed: the routing queue', () => {
    it('records one list event for the scope company, never one per row', async () => {
      const before = (await eventsOf(officeId)).length;
      const queue = await listRoutingQueue(t.app, office, { companyId: holding });
      expect(queue.groups.map((g) => [g.group, g.topics.map((x) => x.topicId)])).toEqual([
        ['unassigned', [unrouted.topicId]],
        [coA, [routed.topicId]],
      ]);
      expect((await eventsOf(officeId)).slice(before)).toEqual([
        {
          subject_type: 'routing_queue',
          subject_id: holding,
          scope: 'list:subtree',
          company_id: holding,
          actor_role: 'protocol_office',
        },
      ]);

      const aBefore = (await eventsOf(officeA.id)).length;
      const queueA = await listRoutingQueue(t.app, officeA.actor, { companyId: coA });
      expect(queueA.groups.map((g) => [g.group, g.topics.map((x) => x.topicId)])).toEqual([
        [coA, [routed.topicId]],
      ]);
      expect((await eventsOf(officeA.id)).slice(aBefore)).toEqual([
        {
          subject_type: 'routing_queue',
          subject_id: coA,
          scope: 'list:subtree',
          company_id: coA,
          actor_role: 'protocol_office',
        },
      ]);
      // No protocol-office role in the holding: refused before any event.
      await expect(listRoutingQueue(t.app, officeA.actor, { companyId: holding })).rejects.toMatchObject({
        code: 'errors.forbidden',
      });
      expect((await eventsOf(officeA.id)).length).toBe(aBefore + 1);
    });

    it('returns nothing when the read event cannot be written', async () => {
      await failReadEvents();
      await expect(listRoutingQueue(t.app, office, { companyId: holding })).rejects.toThrow(
        /read event refused by the test/,
      );
    });
  });
});
