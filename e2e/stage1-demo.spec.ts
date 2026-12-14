import { type Browser, expect, type Page, test } from '@playwright/test';
import { DEMO_REJECTION_REASONS } from '../src/modules/demo/holding';
import { message } from './support/catalog';
import { lineName } from './support/holding';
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
import { account, readState, seededTopic } from './support/state';
import { hydrated, SignedInPages, signIn } from './support/ui';

// The Stage 1 demo (docs/ru/demo/stage-1.md, docs/plans/stage-1.md §J.2), one step per line of the
// Russian demo script, on a phone. It starts with slice 1.3 and grows with every slice; slice 1.15 joins
// the steps into one story. Each step checks what the presenter shows, not every detail: the slices' own
// specs do that (slice 1.3: e2e/submit-text.spec.ts; slice 1.4: e2e/human-funnel.spec.ts).

const PHONE = { width: 360, height: 800 };
test.use({ viewport: PHONE });

/** Runs one person's steps in a separate browser context, as the presenter switches accounts. */
async function asPerson(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ viewport: PHONE });
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

// The protocol office acts in five steps: it signs in once (the sign-in limit per account counts the run).
const people = new SignedInPages(PHONE);

test.afterAll(async () => {
  await people.close();
});

/** The conflict step: "Start a decision", the parties under the logged note, then "no conflict". */
async function declareNoConflict(page: Page, publicId: string): Promise<void> {
  await page.goto(`/topics/${publicId}`);
  await page.getByTestId('decision-start').click();
  await page.waitForURL(/\?decide=1/);
  await expect(page.getByTestId('conflict-logged')).toHaveText(message('en', 'conflict', 'identity.logged'));
  const submit = page.getByTestId('conflict-submit');
  await hydrated(submit);
  await page.getByTestId('conflict-none').check();
  await submit.click();
  await expect(page.getByTestId('decision-declared-none')).toBeVisible();
}

const REJECT_COMMENT = 'Нужен расчёт простоя вагонов по обеим фабрикам. Приложите его и подайте тему снова.';

