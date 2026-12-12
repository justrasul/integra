import { createHash } from 'node:crypto';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET } from '../src/app/cobrand/logo/[variant]/route';
import {
  COBRAND_LOGO_MAX_BYTES,
  CoBrandConfigError,
  coBrand,
  coBrandLogoUrl,
  loadCoBrandPack,
  resetCoBrandForTests,
} from '../src/platform/cobrand';
import { env, resetEnvForTests } from '../src/platform/env';
import {
  EXAMPLE_BRAND,
  EXAMPLE_SVG,
  examplePack,
  makePng,
  type Pack,
  writePack,
} from './helpers/cobrand-pack';

// Co-brand pack (TEMA_COBRAND_DIR): parsing and validation, and the logo route. Fictional brand only.

const saved = process.env.TEMA_COBRAND_DIR;
const packs: Pack[] = [];

function pack(json: unknown, files?: Record<string, Buffer | string>): string {
  const p = writePack(json, files);
  packs.push(p);
  return p.dir;
}

function setPackDir(dir: string | undefined): void {
  if (dir === undefined) delete process.env.TEMA_COBRAND_DIR;
  else process.env.TEMA_COBRAND_DIR = dir;
  resetEnvForTests();
  resetCoBrandForTests();
}

beforeEach(() => setPackDir(undefined));

afterEach(() => {
  setPackDir(saved);
  for (const p of packs.splice(0)) p.remove();
});

function expectInvalid(dir: string, message: RegExp): void {
  let caught: unknown;
  try {
    loadCoBrandPack(dir);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CoBrandConfigError);
  expect((caught as Error).message).toMatch(/^Invalid co-brand pack in TEMA_COBRAND_DIR=/);
  expect((caught as Error).message).toMatch(message);
}

describe('TEMA_COBRAND_DIR', () => {
  it('is optional: unset or blank means no co-brand', () => {
    expect(env().TEMA_COBRAND_DIR).toBeUndefined();
    expect(coBrand()).toBeNull();
    setPackDir('   ');
    expect(env().TEMA_COBRAND_DIR).toBeUndefined();
    expect(coBrand()).toBeNull();
  });

  it('loads a valid pack once and keeps it for the process', () => {
    const example = examplePack();
    packs.push(example);
    setPackDir(example.dir);
    const brand = coBrand();
    expect(brand?.name).toBe(EXAMPLE_BRAND);
    expect(coBrand()).toBe(brand);
    // A later change on disk is not seen until the process restarts (or a test resets the cache).
    writeFileSync(path.join(example.dir, 'cobrand.json'), '{ broken');
    expect(coBrand()).toBe(brand);
    resetCoBrandForTests();
    expect(() => coBrand()).toThrow(CoBrandConfigError);
  });
});

