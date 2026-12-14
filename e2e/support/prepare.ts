// Prepares the dedicated end-to-end database (tema_e2e) and the state the specs read.
//   pnpm e2e:prepare        alone; `pnpm e2e` runs it as the first part of its web server command
//
// 1. Drops and recreates tema_e2e (never any other database), applies the migrations as the owner.
// 2. Runs the demo seed (fictional holding, demo accounts with a second factor, one open access code).
// 3. Adds one fixture the seed has no reason to create: a staff member who has not turned on a second
//    factor yet. Created as the seed creates staff (library sign-up; employee kind with `user.created`
//    by the system in the same transaction), the role granted by the protocol office through the
//    access module (audited by the module). And a second open access code from curator A for the
//    consent v3 spec, issued through the access module.
// 4. Exports to .data/e2e/state.json (git-ignored): the open access code (printed once by the seed,
//    only its hash is stored), each demo staff account's one-time-code key as an authenticator app
//    holds it (checked against the demo helper currentTotp), the demo password, the ids of the
//    fictional companies and departments, and the seeded topics' IDs by spec key (slice 1.4).
// 5. Verifies every audit chain with the independent verifier; the run fails if any chain is broken.
//
// Refused in production: the seed refuses NODE_ENV=production, and the database name is checked.

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { APP_URL, E2E_DATABASE, e2eEnv, STATE_DIR, STATE_FILE, WITNESS_DIR } from './env';
import type { AccountKey, E2eAccount, E2eState, TotpKey } from './state';
import { totp } from './totp';

const NEW_STAFF = {
  email: 'new.staff@example.com',
  displayName: 'Demo New Staff Member',
  companyCode: 'demo-construction',
  departmentCode: 'legal',
} as const;

function log(line: string): void {
  process.stdout.write(`e2e prepare: ${line}\n`);
}

