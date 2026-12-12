import { spawn } from 'node:child_process';
import { chmodSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { EXAMPLE_BRAND, makePng, type Pack, writePack } from '../tests/helpers/cobrand-pack';
import { message } from './support/catalog';
import { E2E_ON_DARK_SIZE } from './support/cobrand';
import { APP_URL, e2eEnv, ROOT } from './support/env';
import { horizontalOverflow, signIn } from './support/ui';

// The co-brand "TEMA · Powered by <parent brand>" in a real browser against the production build,
// which runs with the fictional Example Holding pack (playwright.config.ts, e2e/support/cobrand.ts):
// the lockup and its logo on the public pages and in the signed-in header, the logo route's headers,
// and the start-up check that stops a server whose pack is broken (adversarial review, F1 and F6).

const LOGO_SRC = /^\/cobrand\/logo\/on-dark\?v=[0-9a-f]{16}$/;

async function expectLockupWithLogo(page: Page, where: string): Promise<string> {
  const lockup = page.getByTestId('cobrand-lockup');
  await expect(lockup, `${where}: lockup`).toBeVisible();
  await expect(lockup).toContainText(message('en', 'common', 'coBrand.poweredBy'));
  const logo = lockup.getByRole('img', { name: EXAMPLE_BRAND });
  await expect(logo).toBeVisible();
  const src = await logo.getAttribute('src');
  expect(src, `${where}: logo URL`).toMatch(LOGO_SRC);
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0)), {
      message: `${where}: the logo loaded`,
    })
    .toBe(E2E_ON_DARK_SIZE.width);
  return src as string;
}

async function expectNoSidewaysOverflow(page: Page, where: string): Promise<void> {
  const report = await horizontalOverflow(page);
  expect(report.offenders, `${where}: elements outside the ${report.viewport}px viewport`).toEqual([]);
  expect(report.documentWidth, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(report.viewport);
}

for (const width of [390, 1280]) {
  for (const route of ['/sign-in', '/join']) {
    test(`${route} at ${width} px shows "Powered by" with the parent brand's logo`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(route);
      const where = `${route} at ${width} px`;
      await expectLockupWithLogo(page, where);
      // Under the product mark, inside the header.
      const header = page.locator('header').first();
      await expect(header.getByTestId('cobrand-lockup')).toBeVisible();
      await expectNoSidewaysOverflow(page, where);
    });
  }
}

test('the signed-in header shows the lockup from 1280 px and hides it on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'auditor');
  const header = page.locator('header').first();
  await expect(header.getByTestId('cobrand-lockup')).toBeVisible();
  await expectLockupWithLogo(page, 'signed-in header at 1280 px');
  await expectNoSidewaysOverflow(page, 'signed-in page at 1280 px');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header.getByTestId('cobrand-lockup')).toBeHidden();
  await expectNoSidewaysOverflow(page, 'signed-in page at 390 px');
});

test('the logo route serves the PNG with its safety headers and nothing else', async ({ page, request }) => {
  await page.goto('/sign-in');
  const src = await expectLockupWithLogo(page, '/sign-in');

  const logo = await request.get(src);
  expect(logo.status()).toBe(200);
  const headers = logo.headers();
  expect(headers['content-type']).toBe('image/png');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
  expect(headers['cross-origin-resource-policy']).toBe('same-origin');
  expect(headers['cache-control']).toBe('public, max-age=31536000, immutable');
  expect((await logo.body()).subarray(1, 4).toString('latin1')).toBe('PNG');

  for (const other of [
    '/cobrand/logo/cobrand.json',
    '/cobrand/logo/example-white.png',
    '/cobrand/logo/ON-DARK',
  ]) {
    const response = await request.get(other);
    expect(response.status(), other).toBe(404);
    expect(response.headers()['cache-control'], other).toBe('no-store');
  }

  // Opened directly, the image still shows under the sandboxing policy.
  await page.goto(src);
  await expect
    .poll(() => page.evaluate(() => document.images[0]?.naturalWidth ?? 0))
    .toBe(E2E_ON_DARK_SIZE.width);
});

// A broken pack must stop the server, not leave one that answers 500 on every page.
test.describe('start-up check', () => {
  const packs: Pack[] = [];
  test.afterEach(() => {
    for (const p of packs.splice(0)) p.remove();
  });

  /** Starts the production build with `dir` as the pack; resolves with its exit code and output. */
  function startServer(dir: string): Promise<{ code: number | null; output: string }> {
    const url = new URL(APP_URL);
    url.port = String(Number(url.port || 80) + 50);
    return new Promise((resolve, reject) => {
      const child = spawn('pnpm', ['exec', 'next', 'start', '--port', url.port], {
        cwd: ROOT,
        env: { ...process.env, ...e2eEnv(url.toString()), TEMA_COBRAND_DIR: dir, LOG_LEVEL: 'warn' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        output += chunk;
      });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`the server did not stop within 60 s:\n${output}`));
      }, 60_000);
      child.on('error', reject);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, output });
      });
    });
  }

  /** The messages of the fatal (level 60) lines the server logged. */
  function fatalLines(output: string): string[] {
    const messages: string[] = [];
    for (const line of output.split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        const entry = JSON.parse(line) as { level?: number; msg?: string };
        if (entry.level === 60 && entry.msg) messages.push(entry.msg);
      } catch {
        // Not a log line.
      }
    }
    return messages;
  }

  test('a pack with an invalid logo name stops the server with exit code 1', async () => {
    const pack = writePack({ name: EXAMPLE_BRAND, logo: { onDark: '../x.png' } });
    packs.push(pack);
    const { code, output } = await startServer(pack.dir);
    const fatal = fatalLines(output);
    expect(fatal, output).toHaveLength(1);
    expect(fatal[0]).toContain(`Invalid co-brand pack in TEMA_COBRAND_DIR=${pack.dir}: `);
    expect(fatal[0]).toContain('logo.onDark must be a plain file name');
    expect(code).toBe(1);
  });

  test('a logo the server may not read stops it with exit code 1', async () => {
    const pack = writePack(
      { name: EXAMPLE_BRAND, logo: { onDark: 'white.png' } },
      { 'white.png': makePng(120, 30, [255, 255, 255, 255]) },
    );
    packs.push(pack);
    const file = path.join(pack.dir, 'white.png');
    chmodSync(file, 0o000);
    let readable = true;
    try {
      readFileSync(file);
    } catch {
      readable = false;
    }
    test.skip(readable, 'this process reads any file (root); CI runs it as an ordinary user');
    const { code, output } = await startServer(pack.dir);
    const fatal = fatalLines(output);
    expect(fatal, output).toHaveLength(1);
    expect(fatal[0]).toContain(`Invalid co-brand pack in TEMA_COBRAND_DIR=${pack.dir}: `);
    expect(fatal[0]).toContain('logo.onDark "white.png" cannot be read (EACCES)');
    expect(code).toBe(1);
  });
});
