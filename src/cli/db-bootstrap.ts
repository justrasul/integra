// Creates database roles and the application database for local development and CI.
//   pnpm db:bootstrap            create the six roles and the database if missing, and let every
//                                login role connect to it (also to a database made before the role)
//   pnpm db:bootstrap --reset    drop and recreate the database, and empty the development witness
//                                directory (refused unless TEMA_DEPLOYMENT is development, test or demo)
import {
  clearWitnessFiles,
  createDatabase,
  databaseExists,
  databaseNameOf,
  dropDatabase,
  ensureRoles,
  grantConnect,
  resetRefusal,
} from '../platform/dbadmin';
import { loadDotEnv } from '../platform/env';

loadDotEnv();

function need(name: string, why = ''): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see .env.example)${why}`);
  return v;
}

const admin = need('DATABASE_ADMIN_URL');
const roles = {
  owner: need('DATABASE_OWNER_URL'),
  app: need('DATABASE_APP_URL'),
  auth: need('DATABASE_AUTH_URL'),
  auditor: need('DATABASE_AUDITOR_URL'),
  // The pipeline role has its own URL and password; it never falls back to the application role
  // (docs/plans/stage-1.md §E.1).
  worker: need(
    'DATABASE_WORKER_URL',
    ': the worker role tema_worker needs its own URL and password; it never uses the application role',
  ),
  // The job queue's role: pg-boss and the outbox dispatcher (migration 20261213160000).
  queue: need(
    'DATABASE_QUEUE_URL',
    ': the queue role tema_queue needs its own URL and password; it never uses the application role',
  ),
};
const name = databaseNameOf(roles.owner);

if (process.argv.includes('--reset')) {
  const refusal = resetRefusal(process.env);
  if (refusal) {
    console.error(`--reset refused: ${refusal}. The database ${name} was not dropped.`);
    process.exit(2);
  }
  await dropDatabase(admin, name);
  console.log(`dropped database ${name}`);
  const witnessDir = process.env.AUDIT_WITNESS_DIR ?? '.data/witness';
  const removed = await clearWitnessFiles(witnessDir);
  if (removed > 0) console.log(`removed ${removed} witness files of the dropped database from ${witnessDir}`);
}
await ensureRoles(admin, roles);
if (await databaseExists(admin, name)) {
  await grantConnect(admin, name);
  console.log(`database ${name} already exists`);
} else {
  await createDatabase(admin, name);
  console.log(`created database ${name}`);
}
