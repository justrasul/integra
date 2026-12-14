import { expect, type Page, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import { account, readState } from './support/state';
import { horizontalOverflow, hydrated, signIn } from './support/ui';

// Consent v3, one AI choice and the rights register (slice 1.2, docs/plans/stage-1.md), on a 360 px
// phone screen. The join form shows the consent wording v3, the AI notice and the AI choice with neither
// option preselected, and no cross-border tick while the foreign path is off. The submission entry shows
// the live AI choice and never a second tick. A person whose consent names an older wording, or who
// withdrew it, goes to re-acceptance first and cannot reach the submission page without it. Privacy turns
// AI review off, shows the AI notice and the draft banners before AI review can be turned on again, and
// withdraws the consent; a withdrawal shows as a request answered automatically. The protocol office
// answers a request in the register; reads and the answer are logged. Each test prepares what it reads
// (review of slice 1.2: the register test no longer needs a request filed by another test).
//
// The seeded authors joined in Russian (their locale preference is ru), so their screens are checked by
// test ids and data attributes, and by the Russian catalog where text matters.

test.use({ viewport: { width: 360, height: 780 } });

const CURRENT_VERSION_PATTERN = /^draft-2026-12-14\.\d+$/;
const EARLIER_VERSION = 'draft-2026-12-12.2';

async function enterCode(page: Page, code: string): Promise<void> {
  await page.goto('/join');
  await hydrated(page.getByTestId('join-code-submit'));
  await page.getByTestId('join-code').fill(code);
  await page.getByTestId('join-code-submit').click();
  await expect(page.getByTestId('join-account-form')).toBeVisible();
}

async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const report = await horizontalOverflow(page);
  expect(report.offenders, `${what}: elements outside the 360 px viewport`).toEqual([]);
  expect(report.documentWidth, `${what}: the page scrolls sideways`).toBeLessThanOrEqual(report.viewport);
}

test('the join form in Kazakh shows both draft banners', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'kk-KZ', viewport: { width: 360, height: 780 } });
  try {
    const page = await context.newPage();
    // Checking a code does not redeem it: the next test joins with the same code.
    await enterCode(page, readState().consentAccessCode);
    await expect(page.locator('html')).toHaveAttribute('lang', 'kk');
    await expect(page.locator('[data-notice="consent.draftWording"]')).toHaveText(
      message('kk', 'auth', 'consent.draftWording'),
    );
    await expect(page.locator('[data-notice="consent.draftTranslation"]')).toHaveText(
      message('kk', 'auth', 'consent.draftTranslation'),
    );
    await expect(page.getByTestId('join-nothing-abroad')).toHaveText(
      message('kk', 'privacy', 'nothingAbroad'),
    );
  } finally {
    await context.close();
  }
});

