// Builds the TEMA architecture page: an interactive 3D model of the system and a one-pager with
// charts below it, all from content.mjs (facts with sources) and strings.mjs (interface text).
//
//   node design/architecture/build.mjs [outDir]
//   TEMA_BRAND_DIR=<brand pack dir> node design/architecture/build.mjs [outDir]
//
// Output: dist/ (git-ignored) with index.html, style.css, the page scripts, Three.js and the fonts
// copied from node_modules, and vercel.json. No network at build time or at run time: every file
// the page loads is in the output folder.
//
// TEMA_BRAND_DIR is the optional co-brand pack, read with the prototype's loader
// (design/prototype/cobrand.mjs): with it the page shows a "Powered by" lockup and the pack's colour
// remap is applied to the generated text files. Without it the page is TEMA only. The pack lives
// outside tracked files (CLAUDE.md, rule 6).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadBrand, PackError, recolour } from '../prototype/cobrand.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const out = path.resolve(process.argv[2] || path.join(here, 'dist'));

// --- Co-brand pack (optional) --------------------------------------------------------------------

let brand;
try {
  brand = loadBrand(process.env.TEMA_BRAND_DIR, repoRoot);
} catch (err) {
  if (!(err instanceof PackError)) throw err;
  // A bad pack stops the build before the output folder is touched, with one line.
  console.error(`build.mjs: brand pack: ${err.message}`);
  process.exit(1);
}

// --- Inputs ----------------------------------------------------------------------------------------

const load = (file) => import(pathToFileURL(path.join(here, file)).href);
const content = await load('content.mjs');
const { strings, what } = await load('strings.mjs');
const page = await load('page.mjs');

const nm = (...p) => path.join(repoRoot, 'node_modules', ...p);
const THREE_FILES = [
  [nm('three', 'build', 'three.module.js'), 'vendor/three.module.js'],
  [nm('three', 'build', 'three.core.js'), 'vendor/three.core.js'],
  [nm('three', 'examples', 'jsm', 'controls', 'OrbitControls.js'), 'vendor/addons/controls/OrbitControls.js'],
  [nm('three', 'LICENSE'), 'vendor/three-LICENSE.txt'],
];

// Fonts: the application's families, self-hosted from @fontsource. Only the subsets the three
// languages need: latin and latin-ext (English, ₸), cyrillic and cyrillic-ext (Russian, Kazakh).
const SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'];
const FONTS = [
  ['geologica', [600, 700]],
  ['ibm-plex-sans', [400, 500, 600]],
  ['ibm-plex-mono', [400]],
];

/** The @fontsource CSS of one weight, reduced to our subsets and pointed at fonts/. */
function fontFaces() {
  const files = [];
  let css = '';
  for (const [pkg, weights] of FONTS) {
    for (const w of weights) {
      const src = fs.readFileSync(nm('@fontsource', pkg, `${w}.css`), 'utf8');
      for (const block of src.match(/@font-face\s*\{[^}]*\}/g) || []) {
        const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(block)?.[1];
        const subset = file && new RegExp(`^${pkg}-(.+)-${w}-normal\\.woff2$`).exec(file)?.[1];
        if (!subset || !SUBSETS.includes(subset)) continue;
        const family = /font-family:\s*'([^']+)'/.exec(block)[1];
        const range = /unicode-range:\s*([^;]+);/.exec(block)[1];
        css += `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${w};src:url(fonts/${file}) format('woff2');unicode-range:${range}}\n`;
        files.push([nm('@fontsource', pkg, 'files', file), `fonts/${file}`]);
      }
    }
  }
  return { css, files };
}

// --- Page --------------------------------------------------------------------------------------------

const lang = content.meta.defaultLang;
const builtOn = (
  process.env.SOURCE_DATE_EPOCH ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000) : new Date()
)
  .toISOString()
  .slice(0, 10);
const ctx = page.makeCtx({ content, strings, what, lang, brand, builtOn });
const esc = page.esc;

