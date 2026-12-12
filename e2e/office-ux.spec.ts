import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import { hydrated, signIn, switchLanguage } from './support/ui';

// Office screens after the Stage 0 review (web and invariants findings): draft deadlines are labelled
// as drafts, a new rejection reason starts visible to the author, deactivate and reactivate confirm
// and keep focus, the edit form still saves after a toggle, the header menus close when left, and the
// audit log fits a phone.

test('office screens label drafts, confirm toggles and keep the entry editable', async ({ page }) => {
  // Fictional reason; the code is unique per run so the spec can run again on the same database.
  const code = `e2e_reason_${Date.now().toString(36)}`;

  await test.step('sign in as the protocol office', async () => {
    await signIn(page, 'protocol_office');
    await expect(page).toHaveURL(/\/home$/);
  });

  await test.step('header menus close when left, and a language choice keeps focus on the menu', async () => {
    const toggle = page.getByTestId('language-switcher');
    const menu = toggle.locator('xpath=..');
    await hydrated(toggle);
    await toggle.click();
    await expect(menu).toHaveAttribute('open', '');
    await page.locator('main').click({ position: { x: 5, y: 5 } });
    await expect(menu).not.toHaveAttribute('open', '');
    await toggle.click();
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('open', '');
    await expect(toggle).toBeFocused();
    await switchLanguage(page, 'ru');
    await expect(toggle).toBeFocused();
    await expect(menu).not.toHaveAttribute('open', '');
    await switchLanguage(page, 'en');
  });

  await test.step('stage deadlines are marked as drafts to be approved', async () => {
    await page.goto('/office/dictionaries?kind=sla');
    await expect(page.getByTestId('sla-draft-label')).toHaveText(message('en', 'office', 'sla.draftNotice'));
    await expect(page.getByTestId('sla-draft-badge').first()).toHaveText(
      message('en', 'office', 'sla.draftBadge'),
    );
  });

  await test.step('a new rejection reason is shown to the author unless someone unticks it', async () => {
    await page.goto('/office/dictionaries?kind=rejection_reason');
    const form = page.getByTestId('dictionary-create-form');
    await hydrated(page.getByTestId('dictionary-create-submit'));
    await expect(form.getByTestId('dictionary-field-visibleToAuthor')).toBeChecked();
    await form.getByTestId('dictionary-field-code').fill(code);
    await form.getByTestId('dictionary-field-name-en').fill('Outside the holding’s scope (e2e)');
    await page.getByTestId('dictionary-create-submit').click();
    await expect(page.getByTestId('dictionary-create-result')).toHaveAttribute('data-status', 'ok');
    const row = page.getByTestId(`dictionary-row-${code}`);
    await expect(row.getByTestId('dictionary-visibility')).toHaveText(
      message('en', 'office', 'visibility.shown'),
    );
    await row.getByTestId('dictionary-open').click();
    await expect(page.getByTestId('entry-revision')).toBeVisible();
  });

  await test.step('deactivate confirms in the page and keeps focus off the body', async () => {
    page.once('dialog', (dialog) => dialog.accept());
    const deactivate = page.getByTestId('dictionary-deactivate');
    await hydrated(deactivate);
    await deactivate.click();
    const confirmation = page.getByTestId('action-confirmation');
    await expect(confirmation).toHaveText(message('en', 'office', 'deactivated'));
    await expect(confirmation).toBeFocused();
    await expect(page.getByTestId('dictionary-reactivate')).toBeVisible();
  });

  await test.step('the edit form saves after the toggle, without a false conflict', async () => {
    const form = page.getByTestId('dictionary-update-form');
    await form.getByTestId('dictionary-field-name-en').fill('Outside the holding’s scope, renamed (e2e)');
    await page.getByTestId('dictionary-update-submit').click();
    await expect(page.getByTestId('dictionary-update-result')).toHaveAttribute('data-status', 'ok');
  });

  await test.step('reactivate confirms too', async () => {
    const reactivate = page.getByTestId('dictionary-reactivate');
    await hydrated(reactivate);
    await reactivate.click();
    const confirmation = page.getByTestId('action-confirmation');
    await expect(confirmation).toHaveText(message('en', 'office', 'reactivated'));
    await expect(confirmation).toBeFocused();
    await expect(page.getByTestId('dictionary-deactivate')).toBeVisible();
  });

  await test.step('the audit log does not scroll sideways on a phone', async () => {
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/audit');
      await expect(page.getByTestId('audit-entries')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `sideways overflow at ${width} px`).toBeLessThanOrEqual(0);
    }
  });
});
