import { expect, type Page, test } from '@playwright/test';
import { message } from './support/catalog';
import { queryE2e } from './support/db';
import { account } from './support/state';
import { horizontalOverflow, hydrated, signIn, switchLanguage } from './support/ui';

// Slice 1.1 demo (docs/plans/stage-1.md, slice 1.1 "Demo"), on a phone at 360 px, with two people:
// the protocol office sees the version 2 settings with every AI switch off, "Nothing is sent abroad" and
// "No model has passed a live evaluation", and proposes the next version; approving its own proposal is
// refused; the top executive approves it, and the AI switches stay off.
//
// Since slice 1.3 the seed puts version 2 in force (proposed by the protocol office, approved by the top
// executive: the plan's §J.1), so the version proposed here is the next one after the newest, read from
// the database; before slice 1.3 the seed left version 1 unapproved and this spec proposed version 2.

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

test('the protocol office proposes the next settings version and the top executive approves it', async ({
  page,
  browser,
}) => {
  await page.setViewportSize(PHONE);
  const [newest] = await queryE2e<{ version: number }>(
    `select max(version)::int as version from tema.config_versions where kind = 'settings' and company_id is null`,
  );
  const next = (newest?.version ?? 0) + 1;
  expect(next).toBeGreaterThanOrEqual(3);

  await test.step('the protocol office sees version 2 in force with every AI switch off', async () => {
    await signIn(page, 'protocol_office');
    await page.goto('/office/settings');
    await expect(page.getByTestId('settings-status')).toHaveText(message('en', 'settings', 'status.inForce'));
    await expect(page.getByTestId('settings-section-ai')).toHaveAttribute('open', '');
    await expect(page.getByTestId('settings-section-ai-draft')).toHaveCount(0);
    await expectEverySwitchOff(page);
    // Version 2 is in force: nothing reads as an upgraded version 1 any more. Its audio retention is
    // still unset (carried over from version 1: the lawyers have not set it).
    await expect(page.getByTestId('settings-upgraded')).toHaveCount(0);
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

  await test.step('it proposes the next version as prefilled', async () => {
    const submit = page.getByTestId('settings-propose-submit');
    await hydrated(submit);
    const prefilled = JSON.parse(await page.getByTestId('settings-content').inputValue()) as {
      schemaVersion: number;
      ai: { enabled: boolean; foreignPath: { enabled: boolean } };
    };
    expect(prefilled.schemaVersion).toBe(2);
    expect(prefilled.ai.enabled).toBe(false);
    expect(prefilled.ai.foreignPath.enabled).toBe(false);
    await page.getByTestId('settings-note').fill(`Settings version ${next} for Stage 1 (e2e)`);
    await submit.click();
    await expect(page.getByTestId('settings-propose-result')).toHaveAttribute('data-status', 'ok');
    await expect(page.getByTestId(`settings-version-${next}`)).toBeVisible();
    // Proposed, not yet in force: version 2 still is.
    await expect(page.getByTestId(`settings-version-${next}`)).not.toContainText(
      message('en', 'settings', 'status.inForce'),
    );
    await expect(page.getByTestId('settings-status')).toHaveText(message('en', 'settings', 'status.inForce'));
    await expectEverySwitchOff(page);
  });

  await test.step('approving its own proposal is refused', async () => {
    const approve = page.getByTestId(`settings-approve-${next}`);
    await hydrated(approve);
    page.once('dialog', (dialog) => dialog.accept());
    await approve.click();
    await expect(page.getByTestId(`settings-approve-result-${next}`)).toHaveText(
      message('en', 'errors', 'config.self_approval'),
    );
    const approvals = await queryE2e<{ n: number }>(
      `select count(*)::int as n
         from tema.config_approvals a
         join tema.config_versions v on v.id = a.config_version_id
        where v.kind = 'settings' and v.company_id is null and v.version = $1`,
      [next],
    );
    expect(approvals).toEqual([{ n: 0 }]);
  });

  await test.step('the top executive approves it, and every AI switch stays off', async () => {
    const other = await browser.newContext({ viewport: PHONE });
    try {
      const executive = await other.newPage();
      await signIn(executive, 'top_executive');
      await executive.goto('/office/settings');
      const approve = executive.getByTestId(`settings-approve-${next}`);
      await hydrated(approve);
      executive.once('dialog', (dialog) => dialog.accept());
      await approve.click();
      await expect(executive.getByTestId('settings-status')).toHaveText(
        message('en', 'settings', 'status.inForce'),
      );
      await expect(executive.getByTestId(`settings-version-${next}`)).toContainText(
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
        where v.kind = 'settings' and v.company_id is null and v.version = $1`,
      [next],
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
