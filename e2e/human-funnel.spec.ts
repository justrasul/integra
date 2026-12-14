import { type Browser, expect, type Page, test } from '@playwright/test';
import { DEMO_REJECTION_REASONS } from '../src/modules/demo/holding';
import { message } from './support/catalog';
import { companyName, lineName } from './support/holding';
import { expectNoSidewaysScroll, untranslatedWords } from './support/intake';
import { type AccountKey, account, companyId, seededTopic } from './support/state';
import { hydrated, SignedInPages, signIn, switchLanguage } from './support/ui';

// Slice 1.4, the human funnel (docs/plans/stage-1.md slice 1.4), on a phone, through the screens a person
// uses: the protocol office routes a scored topic; the curator sees the author only as a role and a
// company, until the conflict step shows the parties under the "this view is logged" note; the reject form
// offers only active reasons visible to the author, with the author's preview; the author reads the
// reason and the comment in Russian; the auditor finds the read of the parties in the topic's log; a
// declared conflict blocks the decision; the top executive takes an escalated topic; the author resubmits a
// returned topic with another company, the staff view marks the new version's missing English title and
// summary, the protocol office writes them and reroutes it, and the new curator reads them. The decision
// queue, the staff view, the log extract, the routing form and the author's result show no untranslated
// interface string in the pseudo-locale en-XA and run right to left in ar-XB (@pseudo-locale, development
// server).
//
// The seeded topics (src/modules/demo/topics.ts) are fictional; each test uses its own, so the specs
// never share one: recycled-asphalt (scored, unrouted), parking-sensors (curator A declared a conflict),
// smart-water-meters (routed to curator A), rainwater-reuse (returned for rework), courtyard-lighting
// (routed), solar-panels (scored, unrouted) and rooftop-gardens (rejected), the last three read in the
// pseudo-locales only.

const PHONE = { width: 360, height: 800 };
test.use({ viewport: PHONE });

const RESUBMITTED_TITLE = 'Rainwater from roofs for courtyard watering, with payback';

const REJECT_COMMENT = 'Экономия не подтверждена расчётом. Приложите смету и расчёт окупаемости.';

async function withPage<T>(browser: Browser, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: PHONE });
  try {
    return await run(await context.newPage());
  } finally {
    await context.close();
  }
}

// The accounts this file uses most sign in once (the sign-in limit per account counts the whole run).
const people = new SignedInPages(PHONE);
const signedIn = (browser: Browser, key: AccountKey, next: string) => people.open(browser, key, next);

test.afterAll(async () => {
  await people.close();
});

/** The conflict step on the staff view: "Start a decision", the parties, then "no conflict". */
async function declareNoConflict(page: Page, publicId: string): Promise<void> {
  await page.goto(`/topics/${publicId}`);
  await page.getByTestId('decision-start').click();
  await page.waitForURL(/\?decide=1/);
  await expect(page.getByTestId('conflict-parties')).toBeVisible();
  const submit = page.getByTestId('conflict-submit');
  await hydrated(submit);
  await page.getByTestId('conflict-none').check();
  await submit.click();
  await expect(page.getByTestId('decision-declared-none')).toBeVisible();
}

