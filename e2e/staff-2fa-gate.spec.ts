import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import { signIn } from './support/ui';

// Staff must use a second factor (ADR 0006). A staff member who has not turned it on yet signs in
// with a password and is held on the security page: every other page of the signed-in area sends
// them back there, and the navigation is hidden until the second factor is on.

test('a staff member without a second factor is forced to the security page', async ({ page }) => {
  await test.step('sign in with a password only', async () => {
    await signIn(page, 'staff_without_2fa');
    await expect(page).toHaveURL(/\/account\/security$/);
    await expect(page.getByTestId('two-factor-required')).toHaveText(
      message('en', 'auth', 'errors.twoFactorRequired'),
    );
    await expect(page.getByTestId('two-factor-panel')).toBeVisible();
    await expect(page.getByTestId('nav-home')).toHaveCount(0);
    await expect(page.getByTestId('nav-dictionaries')).toHaveCount(0);
  });

  await test.step('every other page leads back to the security page', async () => {
    for (const path of ['/home', '/office/dictionaries?kind=department', '/office/codes', '/audit']) {
      await page.goto(path);
      await expect(page, `${path} must send the person to set up a second factor`).toHaveURL(
        /\/account\/security$/,
      );
      await expect(page.getByTestId('two-factor-required')).toBeVisible();
      await expect(page.getByTestId('dictionary-table')).toHaveCount(0);
    }
  });
});
