import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLE_BRAND, makePng, writePack } from './helpers/cobrand-pack';

// The architecture page build (design/architecture): a 3D model of the system and a one-pager with
// charts. The promises guarded here:
// - the build needs no network (it runs under Node's permission model without --allow-net) and
//   writes only into its output folder;
// - the page loads nothing from the network: every file it refers to is in the output, and http(s)
//   addresses appear only as links the reader clicks;
// - it is not indexed (meta tag and X-Robots-Tag header);
// - every number on the page sits under a source from content.mjs, or is page metadata (dates, the
//   commit, the source list); every source points into the repository;
// - no home paths, bidi controls or the private brand name end up in the output, and the co-brand
//   lockup appears only with a pack (fictional "Example Holding" here, CLAUDE.md rule 6).

const ROOT = path.resolve(import.meta.dirname, '..');
const ARCH = path.join(ROOT, 'design/architecture');
const BUILD = path.join(ARCH, 'build.mjs');
const BUILT_ON = '2026-12-12';
const EPOCH = String(Date.UTC(2026, 11, 12, 12) / 1000);

const scratch = mkdtempSync(path.join(tmpdir(), 'tema-architecture-'));
const cleanups: Array<() => void> = [() => rmSync(scratch, { recursive: true, force: true })];
afterAll(() => {
  for (const clean of cleanups) clean();
});

let outCount = 0;
function outDir(): string {
  outCount += 1;
  return path.join(scratch, `out-${outCount}`);
}

/** Runs the build with no network permission: reads only the repository (and the pack), writes only `out`. */
function build(out: string, brandDir?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, SOURCE_DATE_EPOCH: EPOCH };
  delete env.TEMA_BRAND_DIR;
  delete env.NODE_OPTIONS;
  if (brandDir !== undefined) env.TEMA_BRAND_DIR = brandDir;
  const area = (dir: string) => [dir, path.join(dir, '*')];
  const args = [
    '--permission',
    ...[ROOT, out, ...(brandDir ? [path.dirname(brandDir)] : [])]
      .flatMap(area)
      .map((p) => `--allow-fs-read=${p}`),
    ...area(out).map((p) => `--allow-fs-write=${p}`),
    BUILD,
    out,
  ];
  return spawnSync(process.execPath, args, { env, encoding: 'utf8' });
}

/** Every file under `dir`, as paths relative to it with forward slashes. */
function walk(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8');

// The page's own text files; vendor/ (Three.js, MIT) and fonts/ are copied as they are.
const OWN = [
  'index.html',
  'style.css',
  'app.js',
  'page.js',
  'scene.js',
  'content.js',
  'strings.js',
  'vercel.json',
];
const OWN_SCRIPTS = ['app.js', 'page.js', 'scene.js', 'content.js', 'strings.js'];
const VENDOR_SCRIPTS = [
  'vendor/three.module.js',
  'vendor/three.core.js',
  'vendor/addons/controls/OrbitControls.js',
];

interface Source {
  id: string;
  title: string;
  date: string;
  path?: string;
  url?: string;
  via?: string;
  commit?: string;
}
type SrcRef = [string, string?];
interface Tagged {
  id: string;
  tag: string | null;
  src: SrcRef[];
}
interface Content {
  meta: { defaultLang: string; asOf: string };
  sources: Source[];
  charts: Tagged[];
  kpis: Tagged[];
  ui: Record<string, string[]>;
}

const importModule = async <T>(file: string): Promise<T> =>
  (await import(pathToFileURL(path.join(ARCH, file)).href)) as T;

// --- Small HTML reader ---------------------------------------------------------------------------------

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);
const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g;

interface Open {
  tag: string;
  attrs: string;
}

/** Calls `onText` for each text node of the body with the elements it sits in. */
function eachText(html: string, onText: (text: string, open: readonly Open[]) => void): void {
  const body = html.slice(html.indexOf('<body'));
  const stack: Open[] = [];
  for (const [, close, tag, attrs = '', text] of body.matchAll(TOKEN)) {
    if (text !== undefined) {
      onText(text, stack);
    } else if (tag) {
      const name = tag.toLowerCase();
      if (close) {
        const at = stack.map((o) => o.tag).lastIndexOf(name);
        if (at >= 0) stack.length = at;
      } else if (!VOID.has(name) && !attrs.trimEnd().endsWith('/')) {
        stack.push({ tag: name, attrs });
      }
    }
  }
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}(?:="([^"]*)")?(?=[\\s/>]|$)`).exec(attrs);
  return m ? (m[1] ?? '') : null;
};

// --- Hygiene patterns, the same as tests/repo-hygiene.test.ts ------------------------------------------

const HOME_PATH = /\/(?:home|Users)\/[A-Za-z0-9._-]+\//;
const BIDI_OR_BOM = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\uFEFF]/;
const PACK_FILE = path.join(ROOT, 'docs', 'private', 'brand', 'cobrand.json');

