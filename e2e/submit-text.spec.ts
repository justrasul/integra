import { expect, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import {
  ASK_RU,
  answerQuestion,
  chooseLanguage,
  confirmSubmission,
  expectNoSidewaysScroll,
  PROPOSAL_RU,
  pageLanguage,
  startSubmission,
  TOPIC_ID,
  typeProposal,
  untranslatedWords,
  waitUntilScored,
} from './support/intake';
import { account, readState } from './support/state';
import { hydrated, signIn, switchLanguage } from './support/ui';

// Slice 1.3 (docs/plans/stage-1.md, "Topic core"), on a 360 px phone screen: the author types a
// fictional proposal, the rules prefill the card (amount, currency, date, company, each with a "from your
// text" chip), the language chip shows the detected language and can be changed, the one rule-chosen
// question asks for the ask, the author confirms at C1 and gets a topic ID; the cabinet shows the topic
// at stage New, then Scored "Not AI-assessed" once the worker has run; the protocol office sees it in the
// read-only routing queue. C3 is refused and creates nothing. The same path in the pseudo-locale en-XA
// leaves no untranslated interface string on the card review and on the topic page (tagged
// @pseudo-locale: it runs on the development server, project "pseudo-locales").

test.use({ viewport: { width: 360, height: 800 } });

test('an author submits typed text, confirms, and the topic reaches the cabinet and the routing queue', async ({
  page,
  browser,
}) => {
  const author = account('author');
  const mining = readState().companies['demo-mining-metals'];
  expect(mining).toBeDefined();
  let submissionId = '';
  let publicId = '';

  await test.step('the entry page: C1 chosen, C2 not offered while its switch is off, C3 shown', async () => {
    await signIn(page, 'author', { next: '/submit' });
    await expect(page).toHaveURL(/\/submit$/);
    await expect(page.getByTestId('submit-ai')).toBeVisible();
    await expect(page.getByTestId('submit-level-1')).toBeChecked();
    await expect(page.getByTestId('submit-level-2')).toHaveCount(0);
    await expect(page.getByTestId('submit-level-3')).toBeVisible();
    await expectNoSidewaysScroll(page, '/submit');
  });

  await test.step('the typed proposal drafts the card by rule', async () => {
    submissionId = await startSubmission(page);
    await expect(page.getByTestId('submit-nothing-abroad')).toBeVisible();
    await expectNoSidewaysScroll(page, 'text step');
    await typeProposal(page, PROPOSAL_RU);
    for (const field of ['title', 'summary', 'amount_minor', 'timeline_date', 'proposed_company_id']) {
      const row = page.getByTestId(`card-field-${field}`);
      await expect(row.locator('dd'), field).toHaveAttribute('data-empty', 'false');
      await expect(page.getByTestId(`card-field-${field}-source`), `${field} source chip`).toBeVisible();
    }
    await expect(page.getByTestId('card-field-ask').locator('dd')).toHaveAttribute('data-empty', 'true');
    await expect(page.getByTestId('card-field-timeline_date').locator('time')).toHaveAttribute(
      'datetime',
      '2027-03-31',
    );
    const lang = await pageLanguage(page);
    const [names] = await queryE2e<{ name_i18n: Record<string, string> }>(
      'select name_i18n from tema.companies where id = $1',
      [mining],
    );
    await expect(page.getByTestId('card-field-proposed_company_id')).toContainText(
      names?.name_i18n[lang] ?? names?.name_i18n.en ?? '',
    );
    await expect(page.getByTestId('card-level')).toContainText(message(lang, 'common', 'confidentiality.c1'));
    // The rule draft as stored: 15 million tenge in minor units, the date, the company.
    const [draft] = await queryE2e<{ fields: Record<string, unknown>; language: string }>(
      `select fields, language from tema.card_drafts where submission_id = $1 order by revision desc limit 1`,
      [submissionId],
    );
    expect(draft?.fields).toMatchObject({
      amount_minor: '1500000000',
      currency: 'KZT',
      timeline_date: '2027-03-31',
      proposed_company_id: mining,
    });
    await expectNoSidewaysScroll(page, 'card review');
  });

  await test.step('the language chip shows the detected language, and the author may change it', async () => {
    const lang = await pageLanguage(page);
    const chip = page.getByTestId('language-chip');
    await expect(chip).toHaveAttribute('data-language', 'ru');
    await expect(chip).toHaveAttribute('data-source', 'detected');
    await expect(chip).toContainText(message(lang, 'content', 'language.ru'));
    await chooseLanguage(page, 'kk');
    await expect(chip).toContainText(message(lang, 'content', 'language.kk'));
    await chooseLanguage(page, 'ru');
    await expectNoSidewaysScroll(page, 'language chip');
  });

  await test.step('one rule-chosen question asks for the ask; the answer fills it', async () => {
    const questions = page.getByTestId('question');
    await expect(questions).toHaveCount(1);
    await expect(questions.first()).toHaveAttribute('data-field', 'ask');
    await expect(page.getByTestId('submit-step')).toHaveAttribute('data-state', 'awaiting_clarification');
    await answerQuestion(page, 'ask', ASK_RU);
    await expect(page.getByTestId('card-field-ask').locator('dd')).toHaveAttribute('data-empty', 'false');
  });

  await test.step('confirmation registers the topic: its ID, stage New or already Scored', async () => {
    publicId = await confirmSubmission(page);
    const stage = await page.getByTestId('topic-stage').getAttribute('data-stage');
    expect(['new', 'scored']).toContain(stage);
    await expect(page.getByTestId('topic-language')).toHaveAttribute('data-language', 'ru');
    await expect(page.getByTestId('topic-field-ask')).toContainText(ASK_RU);
    await expectNoSidewaysScroll(page, 'topic page');
  });

  await test.step('the worker scores it "Not AI-assessed"; the history shows both stages', async () => {
    await waitUntilScored(page);
    await expect(page.getByTestId('topic-assessment-reason')).toBeVisible();
    const transitions = page.getByTestId('topic-transition');
    await expect(transitions).toHaveCount(2);
    await expect(transitions.nth(0)).toHaveAttribute('data-stage', 'new');
    await expect(transitions.nth(1)).toHaveAttribute('data-stage', 'scored');
    await expect(page.getByTestId('topic-logged')).toBeVisible();
    await expectNoSidewaysScroll(page, 'scored topic page');
  });

  await test.step('"Your text" opens the segment viewer and records the read (slice 1.3 review)', async () => {
    const readsOf = async () =>
      (
        await queryE2e<{ n: number }>(
          `select count(*)::int as n from audit.read_events
            where subject_type = 'submission' and subject_id = $1 and scope = 'segments:own' and actor_id = $2`,
          [submissionId, author.userId],
        )
      )[0]?.n ?? 0;
    const before = await readsOf();
    const sources = page.getByTestId('topic-sources');
    await expect(sources).toHaveAttribute('data-open', 'false');
    await expect(page.getByTestId('topic-source')).toHaveCount(0);
    await page.getByTestId('topic-sources-toggle').click();
    await page.waitForURL(/\?sources=1/);
    await expect(sources).toHaveAttribute('data-open', 'true');
    const typed = page.locator('[data-testid="topic-source"][data-kind="typed"]');
    await expect(typed.first()).toBeVisible();
    await expect(typed.first().locator('[data-user-content]')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('[data-testid="topic-source"][data-kind="clarification"]')).toContainText(
      ASK_RU,
    );
    expect(await readsOf()).toBe(before + 1);
    await expectNoSidewaysScroll(page, 'topic sources');
  });

  await test.step('the cabinet lists the topic with its stage', async () => {
    await page.goto('/cabinet');
    const row = page.locator(`[data-testid="cabinet-topic"][data-public-id="${publicId}"]`);
    await expect(row).toHaveAttribute('data-stage', 'scored');
    await expect(page.getByTestId('cabinet-topic').first()).toBeVisible();
    await expectNoSidewaysScroll(page, '/cabinet');
  });

  await test.step('the records: the author registered it, the system scored it, the reads are logged', async () => {
    const entries = await queryE2e<{ action: string; actor_role: string; actor_id: string | null }>(
      `select e.action, e.actor_role, e.actor_id::text
         from audit.entries e join tema.topics t on t.id::text = e.subject_id
        where t.public_id = $1 and e.subject_type = 'topic' order by e.id`,
      [publicId],
    );
    // Since slice 1.4 the scoring job also proposes a routing: the card names a company of the holding.
    expect(entries.map((e) => [e.action, e.actor_role])).toEqual([
      ['topic.registered', 'author'],
      ['topic.assessed', 'system'],
      ['routing.proposed', 'system'],
    ]);
    expect(entries[0]?.actor_id).toBe(author.userId);
    const views = await queryE2e<{ n: number }>(
      `select count(*)::int as n from audit.read_events r join tema.topics t on t.id::text = r.subject_id
        where t.public_id = $1 and r.subject_type = 'topic' and r.actor_id = $2`,
      [publicId, author.userId],
    );
    expect(views[0]?.n).toBeGreaterThan(0);
  });

  await test.step('the protocol office sees it in the read-only routing queue, under the company', async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    try {
      const office = await context.newPage();
      await signIn(office, 'protocol_office', { next: '/office/routing' });
      await expect(office).toHaveURL(/\/office\/routing$/);
      const group = office.locator(`[data-testid="routing-group"][data-group="${mining}"]`);
      await expect(
        group.locator(`[data-testid="routing-topic"][data-public-id="${publicId}"]`),
      ).toBeVisible();
      await expect(office.getByTestId('routing-logged')).toBeVisible();
      await expect(office.locator('[data-testid="routing-queue"] form')).toHaveCount(0);
      await expectNoSidewaysScroll(office, '/office/routing');
    } finally {
      await context.close();
    }
    const reads = await queryE2e<{ n: number }>(
      `select count(*)::int as n from audit.read_events where subject_type = 'routing_queue' and actor_id = $1`,
      [account('protocol_office').userId],
    );
    expect(reads[0]?.n).toBeGreaterThan(0);
  });
});

