import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR } from './fixtures';

/**
 * The app's frame on a phone, where the top bar has room for an icon and not for its words: what the icon stands for is
 * still said, in words a screen reader reads (WCAG 1.1.1), and a change of status is announced (WCAG 4.1.3).
 */
test.use({ viewport: { width: 390, height: 844 } });

test('on a phone the top bar says Offline in words a screen reader reads, and announces the connection dropping', async ({ page, context, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const bar = page.getByRole('banner');
  const offline = bar.getByRole('status').filter({ hasText: 'Offline' });
  await expect(offline).toHaveCount(0);
  // A status is announced when its words change, so it has to be in the bar before they do.
  const regions = await bar.getByRole('status').count();

  await context.setOffline(true);
  await expect(offline).toHaveText('Offline. New entries queue on this device.');
  expect(await bar.getByRole('status').count(), 'the words arrive in a status that was already in the bar').toBe(regions);
  // At this width the marker is drawn as its icon alone: the word has no room beside the page's title.
  await expect(page.getByText('Offline', { exact: true })).toBeHidden();

  await context.setOffline(false);
  await expect(offline).toHaveCount(0);
  expect(await bar.getByRole('status').count()).toBe(regions);
});
