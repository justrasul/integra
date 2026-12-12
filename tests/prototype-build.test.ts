import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadBrand, recolour } from '../design/prototype/cobrand.mjs';
import { EXAMPLE_BRAND, makePng, writePack } from './helpers/cobrand-pack';

// The clickable prototype build (design/prototype). Two promises are guarded here:
// - without a brand pack the build is byte for byte the plain TEMA site it was before packs existed;
// - with a pack the build adds the lockup and recolours every file, and a bad pack fails with one
//   clear line and leaves the output folder alone.
// Packs here are fictional ("Example Holding"); the real one never enters tracked files (rule 6).

const ROOT = path.resolve(import.meta.dirname, '..');
const PROTOTYPE = path.join(ROOT, 'design/prototype');
const BUILD = path.join(PROTOTYPE, 'build.mjs');
const EXPECTED = path.join(import.meta.dirname, 'fixtures/prototype/plain-build.sha256');

const scratch = mkdtempSync(path.join(tmpdir(), 'tema-prototype-'));
const cleanups: Array<() => void> = [() => rmSync(scratch, { recursive: true, force: true })];
afterAll(() => {
  for (const clean of cleanups) clean();
});

let outCount = 0;
function outDir(): string {
  outCount += 1;
  return path.join(scratch, `out-${outCount}`);
}

function build(out: string, brandDir?: string) {
  const env = { ...process.env };
  delete env.TEMA_BRAND_DIR;
  if (brandDir !== undefined) env.TEMA_BRAND_DIR = brandDir;
  return spawnSync(process.execPath, [BUILD, out], { env, encoding: 'utf8' });
}

const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8');
const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

describe('recolour', () => {
  const remap = { '#0C2C3A': '#0A214F', '#06151C': '#07122A', '#112233': '#AABBCC' };
  it.each([
    ['color:#0C2C3A;', 'color:#0A214F;'],
    ['color:#0c2c3a;', 'color:#0a214f;'],
    ["bg: '#0C2C3A'", "bg: '#0A214F'"],
    ['#123', '#AABBCC'],
    ['#112233', '#AABBCC'],
    ['#123;#112;', '#AABBCC;#112;'],
    ['x #123 y', 'x #AABBCC y'],
    ['a #abc', 'a #abc'],
    ['b:#1234', 'b:#AABBCC44'],
    ['d:#0C2C3A80', 'd:#0A214F80'],
    ['e:#0c2c3a80', 'e:#0a214f80'],
    ['f:#0C2C3A0', 'f:#0C2C3A0'],
    ['g:#123x', 'g:#123x'],
    ['rgba(6, 21, 28, 0.45)', 'rgba(7, 18, 42, 0.45)'],
    ['rgb(6,21,28)', 'rgb(7,18,42)'],
    ['RGB(6 21 28 / 50%)', 'RGB(7 18 42 / 50%)'],
    ['rgba(6, 21,28,.5)', 'rgba(7, 18,42,.5)'],
    ['rgb(6, 21, 280)', 'rgb(6, 21, 280)'],
    ['&#123; &#x1F;', '&#123; &#x1F;'],
    ['href="#0C2C3A-x"', 'href="#0C2C3A-x"'],
    ['"#c77a…02"', '"#c77a…02"'],
    ['data:image/png;base64,AAAA', 'data:image/png;base64,AAAA'],
  ])('%s -> %s', (input, output) => {
    expect(recolour(input, remap)).toBe(output);
  });

  it('returns the text unchanged with an empty remap', () => {
    expect(recolour('#0C2C3A rgb(6, 21, 28)', {})).toBe('#0C2C3A rgb(6, 21, 28)');
  });
});

type BuildResult = ReturnType<typeof build>;

describe('plain build (no brand pack)', () => {
  const out = outDir();
  let result: BuildResult;
  beforeAll(() => {
    result = build(out);
  });

  it('succeeds', () => {
    expect(result.status, result.stderr).toBe(0);
  });

  it('is byte for byte the committed plain build', () => {
    const expected = new Map(
      readFileSync(EXPECTED, 'utf8')
        .trim()
        .split('\n')
        .map((line): [string, string] => {
          const [hash = '', file = ''] = line.split(/\s+/);
          return [file, hash];
        }),
    );
    const actual = new Map(readdirSync(out).map((file) => [file, sha256(path.join(out, file))] as const));
    const changed = [...new Set([...expected.keys(), ...actual.keys()])]
      .filter((file) => expected.get(file) !== actual.get(file))
      .sort();
    // If a screen, site.mjs, runtime.js or shell.css changed on purpose, refresh the list:
    //   node design/prototype/build.mjs /tmp/plain && (cd /tmp/plain && sha256sum *) > tests/fixtures/prototype/plain-build.sha256
    expect(changed, `plain build differs from ${path.relative(ROOT, EXPECTED)}`).toEqual([]);
  });

  it('carries no co-brand markup, strings or recolouring', () => {
    expect(read(out, 'shell.css')).toBe(read(PROTOTYPE, 'shell.css'));
    expect(read(out, 'runtime.js')).toBe(read(PROTOTYPE, 'runtime.js'));
    expect(read(out, 'site.js')).not.toMatch(/"brand\w*":/);
    expect(existsSync(path.join(out, 'brand.html'))).toBe(false);
    for (const file of readdirSync(out).filter((f) => f.endsWith('.html'))) {
      const html = read(out, file);
      expect(html, file).not.toMatch(/cb-|ts-cobrand|data:image|href="brand"/);
    }
  });
});