async function main(): Promise<void> {
  const started = Date.now();
  // Set before any application module reads the environment (they are imported below, after this).
  const e = e2eEnv(process.env.APP_BASE_URL ?? APP_URL);
  Object.assign(process.env, e);
  if (process.env.NODE_ENV === 'production') throw new Error('refused: NODE_ENV is production');

  const { createDatabase, databaseNameOf, dropDatabase, ensureRoles, migrate } = await import(
    '@/platform/dbadmin'
  );
  const urls = {
    owner: e.DATABASE_OWNER_URL,
    app: e.DATABASE_APP_URL,
    auth: e.DATABASE_AUTH_URL,
    auditor: e.DATABASE_AUDITOR_URL,
    worker: e.DATABASE_WORKER_URL,
    queue: e.DATABASE_QUEUE_URL,
  };
  for (const url of Object.values(urls)) {
    if (databaseNameOf(url) !== E2E_DATABASE) throw new Error(`refused: a URL does not name ${E2E_DATABASE}`);
  }

  await ensureRoles(e.DATABASE_ADMIN_URL, urls);
  await dropDatabase(e.DATABASE_ADMIN_URL, E2E_DATABASE);
  await createDatabase(e.DATABASE_ADMIN_URL, E2E_DATABASE);
  migrate(urls.owner);
  await rm(WITNESS_DIR, { recursive: true, force: true });
  await mkdir(WITNESS_DIR, { recursive: true });
  await rm(STATE_FILE, { force: true });
  log(`database ${E2E_DATABASE} recreated and migrated`);

  const { formatSeedSummary, seedDemo } = await import('@/modules/demo/seed');
  const summary = await seedDemo({
    urls,
    secret: e.AUTH_SECRET,
    baseURL: e.APP_BASE_URL,
    witnessDir: WITNESS_DIR,
  });
  if (summary.outcome !== 'seeded' || !summary.openAccessCode || !summary.verification.ok) {
    throw new Error(`the demo seed did not complete:\n${formatSeedSummary(summary)}`);
  }
  log(`seeded (${summary.counts.users} users, ${summary.verification.entries} audit entries)`);

  const { symmetricDecrypt } = await import('better-auth/crypto');
  const { createAuthPool, createAuthRuntime, grantMembership, issueAccessCode, loadActor } = await import(
    '@/modules/access'
  );
  const { appendAudit } = await import('@/modules/audit');
  const { createDb, sql } = await import('@/platform/db');
  const { currentTotp, demoAccounts, demoPassword } = await import('@/modules/demo');
  const { verifyAll } = await import('@/cli/audit-verifier');
  const pg = (await import('pg')).default;

  const owner = createDb(urls.owner, { max: 2 });
  const app = createDb(urls.app, { max: 2 });
  const runtime = createAuthRuntime({
    pool: createAuthPool(urls.auth),
    secret: e.AUTH_SECRET,
    baseURL: e.APP_BASE_URL,
    rateLimit: false,
  });
  try {
    const password = demoPassword();
    const companyRows = await sql<{ id: string; code: string }>`
      select id, code from tema.companies order by code`.execute(owner);
    const companies = Object.fromEntries(companyRows.rows.map((r) => [r.code, r.id]));
    const departmentRows = await sql<{ id: string; code: string; company_code: string }>`
      select d.id, d.code, c.code as company_code
        from tema.departments d join tema.companies c on c.id = d.company_id
       order by c.code, d.code`.execute(owner);
    const departments = Object.fromEntries(
      departmentRows.rows.map((r) => [`${r.company_code}/${r.code}`, r.id]),
    );
    const need = (map: Record<string, string>, key: string): string => {
      const id = map[key];
      if (!id) throw new Error(`${key} is not seeded`);
      return id;
    };

    // Demo accounts and the keys their authenticator apps hold.
    const context = await runtime.auth.$context;
    const accounts: Partial<Record<AccountKey, E2eAccount>> = {};
    for (const a of await demoAccounts({ runtime })) {
      let key: TotpKey | null = null;
      if (a.staff && a.twoFactorEnabled) {
        const stored = await sql<{ secret: string }>`
          select secret from tema.auth_two_factors where user_id = ${a.userId}::uuid`.execute(runtime.authDb);
        const encrypted = stored.rows[0]?.secret;
        if (stored.rows.length !== 1 || !encrypted) throw new Error(`no single TOTP secret for ${a.email}`);
        const secret = await symmetricDecrypt({ key: context.secretConfig, data: encrypted });
        if (secret.startsWith('base32:')) throw new Error(`unexpected imported Base32 secret for ${a.email}`);
        const now = Date.now();
        const expected = await currentTotp(a.userId, { runtime, now });
        key = {
          keyHex: Buffer.from(secret, 'utf8').toString('hex'),
          digits: expected.digits,
          period: expected.period,
        };
        if (totp(key, now) !== expected.code) {
          throw new Error(`the exported key of ${a.email} does not give the demo helper's code`);
        }
      }
      accounts[a.key] = { email: a.email, userId: a.userId, totp: key };
    }
    const protocolOffice = accounts.protocol_office;
    if (!protocolOffice) throw new Error('the protocol office account is missing');

    // Fixture: a staff member without a second factor yet.
    const created = await runtime.auth.api.signUpEmail({
      body: { name: NEW_STAFF.displayName, email: NEW_STAFF.email, password },
    });
    const newStaffId = created.user.id;
    await owner.transaction().execute(async (tx) => {
      await tx.updateTable('tema.users').set({ kind: 'employee' }).where('id', '=', newStaffId).execute();
      await appendAudit(tx, {
        companyId: need(companies, 'demo-holding'),
        action: 'user.created',
        actor: { id: null, role: 'system' },
        subject: { type: 'user', id: newStaffId },
        after: { kind: 'employee', sponsor_id: null, locale: 'en' },
      });
    });
    const poActor = await loadActor(app, protocolOffice.userId);
    if (!poActor) throw new Error('the protocol office cannot act');
    await grantMembership(app, poActor, {
      userId: newStaffId,
      role: 'department_member',
      companyId: need(companies, NEW_STAFF.companyCode),
      departmentId: need(departments, `${NEW_STAFF.companyCode}/${NEW_STAFF.departmentCode}`),
      maxConfidentiality: 1,
    });
    accounts.staff_without_2fa = { email: NEW_STAFF.email, userId: newStaffId, totp: null };
    log(`fixture: ${NEW_STAFF.email}, department member without a second factor`);

    // Fixture: a second access code, so the consent v3 spec joins without using join-by-code's code.
    const curatorA = accounts.curator_a ? await loadActor(app, accounts.curator_a.userId) : null;
    if (!curatorA) throw new Error('curator A cannot act');
    const consentCode = await issueAccessCode(app, curatorA, {
      companyId: need(companies, 'demo-construction'),
      label: 'Demo partner: consent check',
      locale: null,
    });
    log('fixture: a second open access code from curator A');
    // Fixture: a third one, so the withdrawal case of submit-text joins a fresh author of its own.
    const withdrawalCode = await issueAccessCode(app, curatorA, {
      companyId: need(companies, 'demo-construction'),
      label: 'Demo partner: withdrawal check',
      locale: null,
    });
    log('fixture: a third open access code from curator A');

    const client = new pg.Client({ connectionString: urls.auditor });
    await client.connect();
    try {
      const report = await verifyAll(client);
      if (!report.ok) {
        const first = report.problems.slice(0, 5).map((p) => `${p.code}: ${p.message}`);
        throw new Error(`audit chains do not verify after preparation:\n${first.join('\n')}`);
      }
      log(`audit chains verified (${report.chains.chains} chains, ${report.chains.entries} entries)`);
    } finally {
      await client.end().catch(() => undefined);
    }

    const state: E2eState = {
      preparedAt: new Date().toISOString(),
      database: E2E_DATABASE,
      password,
      openAccessCode: summary.openAccessCode,
      consentAccessCode: consentCode.code,
      withdrawalAccessCode: withdrawalCode.code,
      accounts: accounts as Record<AccountKey, E2eAccount>,
      companies,
      departments,
      topics: summary.topics,
    };
    await mkdir(STATE_DIR, { recursive: true });
    await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    log(`state written to ${STATE_FILE} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } finally {
    await Promise.allSettled([owner.destroy(), app.destroy(), runtime.authDb.destroy()]);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`e2e prepare failed: ${(error as Error).stack ?? String(error)}\n`);
  process.exit(1);
});
