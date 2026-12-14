import { Writable } from 'node:stream';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTopicLogExtract } from '../src/modules/audit';
import { resubmitCard } from '../src/modules/intake';
import {
  type AssessmentSeen,
  decideTopic,
  declareConflict,
  escalateTopic,
  getConflictParties,
  getOwnTopic,
  getStaffTopic,
  getTopicAuthorIdentity,
} from '../src/modules/pipeline';
import { confirmRouting, getRoutingProposal } from '../src/modules/routing';
import { systemClock } from '../src/platform/clock';
import { sql } from '../src/platform/db';
import { InMemoryJobQueue, OutboxJobQueue } from '../src/platform/jobs';
import { LOGGER_OPTIONS } from '../src/platform/logger';
import { MAX_SEGMENT_CHARS } from '../src/platform/text-segment';
import { runScoringScore } from '../src/worker/jobs/scoring-score';
import { type FunnelWorld, funnelWorld, scoredTopic } from './funnel-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { SAMPLE_CARD } from './topic-fixtures';

// The content canary of slice 1.4 (docs/plans/stage-1.md slice 1.4 "Tests"; product invariant
// "transcripts and file contents are data"; skill audit-log invariant 3). A marker in the words people
// write in the funnel — a decision comment, an escalation comment, a conflict note, the human canonical
// English title and summary, the author's resubmitted card — must reach the content tables and nowhere
// else: not a log line (the scoring job with its routing proposal logs to a captured pino stream with
// the application's logger options; stdout, stderr and the console are captured too), not an audit
// entry or read event (every row, every column), not a routing proposal's explanation, not a job
// payload, and not an error the domain raises for text that carries it. The positive control checks that
// the marker is in content_texts, so a broken search cannot pass. All people, companies and texts are
// fictional.

