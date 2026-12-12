// Prints the request body for the Vercel "create deployment" API from the built architecture page.
//
//   node design/architecture/build.mjs
//   node design/architecture/payload.mjs | curl -sS -X POST \
//     "https://api.vercel.com/v13/deployments?teamId=$VERCEL_TEAM_ID&skipAutoDetectionConfirmation=1" \
//     -H "Authorization: Bearer $VERCEL_TOKEN" -H "Content-Type: application/json" --data-binary @-
//
// The token and team id come from the environment and are never stored in the repository.
// dist/ has sub-folders (fonts/, vendor/); text files go as UTF-8, the fonts as base64.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const TEXT = new Set(['.html', '.css', '.js', '.json', '.txt']);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

const files = walk(dist)
  .sort()
  .map((full) => {
    const file = path.relative(dist, full).split(path.sep).join('/');
    return TEXT.has(path.extname(full))
      ? { file, data: fs.readFileSync(full, 'utf8'), encoding: 'utf-8' }
      : { file, data: fs.readFileSync(full).toString('base64'), encoding: 'base64' };
  });
process.stdout.write(
  JSON.stringify({
    name: 'tema-architecture',
    files,
    projectSettings: { framework: null },
    target: 'production',
  }),
);
