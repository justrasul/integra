import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ProblemCode,
  type VerifyOptions,
  type VerifyReport,
  verifyAll,
} from '../src/cli/audit-verifier';
import {
  appendAudit,
  canonicalize,
  createCheckpoint,
  FilesystemWitness,
  recordRead,
  sealPendingReadBatches,
  shortCode,
} from '../src/modules/audit';
import { entryHash, GENESIS_HASH, merkleRootHex, sha256Hex } from '../src/modules/audit/hashing';
import { type ReadEventRow, readEventLeaf } from '../src/modules/audit/reads';
import { fixedClock } from '../src/platform/clock';
import { sql, withActor } from '../src/platform/db';
import { withDatabase } from '../src/platform/dbadmin';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';

// Tamper detection. Each scenario builds a small, valid log in its own database, then plays an
// attacker with superuser rights: disables the insert-only triggers, changes rows, re-enables them.
// The independent verifier must notice, or, where the design says it cannot without a witness, the
// test pins that limit down so it stays documented.

const ROOT_CODE = 'holding';
const open: TestDatabase[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((t) => t.close()));
});

interface Scenario {
  t: TestDatabase;
  root: string;
  a: string;
  user: string;
  witnessDir: string;
}

/**
 * A holding with one company: three decisions on company A's chain, three sealed views, and (when
 * asked) checkpoints witnessed into a fresh directory.
 */