describe('co-branded build with a fictional pack', () => {
  const book = '<!doctype html><p style="color:#0c2c3a;background:rgb(6, 21, 28)">Brand book</p>\n';
  const pack = writePack(
    {
      name: EXAMPLE_BRAND,
      logo: { onLight: 'navy.png', onDark: 'white.png' },
      prototype: { remap: { '#0C2C3A': '#123456', '#06151C': '#010203' }, brandbook: 'book.html' },
    },
    {
      'navy.png': makePng(48, 12),
      'white.png': makePng(48, 12, [255, 255, 255, 255]),
      'book.html': book,
    },
  );
  cleanups.push(pack.remove);
  const out = outDir();
  let result: BuildResult;
  beforeAll(() => {
    result = build(out, pack.dir);
  });

  it('succeeds and says so', () => {
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('with a co-brand pack and a brand page');
  });

  it('puts the lockup on the landing page three times, with the intrinsic logo size', () => {
    const index = read(out, 'index.html');
    expect(index.match(new RegExp(`alt="${EXAMPLE_BRAND}" width="48" height="12"`, 'g'))).toHaveLength(3);
    expect(index.match(/data-t="brandPoweredBy"/g)).toHaveLength(3);
    expect(index).toContain('href="brand"');
  });

  it('adds the lockup to the presenter bar of every screen', () => {
    const screenPages = readdirSync(out).filter(
      (f) => f.endsWith('.html') && !/^(index|brand)\.html$/.test(f),
    );
    expect(screenPages).toHaveLength(13);
    for (const file of screenPages) {
      const html = read(out, file);
      expect(html, file).toContain("box.className = 'ts-cobrand';");
      expect(html, file).toContain(`logo.alt = "${EXAMPLE_BRAND}";`);
    }
  });

  it('keeps the screen title room: the bar gives back the counter and "All screens"', () => {
    const shell = read(out, 'shell.css');
    expect(
      shell.startsWith(
        recolour(read(PROTOTYPE, 'shell.css'), { '#0C2C3A': '#123456', '#06151C': '#010203' }),
      ),
    ).toBe(true);
    expect(shell).toMatch(/@media \(max-width: 799px\) \{\s*\.ts-all \{ display: none; \}/);
    expect(shell).toMatch(/@media \(max-width: 699px\) \{\s*\.ts-num \{ display: none; \}/);
  });

  it('ships the co-brand strings and the brand page', () => {
    expect(read(out, 'site.js')).toContain('"brandPoweredBy":');
    expect(read(out, 'brand.html')).toBe(
      '<!doctype html><p style="color:#123456;background:rgb(1, 2, 3)">Brand book</p>\n',
    );
  });

  it('recolours every file it writes', () => {
    for (const file of readdirSync(out)) {
      const text = read(out, file);
      expect(text, file).not.toMatch(/#0c2c3a(?![\w-])|#06151c(?![\w-])|rgba?\(6,\s*21,\s*28\b/i);
    }
  });
});

describe('a bad brand pack', () => {
  const png = makePng(8, 4);
  const pack = (json: unknown, files: Record<string, Buffer | string> = {}) => {
    const written = writePack(json, files);
    cleanups.push(written.remove);
    return written.dir;
  };
  const good = { name: EXAMPLE_BRAND, logo: { onLight: 'a.png', onDark: 'b.png' } };
  const cases: Array<[string, () => string, RegExp]> = [
    ['a missing folder', () => path.join(scratch, 'no-such-pack'), /no-such-pack is not a folder$/],
    ['no cobrand.json', () => pack(undefined), /cobrand\.json: cannot read the file \(ENOENT\)$/],
    ['invalid JSON', () => pack('{ "name": '), /cobrand\.json: not valid JSON \(/],
    ['JSON that is not an object', () => pack([]), /cobrand\.json: must be a JSON object$/],
    ['no name', () => pack({ logo: good.logo }, { 'a.png': png, 'b.png': png }), /"name" must be/],
    [
      'a missing logo',
      () => pack(good, { 'a.png': png }),
      /cobrand\.json: cannot read logo\.onDark "b\.png" \(ENOENT\)$/,
    ],
    [
      'a logo that is not a PNG',
      () => pack(good, { 'a.png': png, 'b.png': 'text' }),
      /cobrand\.json: logo\.onDark: "b\.png" is not a PNG file$/,
    ],
    [
      'a logo outside the pack',
      () => pack({ ...good, logo: { onLight: '../a.png', onDark: 'b.png' } }, { 'b.png': png }),
      /logo\.onLight must be a file name in the pack folder$/,
    ],
    [
      'a missing brandbook',
      () => pack({ ...good, prototype: { brandbook: 'book.html' } }, { 'a.png': png, 'b.png': png }),
      /cannot read prototype\.brandbook "book\.html" \(ENOENT\)$/,
    ],
    [
      'a remap value that is not a colour',
      () => pack({ ...good, prototype: { remap: { '#0C2C3A': 'navy' } } }, { 'a.png': png, 'b.png': png }),
      /prototype\.remap: "#0C2C3A": "navy" is not a pair of #rgb or #rrggbb colours$/,
    ],
  ];

  it.each(cases)(
    '(%s) stops with one line, no stack trace, and leaves the output alone',
    (_, makeDir, message) => {
      const out = outDir();
      mkdirSync(out);
      writeFileSync(path.join(out, 'MARKER'), 'kept');

      const result = build(out, makeDir());
      expect(result.status).toBe(1);
      const lines = result.stderr.trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^build\.mjs: brand pack: /);
      expect(lines[0]).toMatch(message);
      expect(readdirSync(out)).toEqual(['MARKER']);
    },
  );

  it('is not loaded at all when TEMA_BRAND_DIR is empty', () => {
    expect(loadBrand('', ROOT)).toBeNull();
    expect(loadBrand(undefined, ROOT)).toBeNull();
  });
});