test('Stage 1 demo: a typed proposal becomes a topic, is routed and decided, and its author sees the result', async ({
  page,
  browser,
}) => {
  // Slices 1.3 and 1.4 together sign in six times and compile every route on first use.
  test.setTimeout(240_000);
  const mining = readState().companies['demo-mining-metals'];
  const curatorB = account('curator_b').userId;

  await test.step('1.3, before: the protocol office shows the settings in force, every AI switch off', async () => {
    const office = await people.open(browser, 'protocol_office', '/office/settings');
    await expect(office.getByTestId('settings-status')).toHaveText(
      message('en', 'settings', 'status.inForce'),
    );
    await expect(office.getByTestId('ai-switch-enabled')).toHaveAttribute('data-state', 'off');
    await expect(office.getByTestId('settings-nothing-abroad')).toBeVisible();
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
    const office = await people.open(browser, 'protocol_office', '/office/routing');
    await expect(
      office.locator(
        `[data-testid="routing-group"][data-group="${mining}"] [data-testid="routing-topic"][data-public-id="${publicId}"]`,
      ),
    ).toBeVisible();
    await expectNoSidewaysScroll(office, '/office/routing');
  });

  await test.step('1.4 step 1: the protocol office opens the topic and sees the proposal with its explanation', async () => {
    {
      const office = await people.open(browser, 'protocol_office', `/office/routing/${publicId}`);
      await expect(office.getByTestId('routing-proposal-company')).toHaveAttribute('data-id', mining ?? '');
      await expect(office.getByTestId('routing-proposal-curator')).toHaveAttribute('data-id', curatorB);
      await expect(
        office.locator('[data-testid="routing-explanation"] li[data-rule="company.from_card"]'),
      ).toBeVisible();
      await expect(office.getByTestId('routing-topic-logged')).toBeVisible();
      await expectNoSidewaysScroll(office, 'routing form');

      await test.step('1.4 step 2: it routes the topic to the copper line and curator B, with English texts', async () => {
        await office
          .getByTestId('routing-line')
          .selectOption({ label: lineName('demo-mining-metals', 'copper') });
        await office.getByTestId('routing-show-curators').click();
        await expect(office).toHaveURL(/line=[0-9a-f-]{36}/);
        const confirm = office.getByTestId('routing-confirm');
        await hydrated(confirm);
        await office.locator(`[data-testid="routing-curator"][data-user-id="${curatorB}"] input`).check();
        await office
          .getByTestId('routing-canonical-title')
          .fill('One shared rail siding for two concentrators');
        await office
          .getByTestId('routing-canonical-summary')
          .fill('Build one rail siding shared by two concentrators to cut wagon idle time.');
        await confirm.click();
        await office.waitForURL(new RegExp(`/office/routing\\?routed=${publicId}&action=route$`));
        await expect(office.getByTestId('routing-done')).toBeVisible();
      });
    }
  });

  await test.step('1.4 steps 3–5: curator B reads the topic, declares no conflict and rejects it with a reason', async () => {
    await asPerson(browser, async (curator) => {
      await signIn(curator, 'curator_b', { next: '/topics' });
      await curator
        .locator(`[data-testid="decision-queue-topic"][data-public-id="${publicId}"]`)
        .getByTestId('decision-queue-open')
        .click();
      await curator.waitForURL(new RegExp(`/topics/${publicId}$`));
      await expect(curator.getByTestId('staff-topic-author')).toHaveAttribute('data-role', 'external');
      await expect(curator.getByTestId('staff-topic-assessment')).toHaveAttribute(
        'data-mode',
        'not_ai_assessed',
      );
      expect((await curator.locator('main').textContent()) ?? '').not.toContain('Demo Author');

      await declareNoConflict(curator, publicId);

      await curator.getByTestId('decision-open-reject').click();
      const reason = DEMO_REJECTION_REASONS.find((r) => r.code === 'economics_not_proven');
      if (!reason) throw new Error('the demo reason economics_not_proven is missing');
      const reject = curator.getByTestId('decision-reject');
      await hydrated(reject);
      await expect(reject).toBeDisabled();
      await curator.getByTestId('decision-reason').selectOption({ label: reason.name.en });
      await curator.getByTestId('decision-reject-comment').fill(REJECT_COMMENT);
      await expect(curator.getByTestId('decision-preview-reason')).toHaveText(reason.name.ru ?? '');
      await expectNoSidewaysScroll(curator, 'reject form');
      await reject.click();
      await expect(curator.getByTestId('staff-topic-stage')).toHaveAttribute('data-state', 'rejected');
    });
  });

  await test.step('1.4 step 6: the author sees the rejection, the reason in Russian and the comment', async () => {
    await page.goto(`/cabinet/${publicId}`);
    await expect(page.getByTestId('topic-result')).toHaveAttribute('data-kind', 'reject');
    const reason = DEMO_REJECTION_REASONS.find((r) => r.code === 'economics_not_proven');
    await expect(page.getByTestId('topic-decision-reason')).toHaveText(reason?.name.ru ?? '');
    await expect(page.getByTestId('topic-decision-comment')).toHaveText(REJECT_COMMENT);
    await expectNoSidewaysScroll(page, 'author result');
  });

  await test.step('1.4 step 7: the top executive takes the escalated topic from the top of the queue', async () => {
    const escalated = seededTopic('modular-homes');
    await asPerson(browser, async (executive) => {
      await signIn(executive, 'top_executive', { next: '/topics' });
      const item = executive.locator(`[data-testid="decision-queue-topic"][data-public-id="${escalated}"]`);
      await expect(item).toHaveAttribute('data-escalated', 'true');
      await expect(executive.getByTestId('decision-queue-topic').first()).toHaveAttribute(
        'data-escalated',
        'true',
      );
      await declareNoConflict(executive, escalated);
      await executive.getByTestId('decision-open-take').click();
      const take = executive.getByTestId('decision-take');
      await hydrated(take);
      await take.click();
      await expect(executive.locator('[data-testid="staff-topic-decision"][data-kind="take"]')).toBeVisible();
    });
  });

  await test.step('1.4 step 8: the author sends a returned topic again to another company; it waits for re-routing', async () => {
    const returned = seededTopic('snow-melting');
    await page.goto(`/cabinet/${returned}`);
    await expect(page.getByTestId('topic-result')).toHaveAttribute('data-kind', 'rework');
    await expect(page.getByTestId('topic-decision-comment')).not.toBeEmpty();
    const send = page.getByTestId('resubmit-send');
    await hydrated(send);
    await page.getByTestId('card-edit-proposed_company_id').selectOption(mining ?? '');
    await send.click();
    await page.waitForURL(new RegExp(`/cabinet/${returned}\\?resubmitted=1$`));
    await expect(page.getByTestId('topic-resubmitted')).toBeVisible();

    {
      const office = await people.open(browser, 'protocol_office', '/office/routing');
      const row = office.locator(`[data-testid="routing-topic"][data-public-id="${returned}"]`);
      // The worker scores the resubmitted card within seconds; the row is marked until it is routed again.
      await expect
        .poll(
          async () => {
            await office.reload();
            return row.getAttribute('data-rerouting');
          },
          {
            message: 'the topic is back in the routing queue',
            timeout: 60_000,
            intervals: [1000, 2000, 3000],
          },
        )
        .toBe('true');
      await expect(row.getByTestId('routing-topic-rerouting')).toBeVisible();
    }
  });

  await test.step('1.4 step 9: the auditor opens the topic’s log: the decision, who made it, the chain, the parties read', async () => {
    await asPerson(browser, async (auditor) => {
      await signIn(auditor, 'auditor', { next: `/topics/${publicId}/log` });
      const rejected = auditor.locator('[data-testid="topic-log-entry"][data-action="topic.rejected"]');
      await expect(rejected).toBeVisible();
      await expect(rejected.getByTestId('topic-log-actor')).toHaveAttribute('data-actor-shown', 'true');
      await expect(auditor.getByTestId('topic-log-chain').first()).toBeVisible();
      await expect(
        auditor.locator('[data-testid="topic-log-read"][data-view="topic.parties_viewed"]').first(),
      ).toBeVisible();
      await expectNoSidewaysScroll(auditor, 'topic log');
    });
  });
});
