import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoBrandLockup, CoBrandLockupView, logoBox } from '../src/components/CoBrandLockup';
import { loadMessages, stripIsolates } from '../src/modules/i18n';
import { type CoBrand, loadCoBrandPack, resetCoBrandForTests } from '../src/platform/cobrand';
import { resetEnvForTests } from '../src/platform/env';
import { logger } from '../src/platform/logger';
import { EXAMPLE_BRAND, examplePack, type Pack, writePack } from './helpers/cobrand-pack';

// The "Powered by" lockup: rendered only when a co-brand pack is configured. Server translations are
// the real English catalog through next-intl's own translator.

vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { loadMessages: load } = await import('../src/modules/i18n');
  return {
    getTranslations: async (namespace: string) =>
      createTranslator({ locale: 'en', messages: load('en'), namespace: namespace as 'common' }),
  };
});

const saved = process.env.TEMA_COBRAND_DIR;
let example: Pack;

function setPackDir(dir: string | undefined): void {
  if (dir === undefined) delete process.env.TEMA_COBRAND_DIR;
  else process.env.TEMA_COBRAND_DIR = dir;
  resetEnvForTests();
  resetCoBrandForTests();
}

beforeEach(() => {
  example = examplePack();
});

afterEach(() => {
  setPackDir(saved);
  example.remove();
  vi.restoreAllMocks();
});

async function render(element: Promise<ReactElement | null>): Promise<string> {
  const resolved = await element;
  return resolved ? renderToStaticMarkup(resolved) : '';
}

describe('CoBrandLockup', () => {
  it('renders nothing when no co-brand is configured', async () => {
    setPackDir(undefined);
    expect(await CoBrandLockup({ tone: 'dark' })).toBeNull();
  });

  it('renders nothing, instead of failing the page, when the pack cannot be loaded', async () => {
    const errors = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const broken = writePack({ name: EXAMPLE_BRAND, logo: { onDark: 'gone.png' } });
    try {
      setPackDir(broken.dir);
      expect(await CoBrandLockup({ tone: 'dark' })).toBeNull();
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      broken.remove();
    }
  });

  it('renders "Powered by" and the logo for the surface, named by the brand', async () => {
    setPackDir(example.dir);
    const brand = loadCoBrandPack(example.dir);
    const dark = await render(CoBrandLockup({ tone: 'dark' }));
    expect(dark).toContain('data-testid="cobrand-lockup"');
    expect(dark).toContain('<span>Powered by</span>');
    expect(dark).toContain(`alt="${EXAMPLE_BRAND}"`);
    expect(dark).toContain(`src="/cobrand/logo/on-dark?v=${brand.logos['on-dark']?.hash}"`);
    // The 120×30 PNG at 22 px high: explicit size, so nothing moves when it loads.
    expect(dark).toContain('width="88"');
    expect(dark).toContain('height="22"');
    expect(dark).toContain('text-on-ink-muted');

    const light = await render(CoBrandLockup({ tone: 'light', size: 'sm', showFrom: 'xl' }));
    expect(light).toContain(`src="/cobrand/logo/on-light?v=${brand.logos['on-light']?.hash}"`);
    expect(light).toContain('width="72"');
    expect(light).toContain('height="18"');
    expect(light).toContain('hidden xl:flex');
  });

  it('falls back to the text "Powered by <name>" when the surface has no logo', () => {
    const brand: CoBrand = { name: EXAMPLE_BRAND, logos: {} };
    const html = renderToStaticMarkup(
      CoBrandLockupView({
        brand,
        tone: 'dark',
        poweredBy: 'Powered by',
        poweredByName: 'Powered by \u2068Example Holding\u2069',
      }),
    );
    expect(html).not.toContain('<img');
    expect(stripIsolates(html)).toContain('<span>Powered by Example Holding</span>');
  });

  it('keeps unusually wide logos within the maximum width', () => {
    expect(logoBox({ width: 1335, height: 395 }, 'md')).toEqual({ width: 74, height: 22 });
    expect(logoBox({ width: 1000, height: 10 }, 'md')).toEqual({ width: 140, height: 1 });
    expect(logoBox({ width: 400, height: 100 }, 'sm')).toEqual({ width: 72, height: 18 });
  });

  it('keeps the phrase in English in every reviewed locale, as the owner chose it', () => {
    for (const locale of ['en', 'ru', 'kk']) {
      expect(loadMessages(locale).common.coBrand).toEqual({
        poweredBy: 'Powered by',
        poweredByName: 'Powered by {name}',
      });
    }
  });
});
