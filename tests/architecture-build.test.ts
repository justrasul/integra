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
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, chromium, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLE_BRAND, makePng, writePack } from './helpers/cobrand-pack';
import { requires } from './support/requires';

// The architecture page build (design/architecture): a 3D model of the system and a one-pager with
// charts. The promises guarded here:
// - the build needs no network (it runs under Node's permission model without --allow-net) and
//   writes only into its output folder;
// - the page loads nothing from the network: every file it refers to is in the output, and http(s)
//   addresses appear only as links the reader clicks;
// - it is not indexed (meta tag and X-Robots-Tag header);
// - every number on the page sits under a source from content.mjs, or is page metadata (dates, the
//   commit, the source list); every source points into the repository;
// - the Defence mode and the section "How it is protected" say only what the security check recorded:
//   every defence has a source and one of three statuses, a partial one states its limit, the numbers
//   shown are the numbers of content.mjs, and all of it is in the page without JavaScript; a proven or
//   partial defence lights only built blocks, and no text claims a log that nobody can change unnoticed
//   while a high finding is open;
// - in a browser (local check, skipped without Chromium) the Defence card shows what is still open on a
//   360 px phone without a scroll, and without WebGL it stays on the screen beside the attacked block;
// - the response headers allow no inline style and switch off camera, microphone, geolocation and payment;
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
type Text3 = [string, string, string];
interface Defence {
  id: string;
  status: string;
  stage?: number;
  from: string;
  at: string;
  nodeIds: string[];
  checkIds: string[];
  threat: Text3;
  defence: Text3;
  proof: Text3;
  limit: Text3 | null;
  src: SrcRef[];
}
interface Security {
  checkedOn: string;
  commit: string;
  summary: { text: Text3; src: SrcRef[] };
  disclaimer: { text: Text3; src: SrcRef[] };
  numbers: { id: string; value: number; unit: string; label: Text3; src: SrcRef[] }[];
  areas: {
    id: string;
    label: Text3;
    pass: number;
    partial: number;
    fail: number;
    notBuilt: number;
    notApplicable: number;
    src: SrcRef[];
  }[];
  defences: Defence[];
  openItems: { id: string; severity: string; text: Text3; when: Text3; src: SrcRef[] }[];
}
interface Content {
  meta: { defaultLang: string; asOf: string; langs: string[] };
  sources: Source[];
  nodes: { id: string; status: string }[];
  charts: Tagged[];
  kpis: Tagged[];
  ui: Record<string, string[]>;
  security: Security;
}
interface PageModule {
  makeCtx: (o: { content: Content; strings: unknown; what: unknown; lang: string }) => { lang: string };
}

const isText3 = (v: unknown): boolean =>
  Array.isArray(v) && v.length === 3 && v.every((t) => typeof t === 'string' && t.trim() !== '');