const CANARY = `CANARY${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
const CANARY_RU = 'КАНАРЕЙКА';
const MARKERS = [CANARY, CANARY_RU];
const NOT_AI: AssessmentSeen = { mode: 'not_ai_assessed', scoreId: null, band: null, flags: [] };

let t: TestDatabase;
let w: FunnelWorld;

const lines: string[] = [];
const sink = new Writable({
  write(chunk, _encoding, done) {
    lines.push(String(chunk));
    done();
  },
});
const log = pino({ ...LOGGER_OPTIONS, level: 'trace' }, sink);

function captureProcessOutput(): void {
  const keep = (chunk: unknown) => {
    lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8'));
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(keep);
  vi.spyOn(process.stderr, 'write').mockImplementation(keep);
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
}

function expectNoMarker(where: string, text: string): void {
  for (const marker of MARKERS) expect(text.includes(marker), `${where} contains the marker`).toBe(false);
}

async function tableText(query: string): Promise<string> {
  const { rows } = await sql<{ text: string | null }>`${sql.raw(query)}`.execute(t.owner);
  return rows[0]?.text ?? '';
}

beforeAll(async () => {
  t = await createTestDatabase();
  w = await funnelWorld(t);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await t?.close();
});

describe('the words people write in the funnel stay in the content tables', () => {
  it('never reach a log line, an audit entry, a read event, a proposal, a job payload or an error', async () => {
    const errors: unknown[] = [];
    captureProcessOutput();
    const jobContext = {
      db: t.worker,
      jobs: new InMemoryJobQueue(),
      clock: systemClock,
      log,
      jobId: 'job-canary',
      signal: new AbortController().signal,
    };

    // A Russian card: the office writes the English title and summary, each with the marker.
    const topic = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      language: 'ru',
      fields: {
        ...SAMPLE_CARD,
        title: `Общий тупик ${CANARY_RU}`,
        summary: `Два завода грузят руду на одном тупике, ${CANARY}.`,
        proposed_company_id: w.coA,
      },
    });
    await runScoringScore({ topic_id: topic.topicId, revision: 2, trigger: 'registration' }, jobContext);
    await confirmRouting(t.app, w.officeA.actor, {
      topicId: topic.topicId,
      expectedRevision: 2,
      companyId: w.coA,
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
      canonical: { title: `Shared siding ${CANARY}`, summary: `Two plants, one siding, ${CANARY}.` },
    });

    // The conflict step with a note, then a return for rework with a comment.
    const declaration = await declareConflict(t.app, w.curatorA.actor, {
      topicId: topic.topicId,
      expectedRevision: 3,
      hasConflict: false,
      relation: 'none',
      note: `I met the author once, ${CANARY}.`,
    });
    await decideTopic(t.app, w.curatorA.actor, {
      topicId: topic.topicId,
      expectedRevision: 3,
      kind: 'rework',
      declaration: { declarationId: declaration.declarationId },
      assessmentSeen: NOT_AI,
      comment: `Добавьте объёмы, ${CANARY_RU} ${CANARY}.`,
    });

    // The author resubmits to another company; the scoring job proposes a routing again.
    const outbox = new OutboxJobQueue();
    await resubmitCard(t.app, w.authorA.actor, {
      topicId: topic.topicId,
      expectedRevision: 4,
      fields: {
        ...SAMPLE_CARD,
        title: `Общий тупик ${CANARY_RU}`,
        summary: `Два завода, 2 млн тонн в год, ${CANARY}.`,
        proposed_company_id: w.coB,
      },
      jobs: outbox,
    });
    await runScoringScore({ topic_id: topic.topicId, revision: 5, trigger: 'resubmission' }, jobContext);
    await confirmRouting(t.app, w.officeH.actor, {
      topicId: topic.topicId,
      expectedRevision: 5,
      companyId: w.coB,
      businessLineId: w.lineB,
      curatorId: w.curatorB.id,
      canonical: { title: `Shared siding again ${CANARY}`, summary: `Two plants, 2 Mt a year, ${CANARY}.` },
    });

    // Escalation with a comment, and the top executive's rejection with a comment.
    await escalateTopic(t.app, w.curatorB.actor, {
      topicId: topic.topicId,
      expectedRevision: 6,
      declaration: { noConflict: true },
      assessmentSeen: NOT_AI,
      comment: `Needs the holding, ${CANARY}.`,
    });
    // Refusals of text that carries the marker.
    const refusals = [
      () =>
        decideTopic(t.app, w.topExec.actor, {
          topicId: topic.topicId,
          expectedRevision: 7,
          kind: 'reject',
          declaration: { noConflict: true },
          assessmentSeen: NOT_AI,
          reasonId: w.reasons.holding,
          comment: `${CANARY} `.repeat(MAX_SEGMENT_CHARS),
        }),
      () =>
        decideTopic(t.app, w.topExec.actor, {
          topicId: topic.topicId,
          expectedRevision: 7,
          kind: 'reject',
          declaration: { declarationId: CANARY },
          assessmentSeen: NOT_AI,
          reasonId: CANARY,
          comment: CANARY,
        }),
      () =>
        decideTopic(t.app, w.topExec.actor, {
          topicId: topic.topicId,
          expectedRevision: 7,
          kind: 'reject',
          declaration: { noConflict: true },
          assessmentSeen: { ...NOT_AI, flags: [CANARY] },
          reasonId: w.reasons.holding,
          comment: CANARY,
        }),
      () =>
        declareConflict(t.app, w.topExec.actor, {
          topicId: topic.topicId,
          expectedRevision: 7,
          hasConflict: true,
          relation: 'other',
          note: `${CANARY_RU} `.repeat(MAX_SEGMENT_CHARS),
        }),
      () =>
        confirmRouting(t.app, w.officeH.actor, {
          topicId: topic.topicId,
          expectedRevision: 7,
          companyId: CANARY,
          canonical: { title: CANARY },
        }),
      () => getStaffTopic(t.app, w.officeH.actor, CANARY),
      () =>
        resubmitCard(t.app, w.authorA.actor, {
          topicId: topic.topicId,
          expectedRevision: 7,
          fields: { title: CANARY, [CANARY]: CANARY_RU },
          jobs: outbox,
        }),
    ];
    for (const step of refusals) {
      const error = await step().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).not.toBeNull();
      errors.push(error);
      log.error({ err: error }, 'funnel step refused');
    }
    await decideTopic(t.app, w.topExec.actor, {
      topicId: topic.topicId,
      expectedRevision: 7,
      kind: 'reject',
      declaration: { noConflict: true },
      assessmentSeen: NOT_AI,
      reasonId: w.reasons.holding,
      comment: `Вне стратегии, ${CANARY_RU}.`,
    });

    // The readers.
    expect((await getOwnTopic(t.app, w.authorA.actor, topic.topicId)).decisions).toHaveLength(3);
    expect((await getStaffTopic(t.app, w.officeH.actor, topic.topicId)).canonical.title?.text).toContain(
      CANARY,
    );
    await getTopicAuthorIdentity(t.app, w.officeH.actor, topic.topicId);
    await getTopicLogExtract(t.app, w.auditor.actor, topic.topicId);
    await getTopicLogExtract(t.app, w.authorA.actor, topic.topicId);
    await getRoutingProposal(t.app, w.officeH.actor, topic.topicId);
    const fresh = await scoredTopic(t, w.authorA, {
      companyId: w.coA,
      proposedCompanyId: w.coA,
      fields: { ...SAMPLE_CARD, proposed_company_id: w.coA },
    });
    await confirmRouting(t.app, w.officeA.actor, {
      topicId: fresh.topicId,
      expectedRevision: 2,
      companyId: w.coA,
      businessLineId: w.lineA,
      curatorId: w.curatorA.id,
    });
    await getConflictParties(t.app, w.curatorA.actor, fresh.topicId);
    log.info({ topicId: topic.topicId }, 'funnel canary flow done');
    vi.restoreAllMocks();

    // Positive control: the marker is where people's words belong.
    const texts = await tableText(`select string_agg(text, ' ') as text from tema.content_texts`);
    expect(texts).toContain(CANARY);
    expect(texts).toContain(CANARY_RU);
    expect(lines.join('')).toContain('funnel canary flow done');
    expect(await tableText(`select count(*)::text as text from tema.routing_proposals`)).toBe('2');

    // Nowhere else.
    expectNoMarker('the log lines and the process output', lines.join('\n'));
    for (const [where, query] of [
      ['audit.entries', "select string_agg(row_to_json(e)::text, ' ') as text from audit.entries e"],
      ['audit.read_events', "select string_agg(row_to_json(e)::text, ' ') as text from audit.read_events e"],
      ['tema.job_outbox', "select string_agg(row_to_json(o)::text, ' ') as text from tema.job_outbox o"],
      [
        'tema.routing_proposals',
        "select string_agg(row_to_json(p)::text, ' ') as text from tema.routing_proposals p",
      ],
      ['tema.decisions', "select string_agg(row_to_json(d)::text, ' ') as text from tema.decisions d"],
      [
        'tema.conflict_declarations',
        "select string_agg(row_to_json(c)::text, ' ') as text from tema.conflict_declarations c",
      ],
      ['tema.escalations', "select string_agg(row_to_json(x)::text, ' ') as text from tema.escalations x"],
    ] as const) {
      expectNoMarker(where, await tableText(query));
    }
    expect(await tableText(`select count(*)::text as text from tema.job_outbox`)).not.toBe('0');
    for (const error of errors) {
      const e = error as Error & { code?: unknown; values?: unknown };
      expectNoMarker(
        'an error',
        `${e.name} ${e.message} ${String(e.code)} ${JSON.stringify(e.values ?? {})}`,
      );
    }
  });
});