const importMap = JSON.stringify({
  imports: { three: './vendor/three.module.js', 'three/addons/': './vendor/addons/' },
});
const importMapHash = `sha256-${crypto.createHash('sha256').update(importMap).digest('base64')}`;
const fonts = fontFaces();
const preload = ['ibm-plex-sans-cyrillic-400-normal.woff2', 'geologica-cyrillic-600-normal.woff2']
  .map((f) => `<link rel="preload" href="fonts/${f}" as="font" type="font/woff2" crossorigin>`)
  .join('\n');
const modulePreload = [
  'scene.js',
  'vendor/three.module.js',
  'vendor/three.core.js',
  'vendor/addons/controls/OrbitControls.js',
]
  .map((f) => `<link rel="modulepreload" href="${f}">`)
  .join('\n');

// The tab icon, inline so that the page makes no request for /favicon.ico (base64, so that the
// SVG namespace does not appear as a URL in the page).
const favicon = `data:image/svg+xml;base64,${Buffer.from(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='#0A214F'/><rect x='10' y='10' width='12' height='12' rx='3' fill='#F2B233'/></svg>",
).toString('base64')}`;

const html = `<!doctype html>
<html lang="${lang}" dir="ltr" data-built="${builtOn}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0A214F">
<title>${esc(ctx.k('docTitle'))}</title>
<link rel="icon" href="${favicon}">
${preload}
<link rel="stylesheet" href="style.css">
<script type="importmap">${importMap}</script>
${modulePreload}
<script type="module" src="app.js"></script>
</head>
<body>
${page.renderHero(ctx)}
<main id="main">
${page.renderMain(ctx)}
</main>
</body>
</html>
`;

// Modules for the browser. content.js and strings.js are the data as JSON (no comments); the
// co-brand strings (keys starting with "brand") ship only with a brand pack.
const asModule = (mod) =>
  Object.entries(mod)
    .map(([k, v]) => `export const ${k} = ${JSON.stringify(v)};`)
    .join('\n');
const shippedStrings = brand
  ? strings
  : Object.fromEntries(Object.entries(strings).filter(([k]) => !k.startsWith('brand')));

// --- Write -------------------------------------------------------------------------------------------

const csp = [
  "default-src 'self'",
  `script-src 'self' '${importMapHash}'`,
  // No inline styles: the page has no style attributes and sets positions through the CSSOM.
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const write = (name, data) => {
  const file = path.join(out, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
// With a brand pack every generated text file goes through the colour remap.
const emit = (name, text) => write(name, brand ? recolour(text, brand.remap) : text);
const copy = (from, to) => write(to, fs.readFileSync(from));

emit('index.html', html);
emit(
  'style.css',
  `${fonts.css}\n${fs.readFileSync(path.join(here, 'style.css'), 'utf8')}\n/* Generated from content.mjs */\n${page.bandCss(content)}\n`,
);
emit('content.js', `${asModule(content)}\n`);
emit('strings.js', `${asModule({ what, strings: shippedStrings })}\n`);
for (const f of ['page', 'app', 'scene']) {
  const src = path.join(here, f === 'page' ? 'page.mjs' : `${f}.js`);
  emit(`${f}.js`, fs.readFileSync(src, 'utf8'));
}
for (const [from, to] of [...THREE_FILES, ...fonts.files]) copy(from, to);
write(
  'vercel.json',
  `${JSON.stringify(
    {
      cleanUrls: true,
      trailingSlash: false,
      headers: [
        {
          source: '/(.*)',
          headers: [
            { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
            { key: 'Content-Security-Policy', value: csp },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'no-referrer' },
            // The page uses no device feature; switch them off for it and for anything it could frame.
            {
              key: 'Permissions-Policy',
              value:
                'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=()',
            },
            { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
            { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          ],
        },
      ],
    },
    null,
    2,
  )}\n`,
);

const count = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
console.log(
  `built the architecture page (${count(out)} files)${brand ? ' with a co-brand pack' : ''} into ${out}`,
);