test('routing, the conflict step, a rejection with its preview, the author’s result and the auditor’s log', async ({
  browser,
}) => {
  const publicId = seededTopic('recycled-asphalt');
  const construction = companyId('demo-construction');
  const curatorA = account('curator_a').userId;

  await test.step('the protocol office sees the proposal with its explanation and routes the topic elsewhere', async () => {
    const office = await signedIn(browser, 'protocol_office', '/office/routing');
    const row = office.locator(`[data-testid="routing-topic"][data-public-id="${publicId}"]`);
    await row.getByTestId('routing-open').click();
    await office.waitForURL(new RegExp(`/office/routing/${publicId}$`));
    await expect(office.getByTestId('routing-proposal-company')).toHaveAttribute(
      'data-id',
      companyId('demo-roads'),
    );
    await expect(
      office.locator('[data-testid="routing-explanation"] li[data-rule="company.from_card"]'),
    ).toBeVisible();
    await expect(office.getByTestId('routing-topic-logged')).toBeVisible();
    await expectNoSidewaysScroll(office, 'routing form');

    // The protocol office decides: the construction group's residential line, curator A.
    await office.getByTestId('routing-company').selectOption(construction);
    await office.getByTestId('routing-show-curators').click();
    await expect(office).toHaveURL(new RegExp(`company=${construction}`));
    await office
      .getByTestId('routing-line')
      .selectOption({ label: lineName('demo-construction', 'residential') });
    await office.getByTestId('routing-show-curators').click();
    await expect(office).toHaveURL(/line=[0-9a-f-]{36}/);
    const confirm = office.getByTestId('routing-confirm');
    await hydrated(confirm);
    await office.locator(`[data-testid="routing-curator"][data-user-id="${curatorA}"] input`).check();
    // A Russian card and machine translation off: a person writes the English title and summary.
    await expect(office.getByTestId('routing-canonical')).toBeVisible();
    await office.getByTestId('routing-canonical-title').fill('Trial road section of recycled asphalt');
    await office
      .getByTestId('routing-canonical-summary')
      .fill('A trial road section paved with recycled asphalt, to use less new bitumen.');
    await confirm.click();
    await office.waitForURL(new RegExp(`/office/routing\\?routed=${publicId}&action=route$`));
    await expect(office.getByTestId('routing-done')).toBeVisible();
  });

  await test.step('curator A sees the author as a role and a company only, and the topic as Not AI-assessed', async () => {
    {
      const curator = await signedIn(browser, 'curator_a', '/topics');
      const item = curator.locator(`[data-testid="decision-queue-topic"][data-public-id="${publicId}"]`);
      await item.getByTestId('decision-queue-open').click();
      await curator.waitForURL(new RegExp(`/topics/${publicId}$`));
      await expect(curator.getByTestId('staff-topic-author')).toHaveAttribute('data-role', 'external');
      await expect(curator.getByTestId('staff-topic-author-company')).toContainText(
        companyName('demo-construction'),
      );
      await expect(curator.getByTestId('staff-topic-assessment')).toHaveAttribute(
        'data-mode',
        'not_ai_assessed',
      );
      await expect(curator.getByTestId('staff-topic-canonical')).toContainText(
        message('en', 'content', 'label.humanCanonical'),
      );
      const text = (await curator.locator('main').textContent()) ?? '';
      expect(text).not.toContain('Demo Author');
      expect(text).not.toContain(account('author').email);
      await expectNoSidewaysScroll(curator, 'staff topic view');

      await test.step('the conflict step shows the parties under the logged note', async () => {
        await curator.getByTestId('decision-start').click();
        await curator.waitForURL(/\?decide=1/);
        await expect(curator.getByTestId('conflict-logged')).toHaveText(
          message('en', 'conflict', 'identity.logged'),
        );
        await expect(curator.locator('[data-testid="conflict-party"][data-party="author"]')).toContainText(
          'Demo Author',
        );
        const submit = curator.getByTestId('conflict-submit');
        await hydrated(submit);
        await curator.getByTestId('conflict-none').check();
        await submit.click();
        await expect(curator.getByTestId('decision-declared-none')).toBeVisible();
      });

      await test.step('the reject form offers only active reasons the author may see, with the author’s preview', async () => {
        await curator.getByTestId('decision-open-reject').click();
        const select = curator.getByTestId('decision-reason');
        const offered = await select
          .locator('option')
          .evaluateAll((options) =>
            options.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== ''),
          );
        const offeredNames = await select.locator('option').allTextContents();
        const shown = DEMO_REJECTION_REASONS.filter((r) => r.visibleToAuthor !== false && r.active !== false);
        expect(offered).toHaveLength(shown.length);
        for (const hidden of DEMO_REJECTION_REASONS.filter((r) => !shown.includes(r))) {
          expect(offeredNames).not.toContain(hidden.name.en);
        }
        await expect(curator.getByTestId('decision-reasons-draft')).toHaveText(
          message('en', 'decision', 'draftLabel'),
        );
        // Reasons before actions: the button waits for a reason and a comment.
        const reject = curator.getByTestId('decision-reject');
        await hydrated(reject);
        await expect(reject).toBeDisabled();
        const reason = DEMO_REJECTION_REASONS.find((r) => r.code === 'economics_not_proven');
        if (!reason) throw new Error('the demo reason economics_not_proven is missing');
        await select.selectOption({ label: reason.name.en });
        await curator.getByTestId('decision-reject-comment').fill(REJECT_COMMENT);
        // The preview is in the author's interface locale (Russian for the demo author, who joined in
        // Russian), as the author will read it; the card is Russian too.
        await expect(curator.getByTestId('decision-preview-outcome')).toHaveText(
          message('ru', 'author', 'result.kind.reject'),
        );
        await expect(curator.getByTestId('decision-preview-reason')).toHaveText(reason.name.ru ?? '');
        await expect(curator.getByTestId('decision-preview-comment')).toHaveText(REJECT_COMMENT);
        await expectNoSidewaysScroll(curator, 'reject form');
        await expect(reject).toBeEnabled();
        await reject.click();
        await expect(curator.getByTestId('staff-topic-stage')).toHaveAttribute('data-state', 'rejected');
        await expect(
          curator.locator('[data-testid="staff-topic-decision"][data-kind="reject"]'),
        ).toBeVisible();
        await expect(curator.getByTestId('decision-drawer')).toHaveCount(0);
      });
    }
  });

  await test.step('the author reads the decision, the reason in Russian and the comment', async () => {
    {
      const author = await signedIn(browser, 'author', `/cabinet/${publicId}`);
      const result = author.getByTestId('topic-result');
      await expect(result).toHaveAttribute('data-kind', 'reject');
      await expect(author.getByTestId('topic-decision-outcome')).toHaveText(
        message('ru', 'author', 'result.kind.reject'),
      );
      const reason = DEMO_REJECTION_REASONS.find((r) => r.code === 'economics_not_proven');
      await expect(author.getByTestId('topic-decision-reason')).toHaveText(reason?.name.ru ?? '');
      await expect(author.getByTestId('topic-decision-comment')).toHaveText(REJECT_COMMENT);
      await expectNoSidewaysScroll(author, 'author result');
    }
  });

  await test.step('the auditor finds the decision and the read of the parties in the topic’s log', async () => {
    await withPage(browser, async (auditor) => {
      await signIn(auditor, 'auditor', { next: `/topics/${publicId}/log` });
      await expect(
        auditor.locator('[data-testid="topic-log-entry"][data-action="topic.rejected"]'),
      ).toBeVisible();
      await expect(
        auditor.locator(
          '[data-testid="topic-log-entry"][data-action="topic.rejected"] [data-testid="topic-log-actor"]',
        ),
      ).toHaveAttribute('data-actor-shown', 'true');
      await expect(auditor.getByTestId('topic-log-chain').first()).toBeVisible();
      await expect(
        auditor.locator('[data-testid="topic-log-read"][data-view="topic.parties_viewed"]').first(),
      ).toBeVisible();
      await expectNoSidewaysScroll(auditor, 'topic log');
    });
  });
});