/** Text of the page with the character references of page.mjs `esc` resolved. */
const plainText = (t: string) =>
  t
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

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

  it('sends headers that allow no inline style and switch off the device features it never uses', () => {
    const vercel = JSON.parse(read(out, 'vercel.json')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const all = new Map(
      (vercel.headers.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]),
    );
    const csp = all.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("style-src 'self';");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    // The policy holds only if the page has no style attribute and no style element.
    expect(html).not.toMatch(/\sstyle="/);
    expect(html).not.toMatch(/<style\b/);
    for (const file of ['app.js', 'page.js', 'scene.js']) {
      expect(read(out, file), file).not.toMatch(/style="|setAttribute\(\s*['"]style['"]|cssText/);
    }
    const policy = all.get('Permissions-Policy') ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment']) {
      expect(policy, feature).toMatch(new RegExp(`(?:^|, )${feature}=\\(\\)`));
    }
    expect(all.get('X-Content-Type-Options')).toBe('nosniff');
    expect(all.get('Referrer-Policy')).toBe('no-referrer');
    expect(all.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(all.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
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
    const all: Record<string, string[]> = { ...content.ui, ...strings };
    const empty: string[] = [];
    for (const [key, v] of Object.entries(all)) {
      // kkDraft is a note shown only in Kazakh.
      const need = key === 'kkDraft' ? [2] : [0, 1, 2];
      if (!Array.isArray(v) || v.length !== 3 || need.some((i) => !String(v[i] ?? '').trim()))
        empty.push(key);
    }
    expect(empty).toEqual([]);
    // Every key the markup and the scripts ask for exists, the Defence mode and the security section included.
    const asked = new Set([
      ...[...html.matchAll(/\sdata-ka?="([A-Za-z]\w*)"/g)].map((m) => m[1] ?? ''),
      ...['app.js', 'page.js'].flatMap((file) =>
        [...read(out, file).matchAll(/\bctx\.k\('(\w+)'\)/g)].map((m) => m[1] ?? ''),
      ),
      ...[...read(out, 'page.js').matchAll(/\b(?:st|res|sev|unit)[A-Z]\w*/g)].map((m) => m[0]),
    ]);
    expect(asked.size).toBeGreaterThan(60);
    for (const key of ['defence', 'stProven', 'stPartial', 'stNotBuilt', 'secTitle', 'unitChecks']) {
      expect(asked.has(key), key).toBe(true);
    }
    expect([...asked].filter((key) => !key.startsWith('brand') && all[key] === undefined)).toEqual([]);
    // Units come in plural forms, "|"-separated: English one|other, Russian one|few|many, Kazakh one form.
    const units = Object.entries(strings).filter(([key]) => /^unit[A-Z]/.test(key));
    expect(units.length).toBeGreaterThan(0);
    for (const [key, v] of units) {
      expect(
        v.map((t) => t.split('|').length),
        key,
      ).toEqual([2, 3, 1]);
    }
  });

  it('treats a ?lang= value as a language only when it is exactly one of the three', async () => {
    const page = await importModule<PageModule>('page.mjs');
    const { strings, what } = await importModule<{ strings: unknown; what: unknown }>('strings.mjs');
    expect(content.meta.langs).toEqual(['en', 'ru', 'kk']);
    for (const lang of content.meta.langs) {
      expect(page.makeCtx({ content, strings, what, lang }).lang).toBe(lang);
    }
    // Names every object has (constructor, __proto__, toString) are not languages.
    for (const lang of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'RU', 'ru ', '', 'de']) {
      expect(page.makeCtx({ content, strings, what, lang }).lang, lang).toBe(content.meta.defaultLang);
    }
    const app = read(out, 'app.js');
    expect(app).toMatch(/C\.meta\.langs\.includes\(/);
    expect(app).not.toMatch(/LANG_TAG/);
  });

  // --- Defence mode and "How it is protected" ---------------------------------------------------------

  it('gives every defence a source, a valid status and blocks that exist in the model', () => {
    const S = content.security;
    const nodes = new Set(content.nodes.map((n) => n.id));
    const known = new Set(content.sources.map((s) => s.id));
    const record = content.sources.find((s) => s.id === 'secCheck');
    expect(record?.path).toBe('docs/security/stage-0-check.md');
    const problems: string[] = [];
    const cited = (src: SrcRef[], who: string) => {
      if (!Array.isArray(src) || src.length === 0) problems.push(`${who}: no source`);
      for (const [id, where] of src ?? []) {
        if (!known.has(id)) problems.push(`${who}: unknown source ${id}`);
        if (!where?.trim()) problems.push(`${who}: source without a place in it`);
      }
      if (!(src ?? []).some(([id]) => id === 'secCheck'))
        problems.push(`${who}: does not cite the security check`);
    };
    expect(S.defences.length).toBeGreaterThan(0);
    expect(new Set(S.defences.map((d) => d.id)).size).toBe(S.defences.length);
    for (const d of S.defences) {
      cited(d.src, d.id);
      if (!['proven', 'partial', 'not_built'].includes(d.status))
        problems.push(`${d.id}: status ${d.status}`);
      if (d.nodeIds.length === 0) problems.push(`${d.id}: no blocks`);
      for (const id of d.nodeIds) if (!nodes.has(id)) problems.push(`${d.id}: unknown block ${id}`);
      if (!d.nodeIds.includes(d.at)) problems.push(`${d.id}: stops at a block that is not one of its blocks`);
      if (d.from !== 'outside' && !nodes.has(d.from)) problems.push(`${d.id}: unknown origin ${d.from}`);
      for (const key of ['threat', 'defence', 'proof'] as const) {
        if (!isText3(d[key])) problems.push(`${d.id}: ${key} is not in three languages`);
      }
      // What holds in part, or is not built, says what is still open; what is not built names its stage.
      if (d.status !== 'proven' && !isText3(d.limit)) problems.push(`${d.id}: ${d.status} without a limit`);
      if (d.limit !== null && !isText3(d.limit)) problems.push(`${d.id}: limit is not in three languages`);
      if ((d.status === 'not_built') !== (typeof d.stage === 'number')) problems.push(`${d.id}: stage`);
      if (d.status !== 'not_built' && d.checkIds.length === 0) problems.push(`${d.id}: no check behind it`);
    }
    expect(new Set(S.openItems.map((o) => o.id)).size).toBe(S.openItems.length);
    for (const o of S.openItems) {
      cited(o.src, o.id);
      if (!['high', 'medium', 'low', 'info'].includes(o.severity)) problems.push(`${o.id}: severity`);
      if (!isText3(o.text) || !isText3(o.when)) problems.push(`${o.id}: text or when`);
    }
    for (const n of S.numbers) {
      cited(n.src, n.id);
      if (!Number.isInteger(n.value) || n.value < 0) problems.push(`${n.id}: value`);
      if (!isText3(n.label)) problems.push(`${n.id}: label`);
    }
    for (const a of S.areas) cited(a.src, a.id);
    cited(S.summary.src, 'summary');
    cited(S.disclaimer.src, 'disclaimer');
    expect(problems).toEqual([]);
    expect(isText3(S.summary.text) && isText3(S.disclaimer.text)).toBe(true);
    expect(S.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(S.commit).toMatch(/^[0-9a-f]{7,40}$/);
  });

  it('keeps the numbers of the security check consistent with each other', () => {
    const S = content.security;
    const n = (id: string) => {
      const found = S.numbers.find((x) => x.id === id);
      expect(found, id).toBeDefined();
      return found?.value ?? Number.NaN;
    };
    const sum = (key: 'pass' | 'partial' | 'fail' | 'notBuilt' | 'notApplicable') =>
      S.areas.reduce((t, a) => t + a[key], 0);
    // The chart by area adds up to the totals in the tiles.
    expect(sum('pass')).toBe(n('checks_passed'));
    expect(sum('partial')).toBe(n('checks_partial'));
    expect(sum('fail')).toBe(n('checks_failed'));
    expect(sum('notBuilt')).toBe(n('checks_not_built'));
    expect(sum('notApplicable')).toBe(n('checks_not_applicable'));
    expect(sum('pass') + sum('partial') + sum('fail') + sum('notBuilt') + sum('notApplicable')).toBe(
      n('checks_run'),
    );
    expect(n('findings_high') + n('findings_medium') + n('findings_low') + n('findings_info')).toBe(
      n('findings_total'),
    );
    expect(n('tamper_attempts_detected')).toBeLessThanOrEqual(n('tamper_attempts_tried'));
    expect(n('security_tests_passed')).toBeLessThanOrEqual(n('security_tests_run'));
  });

  it('shows the numbers of the security check exactly as content.mjs has them', () => {
    const S = content.security;
    const digits = (t: string) => t.replace(/[^\d]/g, '');
    const shown = [...html.matchAll(/<b data-num="([\w-]+)">([^<]*)<\/b>/g)].map((m) => [
      m[1],
      digits(m[2] ?? ''),
    ]);
    expect(shown.map(([id]) => id).sort()).toEqual(S.numbers.map((x) => x.id).sort());
    expect(Object.fromEntries(shown)).toEqual(
      Object.fromEntries(S.numbers.map((x) => [x.id, String(x.value)])),
    );
    // The chart: one row per area with its total and its parts, in the page's language (Russian).
    const chart = /<figure class="chart wide" id="chart-security"[\s\S]*?<\/figure>/.exec(html)?.[0] ?? '';
    for (const a of S.areas) {
      const total = a.pass + a.partial + a.fail + a.notBuilt + a.notApplicable;
      const row = new RegExp(
        `<span>${a.label[1]}</span><span class="sg-t">${total} [^<]+</span></div><svg[\\s\\S]*?</svg><ul class="skey">(.*?)</ul>`,
      ).exec(chart)?.[1];
      expect(row, a.id).toBeDefined();
      const parts = [...(row ?? '').matchAll(/<b>(\d+)<\/b>/g)].map((m) => Number(m[1]));
      expect(parts, a.id).toEqual(
        [a.pass, a.partial, a.fail, a.notBuilt, a.notApplicable].filter((v) => v > 0),
      );
    }
    // The count of defences by status, next to the cards.
    for (const status of ['proven', 'partial', 'not_built']) {
      const count = S.defences.filter((d) => d.status === status).length;
      expect(html, status).toMatch(
        new RegExp(`<li><span class="dbadge db-${status}">.*?</span> <b>${count}</b></li>`),
      );
    }
  });

  it('carries the whole security section as text, without JavaScript', () => {
    const S = content.security;
    const text = plainText(html);
    const section = text.slice(
      text.indexOf('<section class="sec" id="security"'),
      text.indexOf('id="journey"'),
    );
    expect(section.length).toBeGreaterThan(1000);
    // It says what the check is: internal, by automated probes, not a penetration test, not a certificate.
    expect(S.disclaimer.text[0]).toMatch(/internal check/i);
    expect(S.disclaimer.text[0]).toMatch(/not an external penetration test and not a certificate/i);
    expect(section).toContain(S.disclaimer.text[1]);
    expect(section).toContain(S.summary.text[1]);
    expect(section).toContain(S.commit);
    expect(section).toContain('docs/security/stage-0-check.md');
    S.defences.forEach((d, i) => {
      for (const t of [d.threat, d.defence, d.proof, ...(d.limit ? [d.limit] : [])]) {
        expect(section, d.id).toContain(t[1]);
      }
      expect(section, d.id).toContain(`<article class="dcard dcard-${d.status}" id="def-${d.id}"`);
      expect(section, d.id).toContain(`data-defence="${i}" hidden`);
    });
    for (const o of S.openItems) {
      expect(section, o.id).toContain(o.text[1]);
      expect(section, o.id).toContain(o.when[1]);
      expect(section, o.id).toContain(`class="sev sev-${o.severity}"`);
    }
    // The Defence mode is also in the text version of the model.
    const list = text.slice(text.indexOf('class="tl tl-def"'), text.indexOf('id="sources"'));
    for (const d of S.defences) expect(list, d.id).toContain(d.threat[1]);
    // Without JavaScript nothing that needs it is shown, and a hidden element stays hidden.
    const css = read(out, 'style.css');
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
    expect(css).toMatch(/@media\s*\(scripting:\s*none\)/);
  });

  it('opens the Defence mode from the hero, next to the journey', () => {
    expect(html).toMatch(
      /<button type="button" class="btn-play" id="play">[\s\S]*?<\/button><button type="button" class="btn-ghost btn-defence" id="defence-btn">/,
    );
    expect(html).toMatch(/<div class="journey-card defence-card" id="dcard" hidden>/);
    const app = read(out, 'app.js');
    for (const id of ['#defence-btn', '#dc-prev', '#dc-next', '#dc-play', '#dc-close']) {
      expect(app, id).toContain(`$('${id}')`);
    }
  });

  it('claims no log that nobody can change unnoticed while a high finding is open', async () => {
    // The record's high finding (DL-F01) is that whoever runs the server can rewrite the log with its
    // witness and the checker still answers "verified". Until it is closed, the page may say only what
    // is built: changes by the application and by ordinary users are detected.
    if (!content.security.openItems.some((o) => o.severity === 'high')) return;
    const { strings, what } = await importModule<{ strings: unknown; what: unknown }>('strings.mjs');
    const text = `${JSON.stringify([content, strings, what])}\n${plainText(html)}`;
    const absolute = [
      /nobody can (?:change|alter|edit|rewrite)\b[^."]*\bunnoticed/i,
      /\bany (?:change|edit) (?:shows up|is caught)/i,
      /никто не может[^."]*незаметно/i,
      /нельзя незаметно (?:изменить|переписать)/i,
      /білдірмей өзгертуге болмайтын/i,
      /ешкім[^."]*білдірмей/i,
    ];
    expect(absolute.filter((re) => re.test(text)).map(String)).toEqual([]);
  });

  it('lights only built blocks in a defence that is proven or holds in part', () => {
    // A planned or unfinished block next to a "Proven by test" or "Holds in part" shield would show
    // something that does not exist yet as part of a working defence.
    const status = new Map(content.nodes.map((n) => [n.id, n.status]));
    const wrong = content.security.defences.flatMap((d) =>
      d.status === 'not_built'
        ? []
        : [...d.nodeIds, d.from]
            .filter((id) => id !== 'outside' && status.get(id) !== 'built')
            .map((id) => `${d.id}: ${id} is ${status.get(id)}`),
    );
    expect(wrong).toEqual([]);
  });

  it('has no home paths, bidi controls or byte-order marks in its own files', () => {
    expect(lineHits(out, OWN, HOME_PATH)).toEqual([]);
    expect(lineHits(out, OWN, BIDI_OR_BOM)).toEqual([]);
  });

  it.skipIf(!requires('private-pack'))(
    'does not name the private co-brand pack’s brand (local check)',
    () => {
      const word = privateBrandWord();
      expect(word).not.toBeNull();
      if (word) expect(lineHits(out, OWN, word)).toEqual([]);
    },
  );

  it('carries no co-brand lockup or strings', () => {
    expect(html).not.toMatch(/class="cb[ -]|brandline|data-k="brandPoweredBy"|Powered by/);
    // The only data: image is the inline tab icon.
    expect(html.match(/data:image\//g)).toEqual(['data:image/']);
    expect(html).toMatch(/<link rel="icon" href="data:image\/svg\+xml;base64,/);
    expect(read(out, 'strings.js')).not.toMatch(/"brand\w*":/);
  });
});

// --- The Defence card in a browser (local check) ------------------------------------------------------------
// On a phone the card must show what is still open without a scroll, and without WebGL it must stay on the
// screen and leave the block where the attack is stopped visible. This needs Playwright's Chromium
// (`pnpm exec playwright install chromium`) or TEMA_TEST_CHROMIUM pointing at another Chromium build; where
// neither exists, as in CI's unit-test job, the block is skipped.

function chromiumBinary(): string | null {
  const own = chromium.executablePath();
  if (existsSync(own)) return own;
  const other = process.env.TEMA_TEST_CHROMIUM;
  return other && existsSync(other) ? other : null;
}
const CHROMIUM = chromiumBinary();

/** Serves a build folder with the headers of its vercel.json (the page's own CSP included). */
function serve(dir: string): Promise<{ url: string; close: () => void }> {
  const rules =
    (
      JSON.parse(read(dir, 'vercel.json')) as {
        headers?: { source: string; headers: { key: string; value: string }[] }[];
      }
    ).headers ?? [];
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
    '.txt': 'text/plain',
  };
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url ?? '/', 'http://page').pathname);
    const file = path.join(dir, name.endsWith('/') ? `${name}index.html` : name);
    if (!file.startsWith(dir + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    for (const r of rules) {
      if (new RegExp(`^${r.source.replace(/\(\.\*\)/g, '.*')}$`).test(name)) {
        for (const h of r.headers) res.setHeader(h.key, h.value);
      }
    }
    res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}

interface CardState {
  step: string;
  no3d: boolean;
  cardTop: number;
  cardBottom: number;
  viewport: number;
  /** Pixels of the "Still open" row inside the visible part of the card; null without a limit. */
  limitShown: number | null;
  scrolls: boolean;
  cue: boolean;
  play: string;
  target: { top: number; bottom: number; underCard: boolean } | null;
}

/** Opens the Defence mode and reads the card at each of its steps. */
async function stepThrough(page: Page, touch: boolean, count: number): Promise<CardState[]> {
  const press = (sel: string) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
  const states: CardState[] = [];
  await press('#defence-btn');
  for (let i = 0; i < count; i += 1) {
    if (i > 0) await press('#dc-next');
    // Let the layout and any scroll of the page settle.
    await page.waitForTimeout(150);
    states.push(
      await page.evaluate(() => {
        const box = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
        const card = box('#dcard') as DOMRect;
        const body = box('#dc-body') as DOMRect;
        const limit = box('#dc-body .df-l');
        const at = box('#fallback-svg a.fb-at');
        const scroller = document.querySelector('#dc-body') as HTMLElement;
        const top = Math.max(body.top, card.top, 0);
        const bottom = Math.min(body.bottom, card.bottom, innerHeight);
        return {
          step: document.querySelector('#dc-step')?.textContent ?? '',
          no3d: document.querySelector('.hero')?.classList.contains('no-3d') ?? false,
          cardTop: card.top,
          cardBottom: card.bottom,
          viewport: innerHeight,
          limitShown: limit ? Math.max(0, Math.min(limit.bottom, bottom) - Math.max(limit.top, top)) : null,
          scrolls: scroller.scrollHeight > scroller.clientHeight + 8,
          cue: !(document.querySelector('#dc-more') as HTMLElement).hidden,
          play: document.querySelector('#dc-play')?.getAttribute('aria-label') ?? '',
          target: at && {
            top: at.top,
            bottom: at.bottom,
            underCard: !(
              at.right <= card.left ||
              at.left >= card.right ||
              at.bottom <= card.top ||
              at.top >= card.bottom
            ),
          },
        };
      }),
    );
  }
  return states;
}

// Skipped with the reason printed where no Chromium exists; in CI that is the check job only (declared in
// tests/support/here-only.json), and the e2e job runs this file with Chromium installed.
describe.skipIf(!requires('chromium'))('the Defence card in a browser (local check)', () => {
  const out = outDir();
  const LIMIT_LINE = 34; // the "Still open" label and the first line of its text
  let site: { url: string; close: () => void };
  let withGl: Browser;
  let withoutGl: Browser;
  let playLabel: Record<string, string>;
  const errors: string[] = [];
  let defences = 0;

  beforeAll(async () => {
    expect(build(out).status).toBe(0);
    site = await serve(out);
    const executablePath = CHROMIUM ?? undefined;
    withGl = await chromium.launch({
      executablePath,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
    withoutGl = await chromium.launch({ executablePath, args: ['--disable-gpu', '--disable-3d-apis'] });
    const { strings } = await importModule<{ strings: { playDefence: Text3 } }>('strings.mjs');
    const [en, ru, kk] = strings.playDefence;
    playLabel = { en, ru, kk };
    defences = (await importModule<Content>('content.mjs')).security.defences.length;
  }, 120_000);

  afterAll(async () => {
    await withGl?.close();
    await withoutGl?.close();
    site?.close();
  });

  async function open(browser: Browser, width: number, height: number, lang: string, reduce = false) {
    const touch = width < 600;
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    });
    const page = await context.newPage();
    const where = `${width}x${height} ${lang}`;
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${where}: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`${where}: ${e.message}`));
    await page.goto(`${site.url}/?lang=${lang}`, { waitUntil: 'networkidle' });
    return { page, touch, close: () => context.close() };
  }

  it('shows what is still open on a 360 × 740 phone without a scroll, in every language', async () => {
    for (const lang of ['ru', 'kk', 'en']) {
      const { page, touch, close } = await open(withGl, 360, 740, lang);
      const states = await stepThrough(page, touch, defences);
      await close();
      for (const s of states) {
        const at = `${lang} ${s.step}`;
        if (s.limitShown !== null) expect(s.limitShown, at).toBeGreaterThanOrEqual(LIMIT_LINE);
        expect(s.cardTop, at).toBeGreaterThanOrEqual(0);
        expect(s.cardBottom, at).toBeLessThanOrEqual(s.viewport);
        // Where the text goes on under the edge of the card, the cue "More below" says so.
        if (s.scrolls) expect(s.cue, at).toBe(true);
        expect(s.play, at).toBe(playLabel[lang]);
      }
    }
    expect(errors).toEqual([]);
  }, 120_000);

  it('keeps the card on the screen and the attacked block above it without WebGL', async () => {
    for (const [width, height] of [
      [360, 740],
      [390, 844],
      [1440, 900],
    ] as const) {
      const { page, touch, close } = await open(withoutGl, width, height, 'ru', true);
      const states = await stepThrough(page, touch, defences);
      await close();
      for (const s of states) {
        const at = `${width}x${height} ${s.step}`;
        expect(s.no3d, at).toBe(true);
        expect(s.cardTop, at).toBeGreaterThanOrEqual(0);
        expect(s.cardBottom, at).toBeLessThanOrEqual(s.viewport);
        if (s.limitShown !== null) expect(s.limitShown, at).toBeGreaterThanOrEqual(LIMIT_LINE);
        expect(s.target, at).not.toBeNull();
        expect(s.target?.top, at).toBeGreaterThanOrEqual(0);
        expect(s.target?.bottom, at).toBeLessThanOrEqual(s.viewport);
        expect(s.target?.underCard, at).toBe(false);
      }
    }
    expect(errors).toEqual([]);
  }, 120_000);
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
