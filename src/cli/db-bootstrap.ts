// Creates database roles and the application database for local development and CI.
//   pnpm db:bootstrap            create roles and database if missing
//   pnpm db:bootstrap --reset    drop and recreate the database (refused in production)
import {
  createDatabase,
  databaseExists,
  databaseNameOf,
  dropDatabase,
  ensureRoles,
} from '../platform/dbadmin';
import { loadDotEnv } from '../platform/env';

loadDotEnv();

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see .env.example)`);
  return v;
}

const admin = need('DATABASE_ADMIN_URL');
const roles = {
  owner: need('DATABASE_OWNER_URL'),
  app: need('DATABASE_APP_URL'),
  auth: need('DATABASE_AUTH_URL'),
  auditor: need('DATABASE_AUDITOR_URL'),
};
const name = databaseNameOf(roles.owner);

if (process.argv.includes('--reset')) {
  if (process.env.NODE_ENV === 'production') throw new Error('--reset is refused in production');
  await dropDatabase(admin, name);
  console.log(`dropped database ${name}`);
}
await ensureRoles(admin, roles);
if (await databaseExists(admin, name)) {
  console.log(`database ${name} already exists`);
} else {
  await createDatabase(admin, name);
  console.log(`created database ${name}`);
}