/** The private pack's brand name as a whole-word pattern; null where the pack is absent (CI). */
function privateBrandWord(): RegExp | null {
  if (!existsSync(PACK_FILE)) return null;
  const name = String((JSON.parse(readFileSync(PACK_FILE, 'utf8')) as { name?: unknown }).name ?? '').trim();
  if (!name) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
}

/** "file:line" for each line that matches; the matched text is never printed. */
function lineHits(dir: string, files: readonly string[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    read(dir, file)
      .split('\n')
      .flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}`] : [])),
  );
}

// --- Plain build ---------------------------------------------------------------------------------------------

type BuildResult = ReturnType<typeof build>;

describe('plain build (no brand pack)', () => {
  const out = outDir();
  let result: BuildResult;
  let files: string[];
  let html: string;
  let content: Content;
  beforeAll(async () => {
    result = build(out);
    files = result.status === 0 ? walk(out) : [];
    html = result.status === 0 ? read(out, 'index.html') : '';
    content = await importModule<Content>('content.mjs');
  });

  it('succeeds without network permission and writes only into its output folder', () => {
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toMatch(/^built the architecture page \(\d+ files\) into /);
    expect(files).toEqual(expect.arrayContaining([...OWN, ...VENDOR_SCRIPTS, 'vendor/three-LICENSE.txt']));
    expect(files.filter((f) => f.startsWith('fonts/') && f.endsWith('.woff2')).length).toBeGreaterThan(0);
  });

  it('opens in the default language with the build date', () => {
    expect(content.meta.defaultLang).toBe('ru');
    expect(html).toMatch(
      new RegExp(`^<!doctype html>\\n<html lang="ru" dir="ltr" data-built="${BUILT_ON}">`),
    );
  });

  it('is not indexed: meta tag and X-Robots-Tag header', () => {
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    const vercel = JSON.parse(read(out, 'vercel.json')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const all = vercel.headers.find((h) => h.source === '/(.*)')?.headers ?? [];
    expect(all.find((h) => h.key === 'X-Robots-Tag')?.value).toMatch(/noindex/);
  });

  it('allows only its own import map as inline script, by hash', () => {
    const map = /<script type="importmap">([^<]*)<\/script>/.exec(html)?.[1] ?? '';
    const hash = `sha256-${createHash('sha256').update(map).digest('base64')}`;
    const vercel = read(out, 'vercel.json');
    expect(vercel).toContain(`script-src 'self' '${hash}'`);
    // No other inline script and no inline event handlers.
    expect(html.match(/<script(?![^>]*\bsrc=)[^>]*>/g)).toEqual(['<script type="importmap">']);
    expect(html).not.toMatch(/\son[a-z]+="/);
  });

  it('refers only to files that are in the output (HTML, import map, CSS, script imports)', () => {
    const missing: string[] = [];
    const have = (from: string, ref: string) => {
      const target = path.posix.normalize(
        path.posix.join(path.posix.dirname(from), ref.replace(/[?#].*$/, '')),
      );
      const full = path.join(out, target);
      if (target.startsWith('..') || !existsSync(full)) missing.push(`${from} -> ${ref}`);
      return full;
    };

    // HTML: src and href, except links the reader clicks (checked in the next test).
    for (const [, tag = '', attrs = ''] of html.matchAll(/<([a-z]+)\b((?:[^>"']|"[^"]*")*)>/g)) {
      for (const name of ['src', 'href']) {
        const ref = attr(attrs, name);
        if (ref === null || tag === 'a' || ref.startsWith('data:')) continue;
        have('index.html', ref);
      }
    }
    // In-page links point at elements that exist.
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const [, target] of html.matchAll(/<a\b[^>]*\shref="#([^"]*)"/g)) {
      if (!ids.has(target)) missing.push(`index.html -> #${target}`);
    }

    // Import map.
    const map = JSON.parse(/<script type="importmap">([^<]*)<\/script>/.exec(html)?.[1] ?? '{}') as {
      imports: Record<string, string>;
    };
    expect(Object.keys(map.imports).sort()).toEqual(['three', 'three/addons/']);
    for (const target of Object.values(map.imports)) have('index.html', target);

    // CSS.
    const css = read(out, 'style.css');
    const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);
    for (const ref of urls) if (!ref.startsWith('data:') && !ref.startsWith('#')) have('style.css', ref);

    // Script imports, static and dynamic: relative, or a bare name the import map resolves.
    const importsOf = (code: string) => [
      ...[...code.matchAll(/^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map(
        (m) => m[1] ?? '',
      ),
      ...[...code.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? ''),
      ...[...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1] ?? ''),
    ];
    let count = 0;
    for (const file of [...OWN_SCRIPTS, ...VENDOR_SCRIPTS]) {
      for (const spec of importsOf(read(out, file))) {
        count += 1;
        if (spec.startsWith('./') || spec.startsWith('../')) {
          have(file, spec);
        } else {
          const key = Object.keys(map.imports).find((k) =>
            k.endsWith('/') ? spec.startsWith(k) : spec === k,
          );
          if (!key) missing.push(`${file} -> ${spec} (not relative, not in the import map)`);
          else have('index.html', `${map.imports[key]}${spec.slice(key.length)}`);
        }
      }
    }
    expect(count).toBeGreaterThan(5);
    expect(missing).toEqual([]);
  });

  it('loads nothing from the network: http(s) appears only in links the reader clicks', () => {
    const anyUrl = /https?:\/\//g;
    // HTML: every address is the href of an <a>.
    const inHtml = html.match(anyUrl)?.length ?? 0;
    const inLinks = html.match(/<a\b[^>]*\shref="https:\/\/[^"]+"/g)?.length ?? 0;
    expect(inHtml).toBeGreaterThan(0);
    expect(inLinks).toBe(inHtml);
    // content.js: addresses only as the "url" of a source (rendered as links).
    const data = read(out, 'content.js');
    expect(data.match(/"url":"https:\/\/[^"]+"/g)?.length ?? 0).toBe(data.match(anyUrl)?.length ?? 0);
    // The page's code and styles name no address and use no network API.
    for (const file of ['app.js', 'page.js', 'scene.js', 'strings.js', 'style.css']) {
      const code = read(out, file);
      expect(code, file).not.toMatch(anyUrl);
      expect(code, file).not.toMatch(
        /\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|new Worker\(|importScripts/,
      );
      expect(code, file).not.toMatch(/@import\b/);
    }
  });

  it('puts every number on the page under a source or marks it as page metadata', () => {
    const known = new Set(content.sources.map((s) => s.id));
    const loose: string[] = [];
    const badIds: string[] = [];
    let numbers = 0;
    eachText(html, (text, open) => {
      // "3D" and "2D" name a kind of picture, not a quantity.
      if (!/\d/.test(text.replace(/\b[23]D\b/g, ''))) return;
      numbers += 1;
      let covered = false;
      for (const o of open) {
        if (attr(o.attrs, 'data-meta') !== null) covered = true;
        const src = attr(o.attrs, 'data-src');
        if (src === null) continue;
        const ids = src.split(/\s+/).filter(Boolean);
        if (ids.length === 0) continue;
        covered = true;
        for (const id of ids) if (!known.has(id)) badIds.push(id);
      }
      if (!covered) loose.push(`<${open.at(-1)?.tag ?? '?'}> ${text.trim().slice(0, 60)}`);
    });
    expect(numbers).toBeGreaterThan(100);
    expect(loose).toEqual([]);
    expect([...new Set(badIds)]).toEqual([]);
  });

  it('cites only sources that point into the repository', () => {
    const ids = content.sources.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const problems: string[] = [];
    for (const s of content.sources) {
      // A date the source was read or checked: "2026-12-12" or "checked 2026-12-12".
      if (!s.title || !/^(?:checked )?\d{4}-\d{2}-\d{2}$/.test(s.date))
        problems.push(`${s.id}: title or date`);
      const kinds = [s.path, s.url, s.commit].filter((v) => v !== undefined).length;
      if (kinds !== 1) problems.push(`${s.id}: needs exactly one of path, url, commit`);
      if (s.path !== undefined && !existsSync(path.join(ROOT, s.path)))
        problems.push(`${s.id}: ${s.path} is missing`);
      if (s.path?.startsWith('docs/private')) problems.push(`${s.id}: private path`);
      if (s.url !== undefined) {
        if (!s.url.startsWith('https://')) problems.push(`${s.id}: url is not https`);
        // An outside fact is recorded in the repository's research notes first (CLAUDE.md rule 2).
        const via = s.via?.split(' ')[0] ?? '';
        if (!via.startsWith('docs/research/') || !existsSync(path.join(ROOT, via))) {
          problems.push(`${s.id}: url without a research note in the repository`);
        }
      }
      if (s.commit !== undefined && !/^[0-9a-f]{7,40}$/.test(s.commit)) problems.push(`${s.id}: commit`);
    }
    expect(problems).toEqual([]);
  });

  it('labels modelled numbers as a model and draft settings as a draft', () => {
    const items = [...content.charts, ...content.kpis];
    const cites = (item: Tagged, id: string) => item.src.some(([s]) => s === id);
    const wrong = [
      ...items
        .filter((i) => cites(i, 'timeSavings') && i.tag !== 'model')
        .map((i) => `${i.id}: not tagged model`),
      ...items
        .filter((i) => cites(i, 'settings') && i.tag !== 'draft')
        .map((i) => `${i.id}: not tagged draft`),
    ];
    expect(wrong).toEqual([]);
    expect(items.some((i) => i.tag === 'model')).toBe(true);
    const chips = (tag: string) =>
      html.match(new RegExp(`<span class="tag tag-${tag}">${content.ui[tag]?.[1] ?? '\u0000'}</span>`, 'g'))
        ?.length ?? 0;
    expect(chips('model')).toBe(items.filter((i) => i.tag === 'model').length);
    expect(chips('draft')).toBe(items.filter((i) => i.tag === 'draft').length);
  });

  it('has every interface text in English, Russian and Kazakh', async () => {
    const { strings } = await importModule<{ strings: Record<string, string[]> }>('strings.mjs');
    const empty: string[] = [];
    for (const [key, v] of Object.entries({ ...content.ui, ...strings })) {
      // kkDraft is a note shown only in Kazakh.
      const need = key === 'kkDraft' ? [2] : [0, 1, 2];
      if (!Array.isArray(v) || v.length !== 3 || need.some((i) => !String(v[i] ?? '').trim()))
        empty.push(key);
    }
    expect(empty).toEqual([]);
  });

  it('has no home paths, bidi controls or byte-order marks in its own files', () => {
    expect(lineHits(out, OWN, HOME_PATH)).toEqual([]);
    expect(lineHits(out, OWN, BIDI_OR_BOM)).toEqual([]);
  });

  it.skipIf(!existsSync(PACK_FILE))('does not name the private co-brand pack’s brand (local check)', () => {
    const word = privateBrandWord();
    expect(word).not.toBeNull();
    if (word) expect(lineHits(out, OWN, word)).toEqual([]);
  });

  it('carries no co-brand lockup or strings', () => {
    expect(html).not.toMatch(/class="cb[ -]|brandline|data-k="brandPoweredBy"|Powered by/);
    // The only data: image is the inline tab icon.
    expect(html.match(/data:image\//g)).toEqual(['data:image/']);
    expect(html).toMatch(/<link rel="icon" href="data:image\/svg\+xml;base64,/);
    expect(read(out, 'strings.js')).not.toMatch(/"brand\w*":/);
  });
});

// --- Co-branded build ----------------------------------------------------------------------------------------

describe('co-branded build with a fictional pack', () => {
  const pack = writePack(
    {
      name: EXAMPLE_BRAND,
      logo: { onLight: 'navy.png', onDark: 'white.png' },
      prototype: { remap: { '#0A214F': '#123456' } },
    },
    { 'navy.png': makePng(48, 12), 'white.png': makePng(60, 15, [255, 255, 255, 255]) },
  );
  cleanups.push(pack.remove);
  const out = outDir();
  let result: BuildResult;
  let html: string;
  beforeAll(() => {
    result = build(out, pack.dir);
    html = result.status === 0 ? read(out, 'index.html') : '';
  });

  it('succeeds and says so', () => {
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('with a co-brand pack');
  });

  it('shows the "Powered by" lockup in the top bar and the footer, with the logo size', () => {
    expect(html.match(new RegExp(`alt="${EXAMPLE_BRAND}" width="60" height="15"`, 'g'))).toHaveLength(1);
    expect(html.match(new RegExp(`alt="${EXAMPLE_BRAND}" width="48" height="12"`, 'g'))).toHaveLength(1);
    expect(html.match(/data-k="brandPoweredBy">Powered by</g)).toHaveLength(2);
    expect(read(out, 'strings.js')).toContain('"brandPoweredBy":');
  });

  it('recolours the page’s own text files and leaves the vendor files alone', () => {
    for (const file of ['index.html', 'style.css', 'scene.js']) {
      expect(read(out, file), file).not.toMatch(/#0a214f(?![\da-f])/i);
    }
    expect(html).toContain('#123456');
    expect(read(out, 'vendor/three.core.js')).toBe(
      readFileSync(path.join(ROOT, 'node_modules/three/build/three.core.js'), 'utf8'),
    );
  });
});

describe('a bad brand pack', () => {
  it('stops with one line, no stack trace, and leaves the output alone', () => {
    const pack = writePack(
      { name: EXAMPLE_BRAND, logo: { onLight: 'a.png', onDark: 'b.png' } },
      { 'a.png': makePng(8, 4) },
    );
    cleanups.push(pack.remove);
    const out = outDir();
    mkdirSync(out);
    writeFileSync(path.join(out, 'MARKER'), 'kept');

    const result = build(out, pack.dir);
    expect(result.status).toBe(1);
    const lines = result.stderr.trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^build\.mjs: brand pack: .*cannot read logo\.onDark "b\.png" \(ENOENT\)$/);
    expect(readdirSync(out)).toEqual(['MARKER']);
    expect(statSync(path.join(out, 'MARKER')).size).toBe(4);
  });
});
