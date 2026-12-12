import pg from 'pg';
import { e2eEnv, onE2eDatabase } from './env';

// Read-only look into the e2e database, for assertions the interface cannot show (for example that a
// refused request wrote nothing). Connects with the administrative URL, so row-level security does
// not hide anything from the check. Never used to arrange state: the specs act through the browser.

export async function queryE2e<R extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<R[]> {
  const admin = e2eEnv('http://localhost').DATABASE_ADMIN_URL;
  const client = new pg.Client({ connectionString: onE2eDatabase(admin) });
  await client.connect();
  try {
    await client.query('set default_transaction_read_only = on');
    return (await client.query<R>(text, values)).rows;
  } finally {
    await client.end();
  }
}
