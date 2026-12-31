import { test, expect, devices } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { ensureSetup, confirmSudoIfAsked, loginAs, OPERATOR } from './fixtures';

test.use({ ...devices['Pixel 7'] });

async function assertOnScreen(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} should be rendered`).not.toBeNull();
  const width = (await locator.page().viewportSize())!.width;
  expect(box!.x, `${label} starts off the left edge`).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width, `${label} runs past the right edge (${Math.round(box!.x + box!.width)} > ${width})`).toBeLessThanOrEqual(width + 1);
}

test('every overlay opens fully inside a phone screen', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);

  await page.keyboard.press('Meta+k');
  const palette = page.getByRole('dialog').first();
  await palette.waitFor();
  await assertOnScreen(palette, 'the command palette');
  await page.keyboard.press('Escape');

  await page.goto('/records');
  await page.getByRole('button', { name: 'New activity' }).click();
  const form = page.getByRole('dialog', { name: 'New activity' });
  await form.waitFor();
  await assertOnScreen(form, 'a form dialog');
  await page.keyboard.press('Escape');

  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog').first();
  await shortcuts.waitFor();
  await assertOnScreen(shortcuts, 'the shortcuts dialog');
  await page.keyboard.press('Escape');
});

test('a tab strip too wide for the screen scrolls, and shows the tab you are on', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // Administration, for a leader who runs the unit, has more pages than fit across any phone.
  await page.goto('/team/access-log');
  const active = page.getByRole('navigation', { name: 'Administration pages' }).getByRole('link', { name: 'Access log' });
  await active.waitFor();
  await assertOnScreen(active, 'the page you are on');

  await page.goto('/admin/data');
  await confirmSudoIfAsked(page);
  const section = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Backup and restore' });
  await section.waitFor();
  await assertOnScreen(section, 'the console section you are on');
});

test('on a very short screen a form scrolls with its buttons, so its fields have the height under the title', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/work/tasks');
  await page.setViewportSize({ width: 320, height: 320 });
  await page.getByRole('button', { name: 'New task' }).first().click();
  const form = page.getByRole('dialog', { name: 'New task' });
  await form.waitFor();
  const [header, footer, close] = [form.locator('header'), form.locator('footer'), form.getByRole('button', { name: 'Close', exact: true })];

  // The buttons and the note above them once kept 167 of the 320 px whatever was left, and the form had 77.
  const room = async () => { const top = (await header.boundingBox())!; return Math.min((await footer.boundingBox())!.y, 320) - top.y - top.height; };
  await expect.poll(room, { message: 'the height the form has to itself' }).toBeGreaterThanOrEqual(200);

  // From where the form opens, Tab reaches each field in turn and then the buttons, and brings each into view (of a box
  // several lines tall, the browser brings the line being typed in).
  const stops = [form.getByLabel('Title'), form.getByLabel('Due'), form.getByLabel('Notes'), form.getByRole('button', { name: 'Add task' })];
  for (const stop of stops) {
    // A date takes a Tab for each of its parts.
    for (let i = 0; i < 8 && !(await stop.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
    await expect(stop).toBeFocused();
    await expect(stop).toBeInViewport({ ratio: 0.5 });
    await expect(close).toBeInViewport({ ratio: 0.99 });
  }
  // The part that scrolls takes a Tab stop, so its end can be read with the arrow keys.
  // It is the only such stop: the form's own box, which scrolls alone on a taller screen, takes none here.
  const scrolls = form.locator('div[tabindex="0"]');
  await expect(scrolls).toHaveCount(1);
  await expect(scrolls.locator('footer')).toHaveCount(1);
  await scrolls.focus();
  // The browser lets go of a key that comes while the scroll before it is still running, so each is let run out first.
  const scrolledBy = async (key: 'Home' | 'End') => {
    await scrolls.evaluate((el) => { delete el.dataset.rested; el.addEventListener('scrollend', () => { el.dataset.rested = 'yes'; }, { once: true }); });
    await page.keyboard.press(key);
    await expect(scrolls).toHaveAttribute('data-rested', 'yes');
  };
  await scrolledBy('Home');
  await expect(stops[0]).toBeInViewport({ ratio: 0.99 });
  await scrolledBy('End');
  await expect(stops[3]).toBeInViewport({ ratio: 0.99 });

  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'New task' }).first().click();
  await form.waitFor();
  await close.click();
  await expect(form).toHaveCount(0);
});

test('on a tall phone, and on one held sideways, a long form keeps its buttons in view while it scrolls', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/records');
  await page.getByRole('button', { name: 'New activity' }).click();
  const form = page.getByRole('dialog', { name: 'New activity' });
  await form.waitFor();
  const save = form.getByRole('button', { name: 'Add activity' });
  const body = form.locator('[tabindex="0"]').filter({ has: page.getByLabel('Title') });
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect(body, `the form is longer than its room at ${width} px`).toHaveCount(1);
    for (const to of ['top', 'end']) {
      const at = await body.evaluate((el, end) => { el.scrollTop = end ? el.scrollHeight : 0; return el.scrollTop; }, to === 'end');
      expect(at > 0, `the form scrolls to its ${to} at ${width} px`).toBe(to === 'end');
      await expect(save).toBeInViewport({ ratio: 0.99 });
    }
  }
});
