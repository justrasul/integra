import { expect, type Page, test } from '@playwright/test';
import { message } from './support/catalog';
import { DEV_URL } from './support/env';
import { expectInsideViewport, horizontalOverflow, signIn, switchLanguage } from './support/ui';

// Layout smoke test in the pseudo-locales (ADR 0009 §5 and §7), on a phone-sized viewport:
//   ar-XB  mirrored right-to-left text: the page must run right to left and the header and forms fit;
//   en-XA  accented text about 40 % longer than English: nothing may push the page wider than 390 px.
// Pseudo-locales are never offered by a production build, so this project runs on `next dev`
// (playwright.config.ts, project "pseudo-locales").

test.use({ viewport: { width: 390, height: 844 } });

const PSEUDO = [
  { tag: 'ar-XB', dir: 'rtl' },
  { tag: 'en-XA', dir: 'ltr' },
] as const;

async function expectNoSidewaysOverflow(page: Page, where: string): Promise<void> {
  const report = await horizontalOverflow(page);
  expect(report.offenders, `${where}: elements outside the ${report.viewport}px viewport`).toEqual([]);
  expect(report.documentWidth, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(report.viewport);
}

async function expectLanguageMenuFits(page: Page, where: string): Promise<void> {
  const switcher = page.getByTestId('language-switcher');
  await switcher.click();
  const menu = page.locator('details[open] form').filter({ has: page.getByTestId('locale-en') });
  await expect(menu).toBeVisible();
  await expectInsideViewport(menu, `${where}: open language menu`);
  await switcher.click();
  await expect(menu).toBeHidden();
}

for (const { tag, dir } of PSEUDO) {
  test(`${tag}: public pages fit a 390 px screen`, async ({ page, context }) => {
    await context.addCookies([{ name: 'tema_locale', value: tag, url: DEV_URL }]);

    await page.goto('/sign-in');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('lang', tag);
    await expect(html).toHaveAttribute('dir', dir);
    await expect(page.locator('h1')).toHaveText(message(tag, 'auth', 'signIn.title'));

    const header = page.locator('header').first();
    await expectInsideViewport(header, 'sign-in header');
    await expectInsideViewport(
      page.locator('form').filter({ has: page.getByTestId('sign-in-email') }),
      'sign-in form',
    );
    await expectNoSidewaysOverflow(page, `${tag} /sign-in`);
    await expectLanguageMenuFits(page, `${tag} /sign-in`);

    if (dir === 'rtl') {
      // Mirrored: the product mark starts the header on the right, the language menu ends it on the left.
      const mark = await header.getByRole('link').first().boundingBox();
      const language = await page.getByTestId('language-switcher').boundingBox();
      expect(mark && language && mark.x > language.x, 'header mirrored for right-to-left').toBe(true);
    }

    await page.goto('/join');
    await expect(html).toHaveAttribute('dir', dir);
    await expectInsideViewport(page.getByTestId('join-code-form'), 'join form');
    await expectNoSidewaysOverflow(page, `${tag} /join`);
  });
}

test('signed-in header, dictionary form and settings fit a 390 px screen in both pseudo-locales', async ({
  page,
}) => {
  await signIn(page, 'protocol_office');
  await expect(page).toHaveURL(/\/home$/);

  for (const { tag, dir } of PSEUDO) {
    await test.step(tag, async () => {
      await switchLanguage(page, tag);
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      await expectInsideViewport(page.locator('header').first(), `${tag} app header`);
      await expectNoSidewaysOverflow(page, `${tag} /home`);
      await expectLanguageMenuFits(page, `${tag} /home`);

      await page.goto('/office/dictionaries?kind=department');
      await expect(page.getByTestId('dictionary-tab-department')).toHaveText(
        message(tag, 'office', 'kinds.department'),
      );
      await expectInsideViewport(page.getByTestId('dictionary-create-form'), `${tag} dictionary form`);
      await expectNoSidewaysOverflow(page, `${tag} /office/dictionaries`);

      await page.goto('/office/settings');
      await expect(page.getByTestId('settings-nothing-abroad')).toHaveText(
        message(tag, 'privacy', 'nothingAbroad'),
      );
      const sections = page.locator('details[data-testid^="settings-section-"]');
      const count = await sections.count();
      for (let i = 0; i < count; i++) {
        const details = sections.nth(i);
        if ((await details.getAttribute('open')) === null) await details.locator('summary').first().click();
        await expect(details).toHaveAttribute('open', '');
      }
      await expectNoSidewaysOverflow(page, `${tag} /office/settings`);
      await page.goto('/home');
    });
  }

  await switchLanguage(page, 'en');
});
