// Prints the request body for the Vercel "create deployment" API from the built site.
//
//   node design/prototype/build.mjs
//   node design/prototype/payload.mjs | curl -sS -X POST \
//     "https://api.vercel.com/v13/deployments?teamId=$VERCEL_TEAM_ID&skipAutoDetectionConfirmation=1" \
//     -H "Authorization: Bearer $VERCEL_TOKEN" -H "Content-Type: application/json" --data-binary @-
//
// The token and team id come from the environment and are never stored in the repository.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const files = fs
  .readdirSync(dist)
  .map((file) => ({ file, data: fs.readFileSync(path.join(dist, file), 'utf8'), encoding: 'utf-8' }));
process.stdout.write(
  JSON.stringify({ name: 'tema-demo', files, projectSettings: { framework: null }, target: 'production' }),
);