test('an author joins at the current wording, turns AI review off, withdraws and accepts again', async ({
  page,
}) => {
  const stamp = Date.now().toString(36);
  const author = {
    // Fictional: a role label and an address on the reserved example.com domain.
    displayName: 'Demo Equipment Supplier (e2e)',
    email: `equipment.supplier.${stamp}@example.com`,
    password: `e2e-consent-${stamp}-password`,
  };

  await test.step('the join form: the AI notice, an unchosen AI choice, no cross-border tick', async () => {
    await enterCode(page, readState().consentAccessCode);
    await expect(page.getByTestId('join-ai-notice')).toBeVisible();
    await expect(page.getByTestId('join-ai-notice-body')).toHaveText(message('en', 'auth', 'ai.notice.body'));
    await expect(page.getByTestId('join-ai-yes')).not.toBeChecked();
    await expect(page.getByTestId('join-no-ai')).not.toBeChecked();
    await expect(page.getByTestId('join-cross-border')).toHaveCount(0);
    await expect(page.locator('input[type="checkbox"]')).toHaveCount(1);
    await expect(page.getByTestId('join-nothing-abroad')).toHaveText(
      message('en', 'privacy', 'nothingAbroad'),
    );
    // English is the source wording: draft until the lawyers approve it, no translation banner.
    await expect(page.locator('[data-notice="consent.draftWording"]')).toHaveText(
      message('en', 'auth', 'consent.draftWording'),
    );
    await expect(page.locator('[data-notice="consent.draftTranslation"]')).toHaveCount(0);
    await expectNoSidewaysScroll(page, 'join form');
  });

  await test.step('join with AI review', async () => {
    await page.getByTestId('join-name').fill(author.displayName);
    await page.getByTestId('join-email').fill(author.email);
    await page.getByTestId('join-password').fill(author.password);
    await page.getByTestId('join-consent-personal').check();
    await page.getByTestId('join-ai-yes').check();
    await page.getByTestId('join-submit').click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('author-ai-choice')).toHaveAttribute('data-choice', 'ai');
  });

  await test.step('the submission entry shows the live choice and no second tick', async () => {
    await page.goto('/submit');
    await expect(page.getByTestId('submit-ai')).toHaveAttribute('data-ai', 'on');
    await expect(page.getByTestId('submit-ai')).toHaveText(message('en', 'privacy', 'ai.on'));
    // Slice 1.3 put the first step of the form here: the level choice is the only field, never a tick.
    await expect(page.locator('main input[type="checkbox"]')).toHaveCount(0);
    await expect(page.locator('main input:not([type="hidden"]):not([name="level"])')).toHaveCount(0);
    await expectNoSidewaysScroll(page, 'submission entry');
    await page.getByTestId('submit-change-ai').click();
    await expect(page).toHaveURL(/\/cabinet\/privacy$/);
  });

  await test.step('Privacy: turn AI review off; the withdrawal is answered automatically', async () => {
    await expect(page.getByTestId('privacy-ai-state')).toHaveAttribute('data-ai', 'on');
    await expect(page.getByTestId('privacy-nothing-abroad')).toBeVisible();
    await expect(page.getByTestId('privacy-abroad-allow')).toHaveCount(0);
    await hydrated(page.getByTestId('privacy-ai-off'));
    await page.getByTestId('privacy-ai-off').click();
    await expect(page.getByTestId('privacy-ai-state')).toHaveAttribute('data-ai', 'off');
    // Turning it on again shows what the person consents to: the AI notice, the AI choice and the
    // draft banner of the wording, as on the consent screens.
    await expect(page.getByTestId('privacy-ai-on')).toBeVisible();
    await expect(page.getByTestId('privacy-ai-notice-body')).toHaveText(
      message('en', 'auth', 'ai.notice.body'),
    );
    await expect(page.getByTestId('privacy-ai-choice')).toHaveText(message('en', 'auth', 'ai.choice.withAi'));
    await expect(
      page.getByTestId('privacy-ai-draft-notices').locator('[data-notice="consent.draftWording"]'),
    ).toHaveText(message('en', 'auth', 'consent.draftWording'));
    const withdrawal = page.locator('[data-testid="own-request"][data-kind="withdrawal"]');
    await expect(withdrawal).toHaveCount(1);
    await expect(withdrawal).toHaveAttribute('data-status', 'answered');
    await expect(withdrawal.getByTestId('own-request-due')).toHaveAttribute('data-due', 'automatic');
    await expectNoSidewaysScroll(page, 'privacy');

    await page.goto('/submit');
    await expect(page.getByTestId('submit-ai')).toHaveAttribute('data-ai', 'off');
    await expect(page.getByTestId('submit-ai')).toHaveText(message('en', 'privacy', 'ai.off'));
  });

  await test.step('Privacy: file an explanation request; no due date while the lawyers decide it', async () => {
    await page.goto('/cabinet/privacy');
    const send = page.getByTestId('dsr-submit');
    await hydrated(send);
    await page.getByTestId('dsr-kind-explanation').check();
    await send.click();
    await expect(page.getByTestId('dsr-form-message')).toHaveText(message('en', 'privacy', 'requests.done'));
    const explanation = page.locator('[data-testid="own-request"][data-kind="explanation"]');
    await expect(explanation).toHaveCount(1);
    await expect(explanation).toHaveAttribute('data-status', 'open');
    await expect(explanation.getByTestId('own-request-due')).toHaveAttribute('data-due', 'not_set');
    await expect(explanation.getByTestId('own-request-due')).toHaveText(message('en', 'dsr', 'dueNotSet'));
  });

  await test.step('Privacy: withdraw the personal-data consent', async () => {
    await page.goto('/cabinet/privacy');
    const withdraw = page.getByTestId('privacy-withdraw-personal');
    await hydrated(withdraw);
    page.once('dialog', (dialog) => void dialog.accept());
    await withdraw.click();
    await expect(page.getByTestId('privacy-consent-state')).toHaveAttribute('data-state', 'not-given');
    await expect(page.locator('[data-testid="own-request"][data-kind="withdrawal"]')).toHaveCount(2);
    await expect(page.getByTestId('privacy-reaccept')).toBeVisible();
  });

  await test.step('the submission page sends the author to re-acceptance', async () => {
    await page.goto('/submit');
    await expect(page).toHaveURL(/\/consent\?next=%2Fsubmit$/);
    await expect(page.getByTestId('reaccept')).toHaveAttribute('data-reason', 'withdrawn');
    // The earlier AI choice is not carried over.
    await expect(page.getByTestId('consent-ai-yes')).not.toBeChecked();
    await expect(page.getByTestId('consent-no-ai')).not.toBeChecked();
    await expect(page.getByTestId('consent-consent-personal')).not.toBeChecked();
    await expect(page.getByTestId('consent-cross-border')).toHaveCount(0);
    await expect(page.getByTestId('consent-nothing-abroad')).toBeVisible();
    await expectNoSidewaysScroll(page, 're-acceptance');
  });

  await test.step('re-acceptance needs both controls; accept without AI', async () => {
    const submit = page.getByTestId('reaccept-submit');
    await hydrated(submit);
    await submit.click();
    await expect(page.locator('#consent-consent-msg')).toHaveText(
      message('en', 'errors', 'access.consent_required'),
    );
    await expect(page.locator('#consent-ai-msg')).toHaveText(
      message('en', 'errors', 'access.ai_choice_required'),
    );
    await expect(page).toHaveURL(/\/consent\?next=%2Fsubmit$/);

    await page.getByTestId('consent-consent-personal').check();
    await page.getByTestId('consent-no-ai').check();
    await submit.click();
    await expect(page).toHaveURL(/\/submit$/);
    await expect(page.getByTestId('submit-ai')).toHaveAttribute('data-ai', 'off');
  });

  await test.step('the records: new rows at the current wording, AI refused, every change audited', async () => {
    const [user] = await queryE2e<{ id: string }>('select id::text from tema.users where email = $1', [
      author.email,
    ]);
    expect(user).toBeDefined();
    const userId = user?.id ?? '';
    const rows = await queryE2e<{
      purpose: string;
      granted: boolean;
      text_version: string;
      withdrawn: boolean;
    }>(
      `select purpose, granted, text_version, withdrawn_at is not null as withdrawn
         from tema.consents where user_id = $1 order by given_at, id`,
      [userId],
    );
    // In the order they were given: personal data, then the AI choice, at joining and at re-acceptance.
    expect(rows.map((r) => `${r.purpose}:${r.granted}:${r.withdrawn}`)).toEqual([
      'personal_data:true:true',
      'ai_processing:true:true',
      'personal_data:true:false',
      'ai_processing:false:false',
    ]);
    for (const row of rows) expect(row.text_version).toMatch(CURRENT_VERSION_PATTERN);

    // The person's own actions, and the system's answers to the withdrawals.
    const actions = await queryE2e<{ action: string }>(
      `select e.action from audit.entries e
        where (e.actor_id = $1 and (e.action like 'consent.%' or e.action like 'dsr.%'))
           or (e.actor_id is null and e.action = 'dsr.answered' and e.subject_id in
                (select d.id::text from tema.data_subject_requests d where d.user_id = $1))
        order by e.id`,
      [userId],
    );
    expect(actions.map((a) => a.action)).toEqual([
      'consent.recorded',
      'consent.recorded',
      'consent.withdrawn',
      'dsr.received',
      'dsr.answered',
      'dsr.received',
      'consent.withdrawn',
      'dsr.received',
      'dsr.answered',
      'consent.recorded',
      'consent.recorded',
    ]);
  });
});

