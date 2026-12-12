// Applies pending migrations from db/migrations as the owner role.
import { migrate } from '../platform/dbadmin';
import { loadDotEnv } from '../platform/env';

loadDotEnv();
const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL is not set (see .env.example)');
migrate(url);
console.log('migrations applied');
