import { Writable } from 'node:stream';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DRAFT_SETTINGS_V2 } from '../src/modules/config';
import {
  answerQuestion,
  confirmSubmission,
  createSubmission,
  editCard,
  getOwnSubmission,
  getTopicSources,
  markReadyForConfirmation,
  submitTypedText,
} from '../src/modules/intake';
import { getOwnTopic, listOwnTopics, listRoutingQueue } from '../src/modules/pipeline';
import { systemClock } from '../src/platform/clock';
import { sql } from '../src/platform/db';
import { InMemoryJobQueue, OutboxJobQueue } from '../src/platform/jobs';
import { LOGGER_OPTIONS } from '../src/platform/logger';
import { MAX_SEGMENT_CHARS } from '../src/platform/text-segment';
import { dispatchBatch } from '../src/worker/dispatcher';
import { runScoringScore } from '../src/worker/jobs/scoring-score';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { addAuthor, addSettingsVersion, type Person, type TopicWorld, topicWorld } from './topic-fixtures';

// The content canary (docs/plans/stage-1.md slice 1.3 "Tests"; product invariant "transcripts and file
// contents are data"; skill audit-log invariant 3): a marker typed by the author (in the text, an answer
// and an edit of the card) must reach the content tables and nowhere else. It must not appear in
//   - any log line: the worker's scoring job and the outbox dispatcher log to a captured pino stream
//     with the application's logger options; stdout, stderr and the console are captured too;
//   - any audit entry or read event (every row, every column);
//   - any job payload in the outbox or handed to the queue;
//   - any error the intake module raises, including refusals of text that carries the marker, and
//     those errors as the logger serialises them.
// The positive control checks that the marker is in content_segments and content_texts, so a broken
// search cannot pass. All people, companies and texts are fictional.

const CANARY = `CANARY${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
const CANARY_RU = 'КАНАРЕЙКА';
const MARKERS = [CANARY, CANARY_RU];

const TEXT = [
  `Предлагаем общий железнодорожный тупик для двух фабрик, ${CANARY_RU} ${CANARY}.`,
  '',
  'Экономия 15 млн тенге в год, запуск до марта 2027.',
].join('\n');

let t: TestDatabase;
let world: TopicWorld;
let author: Person;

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
  world = await topicWorld(t);
  await addSettingsVersion(world, DRAFT_SETTINGS_V2);
  author = await addAuthor(t, 'author-canary', world.coA);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await t?.close();
});

describe('the author’s text stays in the content tables', () => {
  it('never reaches a log line, an audit entry, a read event, a job payload or an error', async () => {
    const errors: unknown[] = [];
    const sent: unknown[] = [];
    captureProcessOutput();

    // The intake steps, each carrying the marker.
    const created = await createSubmission(t.app, author.actor, { companyId: world.coA, inputLocale: 'ru' });
    const id = created.submissionId;
    await submitTypedText(t.app, author.actor, { submissionId: id, text: TEXT });
    const own = await getOwnSubmission(t.app, author.actor, id);
    const question = own.questions[0];
    if (!question) throw new Error('no question');
    const answered = await answerQuestion(t.app, author.actor, {
      submissionId: id,
      questionId: question.questionId,
      text: `Нужно обоснование, ${CANARY}.`,
    });
    const edited = await editCard(t.app, author.actor, {
      submissionId: id,
      expectedRevision: answered.revision,
      fields: {
        ...(await getOwnSubmission(t.app, author.actor, id)).card?.fields,
        title: `Тупик ${CANARY_RU}`,
      },
    });

    // Refusals of text that carries the marker.
    const refusals = [
      () =>
        submitTypedText(t.app, author.actor, {
          submissionId: id,
          text: `${CANARY} `.repeat(MAX_SEGMENT_CHARS),
        }),
      () =>
        editCard(t.app, author.actor, {
          submissionId: id,
          expectedRevision: edited.revision,
          fields: { title: CANARY, [CANARY]: CANARY_RU },
        }),
      () =>
        editCard(t.app, author.actor, {
          submissionId: id,
          expectedRevision: edited.revision,
          fields: { title: CANARY },
          language: CANARY,
        }),
      () =>
        editCard(t.app, author.actor, {
          submissionId: CANARY,
          expectedRevision: 1,
          fields: { title: CANARY },
        }),
      () => answerQuestion(t.app, author.actor, { submissionId: id, questionId: CANARY, text: CANARY }),
    ];
    for (const step of refusals) {
      const error = await step().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).not.toBeNull();
      errors.push(error);
      log.error({ err: error }, 'intake step refused');
    }

    // Confirmation, the outbox, the dispatcher and the scoring job.
    await markReadyForConfirmation(t.app, author.actor, { submissionId: id });
    const topic = await confirmSubmission(t.app, author.actor, {
      submissionId: id,
      expectedRevision: edited.revision,
      jobs: new OutboxJobQueue(),
    });
    await dispatchBatch({
      db: t.queue,
      boss: {
        send: async (_queue: string, data: object) => {
          sent.push(data);
          return 'job-canary';
        },
      } as never,
      log,
    });
    await runScoringScore(
      { topic_id: topic.topicId, revision: 1, trigger: 'registration' },
      {
        db: t.worker,
        jobs: new InMemoryJobQueue(),
        clock: systemClock,
        log,
        jobId: 'job-canary',
        signal: new AbortController().signal,
      },
    );

    // The readers.
    expect((await getOwnTopic(t.app, author.actor, topic.topicId)).texts.title).toContain(CANARY_RU);
    expect((await getTopicSources(t.app, author.actor, topic.topicId)).segments.length).toBeGreaterThan(0);
    await listOwnTopics(t.app, author.actor);
    await getTopicSources(t.app, world.office.actor, topic.topicId);
    await listRoutingQueue(t.app, world.office.actor, { companyId: world.holding });
    log.info({ topicId: topic.topicId }, 'canary flow done');
    vi.restoreAllMocks();

    // Positive control: the marker is where the author's words belong.
    const segments = await tableText(`select string_agg(text, ' ') as text from tema.content_segments`);
    expect(segments).toContain(CANARY);
    expect(segments).toContain(CANARY_RU);
    const texts = await tableText(`select string_agg(text, ' ') as text from tema.content_texts`);
    expect(texts).toContain(CANARY);
    expect(texts).toContain(CANARY_RU);
    expect(lines.join('')).toContain('canary flow done');

    // Nowhere else.
    expectNoMarker('the log lines and the process output', lines.join('\n'));
    expectNoMarker(
      'audit.entries',
      await tableText(`select string_agg(row_to_json(e)::text, ' ') as text from audit.entries e`),
    );
    expectNoMarker(
      'audit.read_events',
      await tableText(`select string_agg(row_to_json(e)::text, ' ') as text from audit.read_events e`),
    );
    expectNoMarker(
      'tema.job_outbox',
      await tableText(`select string_agg(row_to_json(o)::text, ' ') as text from tema.job_outbox o`),
    );
    expect(sent.length).toBeGreaterThan(0);
    expectNoMarker('the jobs handed to the queue', JSON.stringify(sent));
    for (const error of errors) {
      const e = error as Error & { code?: unknown; values?: unknown };
      expectNoMarker(
        'an error',
        `${e.name} ${e.message} ${String(e.code)} ${JSON.stringify(e.values ?? {})}`,
      );
    }
  });
});
