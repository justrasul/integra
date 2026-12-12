import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import { companyName, departmentName } from './support/holding';
import { companyId, departmentId } from './support/state';
import { hydrated, signIn } from './support/ui';

// Company isolation (ROADMAP Stage 0: "a curator of company A cannot read company B"), in the
// browser: curator A works for the construction group (and its road-construction subsidiary);
// curator B's mining and metals group is company B. Neither the screens nor a hand-made request
// for B's records gives curator A anything.

const A = 'demo-construction';
const A_CHILD = 'demo-roads';
const B = 'demo-mining-metals';

test('a curator of company A sees nothing of company B, on screen or by a direct request', async ({
  page,
}) => {
  await test.step('sign in as curator A', async () => {
    await signIn(page, 'curator_a');
    await expect(page).toHaveURL(/\/home$/);
  });

  await test.step("the department list shows A's departments and none of B's", async () => {
    await page.goto('/office/dictionaries?kind=department');
    const table = page.getByTestId('dictionary-table');
    await expect(table).toHaveAttribute('data-kind', 'department');
    await expect(page.getByTestId('dictionary-row-legal')).toContainText(companyName(A));
    await expect(page.getByTestId('dictionary-row-engineering')).toContainText(companyName(A_CHILD));
    // "investment" exists in A and in B: only A's is listed.
    await expect(page.getByTestId('dictionary-row-investment')).toHaveCount(1);
    await expect(page.getByTestId('dictionary-row-investment')).toContainText(companyName(A));
    await expect(page.getByTestId('dictionary-row-geology')).toHaveCount(0);
    await expect(table).not.toContainText(companyName(B));

    const companies = await table.locator('tbody tr td:nth-child(3)').allInnerTexts();
    expect(companies.length).toBeGreaterThanOrEqual(3);
    for (const name of companies) expect([companyName(A), companyName(A_CHILD)]).toContain(name.trim());
    // A curator reads dictionaries; only the protocol office changes them.
    await expect(page.getByTestId('dictionary-create-form')).toHaveCount(0);
  });

  await test.step("a direct request for B's department page is refused", async () => {
    // Control: A's own department opens.
    await page.goto(`/office/dictionaries/department/${departmentId(A, 'legal')}`);
    await expect(page.getByTestId('entry-revision')).toBeVisible();

    await page.goto(`/office/dictionaries/department/${departmentId(B, 'geology')}`);
    await expect(page.getByTestId('not-found')).toBeVisible();
    // Inside the app shell the not-found card sits in the shell's one <main> landmark.
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.getByTestId('entry-revision')).toHaveCount(0);
    // Nothing of B's department reaches the page, not even its name.
    await expect(page.locator('body')).not.toContainText(departmentName(B, 'geology'));
  });

  await test.step("the audit log, B's chain included, is closed to a curator", async () => {
    await expect(page.getByTestId('nav-dictionaries')).toBeVisible();
    await expect(page.getByTestId('nav-auditLog')).toHaveCount(0);

    for (const path of ['/audit', `/audit?company=${companyId(B)}`]) {
      await page.goto(path);
      await expect(page.getByTestId('forbidden')).toBeVisible();
      // The tab title announces the refusal, not the protected page.
      await expect(page).toHaveTitle(new RegExp(`^${message('en', 'common', 'pages.forbidden.title')} · `));
      await expect(page.getByTestId('audit-entries')).toHaveCount(0);
      await expect(page.getByTestId('audit-chains')).toHaveCount(0);
    }
  });

  await test.step('an access code for B, forged into the issue form, is refused by the server', async () => {
    await page.goto('/office/codes');
    const form = page.getByTestId('code-issue-form');
    const company = form.getByTestId('code-company');
    const offered = await company
      .locator('option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
    expect(offered).toContain(companyId(A));
    expect(offered).not.toContain(companyId(B));

    // The request a person could craft by hand: the same form, with B's id as the company.
    await hydrated(page.getByTestId('code-issue-submit'));
    await company.evaluate((select, id) => {
      const el = select as HTMLSelectElement;
      el.add(new Option('forged', id, true, true));
    }, companyId(B));
    await form.getByTestId('code-label').fill('Forged request for another company (e2e)');
    await page.getByTestId('code-issue-submit').click();

    await expect(page.getByTestId('code-issue-error')).toContainText(message('en', 'errors', 'forbidden'));
    await expect(page.getByTestId('issued-code-panel')).toHaveCount(0);
    const issued = await queryE2e<{ n: number }>(
      'select count(*)::int as n from tema.access_codes where company_id = $1',
      [companyId(B)],
    );
    expect(issued).toEqual([{ n: 0 }]);
  });
});