describe('loadCoBrandPack', () => {
  it('reads the name and both logos, with type, size and content hash', () => {
    const png = makePng(40, 10);
    const dir = pack(
      {
        name: `  ${EXAMPLE_BRAND} `,
        logo: { onLight: 'navy.png', onDark: 'white.svg' },
        prototype: { x: 1 },
      },
      { 'navy.png': png, 'white.svg': EXAMPLE_SVG },
    );
    const brand = loadCoBrandPack(dir);
    expect(brand.name).toBe(EXAMPLE_BRAND);
    const light = brand.logos['on-light'];
    expect(light).toMatchObject({ contentType: 'image/png', width: 40, height: 10 });
    expect(light?.bytes.equals(png)).toBe(true);
    expect(light?.hash).toBe(createHash('sha256').update(png).digest('hex').slice(0, 16));
    expect(brand.logos['on-dark']).toMatchObject({ contentType: 'image/svg+xml', width: 120, height: 30 });
    expect(coBrandLogoUrl('on-light', { hash: 'abc' })).toBe('/cobrand/logo/on-light?v=abc');
  });

  it('accepts a pack without logos (text lockup) and an SVG sized by width and height', () => {
    expect(loadCoBrandPack(pack({ name: EXAMPLE_BRAND })).logos).toEqual({});
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="64px" height="16"><rect width="64" height="16"/></svg>';
    const brand = loadCoBrandPack(pack({ name: EXAMPLE_BRAND, logo: { onDark: 'w.svg' } }, { 'w.svg': svg }));
    expect(brand.logos['on-dark']).toMatchObject({ width: 64, height: 16 });
    expect(brand.logos['on-light']).toBeUndefined();
  });

  it('fails when the directory or cobrand.json is missing', () => {
    expectInvalid('/nonexistent/tema-cobrand', /directory does not exist/);
    expectInvalid(pack(undefined), /cobrand\.json is missing/);
  });

  it('fails on malformed JSON', () => {
    expectInvalid(pack('{ "name": "Example Holding", }'), /cobrand\.json is not valid JSON/);
  });

  it('checks the name: present, 1 to 80 characters, no control characters', () => {
    expectInvalid(pack({}), /name/);
    expectInvalid(pack({ name: '   ' }), /name must not be empty/);
    expectInvalid(pack({ name: 'x'.repeat(81) }), /name must be at most 80 characters/);
    expectInvalid(pack({ name: 'Example‮Holding' }), /control characters/);
    expect(loadCoBrandPack(pack({ name: 'x'.repeat(80) })).name).toHaveLength(80);
  });

  it('refuses logo names that are paths, hidden files or other formats', () => {
    for (const name of [
      '../secret.png',
      '../../etc/passwd',
      '/etc/passwd.png',
      'sub/logo.png',
      'sub\\logo.png',
      '..',
      '.hidden.png',
      '%2e%2e%2flogo.png',
      'logo.png\u0000.svg',
    ]) {
      expectInvalid(
        pack({ name: EXAMPLE_BRAND, logo: { onLight: name } }),
        /logo\.onLight must be a plain file name/,
      );
    }
    for (const name of ['logo.gif', 'logo.jpg', 'logo']) {
      expectInvalid(
        pack({ name: EXAMPLE_BRAND, logo: { onDark: name } }),
        /logo\.onDark must end in \.png or \.svg/,
      );
    }
  });

  it('refuses a symbolic link that leaves the pack directory', () => {
    const outside = pack({ name: 'other' }, { 'outside.png': makePng(2, 2) });
    const dir = pack({ name: EXAMPLE_BRAND, logo: { onLight: 'link.png' } });
    symlinkSync(path.join(outside, 'outside.png'), path.join(dir, 'link.png'));
    expectInvalid(dir, /must not point outside the pack directory/);
  });

  it('fails when a logo file is missing, empty or too large', () => {
    expectInvalid(pack({ name: EXAMPLE_BRAND, logo: { onLight: 'gone.png' } }), /"gone\.png" does not exist/);
    expectInvalid(pack({ name: EXAMPLE_BRAND, logo: { onLight: 'e.png' } }, { 'e.png': '' }), /is empty/);
    const big = Buffer.concat([makePng(2, 2), Buffer.alloc(COBRAND_LOGO_MAX_BYTES)]);
    expectInvalid(
      pack({ name: EXAMPLE_BRAND, logo: { onLight: 'big.png' } }, { 'big.png': big }),
      /the limit is 524288/,
    );
  });

  it('checks magic bytes, not only the extension', () => {
    expectInvalid(
      pack({ name: EXAMPLE_BRAND, logo: { onLight: 'fake.png' } }, { 'fake.png': EXAMPLE_SVG }),
      /"fake\.png" is not a PNG file/,
    );
    expectInvalid(
      pack({ name: EXAMPLE_BRAND, logo: { onDark: 'fake.svg' } }, { 'fake.svg': makePng(4, 4) }),
      /"fake\.svg" is not an acceptable SVG file/,
    );
    expectInvalid(
      pack(
        { name: EXAMPLE_BRAND, logo: { onDark: 'page.svg' } },
        { 'page.svg': '<html><svg viewBox="0 0 1 1"/></html>' },
      ),
      /does not start with an <svg> element/,
    );
  });

  it('refuses SVG with active content, entities, external links or no size', () => {
    const cases: [string, RegExp][] = [
      ['<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>', /<script> element/],
      ['<svg viewBox="0 0 10 10" onload="alert(1)"></svg>', /event-handler attribute/],
      ['<svg viewBox="0 0 10 10"><foreignObject/></svg>', /<foreignObject> element/],
      [
        '<svg viewBox="0 0 10 10"><a href="javascript:alert(1)"><rect/></a></svg>',
        /javascript: URL|link to another file/,
      ],
      ['<svg viewBox="0 0 10 10"><image href="https://example.com/x.png"/></svg>', /link to another file/],
      [
        '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><svg viewBox="0 0 1 1"/>',
        /<svg> element|DOCTYPE/,
      ],
      ['<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', /needs a viewBox/],
    ];
    for (const [svg, message] of cases) {
      expectInvalid(pack({ name: EXAMPLE_BRAND, logo: { onDark: 'x.svg' } }, { 'x.svg': svg }), message);
    }
    const allowed = '<svg viewBox="0 0 2 2"><use href="#a"/><image href="data:image/png;base64,AAAA"/></svg>';
    expect(() =>
      loadCoBrandPack(pack({ name: EXAMPLE_BRAND, logo: { onDark: 'ok.svg' } }, { 'ok.svg': allowed })),
    ).not.toThrow();
  });
});

