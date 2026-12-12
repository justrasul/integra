import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import { companyName, departmentName } from './support/holding';
import { account, companyId } from './support/state';
import { totpWindow } from './support/totp';
import { hydrated, signIn, switchLanguage } from './support/ui';

// The Stage 0 acceptance demo (docs/ROADMAP.md): sign in as the protocol office, add a department,
// switch the language, show the log entry and run the chain verification.

test('protocol office adds a department, reads it in Russian, finds its log entry and verifies the chain', async ({
  page,
}) => {
  const construction = companyId('demo-construction');
  // Fictional department; the code is unique per run so the spec can run again on the same database.
  const code = `e2e-quality-${Date.now().toString(36)}`;
  const name = {
    en: 'Quality department (e2e)',
    ru: 'Департамент качества (e2e)',
    kk: 'Сапа департаменті (e2e)',
  };
  let departmentId = '';

  await test.step('sign in as the protocol office with a password and a one-time code', async () => {
    const key = account('protocol_office').totp;
    if (!key) throw new Error('the protocol office has no second factor in the e2e state');
    // The demo panel shows the code the authenticator app would show: it must agree with ours.
    await page.goto('/sign-in');
    const shown = await page.getByTestId('demo-totp-protocol_office').getAttribute('data-code');
    expect(totpWindow(key)).toContain(shown);

    await signIn(page, 'protocol_office');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('demo-banner')).toBeVisible();
  });

  await test.step('open the dictionaries', async () => {
    await page.getByTestId('nav-dictionaries').click();
    await expect(page).toHaveURL(/\/office\/dictionaries/);
    await page.getByTestId('dictionary-tab-department').click();
    await expect(page.getByTestId('dictionary-table')).toHaveAttribute('data-kind', 'department');
  });

  await test.step('add a department to a fictional company', async () => {
    const form = page.getByTestId('dictionary-create-form');
    await expect(form).toHaveAttribute('data-kind', 'department');
    await hydrated(page.getByTestId('dictionary-create-submit'));
    await form.getByTestId('dictionary-field-companyId').selectOption(construction);
    await form.getByTestId('dictionary-field-code').fill(code);
    await form.getByTestId('dictionary-field-name-en').fill(name.en);
    await form.getByTestId('dictionary-field-name-ru').fill(name.ru);
    await form.getByTestId('dictionary-field-name-kk').fill(name.kk);
    await page.getByTestId('dictionary-create-submit').click();
    await expect(page.getByTestId('dictionary-create-result')).toHaveAttribute('data-status', 'ok');

    const row = page.getByTestId(`dictionary-row-${code}`);
    await expect(row).toContainText(name.en);
    await expect(row).toContainText(companyName('demo-construction'));
    const href = await row.getByTestId('dictionary-open').getAttribute('href');
    departmentId = href?.split('/').at(-1) ?? '';
    expect(departmentId).toMatch(/^[0-9a-f-]{36}$/);
  });

  await test.step('switch the language to Russian and read the department list in Russian', async () => {
    await switchLanguage(page, 'ru');
    await expect(page.getByTestId('dictionary-tab-department')).toHaveText(
      message('ru', 'office', 'kinds.department'),
    );
    await expect(page.getByTestId(`dictionary-row-${code}`)).toContainText(name.ru);
    await expect(page.getByTestId(`dictionary-row-${code}`)).toContainText(
      companyName('demo-construction', 'ru'),
    );
    await expect(page.getByTestId('dictionary-row-legal')).toContainText(
      departmentName('demo-construction', 'legal', 'ru'),
    );
  });

  await test.step("open the audit log and find the department's dictionary.created entry", async () => {
    await page.getByTestId('nav-auditLog').click();
    await expect(page).toHaveURL(/\/audit$/);
    const filter = page.getByTestId('audit-filter');
    await filter.getByRole('combobox').selectOption(construction);
    await filter.getByRole('button').click();
    await expect(page).toHaveURL(new RegExp(`company=${construction}`));

    const shortId = departmentId.replace(/-/g, '').slice(-8);
    const entry = page
      .locator('[data-testid="audit-entry"][data-action="dictionary.created"]')
      .filter({ hasText: `${message('ru', 'audit', 'subjects.department')} · ${shortId}` });
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText(message('ru', 'common', 'roles.protocol_office'));

    // The same entry in the database: one per change, on the company's own chain.
    const rows = await queryE2e<{ company_id: string }>(
      `select company_id::text from audit.entries
        where action = 'dictionary.created' and subject_type = 'department' and subject_id = $1`,
      [departmentId],
    );
    expect(rows).toEqual([{ company_id: construction }]);
  });

  await test.step('click "Verify now" and see that the chain is intact', async () => {
    const verify = page.getByTestId('audit-verify');
    await hydrated(verify);
    await verify.click();
    const result = page.getByTestId('audit-verify-result');
    await expect(result).toHaveAttribute('data-ok', 'true');
    await expect(result).toContainText(message('ru', 'audit', 'chain.intact'));
    await expect(page.getByTestId('audit-verify-problems')).toHaveCount(0);
  });

  await test.step('switch back to English', async () => {
    await switchLanguage(page, 'en');
  });
});
