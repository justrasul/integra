import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import {
  ASK_RU,
  answerQuestion,
  confirmSubmission,
  expectNoSidewaysScroll,
  PROPOSAL_RU,
  pageLanguage,
  startSubmission,
  typeProposal,
  waitUntilScored,
} from './support/intake';
import { readState } from './support/state';
import { signIn } from './support/ui';

// The Stage 1 demo (docs/ru/demo/stage-1.md, docs/plans/stage-1.md §J.2), one step per line of the
// Russian demo script, on a phone. It starts with slice 1.3 and grows with every slice; slice 1.15 joins
// the steps into one story. Each step checks what the presenter shows, not every detail: the slices' own
// specs do that (slice 1.3: e2e/submit-text.spec.ts).

test.use({ viewport: { width: 360, height: 800 } });

test('Stage 1 demo: a typed proposal becomes a topic, seen by its author and by the protocol office', async ({
  page,
  browser,
}) => {
  const mining = readState().companies['demo-mining-metals'];

  await test.step('1.3, before: the protocol office shows the settings in force, every AI switch off', async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    try {
      const office = await context.newPage();
      await signIn(office, 'protocol_office', { next: '/office/settings' });
      await expect(office.getByTestId('settings-status')).toHaveText(
        message('en', 'settings', 'status.inForce'),
      );
      await expect(office.getByTestId('ai-switch-enabled')).toHaveAttribute('data-state', 'off');
      await expect(office.getByTestId('settings-nothing-abroad')).toBeVisible();
    } finally {
      await context.close();
    }
  });

  await test.step('1.3, before: the cabinet already holds fictional topics, one New and the others Scored', async () => {
    await signIn(page, 'author', { next: '/cabinet' });
    await expect(page).toHaveURL(/\/cabinet$/);
    await expect(page.locator('[data-testid="cabinet-topic"][data-stage="new"]').first()).toBeVisible();
    await expect(page.locator('[data-testid="cabinet-topic"][data-stage="scored"]').first()).toBeVisible();
    await expectNoSidewaysScroll(page, '/cabinet');
  });

  await test.step('1.3 step 1: the author types a proposal in Russian with an amount and a date', async () => {
    await startSubmission(page);
    await typeProposal(page, PROPOSAL_RU);
  });

  await test.step('1.3 step 2: the card shows amount, date and company from the text, and the language chip', async () => {
    for (const field of ['amount_minor', 'timeline_date', 'proposed_company_id']) {
      await expect(page.getByTestId(`card-field-${field}-source`), field).toBeVisible();
    }
    const chip = page.getByTestId('language-chip');
    await expect(chip).toHaveAttribute('data-language', 'ru');
    await expect(chip).toContainText(message(await pageLanguage(page), 'content', 'language.ru'));
  });

  await test.step('1.3 step 3: one clarifying question asks for the ask', async () => {
    await expect(page.getByTestId('question')).toHaveCount(1);
    await answerQuestion(page, 'ask', ASK_RU);
  });

  let publicId = '';
  await test.step('1.3 step 4: confirmed, the topic has its ID, then "Scored — Not AI-assessed"', async () => {
    publicId = await confirmSubmission(page);
    await waitUntilScored(page);
    await expectNoSidewaysScroll(page, 'topic page');
  });

  await test.step('1.3 step 5: the protocol office sees the topic in the queue, under the company', async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    try {
      const office = await context.newPage();
      await signIn(office, 'protocol_office', { next: '/office/routing' });
      await expect(
        office.locator(
          `[data-testid="routing-group"][data-group="${mining}"] [data-testid="routing-topic"][data-public-id="${publicId}"]`,
        ),
      ).toBeVisible();
      await expectNoSidewaysScroll(office, '/office/routing');
    } finally {
      await context.close();
    }
  });
});
