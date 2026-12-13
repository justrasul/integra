import { expect, type Page, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import { account } from './support/state';
import { horizontalOverflow, hydrated, signIn, switchLanguage } from './support/ui';

// Slice 1.1 demo (docs/plans/stage-1.md, slice 1.1 "Demo"), on a phone at 360 px, with two people:
// the protocol office sees the version 2 settings with every AI switch off, the draft label, "Nothing is
// sent abroad" and "No model has passed a live evaluation", and proposes version 2; approving its own
// proposal is refused; the top executive approves it, and the AI switches stay off.
//
// Expects a freshly prepared database (the seed's settings version 1, unapproved), as the other specs
// do: restart the servers or run `pnpm e2e:prepare` before a second run.

const PHONE = { width: 360, height: 800 };
const AI_TASKS = [
  'cardExtraction',
  'clarifyingSelection',
  'injectionScreen',
  'criterionScoring',
  'translation',
  'stt',
  'ocr',
  'embedding',
] as const;

async function expectEverySwitchOff(page: Page): Promise<void> {
  for (const id of ['ai-switch-enabled', 'ai-switch-foreign-path', 'ai-switch-live-evals']) {
    await expect(page.getByTestId(id), id).toHaveAttribute('data-state', 'off');
  }
  for (const code of AI_TASKS) {
    await expect(page.getByTestId(`ai-task-${code}`), code).toHaveAttribute('data-state', 'off');
  }
  await expect(page.getByTestId('ai-switch-enabled')).toHaveText(message('en', 'office', 'settings.ai.off'));
  await expect(page.getByTestId('settings-nothing-abroad')).toHaveText(
    message('en', 'privacy', 'nothingAbroad'),
  );
  await expect(page.getByTestId('settings-no-live-eval')).toHaveText(
    message('en', 'office', 'settings.ai.noLiveEval'),
  );
  await expect(page.getByTestId('settings-foreign-on')).toHaveCount(0);
}

async function expectNoSidewaysScroll(page: Page, where = 'en'): Promise<void> {
  const report = await horizontalOverflow(page);
  expect(report.offenders, `${where}: elements outside ${report.viewport} px`).toEqual([]);
  expect(report.documentWidth, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(report.viewport);
}

/** Opens every closed settings section (and the date lists inside them), so their content is measured. */
async function openEverySection(page: Page): Promise<void> {
  for (const group of [
    page.locator('details[data-testid^="settings-section-"]'),
    page.getByTestId('settings-section-calendar').locator('details'),
  ]) {
    const count = await group.count();
    for (let i = 0; i < count; i++) {
      const details = group.nth(i);
      if ((await details.getAttribute('open')) === null) await details.locator('summary').first().click();
      await expect(details).toHaveAttribute('open', '');
    }
  }
}

test('the protocol office proposes settings version 2 and the top executive approves it', async ({
  page,
  browser,
}) => {
  await page.setViewportSize(PHONE);

  await test.step('the protocol office sees version 2 with every AI switch off, as a draft', async () => {
    await signIn(page, 'protocol_office');
    await page.goto('/office/settings');
    await expect(page.getByTestId('settings-status')).toHaveText(message('en', 'settings', 'status.draft'));
    await expect(page.getByTestId('settings-section-ai')).toHaveAttribute('open', '');
    await expect(page.getByTestId('settings-section-ai-draft')).toHaveText(
      message('en', 'settings', 'draftLabel'),
    );
    await expectEverySwitchOff(page);
    // The stored version 1 predates the new settings: they read as their safe values until a newer
    // version is approved, and the screen says so.
    await expect(page.getByTestId('settings-upgraded')).toBeVisible();
    await expect(page.getByTestId('settings-audio-retention-unset')).toHaveText(
      message('en', 'office', 'retention.unset'),
    );
    await expect(page.getByTestId('settings-propose-draft')).toBeVisible();
    await openEverySection(page);
    await expectNoSidewaysScroll(page);
  });

  await test.step('the screen fits 360 px in Russian and Kazakh too, every section open', async () => {
    for (const tag of ['ru', 'kk']) {
      await switchLanguage(page, tag);
      await expect(page.getByTestId('settings-nothing-abroad')).toHaveText(
        message(tag, 'privacy', 'nothingAbroad'),
      );
      await openEverySection(page);
      await expectNoSidewaysScroll(page, tag);
    }
    await switchLanguage(page, 'en');
  });

  await test.step('it proposes version 2 as prefilled', async () => {
    const submit = page.getByTestId('settings-propose-submit');
    await hydrated(submit);
    const prefilled = JSON.parse(await page.getByTestId('settings-content').inputValue()) as {
      schemaVersion: number;
      ai: { enabled: boolean; foreignPath: { enabled: boolean } };
    };
    expect(prefilled.schemaVersion).toBe(2);
    expect(prefilled.ai.enabled).toBe(false);
    expect(prefilled.ai.foreignPath.enabled).toBe(false);
    await page.getByTestId('settings-note').fill('Settings version 2 for Stage 1 (e2e)');
    await submit.click();
    await expect(page.getByTestId('settings-propose-result')).toHaveAttribute('data-status', 'ok');
    await expect(page.getByTestId('settings-version-2')).toBeVisible();
    // Proposed, not yet in force.
    await expect(page.getByTestId('settings-status')).toHaveText(message('en', 'settings', 'status.draft'));
    await expectEverySwitchOff(page);
  });

  await test.step('approving its own proposal is refused', async () => {
    const approve = page.getByTestId('settings-approve-2');
    await hydrated(approve);
    page.once('dialog', (dialog) => dialog.accept());
    await approve.click();
    await expect(page.getByTestId('settings-approve-result-2')).toHaveText(
      message('en', 'errors', 'config.self_approval'),
    );
    const approvals = await queryE2e<{ n: number }>(
      `select count(*)::int as n
         from tema.config_approvals a
         join tema.config_versions v on v.id = a.config_version_id
        where v.kind = 'settings' and v.company_id is null and v.version = 2`,
    );
    expect(approvals).toEqual([{ n: 0 }]);
  });

  await test.step('the top executive approves it, and every AI switch stays off', async () => {
    const other = await browser.newContext({ viewport: PHONE });
    try {
      const executive = await other.newPage();
      await signIn(executive, 'top_executive');
      await executive.goto('/office/settings');
      const approve = executive.getByTestId('settings-approve-2');
      await hydrated(approve);
      executive.once('dialog', (dialog) => dialog.accept());
      await approve.click();
      await expect(executive.getByTestId('settings-status')).toHaveText(
        message('en', 'settings', 'status.inForce'),
      );
      await expect(executive.getByTestId('settings-version-2')).toContainText(
        message('en', 'settings', 'status.inForce'),
      );
      await expect(executive.getByTestId('settings-section-ai-draft')).toHaveCount(0);
      await expect(executive.getByTestId('settings-upgraded')).toHaveCount(0);
      await expectEverySwitchOff(executive);
      await expectNoSidewaysScroll(executive);
    } finally {
      await other.close();
    }

    const rows = await queryE2e<{ schema_version: number; ai_enabled: boolean; approved_by: string }>(
      `select (v.content->>'schemaVersion')::int as schema_version,
              (v.content #>> '{ai,enabled}')::boolean as ai_enabled,
              a.approved_by
         from tema.config_versions v
         join tema.config_approvals a on a.config_version_id = v.id
        where v.kind = 'settings' and v.company_id is null and v.version = 2`,
    );
    expect(rows).toEqual([
      { schema_version: 2, ai_enabled: false, approved_by: account('top_executive').userId },
    ]);
    const switches = await queryE2e<{ ai_enabled: boolean; foreign_enabled: boolean }>(
      'select ai_enabled, foreign_enabled from tema.ai_switches()',
    );
    expect(switches).toEqual([{ ai_enabled: false, foreign_enabled: false }]);
  });
});
