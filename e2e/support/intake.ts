import { expect, type Page } from '@playwright/test';
import { horizontalOverflow, hydrated } from './ui';

// The author's submission steps of slice 1.3, acted through the interface a person uses (/submit, then
// /submit/<id>, then the cabinet). Shared by e2e/submit-text.spec.ts and e2e/stage1-demo.spec.ts. The
// steps are checked by test ids and data attributes; where text matters, against the catalog of the
// page's own language (the seeded author joined in Russian).

/** A fictional proposal in Russian with an amount, a date and a company of the demo dictionary. */
export const PROPOSAL_RU =
  'Предлагаем Горно-металлургической группе (демо) построить общий железнодорожный тупик для двух фабрик. ' +
  'Это сократит простой вагонов.\n\nЭкономия 15 млн тенге в год, запуск до марта 2027.';

/** The answer to the one question the rules ask for that proposal: the ask is missing. */
export const ASK_RU = 'Просим согласовать проект и выделить площадку у второй фабрики.';

export const TOPIC_ID = /^T-\d{4}-\d{6}$/;

/** The page's interface language, from <html lang>. */
export async function pageLanguage(page: Page): Promise<string> {
  return (await page.locator('html').getAttribute('lang')) ?? 'en';
}

export async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const report = await horizontalOverflow(page);
  expect(report.offenders, `${what}: elements outside the ${report.viewport} px viewport`).toEqual([]);
  expect(report.documentWidth, `${what}: the page scrolls sideways`).toBeLessThanOrEqual(report.viewport);
}

/** Step "level": C1 (the default) and start; returns the new submission's ID from the address. */
export async function startSubmission(page: Page): Promise<string> {
  await page.goto('/submit');
  const start = page.getByTestId('submit-start');
  await hydrated(start);
  await expect(page.getByTestId('submit-level-1')).toBeChecked();
  await start.click();
  await page.waitForURL(/\/submit\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split('/').pop() ?? '';
}

/** Step "text": type the proposal and wait for the card review. */
export async function typeProposal(page: Page, text: string): Promise<void> {
  const send = page.getByTestId('submit-text-submit');
  await hydrated(send);
  await page.getByTestId('submit-text').fill(text);
  await send.click();
  await expect(page.getByTestId('card-review')).toBeVisible({ timeout: 30_000 });
}

/** Changes the language of the original with the chip's form and waits for the chip to show it. */
export async function chooseLanguage(page: Page, code: string): Promise<void> {
  const details = page.getByTestId('language-change');
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
  const save = page.getByTestId('language-save');
  await hydrated(save);
  await page.getByTestId('language-select').selectOption(code);
  await save.click();
  const chip = page.getByTestId('language-chip');
  await expect(chip).toHaveAttribute('data-language', code);
  await expect(chip).toHaveAttribute('data-source', 'author');
}

/** Answers the open question about `field`. */
export async function answerQuestion(page: Page, field: string, text: string): Promise<void> {
  const question = page.locator(`[data-testid="question"][data-field="${field}"]`);
  await expect(question).toHaveAttribute('data-answered', 'false');
  const send = question.getByTestId('question-submit');
  await hydrated(send);
  await question.getByTestId('question-answer').fill(text);
  await send.click();
  await expect(question).toHaveAttribute('data-answered', 'true');
}

/** Step "confirm": confirms and returns the topic ID from the topic page it lands on. */
export async function confirmSubmission(page: Page): Promise<string> {
  await expect(page.getByTestId('submit-step')).toHaveAttribute('data-state', 'awaiting_confirmation');
  const confirm = page.getByTestId('submit-confirm');
  await hydrated(confirm);
  await confirm.click();
  await page.waitForURL(/\/cabinet\/T-\d{4}-\d{6}\?registered=1$/);
  await expect(page.getByTestId('topic-registered')).toBeVisible();
  const publicId = (await page.getByTestId('topic-public-id').textContent())?.trim() ?? '';
  expect(publicId).toMatch(TOPIC_ID);
  return publicId;
}

/**
 * Reloads the topic page until the worker has scored the topic (slice 1.3: "Not AI-assessed", reason
 * settings_off). The worker scores a topic within seconds of its registration.
 */
export async function waitUntilScored(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.reload();
        return page.getByTestId('topic-stage').getAttribute('data-stage');
      },
      { message: 'the worker scores the topic', timeout: 60_000, intervals: [1000, 2000, 3000] },
    )
    .toBe('scored');
  const assessment = page.getByTestId('topic-assessment');
  await expect(assessment).toHaveAttribute('data-mode', 'not_ai_assessed');
  await expect(assessment).toHaveAttribute('data-reason', 'settings_off');
}

/**
 * Interface text on the page that is not in the pseudo-locale: every word of plain ASCII letters in a
 * text node of <main>, outside what is data and not interface text: the person's own words and other
 * isolated values (<bdi>, [data-user-content], [data-raw], and a run between an isolate control U+2066 to
 * U+2068 and its U+2069, which `isolate` puts around a name inside a sentence), dates (<time>) and the
 * choices of a select (dictionary names and currency codes). The pseudo-locale en-XA wraps every message
 * in brackets and accents its letters, so an English word left over is a string that did not come from
 * the catalog.
 */
export async function untranslatedWords(page: Page): Promise<string[]> {
  return page.locator('main').evaluate((main) => {
    const found: string[] = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent) continue;
      if (parent.closest('bdi, time, select, script, style, template, [data-user-content], [data-raw]'))
        continue;
      const text = (node.textContent ?? '').replace(/[\u2066-\u2068][^\u2069]*\u2069/gu, ' ');
      for (const word of text.split(/\s+/)) {
        const bare = word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
        if (/^[A-Za-z]{2,}$/.test(bare)) {
          const id =
            parent.closest('[data-testid]')?.getAttribute('data-testid') ?? parent.tagName.toLowerCase();
          found.push(`${bare} (${id})`);
        }
      }
    }
    return found;
  });
}