test('the author of the earlier wording must accept the current one before the submission page', async ({
  page,
}) => {
  const earlier = account('earlier_author');

  await test.step('the start page warns; the submission page sends to re-acceptance', async () => {
    await signIn(page, 'earlier_author');
    await page.goto('/home');
    await expect(page.getByTestId('author-reaccept')).toBeVisible();
    await page.goto('/submit');
    await expect(page).toHaveURL(/\/consent\?next=%2Fsubmit$/);
    await expect(page.getByTestId('reaccept')).toHaveAttribute('data-reason', 'changed');
    await expect(page.getByTestId('reaccept-versions')).toContainText(EARLIER_VERSION);
  });

  await test.step('the current wording, in Russian, with both banners and an unchosen AI choice', async () => {
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.getByTestId('consent-ai-notice-body')).toHaveText(
      message('ru', 'auth', 'ai.notice.body'),
    );
    await expect(page.locator('[data-notice="consent.draftWording"]')).toHaveText(
      message('ru', 'auth', 'consent.draftWording'),
    );
    await expect(page.locator('[data-notice="consent.draftTranslation"]')).toHaveText(
      message('ru', 'auth', 'consent.draftTranslation'),
    );
    // The earlier consent included AI review; the choice is asked again, neither option preselected.
    await expect(page.getByTestId('consent-ai-yes')).not.toBeChecked();
    await expect(page.getByTestId('consent-no-ai')).not.toBeChecked();
    await expect(page.getByTestId('consent-cross-border')).toHaveCount(0);
    await expect(page.getByTestId('consent-nothing-abroad')).toHaveText(
      message('ru', 'privacy', 'nothingAbroad'),
    );
    await expectNoSidewaysScroll(page, 're-acceptance in Russian');
  });

  await test.step('without accepting, the submission page stays closed', async () => {
    await page.goto('/submit');
    await expect(page).toHaveURL(/\/consent\?next=%2Fsubmit$/);
    await expect(page.getByTestId('submit-entry')).toHaveCount(0);
  });

  await test.step('accept with AI review and reach the submission page', async () => {
    const submit = page.getByTestId('reaccept-submit');
    await hydrated(submit);
    await page.getByTestId('consent-consent-personal').check();
    await page.getByTestId('consent-ai-yes').check();
    await submit.click();
    await expect(page).toHaveURL(/\/submit$/);
    await expect(page.getByTestId('submit-ai')).toHaveAttribute('data-ai', 'on');
    await expect(page.getByTestId('submit-ai')).toHaveText(message('ru', 'privacy', 'ai.on'));

    const versions = await queryE2e<{ text_version: string }>(
      `select distinct text_version from tema.consents where user_id = $1 order by text_version`,
      [earlier.userId],
    );
    expect(versions.map((v) => v.text_version)).toEqual([
      EARLIER_VERSION,
      expect.stringMatching(CURRENT_VERSION_PATTERN),
    ]);
  });
});

