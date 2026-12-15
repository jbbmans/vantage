import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, loginAs, registerAs, unique, OPERATOR } from './fixtures';

/**
 * Help → Manual (ADR-0082): the contents, a chapter with every task in its eight parts and its pictures, the glossary,
 * and the whole manual as a PDF the server draws from the same words.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const PARTS = ['Purpose', 'When to use it', 'Required information', 'Step-by-step instructions', 'Expected results', 'Common mistakes', 'Troubleshooting', 'Permissions'];

test('the manual is under Help, a chapter at a time, each task in its eight parts with its pictures', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await registerAs(page, unique('man'));
  const rail = page.getByRole('navigation', { name: 'Primary' });
  await rail.getByRole('link', { name: 'Help', exact: true }).click();
  await rail.getByRole('link', { name: 'Manual', exact: true }).click();
  await expect(page).toHaveURL(/\/help\/manual$/);
  await expect(page.getByRole('heading', { name: 'Manual', level: 1 })).toBeVisible();
  const chapters = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Chapters', exact: true }) });
  await expect(chapters.getByRole('link')).toHaveCount(18);
  await chapters.getByRole('link', { name: /Accessing Vantage/ }).click();

  await expect(page).toHaveURL(/\/help\/manual\/accessing$/);
  await expect(page.getByRole('heading', { name: 'Accessing Vantage', level: 1 })).toBeVisible();
  await expect(page.getByText('Written for everyone who uses Vantage.')).toBeVisible();
  const task = page.getByRole('article', { name: 'Accept an invitation' });
  for (const part of PARTS) await expect(task.getByText(part, { exact: true }), part).toBeVisible();
  await expect(task.getByRole('listitem').filter({ hasText: 'Select Join and sign in.' })).toBeVisible();

  // Every picture has its alternative text and loads; the first is numbered as the printed manual numbers it.
  const shown = await page.locator('main img[src^="/manual/"]').evaluateAll((imgs) => imgs.map((i) => ({ alt: i.getAttribute('alt') || '', src: i.getAttribute('src') || '' })));
  expect(shown.length).toBeGreaterThan(3);
  for (const s of shown) expect(s.alt.length, s.src).toBeGreaterThan(20);
  for (const src of new Set(shown.map((s) => s.src))) expect((await page.request.get(src)).status(), src).toBe(200);
  await expect(page.getByText(/^Figure 1-1\. /)).toBeVisible();

  // A task is reached from the list beside the chapter, and the chapter leads on to the next.
  await page.getByRole('navigation', { name: 'In this chapter' }).getByRole('link', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/#w-sign-out$/);
  await page.getByRole('navigation', { name: 'Chapters' }).getByRole('link', { name: /2\. Understanding the interface/ }).click();
  await expect(page.getByRole('heading', { name: 'Understanding the interface', level: 1 })).toBeVisible();

  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  expect(serious, 'a chapter').toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, 'a chapter fits a phone').toBeLessThanOrEqual(width + 1);
});

test('the glossary spells out every acronym, and the whole manual downloads as a PDF', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await page.goto('/help/manual/glossary');
  await expect(page.getByRole('heading', { name: 'Glossary', level: 1 })).toBeVisible();
  const acronyms = page.getByRole('table', { name: 'Acronyms' });
  await expect(acronyms.getByRole('row').filter({ hasText: 'Common Access Card' })).toContainText('CAC');
  await expect(acronyms.getByRole('row').filter({ hasText: 'Junior Enlisted Performance Evaluation System' })).toContainText('JEPES');

  await page.goto('/help/manual');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download as PDF' }).click();
  expect((await download).suggestedFilename()).toBe('vantage-manual.pdf');
  await expect(page.getByText('Downloaded vantage-manual.pdf.')).toBeVisible();

  await page.goto('/help/manual/no-such-chapter');
  await expect(page.getByText('That chapter is not in the manual')).toBeVisible();
  await page.getByRole('link', { name: 'All chapters' }).click();
  await expect(page.getByRole('heading', { name: 'Manual', level: 1 })).toBeVisible();
});