test('a declared conflict of interest blocks the decision', async ({ browser }) => {
  const page = await signedIn(browser, 'curator_a', `/topics/${seededTopic('parking-sensors')}`);
  await expect(page.getByTestId('decision-blocked')).toHaveText(message('en', 'conflict', 'blocked'));
  await expect(page.getByTestId('decision-start')).toHaveCount(0);
  await expect(page.getByTestId('decision-forms')).toHaveCount(0);
});

test('a curator escalates and the top executive takes the topic', async ({ browser }) => {
  const publicId = seededTopic('smart-water-meters');

  await test.step('curator A escalates with a comment', async () => {
    const page = await signedIn(browser, 'curator_a', '/topics');
    await declareNoConflict(page, publicId);
    await page.getByTestId('decision-open-escalate').click();
    const escalate = page.getByTestId('decision-escalate');
    await hydrated(escalate);
    await page.getByTestId('decision-escalate-comment').fill('Please decide: the amount is above my level.');
    await escalate.click();
    await expect(page.locator('[data-testid="staff-topic-decision"][data-kind="escalate"]')).toBeVisible();
    await expect(page.getByTestId('staff-topic-escalation')).toBeVisible();
    await expect(page.getByTestId('decision-drawer')).toHaveCount(0);
  });

  await test.step('the top executive finds it first in the queue, marked escalated, and takes it', async () => {
    await withPage(browser, async (executive) => {
      await signIn(executive, 'top_executive', { next: '/topics' });
      const item = executive.locator(`[data-testid="decision-queue-topic"][data-public-id="${publicId}"]`);
      await expect(item).toHaveAttribute('data-escalated', 'true');
      await expect(item.getByTestId('decision-queue-escalated')).toBeVisible();
      await expect(executive.getByTestId('decision-queue-topic').first()).toHaveAttribute(
        'data-escalated',
        'true',
      );
      await expectNoSidewaysScroll(executive, 'decision queue');
      await declareNoConflict(executive, publicId);
      await expect(executive.locator('#decision-title')).toHaveText(
        message('en', 'escalation', 'resolveTitle'),
      );
      await expect(executive.getByTestId('decision-open-escalate')).toHaveCount(0);
      await executive.getByTestId('decision-open-take').click();
      const take = executive.getByTestId('decision-take');
      await hydrated(take);
      await take.click();
      await expect(executive.locator('[data-testid="staff-topic-decision"][data-kind="take"]')).toBeVisible();
      await expect(executive.getByTestId('staff-topic-escalation')).toHaveCount(0);
    });
  });
});

