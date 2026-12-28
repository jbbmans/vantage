import { test, expect, type APIRequestContext } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

// MARADMINs kept with their text and read for whom they name (ADR-0068). The feed is the test server's stand-in
// (tests/browser/server.ts): 901/29 carries its text, names Corporals and PMOS 3451 and supersedes 902/29, which is held
// by title alone. The feed is off for every other spec, so this one turns it on and off again, as the operator.
//
// The reader is a Marine this spec registers, a Corporal in 3451. The operator will not do: a full run sets the
// instance up through the screen with no rank (01-setup), and a spec run alone sets it up with one (ensureSetup).

test.use({ contextOptions: { reducedMotion: 'reduce' } });
const H = { 'x-vantage-client': '1' };
const serious = (violations: Array<{ impact?: string | null; id: string }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

async function feed(request: APIRequestContext, on: boolean) {
  expect((await request.post('/api/auth/login', { headers: H, data: { username: OPERATOR.username, password: PASSWORD } })).ok()).toBeTruthy();
  expect((await request.post('/api/auth/sudo', { headers: H, data: { password: PASSWORD } })).ok()).toBeTruthy();
  const res = await request.put('/api/platform/runtime', { headers: H, data: { maradminsEnabled: on } });
  expect(res.ok(), await res.text()).toBeTruthy();
}

test('a message is marked for the Marine it names, shows its deadline and its text, and the one it supersedes shows as cancelled', async ({ page, request, browser }) => {
  await ensureSetup(request);
  await feed(request, true);
  try {
    await registerAs(page, unique('reader'), { rank_id: 'Cpl', mos: '3451' });
    await page.goto('/maradmins');
    // By the row's own number: a row's summary can name another message ("It supersedes MARADMIN 902/29").
    const row = (number: string) => page.getByRole('listitem').filter({ has: page.getByText(`MARADMIN ${number}`, { exact: true }) });
    // The reader is a Corporal in 3451: the message names both.
    await expect(row('901/29')).toContainText('For you');
    await expect(row('901/29')).toContainText('Due 15 Feb 30');
    await expect(row('901/29')).toContainText('This MARADMIN solicits Corporals and Sergeants to lateral move into PMOS 3451.');
    await expect(row('902/29')).toContainText('Cancelled');
    await expect(row('010/29'), 'a cancellation notice is not a message').toHaveCount(0);
    expect(serious((await new AxeBuilder({ page }).analyze()).violations)).toEqual([]);

    await page.getByRole('tab', { name: /^For you \(1\)$/ }).click();
    await expect(row('901/29')).toBeVisible();
    await expect(row('902/29')).toHaveCount(0);

    await row('901/29').getByRole('button', { name: /LATERAL MOVE INTO PMOS 3451/ }).click();
    const message = page.getByRole('dialog', { name: 'MARADMIN 901/29' });
    await expect(message).toContainText('Names your pay grade (E-4) and your MOS (3451).');
    await expect(message).toContainText('Deadline, 15 Feb 2030.');
    await expect(message).toContainText('Applications must be submitted no later than 15 February 2030.');
    await expect(message).toContainText('E-4 · E-5 · MOS 3451');
    await expect(message).toContainText('EXAMPLE BRANCH · TEL: 703-555-0100');
    await expect(message.getByRole('listitem').filter({ hasText: 'Release authorized by BGen Example' })).toBeVisible();
    await expect(message.getByRole('link', { name: /Read on marines\.mil/ })).toHaveAttribute('href', 'https://www.marines.mil/m/901');
    expect(serious((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations)).toEqual([]);

    // What it supersedes opens from it, and says what cancelled it and that only its title is held.
    await message.getByRole('button', { name: 'MARADMIN 902/29' }).first().click();
    const cancelled = page.getByRole('dialog', { name: 'MARADMIN 902/29' });
    await expect(cancelled).toContainText('Cancelled by MARADMIN 901/29');
    await expect(cancelled).toContainText('Vantage holds this message’s title, not its text.');

    // The day Vantage read the message is the reader's day: at 2330Z on 30 September it is 1 October in Tokyo.
    const tokyo = await browser.newContext({ timezoneId: 'Asia/Tokyo', storageState: await page.context().storageState() });
    const abroad = await tokyo.newPage();
    await abroad.route('**/api/maradmins/*', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), fetched_at: '2026-09-30T23:30:00.000Z' } });
    });
    await abroad.goto('/maradmins');
    await abroad.getByRole('button', { name: /LATERAL MOVE INTO PMOS 3451/ }).first().click();
    await expect(abroad.getByRole('dialog', { name: 'MARADMIN 901/29' })).toContainText('on marines.mil, 01 Oct 26.');
    await tokyo.close();
  } finally {
    await feed(request, false);
  }
});