test('a consent withdrawn in Privacy stops a confirmation from a tab opened before (slice 1.3 review)', async ({
  page,
  context,
}) => {
  // A new fictional author of its own: withdrawing the consent must not touch the seeded authors.
  const stamp = Date.now().toString(36);
  const author = {
    displayName: 'Demo Logistics Partner (e2e)',
    email: `logistics.partner.${stamp}@example.com`,
    password: `e2e-withdraw-${stamp}-password`,
  };
  let submissionId = '';

  await test.step('join with the consent and AI review, and bring a submission to confirmation', async () => {
    await page.goto('/join');
    await hydrated(page.getByTestId('join-code-submit'));
    await page.getByTestId('join-code').fill(readState().withdrawalAccessCode);
    await page.getByTestId('join-code-submit').click();
    await expect(page.getByTestId('join-account-form')).toBeVisible();
    await page.getByTestId('join-name').fill(author.displayName);
    await page.getByTestId('join-email').fill(author.email);
    await page.getByTestId('join-password').fill(author.password);
    await page.getByTestId('join-consent-personal').check();
    await page.getByTestId('join-ai-yes').check();
    await page.getByTestId('join-submit').click();
    await expect(page).toHaveURL(/\/home$/);
    submissionId = await startSubmission(page);
    await typeProposal(page, PROPOSAL_RU);
    await answerQuestion(page, 'ask', ASK_RU);
    await expect(page.getByTestId('submit-step')).toHaveAttribute('data-state', 'awaiting_confirmation');
    await hydrated(page.getByTestId('submit-confirm'));
  });

  await test.step('in a second tab, Privacy withdraws the personal-data consent', async () => {
    const privacy = await context.newPage();
    await privacy.goto('/cabinet/privacy');
    const withdraw = privacy.getByTestId('privacy-withdraw-personal');
    await hydrated(withdraw);
    privacy.once('dialog', (dialog) => void dialog.accept());
    await withdraw.click();
    await expect(privacy.getByTestId('privacy-consent-state')).toHaveAttribute('data-state', 'not-given');
    await privacy.close();
  });

  await test.step('the confirmation from the first tab is refused, and no topic exists', async () => {
    const lang = await pageLanguage(page);
    await page.getByTestId('submit-confirm').click();
    await expect(page.getByTestId('confirm-message')).toContainText(
      message(lang, 'errors', 'consent.personal_data_required'),
    );
    await expect(page).toHaveURL(new RegExp(`/submit/${submissionId}$`));
    const topics = await queryE2e<{ n: number }>(
      'select count(*)::int as n from tema.topics where submission_id = $1',
      [submissionId],
    );
    expect(topics[0]?.n).toBe(0);
    const [row] = await queryE2e<{ state: string }>('select state from tema.submissions where id = $1', [
      submissionId,
    ]);
    expect(row?.state).toBe('awaiting_confirmation');
    await expectNoSidewaysScroll(page, 'refused confirmation');
  });
});