async function scenario(opts: { checkpoints?: number } = {}): Promise<Scenario> {
  const t = await createTestDatabase();
  open.push(t);
  const company = async (code: string, parent: string | null) =>
    (
      await t.owner
        .insertInto('tema.companies')
        .values({ code, name_i18n: { en: `Company ${code}` }, parent_id: parent })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  const root = await company(ROOT_CODE, null);
  const a = await company('co-a', root);
  const { id: user } = await t.owner
    .insertInto('tema.users')
    .values({
      display_name: 'Office A',
      email: 'office-a@example.test',
      image: null,
      sso_subject: null,
      sponsor_id: null,
      // Staff act in their role only with a second factor; the database checks it (audit.append,
      // read_events policy: 20261212150000_audit_scope.sql).
      two_factor_enabled: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await t.owner
    .insertInto('tema.memberships')
    .values({
      user_id: user,
      role_code: 'protocol_office',
      company_id: a,
      business_line_id: null,
      department_id: null,
      valid_to: null,
      granted_by: null,
    })
    .execute();

  for (const revision of [1, 2, 3]) {
    await withActor(t.app, { userId: user }, (tx) =>
      appendAudit(tx, {
        companyId: a,
        action: 'dictionary.updated',
        actor: { id: user, role: 'protocol_office' },
        subject: { type: 'department', id: a },
        before: { revision: revision - 1 },
        after: { revision },
      }),
    );
  }
  await withActor(t.app, { userId: user }, async (tx) => {
    for (const subjectId of ['T-1', 'T-2', 'T-3']) {
      await recordRead(tx, {
        companyId: a,
        actorRole: 'protocol_office',
        subjectType: 'topic',
        subjectId,
        scope: 'company',
      });
    }
  });
  await sealPendingReadBatches(t.app);

  const witnessDir = await mkdtemp(path.join(tmpdir(), 'tema-witness-'));
  for (let i = 0; i < (opts.checkpoints ?? 0); i++) {
    await createCheckpoint(
      t.app,
      [new FilesystemWitness(witnessDir)],
      fixedClock(`2026-12-12T0${i}:00:00.000Z`),
    );
  }
  return { t, root, a, user, witnessDir };
}

async function verify(t: TestDatabase, opts: VerifyOptions = {}): Promise<VerifyReport> {
  const client = new pg.Client({ connectionString: t.urls.auditor });
  await client.connect();
  try {
    return await verifyAll(client, opts);
  } finally {
    await client.end();
  }
}

const codes = (report: VerifyReport): ProblemCode[] =>
  [...new Set(report.problems.map((p) => p.code))].sort();

type Statement = [text: string, values?: unknown[]];

/** pg_trigger.tgenabled to the ALTER TABLE clause that restores it. */
const TRIGGER_MODES: Record<string, string> = {
  O: 'enable',
  A: 'enable always',
  R: 'enable replica',
  D: 'disable',
};

/**
 * Runs statements as the database superuser with the user triggers of `tables` switched off, and
 * switches them back on exactly as they were, in one transaction: an attacker with full rights.
 */
async function tamper(t: TestDatabase, tables: string[], statements: Statement[]): Promise<void> {
  const client = new pg.Client({ connectionString: withDatabase(testUrls().admin, t.name) });
  await client.connect();
  try {
    await client.query('begin');
    const saved = await client.query<{ rel: string; tgname: string; tgenabled: string }>(
      `select tgrelid::regclass::text as rel, tgname, tgenabled from pg_trigger
        where not tgisinternal and tgrelid = any($1::regclass[])`,
      [tables],
    );
    for (const table of tables) await client.query(`alter table ${table} disable trigger user`);
    for (const [text, values] of statements) await client.query(text, values);
    for (const r of saved.rows) {
      const mode = TRIGGER_MODES[r.tgenabled] ?? 'enable';
      await client.query(`alter table ${r.rel} ${mode} trigger "${r.tgname}"`);
    }
    const restored = await client.query<{ tgname: string; tgenabled: string }>(
      `select tgname, tgenabled from pg_trigger where not tgisinternal and tgrelid = any($1::regclass[])`,
      [tables],
    );
    const before = new Map(saved.rows.map((r) => [r.tgname, r.tgenabled]));
    for (const r of restored.rows) {
      if (before.get(r.tgname) !== r.tgenabled) throw new Error(`trigger ${r.tgname} was not restored`);
    }
    if (!saved.rows.every((r) => r.tgenabled === 'A'))
      throw new Error('audit triggers are expected to be ALWAYS');
    await client.query('commit');
  } finally {
    await client.end();
  }
}

interface StoredEntry {
  id: string;
  seq: string;
  at_text: string;
  body: string;
  hash: string;
}

async function entriesOf(t: TestDatabase, companyId: string): Promise<StoredEntry[]> {
  const r = await sql<StoredEntry>`
    select e.id::text as id, e.seq::text as seq, e.at_text, e.body, e.hash from audit.entries e
     where e.company_id = ${companyId}::uuid order by e.seq`.execute(t.auditor);
  return r.rows;
}

/**
 * The statements that rewrite company A's entry `fromSeq` with a new `after` and re-hash it and every
 * later entry and the chain head, so that the chain is consistent again. Returns the new hashes.
 */
async function consistentRewrite(
  t: TestDatabase,
  companyId: string,
  fromSeq: number,
  after: Record<string, number>,
): Promise<{ statements: Statement[]; hashes: Map<string, string> }> {
  const entries = await entriesOf(t, companyId);
  const statements: Statement[] = [];
  const hashes = new Map<string, string>();
  let prev = GENESIS_HASH;
  for (const e of entries) {
    if (Number(e.seq) < fromSeq) {
      prev = e.hash;
      continue;
    }
    let body = e.body;
    if (Number(e.seq) === fromSeq) {
      body = canonicalize({ ...JSON.parse(e.body), after });
      statements.push([
        'update audit.entries set body = $1, after = $2::jsonb where id = $3::bigint',
        [body, JSON.stringify(after), e.id],
      ]);
    }
    const hash = entryHash(prev, e.seq, e.at_text, body);
    statements.push([
      'update audit.entries set prev_hash = $1, hash = $2 where id = $3::bigint',
      [prev, hash, e.id],
    ]);
    hashes.set(e.seq, hash);
    prev = hash;
  }
  statements.push(['update audit.chain_heads set hash = $1 where company_id = $2::uuid', [prev, companyId]]);
  return { statements, hashes };
}

/** Re-computes every anchor after a rewrite: new head hashes, new roots, the anchor chain re-linked. */
async function forgeAnchors(
  t: TestDatabase,
  companyId: string,
  hashes: Map<string, string>,
): Promise<Statement[]> {
  const anchors = await sql<{ id: string; body: string }>`
    select a.id::text as id, a.body from audit.anchors a order by a.id`.execute(t.auditor);
  const statements: Statement[] = [];
  let prevRoot: string | null = null;
  for (const anchor of anchors.rows) {
    const body = JSON.parse(anchor.body) as {
      prev_root_hash: string | null;
      heads: Array<{ company_id: string; seq: string; hash: string }>;
    };
    body.prev_root_hash = prevRoot;
    for (const head of body.heads) {
      const forged = head.company_id === companyId ? hashes.get(head.seq) : undefined;
      if (forged) head.hash = forged;
    }
    const text = canonicalize(body);
    const root = sha256Hex(text);
    statements.push([
      'update audit.anchors set body = $1, root_hash = $2, short_code = $3 where id = $4::bigint',
      [text, root, shortCode(root), anchor.id],
    ]);
    prevRoot = root;
  }
  return statements;
}

describe('a log nobody touched', () => {
  it('verifies, with and without the witness directory', async () => {
    const s = await scenario({ checkpoints: 2 });
    const report = await verify(s.t, { witnessDir: s.witnessDir });
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      ok: true,
      chains: { chains: 2, entries: 5 },
      reads: { batches: 1, sealedEvents: 3, pendingEvents: 0 },
      anchors: { anchors: 2 },
      witness: { files: 2 },
    });
    expect((await verify(s.t)).ok).toBe(true);
  });
});

describe('(a) an entry is edited', () => {
  it('detects an edited body', async () => {
    const s = await scenario();
    const [, second] = await entriesOf(s.t, s.a);
    const body = canonicalize({ ...JSON.parse(second?.body ?? ''), after: { revision: 9 } });
    await tamper(
      s.t,
      ['audit.entries'],
      [
        [
          'update audit.entries set body = $1, after = $2::jsonb where id = $3::bigint',
          [body, '{"revision":9}', second?.id],
        ],
      ],
    );
    const report = await verify(s.t);
    expect(report.ok).toBe(false);
    expect(report.problems).toContainEqual(
      expect.objectContaining({ code: 'chain.hash_mismatch', companyId: s.a, ref: '2' }),
    );
  });

  it('detects an edited column that the body does not agree with', async () => {
    const s = await scenario();
    await tamper(
      s.t,
      ['audit.entries'],
      [
        [
          `update audit.entries set after = '{"revision":7}'::jsonb where company_id = $1::uuid and seq = 1`,
          [s.a],
        ],
      ],
    );
    expect(codes(await verify(s.t))).toEqual(['chain.body_column_mismatch']);
  });

  it('detects a changed time', async () => {
    const s = await scenario();
    await tamper(
      s.t,
      ['audit.entries'],
      [
        [
          `update audit.entries set at = at - interval '1 day' where company_id = $1::uuid and seq = 2`,
          [s.a],
        ],
      ],
    );
    expect(codes(await verify(s.t))).toEqual(['chain.at_mismatch']);
  });

  it('detects an edited entry whose own hash was re-computed, at the next link', async () => {
    const s = await scenario();
    const [first, second] = await entriesOf(s.t, s.a);
    const body = canonicalize({ ...JSON.parse(second?.body ?? ''), after: { revision: 9 } });
    const hash = entryHash(first?.hash ?? '', '2', second?.at_text ?? '', body);
    await tamper(
      s.t,
      ['audit.entries'],
      [
        [
          'update audit.entries set body = $1, after = $2::jsonb, hash = $3 where id = $4::bigint',
          [body, '{"revision":9}', hash, second?.id],
        ],
      ],
    );
    const report = await verify(s.t);
    expect(report.problems).toContainEqual(
      expect.objectContaining({ code: 'chain.prev_hash_mismatch', ref: '3' }),
    );
  });
});

describe('(b) the last entry is deleted', () => {
  it('detects the deletion when the chain head was left alone', async () => {
    const s = await scenario();
    await tamper(
      s.t,
      ['audit.entries'],
      [['delete from audit.entries where company_id = $1::uuid and seq = 3', [s.a]]],
    );
    expect(codes(await verify(s.t))).toEqual(['chain.head_mismatch']);
  });

  it('detects a deletion with the head rolled back once a checkpoint fixed the head', async () => {
    const s = await scenario({ checkpoints: 1 });
    const [, second] = await entriesOf(s.t, s.a);
    await tamper(
      s.t,
      ['audit.entries', 'audit.chain_heads'],
      [
        ['delete from audit.entries where company_id = $1::uuid and seq = 3', [s.a]],
        ['update audit.chain_heads set seq = 2, hash = $1 where company_id = $2::uuid', [second?.hash, s.a]],
      ],
    );
    const report = await verify(s.t);
    expect(codes(report)).toEqual(['anchor.head_missing']);
    expect(report.problems[0]).toMatchObject({ companyId: s.a, ref: '3' });
  });

  it('cannot detect a consistent truncation that no checkpoint has covered yet (documented limit)', async () => {
    const s = await scenario();
    const [, second] = await entriesOf(s.t, s.a);
    await tamper(
      s.t,
      ['audit.entries', 'audit.chain_heads'],
      [
        ['delete from audit.entries where company_id = $1::uuid and seq = 3', [s.a]],
        ['update audit.chain_heads set seq = 2, hash = $1 where company_id = $2::uuid', [second?.hash, s.a]],
      ],
    );
    expect((await verify(s.t)).ok).toBe(true);
  });
});

describe('(c) the whole chain is rewritten consistently after a checkpoint', () => {
  it('detects the rewrite through the anchors', async () => {
    const s = await scenario({ checkpoints: 1 });
    const { statements } = await consistentRewrite(s.t, s.a, 2, { revision: 9 });
    await tamper(s.t, ['audit.entries', 'audit.chain_heads'], statements);
    const report = await verify(s.t);
    expect(codes(report)).toEqual(['anchor.head_mismatch']);
    expect(report.problems[0]).toMatchObject({ companyId: s.a, ref: '3' });
  });

  it('detects a rewrite that forged the anchors too, but only through the witness directory', async () => {
    const s = await scenario({ checkpoints: 2 });
    const { statements, hashes } = await consistentRewrite(s.t, s.a, 2, { revision: 9 });
    const forged = await forgeAnchors(s.t, s.a, hashes);
    await tamper(s.t, ['audit.entries', 'audit.chain_heads', 'audit.anchors'], [...statements, ...forged]);

    // The database is consistent with itself again: this is why witnesses exist.
    expect((await verify(s.t)).problems).toEqual([]);
    const report = await verify(s.t, { witnessDir: s.witnessDir });
    expect(report.ok).toBe(false);
    expect(codes(report)).toEqual(['witness.anchor_missing', 'witness.file_missing']);
    expect(report.problems.filter((p) => p.code === 'witness.anchor_missing')).toHaveLength(2);
  });
});

describe('read batches', () => {
  async function batchEvents(t: TestDatabase): Promise<ReadEventRow[]> {
    const r = await sql<ReadEventRow>`
      select e.id::text as id, e.company_id::text as company_id,
             to_char(e.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at_text,
             e.actor_id::text as actor_id, e.actor_role, e.subject_type, e.subject_id, e.scope, e.request_id
        from audit.read_events e order by e.id`.execute(t.auditor);
    return r.rows;
  }

  it('detects a changed view', async () => {
    const s = await scenario();
    await tamper(
      s.t,
      ['audit.read_events'],
      [[`update audit.read_events set subject_id = 'T-9' where subject_id = 'T-2'`]],
    );
    expect(codes(await verify(s.t))).toEqual(['reads.root_mismatch']);
  });

  it('detects a deleted view', async () => {
    const s = await scenario();
    await tamper(s.t, ['audit.read_events'], [[`delete from audit.read_events where subject_id = 'T-3'`]]);
    expect(codes(await verify(s.t))).toEqual([
      'reads.count_mismatch',
      'reads.range_mismatch',
      'reads.root_mismatch',
    ]);
  });

  it('detects a view slipped in before a sealed batch', async () => {
    const s = await scenario();
    const [first] = await batchEvents(s.t);
    expect(first?.id).toBe('1');
    await tamper(
      s.t,
      ['audit.read_events'],
      [
        [
          `insert into audit.read_events (id, company_id, actor_id, actor_role, subject_type, subject_id, scope)
           overriding system value values (0, $1::uuid, $2::uuid, 'protocol_office', 'topic', 'T-0', 'company')`,
          [s.a, s.user],
        ],
      ],
    );
    const report = await verify(s.t);
    expect(codes(report)).toEqual(['reads.unsealed_gap']);
    expect(report.problems[0]).toMatchObject({ ref: '0' });
  });

  it('detects a consistent rewrite of views and their batch root through the anchors', async () => {
    const s = await scenario({ checkpoints: 1 });
    const events = await batchEvents(s.t);
    const changed = events.map((e) => (e.subject_id === 'T-2' ? { ...e, subject_id: 'T-9' } : e));
    const root = merkleRootHex(changed.map(readEventLeaf));
    await tamper(
      s.t,
      ['audit.read_events', 'audit.read_batches'],
      [
        [`update audit.read_events set subject_id = 'T-9' where subject_id = 'T-2'`],
        ['update audit.read_batches set merkle_root = $1', [root]],
      ],
    );
    expect(codes(await verify(s.t))).toEqual(['anchor.batch_mismatch']);
  });

  it('detects a deleted batch that a checkpoint listed', async () => {
    const s = await scenario({ checkpoints: 1 });
    await tamper(s.t, ['audit.read_batches'], [['delete from audit.read_batches']]);
    const report = await verify(s.t);
    expect(codes(report)).toContain('anchor.batch_missing');
  });
});

describe('anchors', () => {
  it('detects a removed anchor in the middle of the anchor chain', async () => {
    const s = await scenario({ checkpoints: 3 });
    await tamper(
      s.t,
      ['audit.anchors'],
      [['delete from audit.anchors where id = (select min(id) + 1 from audit.anchors)']],
    );
    const report = await verify(s.t);
    expect(codes(report)).toContain('anchor.link_broken');
  });

  it('detects a removed latest anchor only through the witness directory (documented limit)', async () => {
    const s = await scenario({ checkpoints: 2 });
    await tamper(
      s.t,
      ['audit.anchors'],
      [['delete from audit.anchors where id = (select max(id) from audit.anchors)']],
    );
    expect((await verify(s.t)).ok).toBe(true);
    const report = await verify(s.t, { witnessDir: s.witnessDir });
    expect(codes(report)).toEqual(['witness.anchor_missing']);
  });

  it('detects an anchor whose root no longer matches its body', async () => {
    const s = await scenario({ checkpoints: 1 });
    await tamper(
      s.t,
      ['audit.anchors'],
      [[`update audit.anchors set body = replace(body, '"v":1', '"v":2')`]],
    );
    expect(codes(await verify(s.t))).toEqual(['anchor.body_invalid', 'anchor.root_hash_mismatch']);
  });

  it('flags witness files the database has no anchor for, and files that are not checkpoints', async () => {
    const s = await scenario({ checkpoints: 1 });
    // What a checkpoint leaves behind when its database transaction fails after the witness wrote,
    // and what a restore to an earlier state looks like from the witness's side.
    const body = canonicalize({
      v: 1,
      created_at: '2026-12-12T23:00:00.000Z',
      prev_root_hash: null,
      heads: [],
      read_batches: [],
    });
    const root = sha256Hex(body);
    await new FilesystemWitness(s.witnessDir).write({
      createdAt: '2026-12-12T23:00:00.000Z',
      rootHash: root,
      shortCode: shortCode(root),
      body,
    });
    await writeFile(path.join(s.witnessDir, 'garbage.json'), '{"v":1}');
    expect(codes(await verify(s.t, { witnessDir: s.witnessDir }))).toEqual([
      'witness.anchor_missing',
      'witness.file_invalid',
    ]);
  });
});

describe('scope and the command line', () => {
  it('verifies only the companies asked for', async () => {
    const s = await scenario();
    await tamper(
      s.t,
      ['audit.entries'],
      [
        [
          `update audit.entries set at = at - interval '1 day' where company_id = $1::uuid and seq = 1`,
          [s.a],
        ],
      ],
    );
    expect((await verify(s.t, { companyIds: [s.root] })).ok).toBe(true);
    expect(codes(await verify(s.t, { companyIds: [s.a] }))).toEqual(['chain.at_mismatch']);
  });

  it('reports a missing or stale newest checkpoint when asked for a maximum age', async () => {
    const none = await scenario();
    expect((await verify(none.t)).ok).toBe(true);
    expect(codes(await verify(none.t, { maxAnchorAgeHours: 26 }))).toEqual(['anchor.stale']);

    const s = await scenario({ checkpoints: 1 });
    const at = Date.parse('2026-12-12T00:00:00.000Z');
    const within = await verify(s.t, { maxAnchorAgeHours: 26, now: new Date(at + 25 * 3_600_000) });
    expect(within.problems).toEqual([]);
    const stale = await verify(s.t, { maxAnchorAgeHours: 26, now: new Date(at + 27 * 3_600_000) });
    expect(stale.problems).toEqual([
      expect.objectContaining({ code: 'anchor.stale', ref: stale.anchors.latest?.id }),
    ]);
    expect(stale.ok).toBe(false);
  });

  it('exits 0 when the log verifies, 1 when it does not, 2 when it cannot run', async () => {
    const s = await scenario({ checkpoints: 1 });
    const run = (...args: string[]) =>
      spawnSync(path.resolve('node_modules/.bin/tsx'), ['src/cli/audit-verify.ts', ...args], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ''}` },
        timeout: 60_000,
      });

    const ok = run('--url', s.t.urls.auditor, '--witness-dir', s.witnessDir);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain('RESULT: VERIFIED');
    // The scenario's checkpoint is dated 2026-12-12T00:00Z: older than a tenth of an hour today.
    const stale = run('--url', s.t.urls.auditor, '--max-anchor-age-hours', '0.1', '--json');
    expect(stale.status, stale.stderr).toBe(1);
    expect((JSON.parse(stale.stdout) as VerifyReport).problems.map((p) => p.code)).toEqual(['anchor.stale']);
    expect(run('--url', s.t.urls.auditor, '--max-anchor-age-hours', 'soon').status).toBe(2);

    await tamper(
      s.t,
      ['audit.entries'],
      [
        [
          `update audit.entries set at = at - interval '1 day' where company_id = $1::uuid and seq = 1`,
          [s.a],
        ],
      ],
    );
    const bad = run('--url', s.t.urls.auditor, '--json');
    expect(bad.status, bad.stderr).toBe(1);
    const report = JSON.parse(bad.stdout) as VerifyReport;
    expect(report.ok).toBe(false);
    expect(report.problems.map((p) => p.code)).toEqual(['chain.at_mismatch']);

    const broken = run('--url', 'postgres://nobody:wrong@127.0.0.1:1/none');
    expect(broken.status).toBe(2);
  });

  it('depends on nothing but Node, pg and its own files', async () => {
    const dir = path.resolve('src/cli/audit-verifier');
    const files = [
      ...(await readdir(dir))
        .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
        .map((f) => path.join(dir, f)),
      path.resolve('src/cli/audit-verify.ts'),
    ];
    for (const file of files) {
      const text = await readFile(file, 'utf8');
      const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
        (m) => m[1] ?? '',
      );
      for (const spec of specifiers) {
        expect(spec.startsWith('node:') || spec.startsWith('./') || spec === 'pg', `${file}: ${spec}`).toBe(
          true,
        );
      }
    }
  });
});
