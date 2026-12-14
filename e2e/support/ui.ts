import { type Browser, expect, type Locator, type Page, type Response, test } from '@playwright/test';
import { type AccountKey, account, readState } from './state';
import { totp } from './totp';

// Browser helpers shared by the specs. They act only through the interface a person uses.

/**
 * Waits until React has hydrated the element. The forms submit from JavaScript (onSubmit); a click
 * that lands before hydration would fall back to a plain HTML form submission instead.
 */
export async function hydrated(locator: Locator, timeout = 60_000): Promise<void> {
  await expect
    .poll(() => locator.evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps$'))), {
      message: 'React hydrated the element',
      timeout,
    })
    .toBe(true);
}

/**
 * Submits a step of the authentication flow and returns the library's answer. The library limits
 * sign-in and second-factor requests per client address (3 per 10 s by default) and every spec signs
 * in from the same address, so a 429 is waited out (X-Retry-After) and the step repeated.
 */
async function authStep(
  page: Page,
  path: string,
  submit: () => Promise<void>,
  beforeRetry?: () => Promise<void>,
): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const answer = page.waitForResponse(
      (r) => new URL(r.url()).pathname === `/api/auth${path}` && r.request().method() === 'POST',
    );
    await submit();
    const response = await answer;
    if (response.status() !== 429 || attempt === 4) return response;
    const header = Number(response.headers()['x-retry-after'] ?? '10');
    const seconds = Number.isFinite(header) ? header : 10;
    test.info().annotations.push({ type: 'rate-limited', description: `${path}: waited ${seconds} s` });
    await page.waitForTimeout(seconds * 1000 + 500);
    await beforeRetry?.();
  }
}

/**
 * One signed-in page per account, for the specs that switch between people often. The sign-in limit
 * per account (ACCESS_DEFAULTS.signInAccountRateLimit: 10 in 15 minutes) counts the sign-ins of every
 * spec in a run, so an account in a pool signs in once. Close the pool when the spec ends
 * (test.afterAll); a worker that restarts after a failure starts with an empty pool.
 */
export class SignedInPages {
  private readonly pages = new Map<AccountKey, Page>();

  constructor(private readonly viewport: { width: number; height: number }) {}

  /** The account's page, signed in on first use, at `next`. */
  async open(browser: Browser, key: AccountKey, next: string): Promise<Page> {
    const open = this.pages.get(key);
    if (open && !open.isClosed()) {
      await open.goto(next);
      return open;
    }
    const context = await browser.newContext({ viewport: this.viewport });
    const page = await context.newPage();
    await signIn(page, key, { next });
    this.pages.set(key, page);
    return page;
  }

  async close(): Promise<void> {
    for (const page of this.pages.values()) await page.context().close();
    this.pages.clear();
  }
}

/**
 * Signs in on the sign-in page the way a person does: e-mail and password typed in, then the code of
 * the authenticator app, computed here (RFC 6238) from the key the seed enrolled. Leaves the page on
 * wherever the application sends the person next.
 */
export async function signIn(page: Page, key: AccountKey, opts: { next?: string } = {}): Promise<void> {
  const person = account(key);
  await page.goto(opts.next ? `/sign-in?next=${encodeURIComponent(opts.next)}` : '/sign-in');
  const submit = page.getByTestId('sign-in-submit');
  await hydrated(submit);
  await page.getByTestId('sign-in-email').fill(person.email);
  await page.getByTestId('sign-in-password').fill(readState().password);
  const first = await authStep(page, '/sign-in/email', () => submit.click());
  expect(first.status(), `password step for ${key}`).toBe(200);

  const secondFactor = person.totp;
  if (secondFactor) {
    const code = page.getByTestId('totp-code');
    await expect(code).toBeVisible();
    const typeCode = () => code.fill(totp(secondFactor));
    await typeCode();
    const second = await authStep(
      page,
      '/two-factor/verify-totp',
      () => page.getByTestId('totp-submit').click(),
      typeCode,
    );
    expect(second.status(), `one-time code step for ${key}`).toBe(200);
  }
  await page.waitForURL((url) => url.pathname !== '/sign-in');
}

/** Chooses a language in the header's language menu and waits for the page to re-render in it. */
export async function switchLanguage(page: Page, tag: string): Promise<void> {
  await page.getByTestId('language-switcher').click();
  await page.getByTestId(`locale-${tag}`).click();
  await expect(page.locator('html')).toHaveAttribute('lang', tag);
}

export interface OverflowReport {
  /** Width of the layout viewport (without a scroll bar). */
  viewport: number;
  /** Width of the whole document; larger than the viewport means the page scrolls sideways. */
  documentWidth: number;
  /** Visible elements reaching outside the viewport and not inside a clipping or scrolling box. */
  offenders: string[];
}

/**
 * Everything that sticks out of the viewport sideways on the current page. Content inside a box that
 * clips or scrolls (a wide table in its scroll wrapper, the scrolling navigation) is that box's
 * business: the box itself is checked.
 */
export async function horizontalOverflow(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const insideClippingBox = (el: Element): boolean => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') return true;
      }
      return false;
    };
    const offenders: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Closed menus (<details>) keep a layout box; they are checked when opened.
      if (!el.checkVisibility()) continue;
      if ((r.right > viewport + 0.5 || r.left < -0.5) && !insideClippingBox(el)) {
        const id = el.getAttribute('data-testid') ?? el.id;
        const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
        offenders.push(
          `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''} ${Math.round(r.left)}..${Math.round(r.right)} "${text}"`,
        );
      }
    }
    return {
      viewport,
      documentWidth: document.documentElement.scrollWidth,
      offenders: offenders.slice(0, 15),
    };
  });
}

/** The element lies inside the viewport horizontally and its own content does not overflow it. */
export async function expectInsideViewport(locator: Locator, what: string): Promise<void> {
  const box = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      left: r.left,
      right: r.right,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      viewport: document.documentElement.clientWidth,
    };
  });
  expect(box.left, `${what}: left edge`).toBeGreaterThanOrEqual(-0.5);
  expect(box.right, `${what}: right edge`).toBeLessThanOrEqual(box.viewport + 0.5);
  expect(box.scrollWidth, `${what}: content wider than the box`).toBeLessThanOrEqual(box.clientWidth + 1);
}