test('the protocol office answers a request; the reads and the answer are logged', async ({
  page,
  browser,
}) => {
  const office = account('protocol_office');
  const author = account('author');

  let explanationId = '';
  await test.step('an author files a request for an explanation (this test files its own)', async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
    try {
      const authorPage = await context.newPage();
      await signIn(authorPage, 'author', { next: '/cabinet/privacy' });
      await expect(authorPage).toHaveURL(/\/cabinet\/privacy$/);
      const send = authorPage.getByTestId('dsr-submit');
      await hydrated(send);
      await authorPage.getByTestId('dsr-kind-explanation').check();
      await send.click();
      await expect(authorPage.getByTestId('dsr-form-message')).toBeVisible();
    } finally {
      await context.close();
    }
    const [filed] = await queryE2e<{ id: string }>(
      `select id::text from tema.data_subject_requests
        where user_id = $1 and kind = 'explanation' and status = 'open'
        order by received_at desc, id desc limit 1`,
      [author.userId],
    );
    explanationId = filed?.id ?? '';
    expect(explanationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  await test.step('the register: no due date while the period waits for the lawyers', async () => {
    await signIn(page, 'protocol_office', { next: '/office/requests' });
    await expect(page).toHaveURL(/\/office\/requests$/);
    await expect(page.getByTestId('dsr-due-not-set')).toBeVisible();
    await expect(page.getByTestId('dsr-logged')).toBeVisible();
    await expect(
      page.locator('[data-testid="dsr-row"][data-kind="access"][data-status="answered"]'),
    ).toHaveCount(1);
    // The request filed in the first step, open, with no due date.
    const filedRow = page.locator(`[data-testid="dsr-row"][href="/office/requests/${explanationId}"]`);
    await expect(filedRow).toHaveAttribute('data-kind', 'explanation');
    await expect(filedRow).toHaveAttribute('data-status', 'open');
    await expectNoSidewaysScroll(page, 'register');

    await page.getByTestId('dsr-status-filter').selectOption('open');
    await page.getByTestId('dsr-filter-submit').click();
    await expect(page).toHaveURL(/status=open/);
    const rows = page.getByTestId('dsr-row');
    await expect(rows.first()).toBeVisible();
    for (const status of await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-status')))) {
      expect(status).toBe('open');
    }
  });

  let requestId = '';
  await test.step('open the objection and answer it', async () => {
    await page.locator('[data-testid="dsr-row"][data-kind="objection"][data-status="open"]').first().click();
    await expect(page).toHaveURL(/\/office\/requests\/[0-9a-f-]{36}$/);
    requestId = new URL(page.url()).pathname.split('/').pop() ?? '';
    await expect(page.getByTestId('dsr-status')).toHaveAttribute('data-status', 'open');
    await expect(page.getByTestId('dsr-due')).toHaveAttribute('data-due', 'not_set');
    // Refuse (slice 1.3) sits closed under its own heading, apart from the answer.
    await expect(page.getByTestId('dsr-refuse-open')).toBeVisible();
    await expect(page.getByTestId('dsr-refuse-open')).not.toHaveAttribute('open', '');
    await expectNoSidewaysScroll(page, 'request');
    const answer = page.getByTestId('dsr-answer');
    await hydrated(answer);
    await answer.click();
    await expect(page.getByTestId('dsr-status')).toHaveAttribute('data-status', 'answered');
    await expect(page.getByTestId('dsr-answer')).toHaveCount(0);
  });

  await test.step('the log holds the reads and the answer', async () => {
    const reads = await queryE2e<{ subject_type: string; subject_id: string; scope: string }>(
      `select subject_type, subject_id, scope from audit.read_events
        where actor_id = $1 and subject_type in ('dsr_register', 'data_subject_request')`,
      [office.userId],
    );
    expect(reads.some((r) => r.subject_type === 'dsr_register' && r.scope.startsWith('list:'))).toBe(true);
    expect(
      reads.some(
        (r) =>
          r.subject_type === 'data_subject_request' &&
          r.subject_id === requestId &&
          r.scope.startsWith('detail:'),
      ),
    ).toBe(true);

    const decisions = await queryE2e<{ action: string; actor_id: string | null }>(
      `select action, actor_id::text from audit.entries
        where subject_type = 'data_subject_request' and subject_id = $1 order by id`,
      [requestId],
    );
    expect(decisions.map((d) => d.action)).toEqual(['dsr.received', 'dsr.answered']);
    expect(decisions[1]?.actor_id).toBe(office.userId);
  });
});

test('the protocol office refuses a request with a dictionary reason and a reply; the author reads both', async ({
  page,
  browser,
}) => {
  const office = account('protocol_office');
  const author = account('author');
  const reply = 'Объяснение уже есть в уведомлении об ИИ на странице «Конфиденциальность» (e2e).';

  let requestId = '';
  await test.step('an author files a request for an explanation', async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
    try {
      const authorPage = await context.newPage();
      await signIn(authorPage, 'author', { next: '/cabinet/privacy' });
      const send = authorPage.getByTestId('dsr-submit');
      await hydrated(send);
      await authorPage.getByTestId('dsr-kind-explanation').check();
      await send.click();
      await expect(authorPage.getByTestId('dsr-form-message')).toBeVisible();
    } finally {
      await context.close();
    }
    const [filed] = await queryE2e<{ id: string }>(
      `select id::text from tema.data_subject_requests
        where user_id = $1 and kind = 'explanation' and status = 'open'
        order by received_at desc, id desc limit 1`,
      [author.userId],
    );
    requestId = filed?.id ?? '';
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  let reasonId = '';
  await test.step('Refuse needs a reason from the dictionary; with one and a reply it closes the request', async () => {
    await signIn(page, 'protocol_office', { next: `/office/requests/${requestId}` });
    await expect(page.getByTestId('dsr-status')).toHaveAttribute('data-status', 'open');
    await page.getByTestId('dsr-refuse-open').locator('summary').click();
    const refuse = page.getByTestId('dsr-refuse');
    await hydrated(refuse);
    await expectNoSidewaysScroll(page, 'refuse form');

    // Without a reason: refused by the server, nothing closed.
    await page.getByTestId('dsr-refuse-text').fill(reply);
    page.once('dialog', (dialog) => dialog.accept());
    await refuse.click();
    await expect(page.locator('#dsr-refuse-reason-msg')).toBeVisible();
    await expect(page.getByTestId('dsr-status')).toHaveAttribute('data-status', 'open');

    const options = page.getByTestId('dsr-refuse-reason').locator('option:not([value=""])');
    expect(await options.count()).toBeGreaterThan(0);
    reasonId = (await options.first().getAttribute('value')) ?? '';
    await page.getByTestId('dsr-refuse-reason').selectOption(reasonId);
    page.once('dialog', (dialog) => dialog.accept());
    await refuse.click();
    await expect(page.getByTestId('dsr-status')).toHaveAttribute('data-status', 'refused');
    await expect(page.getByTestId('dsr-reason')).toBeVisible();
    await expect(page.getByTestId('dsr-reply')).toContainText(reply);
    await expect(page.getByTestId('dsr-refuse')).toHaveCount(0);
    await expectNoSidewaysScroll(page, 'refused request');
  });

  await test.step('Privacy shows the author the reason and the reply', async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
    try {
      const authorPage = await context.newPage();
      await signIn(authorPage, 'author', { next: '/cabinet/privacy' });
      const lang = (await authorPage.locator('html').getAttribute('lang')) ?? 'en';
      const [reason] = await queryE2e<{ name_i18n: Record<string, string> }>(
        'select name_i18n from tema.rejection_reasons where id = $1',
        [reasonId],
      );
      const own = authorPage.locator(`[data-testid="own-request"][data-id="${requestId}"]`);
      await expect(own).toHaveAttribute('data-status', 'refused');
      await expect(own.getByTestId('own-request-reason')).toContainText(
        reason?.name_i18n[lang] ?? reason?.name_i18n.en ?? '',
      );
      await expect(own.getByTestId('own-request-reply')).toContainText(reply);
      await expectNoSidewaysScroll(authorPage, 'privacy with a refused request');
    } finally {
      await context.close();
    }
  });

  await test.step('the refusal is logged once, by the protocol office; the row keeps the reason', async () => {
    const decisions = await queryE2e<{ action: string; actor_id: string | null }>(
      `select action, actor_id::text from audit.entries
        where subject_type = 'data_subject_request' and subject_id = $1 order by id`,
      [requestId],
    );
    expect(decisions.map((d) => d.action)).toEqual(['dsr.received', 'dsr.refused']);
    expect(decisions[1]?.actor_id).toBe(office.userId);
    const [row] = await queryE2e<{ refusal_reason_id: string | null }>(
      'select refusal_reason_id::text from tema.data_subject_requests where id = $1',
      [requestId],
    );
    expect(row?.refusal_reason_id).toBe(reasonId);
  });
});