test('the author resubmits a returned topic with another company, and the protocol office reroutes it', async ({
  browser,
}) => {
  const publicId = seededTopic('rainwater-reuse');
  const mining = companyId('demo-mining-metals');

  await test.step('the author reads the comment and sends the topic again to another company', async () => {
    const page = await signedIn(browser, 'author', `/cabinet/${publicId}`);
    await expect(page.getByTestId('topic-result')).toHaveAttribute('data-kind', 'rework');
    await expect(page.getByTestId('topic-decision-comment')).not.toBeEmpty();
    const send = page.getByTestId('resubmit-send');
    await hydrated(send);
    await page.getByTestId('card-edit-proposed_company_id').selectOption(mining);
    await send.click();
    await page.waitForURL(new RegExp(`/cabinet/${publicId}\\?resubmitted=1$`));
    await expect(page.getByTestId('topic-resubmitted')).toBeVisible();
    await expectNoSidewaysScroll(page, 'resubmitted topic');
  });

  await test.step('the protocol office sees "Re-routing required" and reroutes it', async () => {
    {
      const office = await signedIn(browser, 'protocol_office', '/office/routing');
      const row = office.locator(`[data-testid="routing-topic"][data-public-id="${publicId}"]`);
      // The worker scores the resubmitted card within seconds; then the topic can be routed.
      await expect
        .poll(
          async () => {
            await office.reload();
            return row.getByTestId('routing-open').count();
          },
          {
            message: 'the worker scores the resubmitted topic',
            timeout: 60_000,
            intervals: [1000, 2000, 3000],
          },
        )
        .toBe(1);
      await expect(row).toHaveAttribute('data-rerouting', 'true');
      await expect(row.getByTestId('routing-topic-rerouting')).toBeVisible();
      await test.step('the staff view says the new version has no English title and summary yet', async () => {
        await office.goto(`/topics/${publicId}`);
        await expect(office.getByTestId('staff-topic-canonical-missing')).toHaveText(
          message('en', 'content', 'label.canonicalMissing'),
        );
        await office.goto('/office/routing');
      });
      await row.getByTestId('routing-open').click();
      await expect(office.getByTestId('routing-rerouting-required')).toBeVisible();
      await office.getByTestId('routing-company').selectOption(mining);
      await office.getByTestId('routing-show-curators').click();
      await office
        .getByTestId('routing-line')
        .selectOption({ label: lineName('demo-mining-metals', 'copper') });
      await office.getByTestId('routing-show-curators').click();
      await expect(office).toHaveURL(/line=[0-9a-f-]{36}/);
      const confirm = office.getByTestId('routing-confirm');
      await hydrated(confirm);
      await office
        .locator(`[data-testid="routing-curator"][data-user-id="${account('curator_b').userId}"] input`)
        .check();
      // A Russian card: the new version needs its own English title and summary, written by a person.
      await expect(office.getByTestId('routing-canonical')).toBeVisible();
      await office.getByTestId('routing-canonical-title').fill(RESUBMITTED_TITLE);
      await office
        .getByTestId('routing-canonical-summary')
        .fill('Collect rainwater from roofs to water courtyards, with the payback and estimate added.');
      await confirm.click();
      // The resubmission with another company sent the topic back to the queue: it is routed afresh.
      await office.waitForURL(new RegExp(`/office/routing\\?routed=${publicId}&action=route$`));
      await expect(office.getByTestId('routing-done')).toBeVisible();
    }
  });

  await test.step("curator B reads the new version's English title", async () => {
    const curator = await signedIn(browser, 'curator_b', `/topics/${publicId}`);
    const canonical = curator.getByTestId('staff-topic-canonical');
    await expect(canonical).toContainText(message('en', 'content', 'label.humanCanonical'));
    await expect(canonical).toContainText(RESUBMITTED_TITLE);
    await expect(curator.getByTestId('staff-topic-canonical-missing')).toHaveCount(0);
  });
});

