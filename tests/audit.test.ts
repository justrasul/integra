import { copyFile, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { verifyAll } from '../src/cli/audit-verifier';
import { ForbiddenError } from '../src/modules/access/policy';
import type { Actor } from '../src/modules/access/types';
import {
  AuditInputError,
  appendAudit,
  canonicalize,
  createCheckpoint,
  FilesystemWitness,
  listEntries,
  recordRead,
  sealPendingReadBatches,
  shortCode,
  verifyNow,
  type Witness,
} from '../src/modules/audit';
import { sha256Hex } from '../src/modules/audit/hashing';
import { fixedClock } from '../src/platform/clock';
import { createDb, sql, withActor } from '../src/platform/db';
import { withDatabase } from '../src/platform/dbadmin';
import { resetEnvForTests } from '../src/platform/env';
import type { RoleCode } from '../src/platform/schema';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';

// The audit module against a real database: appends, the reads lane, sealing, checkpoints, the audit
// screen query and "verify now". Tamper detection lives in tests/audit-verifier.test.ts.

let t: TestDatabase;
let witnessDir: string;
const w = { root: '', a: '', b: '', auditor: '', officeA: '', curatorB: '' };

async function company(code: string, parent: string | null): Promise<string> {
  const row = await t.owner
    .insertInto('tema.companies')
    .values({ code, name_i18n: { en: `Company ${code}` }, parent_id: parent })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function member(label: string, role: RoleCode, companyId: string): Promise<string> {
  const user = await t.owner
    .insertInto('tema.users')
    .values({
      display_name: label,
      email: `${label}@example.test`,
      image: null,
      // Staff count for row-level security only with a second factor (20261212130000_config.sql).
      two_factor_enabled: role !== 'author',
      sso_subject: null,
      sponsor_id: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await t.owner
    .insertInto('tema.memberships')
    .values({
      user_id: user.id,
      role_code: role,
      company_id: companyId,
      business_line_id: null,
      department_id: null,
      valid_to: null,
      granted_by: null,
    })
    .execute();
  return user.id;
}

function actor(userId: string, role: RoleCode, companyId: string, scope: string[]): Actor {
  return {
    userId,
    kind: 'employee',
    locale: 'en',
    twoFactorEnabled: true,
    roles: [
      {
        role,
        companyId,
        businessLineId: null,
        departmentId: null,
        maxConfidentiality: 1,
        scopeCompanyIds: scope,
      },
    ],
    companyIds: scope,
    requestId: 'req-test',
  };
}

const auditorActor = () => actor(w.auditor, 'auditor', w.root, [w.root, w.a, w.b]);
const officeActor = () => actor(w.officeA, 'protocol_office', w.a, [w.a]);
const curatorActor = () => actor(w.curatorB, 'curator', w.b, [w.b]);

async function verify(opts: { witnessDir?: string } = {}) {
  const client = new pg.Client({ connectionString: t.urls.auditor });
  await client.connect();
  try {
    return await verifyAll(client, opts);
  } finally {
    await client.end();
  }
}

async function adminClient(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: withDatabase(testUrls().admin, t.name) });
  await client.connect();
  return client;
}

beforeAll(async () => {
  t = await createTestDatabase();
  witnessDir = await mkdtemp(path.join(tmpdir(), 'tema-witness-'));
  w.root = await company('holding', null);
  w.a = await company('co-a', w.root);
  w.b = await company('co-b', w.root);
  w.auditor = await member('auditor', 'auditor', w.root);
  w.officeA = await member('office-a', 'protocol_office', w.a);
  w.curatorB = await member('curator-b', 'curator', w.b);
});

afterAll(async () => {
  await t?.close();
});

describe('appendAudit', () => {
  it('chains entries per company, stores the canonical body and returns seq and hash', async () => {
    const first = await withActor(t.app, { userId: w.officeA }, (tx) =>
      appendAudit(tx, {
        companyId: w.a,
        action: 'dictionary.created',
        actor: { id: w.officeA, role: 'protocol_office' },
        subject: { type: 'department', id: w.a },
        after: { revision: 1, active: true },
        requestId: 'req-1',
      }),
    );
    const second = await withActor(t.app, { userId: w.officeA }, (tx) =>
      appendAudit(tx, {
        companyId: w.a,
        action: 'dictionary.updated',
        actor: { id: w.officeA, role: 'protocol_office' },
        subject: { type: 'department', id: w.a },
        before: { revision: 1 },
        after: { revision: 2, amount_minor: '1500000' },
      }),
    );
    expect([first.seq, second.seq]).toEqual(['1', '2']);

    const rows = await t.auditor
      .selectFrom('audit.entries')
      .selectAll()
      .where('company_id', '=', w.a)
      .orderBy('seq')
      .execute();
    expect(rows.map((r) => r.hash)).toEqual([first.hash, second.hash]);
    expect(rows[1]?.prev_hash).toBe(first.hash);
    const body = JSON.parse(rows[1]?.body ?? '');
    expect(canonicalize(body)).toBe(rows[1]?.body);
    expect(body).toMatchObject({ v: 2, action: 'dictionary.updated', actor_id: w.officeA, request_id: null });
    expect(rows[1]).toMatchObject({ actor_id: w.officeA, actor_role: 'protocol_office', entry_version: 2 });
    expect((await verify()).ok).toBe(true);
  });

  it('rolls the caller’s transaction back when the entry cannot be written', async () => {
    const attempt = (append: (tx: Parameters<typeof appendAudit>[0]) => Promise<unknown>) =>
      withActor(t.app, { userId: w.officeA }, async (tx) => {
        await tx
          .insertInto('tema.departments')
          .values({ company_id: w.a, code: 'rollback-probe', name_i18n: { en: 'Probe' }, head_user_id: null })
          .execute();
        await append(tx);
      });
    const base = {
      action: 'dictionary.created' as const,
      actor: { id: w.officeA, role: 'protocol_office' as const },
      subject: { type: 'department', id: null },
    };
    // Refused by the database: the company does not exist.
    await expect(
      attempt((tx) => appendAudit(tx, { ...base, companyId: '01937c00-0000-7000-8000-00000000dead' })),
    ).rejects.toThrow();
    // Refused by the database: the entry names a different actor than the transaction.
    await expect(
      attempt((tx) =>
        appendAudit(tx, { ...base, companyId: w.a, actor: { id: w.curatorB, role: 'curator' } }),
      ),
    ).rejects.toThrow(/does not match the transaction actor/);
    // Refused by the module: personal data in the entry.
    await expect(
      attempt((tx) => appendAudit(tx, { ...base, companyId: w.a, after: { display_name: 'x' } })),
    ).rejects.toThrow(AuditInputError);

    const probes = await t.owner
      .selectFrom('tema.departments')
      .select('id')
      .where('code', '=', 'rollback-probe')
      .execute();
    expect(probes).toEqual([]);
  });

  it('inside an actor’s transaction accepts only that actor or a system entry', async () => {
    const system = await withActor(t.app, { userId: w.officeA }, (tx) =>
      appendAudit(tx, {
        companyId: w.a,
        action: 'access_code.locked',
        actor: { id: null, role: 'system' },
        subject: { type: 'access_code', id: null },
      }),
    );
    expect(system.seq).toBe('3');
    await expect(
      withActor(t.app, { userId: w.officeA }, (tx) =>
        appendAudit(tx, {
          companyId: w.a,
          action: 'access_code.locked',
          actor: { id: null, role: 'curator' },
          subject: { type: 'access_code', id: null },
        }),
      ),
    ).rejects.toThrow(/must have actor_role system/);
  });

  it('is refused by the database for bodies the module would never build', async () => {
    const call = (body: unknown) => sql`select * from audit.append(${JSON.stringify(body)})`.execute(t.app);
    await expect(call({ v: 1, company_id: w.a, action: 'x.y', extra: 1 })).rejects.toThrow(
      /unknown key extra/,
    );
    await expect(call({ v: 1, company_id: w.a.toUpperCase(), action: 'x.y' })).rejects.toThrow(
      /lower-case UUID/,
    );
    await expect(call({ v: 0, company_id: w.a, action: 'x.y' })).rejects.toThrow(/positive integer/);
    await expect(call({ v: 1, company_id: w.a, action: 'x.y', actor_role: 'admin' })).rejects.toThrow(
      /is not a role/,
    );
    await expect(call({ v: 1, company_id: w.a, action: 'x.y', subject_id: 5 })).rejects.toThrow(
      /string or null/,
    );
  });
});

describe('protection of the audit tables', () => {
  it('gives the application role no way to change or remove audit rows', async () => {
    const statements = [
      `update audit.entries set action = 'x.y'`,
      'delete from audit.entries',
      'truncate audit.entries',
      'update audit.chain_heads set seq = 0',
      'delete from audit.chain_heads',
      'truncate audit.chain_heads',
      `update audit.read_events set scope = 'x'`,
      'delete from audit.read_events',
      'truncate audit.read_events',
      'update audit.read_batches set leaf_count = 1',
      'delete from audit.read_batches',
      'truncate audit.read_batches',
      `update audit.anchors set short_code = 'x'`,
      'delete from audit.anchors',
      'truncate audit.anchors',
      `insert into audit.entries (company_id) values ('${w.a}')`,
      `insert into audit.read_batches (company_id, first_id, last_id, leaf_count, merkle_root)
         values ('${w.a}', 1, 1, 1, '${'0'.repeat(64)}')`,
      `insert into audit.anchors (body, root_hash, short_code) values ('{}', '${'0'.repeat(64)}', 'x')`,
      // The id and time of a read event are the database's, never the application's.
      `insert into audit.read_events (id, company_id, actor_id, subject_type, subject_id)
         overriding system value values (1, '${w.a}', '${w.officeA}', 'topic', 'x')`,
      `insert into audit.read_events (at, company_id, actor_id, subject_type, subject_id)
         values (now(), '${w.a}', '${w.officeA}', 'topic', 'x')`,
    ];
    for (const statement of statements) {
      await expect(sql.raw(statement).execute(t.app), statement).rejects.toThrow(/permission denied/);
    }
  });

  it('keeps the insert-only triggers on under session_replication_role = replica', async () => {
    const admin = await adminClient();
    try {
      await admin.query('set session_replication_role = replica');
      await expect(admin.query(`update audit.entries set action = 'x.y'`)).rejects.toThrow(/insert-only/);
      await expect(admin.query('truncate audit.read_events')).rejects.toThrow(/insert-only/);
    } finally {
      await admin.end();
    }
  });

  it('lets no one, not even the owner, move a chain head except forward through audit.append', async () => {
    await expect(sql`update audit.chain_heads set seq = seq - 1`.execute(t.owner)).rejects.toThrow(
      /only moves forward/,
    );
    await expect(
      sql`update audit.chain_heads set seq = seq + 1, hash = ${'0'.repeat(64)}`.execute(t.owner),
    ).rejects.toThrow(/only moves forward/);
    await expect(sql`delete from audit.chain_heads`.execute(t.owner)).rejects.toThrow(/never deleted/);
  });
});

describe('reads lane', () => {
  it('records a view with the transaction’s actor and the database’s time', async () => {
    await withActor(t.app, { userId: w.officeA }, (tx) =>
      recordRead(tx, {
        companyId: w.a,
        actorRole: 'protocol_office',
        subjectType: 'topic',
        subjectId: 'T-2026-000001',
        scope: 'company',
        requestId: 'req-r1',
      }),
    );
    const row = await t.owner
      .selectFrom('audit.read_events')
      .selectAll()
      .where('request_id', '=', 'req-r1')
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ company_id: w.a, actor_id: w.officeA, subject_id: 'T-2026-000001' });
  });

  it('refuses views outside the actor’s companies or roles, and views without an actor', async () => {
    const view = {
      actorRole: 'protocol_office' as const,
      subjectType: 'topic',
      subjectId: 'T-1',
      scope: null,
    };
    await expect(
      withActor(t.app, { userId: w.officeA }, (tx) => recordRead(tx, { ...view, companyId: w.b })),
    ).rejects.toThrow(/row-level security/);
    await expect(
      withActor(t.app, { userId: w.officeA }, (tx) =>
        recordRead(tx, { ...view, companyId: w.a, actorRole: 'auditor' }),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(recordRead(t.app, { ...view, companyId: w.a })).rejects.toThrow(AuditInputError);
    await expect(
      withActor(t.app, { userId: w.officeA }, (tx) =>
        recordRead(tx, { ...view, companyId: w.a, subjectType: 'Topic card' }),
      ),
    ).rejects.toThrow(AuditInputError);
  });

  it('seals pending views into Merkle batches that verify', async () => {
    await withActor(t.app, { userId: w.curatorB }, async (tx) => {
      for (const id of ['T-2', 'T-3']) {
        await recordRead(tx, {
          companyId: w.b,
          actorRole: 'curator',
          subjectType: 'topic',
          subjectId: id,
          scope: 'company',
        });
      }
    });
    const sealed = await sealPendingReadBatches(t.app);
    expect(sealed.map((b) => [b.companyId, b.leafCount]).sort()).toEqual(
      [
        [w.a, 1],
        [w.b, 2],
      ].sort(),
    );
    expect(await sealPendingReadBatches(t.app)).toEqual([]);
    const report = await verify();
    expect(report.ok).toBe(true);
    expect(report.reads).toMatchObject({ batches: 2, sealedEvents: 3, pendingEvents: 0 });
  });

  it('splits a long run into batches of the given size', async () => {
    await withActor(t.app, { userId: w.curatorB }, async (tx) => {
      for (let i = 0; i < 5; i++) {
        await recordRead(tx, {
          companyId: w.b,
          actorRole: 'curator',
          subjectType: 'topic',
          subjectId: `T-${i}`,
          scope: null,
        });
      }
    });
    const sealed = await sealPendingReadBatches(t.app, { maxLeaves: 2 });
    expect(sealed.map((b) => b.leafCount)).toEqual([2, 2, 1]);
    expect((await verify()).ok).toBe(true);
  });

  it('waits for a view still being written instead of sealing past it', async () => {
    let inserted!: () => void;
    let release!: () => void;
    const insertedSignal = new Promise<void>((r) => {
      inserted = r;
    });
    const releaseSignal = new Promise<void>((r) => {
      release = r;
    });
    // A slow request: its view gets the lower id but commits last.
    const slow = withActor(t.app, { userId: w.curatorB }, async (tx) => {
      await recordRead(tx, {
        companyId: w.b,
        actorRole: 'curator',
        subjectType: 'topic',
        subjectId: 'SLOW',
        scope: null,
      });
      inserted();
      await releaseSignal;
    });
    await insertedSignal;
    await withActor(t.app, { userId: w.curatorB }, (tx) =>
      recordRead(tx, {
        companyId: w.b,
        actorRole: 'curator',
        subjectType: 'topic',
        subjectId: 'FAST',
        scope: null,
      }),
    );
    const sealing = sealPendingReadBatches(t.app);
    setTimeout(release, 300);
    const [, sealed] = await Promise.all([slow, sealing]);
    expect(sealed).toHaveLength(1);
    expect(sealed[0]?.leafCount).toBe(2);
    expect((await verify()).ok).toBe(true);
  });

  it('lets only the system seal, and only contiguous, exact ranges', async () => {
    await expect(
      withActor(t.app, { userId: w.officeA }, (tx) =>
        sql`select * from audit.read_events_to_seal(${w.a}::uuid, 10)`.execute(tx),
      ),
    ).rejects.toThrow(/sealed by the system/);

    await withActor(t.app, { userId: w.officeA }, async (tx) => {
      for (const id of ['G-1', 'G-2']) {
        await recordRead(tx, {
          companyId: w.a,
          actorRole: 'protocol_office',
          subjectType: 'topic',
          subjectId: id,
          scope: null,
        });
      }
    });
    const ids = await sql<{ id: string }>`
      select id::text as id from audit.read_events where company_id = ${w.a}::uuid order by id`.execute(
      t.owner,
    );
    const [sealedId, firstNew, secondNew] = ids.rows.map((r) => r.id) as [string, string, string];
    const seal = (first: string, last: string, count: number) =>
      t.app
        .transaction()
        .execute((tx) =>
          sql`select audit.seal_read_batch(${w.a}::uuid, ${first}::bigint, ${last}::bigint, ${count}::integer, ${'a'.repeat(64)})`.execute(
            tx,
          ),
        );
    await expect(seal(sealedId, secondNew, 3)).rejects.toThrow(/sealed up to/);
    await expect(seal(secondNew, secondNew, 1)).rejects.toThrow(/not sealed yet/);
    await expect(seal(firstNew, secondNew, 1)).rejects.toThrow(/does not match/);
    await expect(
      t.app
        .transaction()
        .setIsolationLevel('repeatable read')
        .execute((tx) => sql`select * from audit.read_events_to_seal(${w.a}::uuid, 10)`.execute(tx)),
    ).rejects.toThrow(/READ COMMITTED/);
    // The batch is sealed properly at the next run.
    expect((await sealPendingReadBatches(t.app)).map((b) => b.leafCount)).toEqual([2]);
  });
});

describe('checkpoints', () => {
  let firstRoot = '';

  it('anchors every chain head and read batch, writes the witness and logs the checkpoint', async () => {
    const clock = fixedClock('2026-12-12T09:00:00.000Z');
    const cp = await createCheckpoint(t.app, [new FilesystemWitness(witnessDir)], clock);
    firstRoot = cp.rootHash;
    expect(cp.witnessed).toBe(true);
    expect(cp.shortCode).toBe(shortCode(cp.rootHash));
    expect(cp.heads.map((h) => h.company_id).sort()).toEqual([w.a].sort());
    expect(cp.readBatches.length).toBeGreaterThanOrEqual(4);

    const file = path.join(witnessDir, `2026-12-12T090000.000Z-${cp.rootHash}.json`);
    const doc = JSON.parse(await readFile(file, 'utf8'));
    expect(sha256Hex(doc.body)).toBe(cp.rootHash);
    expect(JSON.parse(doc.body)).toMatchObject({ v: 1, created_at: cp.createdAt, prev_root_hash: null });
    expect((await stat(file)).mode & 0o222).toBe(0);

    const logged = await t.auditor
      .selectFrom('audit.entries')
      .selectAll()
      .where('action', '=', 'audit.checkpoint_created')
      .executeTakeFirstOrThrow();
    expect(logged).toMatchObject({
      company_id: w.root,
      actor_id: null,
      actor_role: 'system',
      subject_id: cp.anchorId,
    });
    expect(logged.after).toMatchObject({
      root_hash: cp.rootHash,
      witnesses: [{ witness: 'filesystem', ok: true }],
    });

    const report = await verify({ witnessDir });
    expect(report.problems).toEqual([]);
    expect(report.anchors.latest?.shortCode).toBe(cp.shortCode);
  });

  it('links each checkpoint to the previous one and lists only new read batches', async () => {
    const cp = await createCheckpoint(
      t.app,
      [new FilesystemWitness(witnessDir)],
      fixedClock('2026-12-12T10:00:00.000Z'),
    );
    const stored = await sql<{ body: string }>`
      select body from audit.anchors where id = ${cp.anchorId}::bigint`.execute(t.auditor);
    const body = JSON.parse(stored.rows[0]?.body ?? '');
    expect(body.prev_root_hash).toBe(firstRoot);
    expect(body.read_batches).toEqual([]);
    expect(cp.heads.map((h) => h.company_id).sort()).toEqual([w.root, w.a].sort());
    expect((await verify({ witnessDir })).ok).toBe(true);
  });

  it('records witness failures without losing the anchor, and never overwrites a witness file', async () => {
    const blocker = path.join(witnessDir, 'not-a-directory');
    await writeFile(blocker, 'x');
    const throwing: Witness = {
      name: 'broken',
      write: () => Promise.reject(new Error('unreachable')),
    };
    const good = new FilesystemWitness(witnessDir);
    const cp = await createCheckpoint(
      t.app,
      [good, new FilesystemWitness(path.join(blocker, 'sub'), 'blocked'), throwing],
      fixedClock('2026-12-12T11:00:00.000Z'),
    );
    expect(cp.witnessed).toBe(false);
    expect(cp.witnessResults.map((r) => [r.name, r.ok, r.error])).toEqual([
      ['filesystem', true, undefined],
      ['blocked', false, 'ENOTDIR'],
      ['broken', false, 'witness_threw'],
    ]);
    const stored = await sql<{ witness_results: unknown[] }>`
      select witness_results from audit.anchors where id = ${cp.anchorId}::bigint`.execute(t.auditor);
    expect(stored.rows[0]?.witness_results).toHaveLength(3);

    const again = await good.write({
      createdAt: cp.createdAt,
      rootHash: cp.rootHash,
      shortCode: cp.shortCode,
      body: '{}',
    });
    expect(again).toMatchObject({ ok: false, error: 'EEXIST' });
    const file = path.join(witnessDir, `2026-12-12T110000.000Z-${cp.rootHash}.json`);
    expect(JSON.parse(await readFile(file, 'utf8')).body).not.toBe('{}');
  });

  it('refuses anchors that do not hash, do not link, or misstate a head', async () => {
    const record = (body: string, root = sha256Hex(body), code = shortCode(root)) =>
      t.app
        .transaction()
        .execute((tx) => sql`select audit.record_anchor(${body}, ${root}, ${code}, '[]'::jsonb)`.execute(tx));
    const latest = await t.auditor
      .selectFrom('audit.anchors')
      .select('root_hash')
      .orderBy(sql`id`, 'desc')
      .executeTakeFirstOrThrow();
    const make = (prev: string | null, heads: unknown[] = []) =>
      canonicalize({
        v: 1,
        created_at: '2026-12-12T12:00:00.000Z',
        prev_root_hash: prev,
        heads,
        read_batches: [],
      });

    await expect(record(make(latest.root_hash), 'f'.repeat(64))).rejects.toThrow(/not the SHA-256/);
    await expect(record(make(latest.root_hash), undefined, 'AAAA-AAAA-AAAA-AAAA')).rejects.toThrow(
      /short_code/,
    );
    await expect(record(make(null))).rejects.toThrow(/does not follow the latest anchor/);
    await expect(
      record(make(latest.root_hash, [{ company_id: w.a, seq: '999', hash: '0'.repeat(64) }])),
    ).rejects.toThrow(/does not match the stored chain/);
    await expect(
      withActor(t.app, { userId: w.auditor }, (tx) =>
        sql`select * from audit.checkpoint_inputs()`.execute(tx),
      ),
    ).rejects.toThrow(/made by the system/);
  });
});

describe('listEntries', () => {
  beforeAll(async () => {
    // Twelve system entries on one chain: ids and seqs past one digit must still sort as numbers,
    // here and in the verifier. Fixture data, written as the owner (the seed's role): the application
    // role without an actor appends only its audit-job actions (migration 20261213150000, DL-F05).
    for (let i = 0; i < 12; i++) {
      await t.owner.transaction().execute((tx) =>
        appendAudit(tx, {
          companyId: w.b,
          action: 'access_code.locked',
          actor: { id: null, role: 'system' },
          subject: { type: 'access_code', id: null },
          after: { attempt: i },
        }),
      );
    }
  });

  it('shows an auditor at the holding every company’s entries and logs the view', async () => {
    const entries = await listEntries(t.app, auditorActor(), { limit: 200 });
    expect(new Set(entries.map((e) => e.companyId))).toEqual(new Set([w.root, w.a, w.b]));
    expect(entries).toHaveLength(3 + 3 + 12);
    expect(entries[0]).not.toHaveProperty('body');
    expect(entries[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
    const ids = entries.map((e) => BigInt(e.id));
    expect([...ids].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0))).toEqual(ids);
    const chainB = await listEntries(t.app, auditorActor(), { companyId: w.b, limit: 3 });
    expect(chainB.map((e) => e.seq)).toEqual(['12', '11', '10']);
    const older = await listEntries(t.app, auditorActor(), {
      limit: 2,
      beforeId: chainB[2]?.id ?? '',
    });
    expect(older.map((e) => e.seq)).toEqual(['9', '8']);

    // Each look at the log is itself recorded in the reads lane.
    const views = await sql<{ company_id: string; actor_id: string; subject_id: string; scope: string }>`
      select company_id::text, actor_id::text, subject_id, scope from audit.read_events
       where subject_type = 'audit_log' order by id`.execute(t.owner);
    expect(views.rows).toEqual([
      { company_id: w.root, actor_id: w.auditor, subject_id: w.root, scope: 'subtree' },
      { company_id: w.b, actor_id: w.auditor, subject_id: w.b, scope: 'company' },
      { company_id: w.root, actor_id: w.auditor, subject_id: w.root, scope: 'subtree' },
    ]);
  });

  it('pages through one company’s chain by seq', async () => {
    const page1 = await listEntries(t.app, auditorActor(), { companyId: w.a, limit: 2 });
    expect(page1.map((e) => e.seq)).toEqual(['3', '2']);
    const page2 = await listEntries(t.app, auditorActor(), { companyId: w.a, limit: 2, beforeSeq: '2' });
    expect(page2.map((e) => e.seq)).toEqual(['1']);
    await expect(listEntries(t.app, auditorActor(), { limit: 0 })).rejects.toThrow(AuditInputError);
    await expect(listEntries(t.app, auditorActor(), { limit: 5, beforeSeq: '2' })).rejects.toThrow(
      AuditInputError,
    );
  });

  it('keeps a company’s protocol office to its company and refuses roles without audit.read', async () => {
    const entries = await listEntries(t.app, officeActor(), { limit: 200 });
    expect(new Set(entries.map((e) => e.companyId))).toEqual(new Set([w.a]));
    await expect(listEntries(t.app, officeActor(), { companyId: w.b, limit: 10 })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(listEntries(t.app, curatorActor(), { limit: 10 })).rejects.toThrow(ForbiddenError);
  });
});

describe('verifyNow', () => {
  it('verifies the whole log for a holding auditor and records the result', async () => {
    const { report, entry } = await verifyNow(auditorActor(), {
      db: t.app,
      auditorUrl: t.urls.auditor,
      witnessDir,
    });
    expect(report.problems).toEqual([]);
    expect(report.ok).toBe(true);
    const row = await t.auditor
      .selectFrom('audit.entries')
      .selectAll()
      .where('company_id', '=', w.root)
      .where('seq', '=', entry.seq)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      action: 'audit.chain_verified',
      actor_id: w.auditor,
      actor_role: 'auditor',
      request_id: 'req-test',
    });
    expect(row.after).toMatchObject({ ok: true, scope: 'holding', problems: 0 });
  });

  it('lets a company’s protocol office verify only its own company', async () => {
    await expect(verifyNow(officeActor(), { db: t.app, auditorUrl: t.urls.auditor })).rejects.toThrow(
      ForbiddenError,
    );
    const { report, entry } = await verifyNow(officeActor(), {
      db: t.app,
      auditorUrl: t.urls.auditor,
      companyId: w.a,
      witnessDir,
    });
    expect(report.ok).toBe(true);
    expect(report.chains.chains).toBe(1);
    const row = await t.auditor
      .selectFrom('audit.entries')
      .select(['company_id', 'action'])
      .where('hash', '=', entry.hash)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ company_id: w.a, action: 'audit.chain_verified' });
    await expect(
      verifyNow(curatorActor(), { db: t.app, auditorUrl: t.urls.auditor, companyId: w.b }),
    ).rejects.toThrow(ForbiddenError);
  });

  describe('with the configured witness directory (no witnessDir given, as the audit screen calls it)', () => {
    const saved = process.env.AUDIT_WITNESS_DIR;
    afterEach(() => {
      if (saved === undefined) delete process.env.AUDIT_WITNESS_DIR;
      else process.env.AUDIT_WITNESS_DIR = saved;
      resetEnvForTests();
    });

    function configureWitnessDir(dir: string): void {
      process.env.AUDIT_WITNESS_DIR = dir;
      resetEnvForTests();
    }

    it('is ok when the configured witness matches the anchors', async () => {
      configureWitnessDir(witnessDir);
      const { report, entry } = await verifyNow(auditorActor(), { db: t.app, auditorUrl: t.urls.auditor });
      expect(report.problems).toEqual([]);
      expect(report.witness?.dir).toBe(witnessDir);
      const row = await t.auditor
        .selectFrom('audit.entries')
        .select('after')
        .where('hash', '=', entry.hash)
        .executeTakeFirstOrThrow();
      expect(row.after).toMatchObject({ ok: true, witness_files: report.witness?.files });
    });

    it('is not ok when the witness holds a checkpoint the database no longer has', async () => {
      // The newest checkpoint as the witness recorded it, then deleted from the database with its
      // audit entry: the database alone still verifies, the outside copy does not.
      const dir = await mkdtemp(path.join(tmpdir(), 'tema-witness-'));
      for (const name of await readdir(witnessDir)) {
        if (name.endsWith('.json')) await copyFile(path.join(witnessDir, name), path.join(dir, name));
      }
      const createdAt = '2026-12-12T12:00:00.000Z';
      const body = JSON.stringify({ v: 1, created_at: createdAt, prev_root_hash: null });
      const rootHash = sha256Hex(body);
      await new FilesystemWitness(dir).write({
        createdAt,
        rootHash,
        shortCode: shortCode(rootHash),
        body,
      });
      expect((await verify()).ok).toBe(true);

      configureWitnessDir(dir);
      const { report, entry } = await verifyNow(auditorActor(), { db: t.app, auditorUrl: t.urls.auditor });
      expect(report.ok).toBe(false);
      expect(report.problems.map((p) => p.code)).toContain('witness.anchor_missing');
      const row = await t.auditor
        .selectFrom('audit.entries')
        .select('after')
        .where('hash', '=', entry.hash)
        .executeTakeFirstOrThrow();
      expect(row.after).toMatchObject({ ok: false, scope: 'holding' });
    });

    it('fails closed when the configured witness directory cannot be read', async () => {
      configureWitnessDir(path.join(tmpdir(), `tema-witness-missing-${process.pid}-${Date.now()}`));
      const { report } = await verifyNow(officeActor(), {
        db: t.app,
        auditorUrl: t.urls.auditor,
        companyId: w.a,
      });
      expect(report.ok).toBe(false);
      expect(report.problems.map((p) => p.code)).toEqual(['witness.dir_unreadable']);
    });
  });
});