describe('GET /cobrand/logo/[variant]', () => {
  function get(variant: string, init: { query?: string; headers?: Record<string, string> } = {}) {
    const request = new Request(
      `http://localhost/cobrand/logo/${encodeURIComponent(variant)}${init.query ?? ''}`,
      {
        headers: init.headers,
      },
    );
    return GET(request, { params: Promise.resolve({ variant }) });
  }

  function configure(): { png: Buffer; hash: string } {
    const example = examplePack();
    packs.push(example);
    setPackDir(example.dir);
    const png = readFileSync(path.join(example.dir, 'example-navy.png'));
    return { png, hash: createHash('sha256').update(png).digest('hex').slice(0, 16) };
  }

  it('serves nothing when no co-brand is configured', async () => {
    for (const variant of ['on-light', 'on-dark']) {
      const response = await get(variant);
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('serves only the two variants; any other name is 404', async () => {
    configure();
    for (const variant of [
      'onLight',
      'ON-LIGHT',
      'on-light.png',
      'example-navy.png',
      'cobrand.json',
      '../cobrand.json',
      '..%2Fcobrand.json',
      'on-light/../on-dark',
      '',
    ]) {
      expect((await get(variant)).status, variant).toBe(404);
    }
  });

  it('serves the logo with its type, nosniff, a no-script policy and a content-hash ETag', async () => {
    const { png, hash } = configure();
    const response = await get('on-light');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-length')).toBe(String(png.length));
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
    );
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('etag')).toBe(`"${hash}"`);
    expect(response.headers.get('cache-control')).toBe('public, no-cache');
    expect(Buffer.from(await response.arrayBuffer()).equals(png)).toBe(true);

    const svg = await get('on-dark');
    expect(svg.status).toBe(200);
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    expect(await svg.text()).toBe(EXAMPLE_SVG);
  });

  it('is immutable at the hashed URL and answers 304 to a matching ETag', async () => {
    const { hash } = configure();
    const versioned = await get('on-light', { query: `?v=${hash}` });
    expect(versioned.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const stale = await get('on-light', { query: '?v=0000000000000000' });
    expect(stale.headers.get('cache-control')).toBe('public, no-cache');

    const notModified = await get('on-light', { headers: { 'If-None-Match': `W/"x", "${hash}"` } });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get('etag')).toBe(`"${hash}"`);
    expect(await notModified.text()).toBe('');
    expect((await get('on-light', { headers: { 'If-None-Match': '"other"' } })).status).toBe(200);
  });

  it('is 404 for a variant the pack does not provide', async () => {
    setPackDir(pack({ name: EXAMPLE_BRAND, logo: { onLight: 'navy.png' } }, { 'navy.png': makePng(8, 2) }));
    expect((await get('on-light')).status).toBe(200);
    expect((await get('on-dark')).status).toBe(404);
  });
});