/**
 * Opens the screens as the account in en-XA, then in ar-XB, and sets English back: en-XA shows no
 * untranslated interface string (catalog keys only, codes never raw), ar-XB runs right to left; neither
 * scrolls sideways on a phone.
 */
async function inPseudoLocales(
  browser: Browser,
  key: AccountKey,
  screens: { name: string; path: string; ready: string }[],
): Promise<void> {
  await withPage(browser, async (page) => {
    await signIn(page, key);
    try {
      for (const tag of ['en-XA', 'ar-XB'] as const) {
        await switchLanguage(page, tag);
        for (const screen of screens) {
          await page.goto(screen.path);
          await expect(page.getByTestId(screen.ready).first()).toBeVisible();
          if (tag === 'en-XA') expect(await untranslatedWords(page), screen.name).toEqual([]);
          else await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
          await expectNoSidewaysScroll(page, `${tag} ${screen.name}`);
        }
      }
    } finally {
      // Demo people read English; leave the preference as the other specs expect it.
      await switchLanguage(page, 'en');
    }
  });
}

test('en-XA and ar-XB: the funnel screens show no untranslated interface string and fit right to left', {
  tag: '@pseudo-locale',
}, async ({ browser }) => {
  // The development server compiles each route on its first request.
  test.setTimeout(900_000);
  const lighting = seededTopic('courtyard-lighting');
  await inPseudoLocales(browser, 'curator_a', [
    { name: 'decision queue', path: '/topics', ready: 'decision-queue' },
    { name: 'staff topic view', path: `/topics/${lighting}`, ready: 'decision-start' },
    { name: 'log extract', path: `/topics/${lighting}/log`, ready: 'topic-log-entry' },
  ]);
  await inPseudoLocales(browser, 'protocol_office', [
    { name: 'routing form', path: `/office/routing/${seededTopic('solar-panels')}`, ready: 'routing-form' },
  ]);
  await inPseudoLocales(browser, 'author', [
    { name: 'cabinet result', path: `/cabinet/${seededTopic('rooftop-gardens')}`, ready: 'topic-result' },
  ]);
});