test('C3 is refused at the first step and creates nothing', async ({ page }) => {
  const author = account('author');
  const count = async () =>
    (
      await queryE2e<{ n: number }>('select count(*)::int as n from tema.submissions where author_id = $1', [
        author.userId,
      ])
    )[0]?.n;
  await signIn(page, 'author', { next: '/submit' });
  const before = await count();
  const start = page.getByTestId('submit-start');
  await hydrated(start);
  await page.getByTestId('submit-level-3').check();
  await start.click();
  const lang = await pageLanguage(page);
  await expect(page.getByTestId('submit-start-message')).toContainText(
    message(lang, 'errors', 'intake.level_c3'),
  );
  await expect(page).toHaveURL(/\/submit$/);
  expect(await count()).toBe(before);
  await expectNoSidewaysScroll(page, 'C3 refused');
});

test('en-XA: the card review and the topic page show no untranslated interface string', {
  tag: '@pseudo-locale',
}, async ({ page }) => {
  // The development server compiles each route on its first request.
  test.setTimeout(480_000);
  await signIn(page, 'author');
  await switchLanguage(page, 'en-XA');
  try {
    await startSubmission(page);
    await typeProposal(page, PROPOSAL_RU);
    expect(await untranslatedWords(page), 'card review').toEqual([]);
    await answerQuestion(page, 'ask', ASK_RU);
    const publicId = await confirmSubmission(page);
    expect(publicId).toMatch(TOPIC_ID);
    expect(await untranslatedWords(page), 'topic page').toEqual([]);
    await expectNoSidewaysScroll(page, 'en-XA topic page');
  } finally {
    // The seeded author joined in Russian; leave the preference as the other specs expect it.
    await switchLanguage(page, 'ru');
  }
});
