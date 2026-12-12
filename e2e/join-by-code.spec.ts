import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import { companyId, readState } from './support/state';
import { hydrated } from './support/ui';

// An author joins with the access code curator A issued in the seed (ADR 0010): the code, then the
// account and the consents, then the author's start page. The code is single-use: the next person
// who tries it is refused with the neutral message that does not say why.

test('an author joins with the seeded access code, which then no longer works', async ({ page, browser }) => {
  const { openAccessCode } = readState();
  const stamp = Date.now().toString(36);
  const author = {
    // Fictional: a role label and an address on the reserved example.com domain.
    displayName: 'Demo Logistics Contractor (e2e)',
    email: `logistics.contractor.${stamp}@example.com`,
    password: `e2e-author-${stamp}-password`,
  };

  await test.step('enter the access code', async () => {
    await page.goto('/join');
    await hydrated(page.getByTestId('join-code-submit'));
    await page.getByTestId('join-code').fill(openAccessCode);
    await page.getByTestId('join-code-submit').click();
    await expect(page.getByTestId('join-account-form')).toBeVisible();
  });

  await test.step('create the account and give the consents', async () => {
    await page.getByTestId('join-name').fill(author.displayName);
    await page.getByTestId('join-email').fill(author.email);
    await page.getByTestId('join-password').fill(author.password);
    await page.getByTestId('join-consent-personal').check();
    // Neither way of reading the topic is preselected, and joining without a choice is refused.
    await expect(page.getByTestId('join-ai-yes')).not.toBeChecked();
    await expect(page.getByTestId('join-no-ai')).not.toBeChecked();
    await page.getByTestId('join-submit').click();
    await expect(page.locator('#join-ai-msg')).toHaveText(
      message('en', 'errors', 'access.ai_choice_required'),
    );
    await expect(page.getByTestId('join-ai-choice')).toHaveAttribute('aria-invalid', 'true');
    // The explicit choice: review with AI.
    await page.getByTestId('join-ai-yes').check();
    await page.getByTestId('join-submit').click();
  });

  await test.step("land on the author's start page, signed in", async () => {
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('author-consent')).toBeVisible();
    await expect(page.getByTestId('author-ai-choice')).toHaveAttribute('data-choice', 'ai');
    await expect(page.getByTestId('nav-dictionaries')).toHaveCount(0);
    // The start page reads the recorded consents, not a copy in the browser: same after a reload.
    expect((await page.context().cookies()).map((c) => c.name)).not.toContain('tema_join_choice');
    await page.reload();
    await expect(page.getByTestId('author-personal-data')).toHaveText(
      message('en', 'common', 'home.consentPersonalData'),
    );
    await expect(page.getByTestId('author-ai-choice')).toHaveAttribute('data-choice', 'ai');

    const joined = await queryE2e<{
      company_id: string;
      use_count: number;
      max_uses: number;
      purposes: string[];
    }>(
      `select r.company_id::text, c.use_count, c.max_uses,
              array(select k.purpose || ':' || k.granted from tema.consents k
                     where k.user_id = u.id order by k.purpose) as purposes
         from tema.users u
         join tema.access_code_redemptions r on r.user_id = u.id
         join tema.access_codes c on c.id = r.access_code_id
        where u.email = $1`,
      [author.email],
    );
    expect(joined).toEqual([
      {
        company_id: companyId('demo-construction'),
        use_count: 1,
        max_uses: 1,
        purposes: ['ai_processing:true', 'personal_data:true'],
      },
    ]);
  });

  await test.step('the same code is refused for the next person', async () => {
    const other = await browser.newContext();
    try {
      const next = await other.newPage();
      await next.goto('/join');
      await hydrated(next.getByTestId('join-code-submit'));
      await next.getByTestId('join-code').fill(openAccessCode);
      await next.getByTestId('join-code-submit').click();
      await expect(next.getByTestId('join-code-error')).toHaveText(
        message('en', 'errors', 'access.code_invalid'),
      );
      await expect(next.getByTestId('join-account-form')).toHaveCount(0);
    } finally {
      await other.close();
    }
  });
});