describe('concurrent appends to one chain', () => {
  // The chain head row is locked per append, so parallel transactions queue on it: seq stays
  // contiguous, every entry links to the one before, `at` never decreases along the chain, and a
  // caller at REPEATABLE READ fails with a serialization error rather than forking the chain. The
  // writers are owner connections: the locking is the same for every role (audit.append_entry), and
  // the application role without an actor may no longer append these system entries (migration
  // 20261213150000, DL-F05).
  const clients = 8;
  const perClient = 10;

  async function chainOf(companyId: string) {
    return t.auditor
      .selectFrom('audit.entries')
      .select(['seq', 'prev_hash', 'hash', 'at'])
      .where('company_id', '=', companyId)
      .orderBy('seq')
      .execute();
  }

  function systemEntry(companyId: string, n: number) {
    return {
      companyId,
      action: 'access_code.locked' as const,
      actor: { id: null, role: 'system' as const },
      subject: { type: 'access_code', id: `probe-${n}` },
    };
  }

  function expectLinked(chain: Awaited<ReturnType<typeof chainOf>>, length: number) {
    expect(chain.map((e) => Number(e.seq))).toEqual(Array.from({ length }, (_, i) => i + 1));
    chain.forEach((e, i) => {
      if (i === 0) return;
      expect(e.prev_hash).toBe(chain[i - 1]?.hash);
      expect(new Date(e.at).getTime()).toBeGreaterThanOrEqual(new Date(chain[i - 1]?.at ?? 0).getTime());
    });
  }

  it('serialises parallel READ COMMITTED transactions, the first append of a new company included', async () => {
    const companyId = await company('co-parallel', w.root);
    const pool = createDb(t.urls.owner, { max: clients + 2 });
    try {
      await Promise.all(
        Array.from({ length: clients }, (_, c) =>
          pool.transaction().execute(async (tx) => {
            for (let i = 0; i < perClient; i++)
              await appendAudit(tx, systemEntry(companyId, c * perClient + i));
          }),
        ),
      );
    } finally {
      await pool.destroy();
    }
    expectLinked(await chainOf(companyId), clients * perClient);
    const report = await verify();
    expect(report.problems).toEqual([]);
  });

  it('refuses REPEATABLE READ appends that lost the race with a serialization failure, never a fork', async () => {
    const companyId = await company('co-repeatable', w.root);
    await appendAudit(t.owner, systemEntry(companyId, 0));
    const pool = createDb(t.urls.owner, { max: clients + 2 });
    let results: PromiseSettledResult<void>[];
    try {
      results = await Promise.allSettled(
        Array.from({ length: clients }, (_, c) =>
          pool
            .transaction()
            .setIsolationLevel('repeatable read')
            .execute(async (tx) => {
              for (let i = 0; i < perClient; i++) {
                await appendAudit(tx, systemEntry(companyId, 1 + c * perClient + i));
              }
            }),
        ),
      );
    } finally {
      await pool.destroy();
    }
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    const committed = results.length - failed.length;
    expect(committed).toBeGreaterThanOrEqual(1);
    expect(failed.map((r) => (r.reason as { code?: string }).code)).toEqual(failed.map(() => '40001'));
    expectLinked(await chainOf(companyId), 1 + committed * perClient);
    expect((await verify()).problems).toEqual([]);
  });
});
