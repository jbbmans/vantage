import { test, expect, type Page } from '@playwright/test';
import { ensureSetup, loginAs, logout, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * The keyboard walk (ADR-0032; WCAG 2.2 AA): where focus is can always be seen (2.4.7) and is never hidden under
 * the sticky header or the phone's tab bar (2.4.11); a dialog gives focus back to what opened it, and so does the phone
 * menu (2.4.3); a button that is busy keeps focus; a form that refuses a save puts focus on the first field to fix
 * (3.3.1); single-key shortcuts can be turned off (2.1.4).
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/** Tab `n` times; for each stop, what the page can say about it. */
async function walk(page: Page, n: number) {
  const stops: Array<{ name: string; outline: number; shadow: boolean; field: boolean; chrome: boolean; covered: string | null }> = [];
  for (let i = 0; i < n; i += 1) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(async () => {
      // The page keeps focus clear of its chrome a frame after focus moves; read it after that.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { name: 'BODY', outline: 0, shadow: false, field: false, chrome: true, covered: null };
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      // What is drawn at the middle of the focused control: the sticky header or the tab bar there means it is hidden
      // under them (2.4.11). A control that is itself fixed on top, like the skip link, is never covered.
      const hit = document.elementFromPoint(Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1), Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1));
      const over = hit && !el.contains(hit) && !hit.contains(el) ? hit.closest('header.sticky, nav.tabbar') : null;
      return {
        name: `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || ''}`,
        outline: style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) || 0,
        shadow: style.boxShadow !== 'none',
        field: el.matches('input, select, textarea, .field'),
        chrome: Boolean(el.closest('header.sticky, nav.tabbar, [role=dialog], aside')),
        covered: over ? (over.matches('nav.tabbar') ? 'the tab bar' : 'the header') : null,
      };
    }));
  }
  return stops;
}

test('every Tab stop shows where focus is', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  for (const path of ['/', '/record/activities', '/team', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    for (const stop of await walk(page, 30)) {
      if (stop.name === 'BODY') continue;
      expect(stop.outline >= 2 || (stop.field && stop.shadow), `${path}: ${stop.name}`).toBeTruthy();
    }
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 640 } });

  test('focus never hides under the header or the tab bar', async ({ page, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    for (const path of ['/record/activities', '/team', '/settings', '/work/tasks']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      for (const stop of await walk(page, 40)) {
        if (stop.chrome) continue;
        expect(stop.covered, `${path}: ${stop.name} is under ${stop.covered}`).toBeNull();
      }
    }
  });

  test('the menu is a dialog that gives focus back', async ({ page, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    const opener = page.getByRole('button', { name: 'Open menu' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Today' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(opener).toBeFocused();
  });
});

test('a dialog gives focus back to what opened it', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The search button is named by the words it shows (WCAG 2.5.3, label in name).
  for (const [opener, dialog] of [['Log activity', 'Log activity'], ['Search work, records, reference…', null]] as const) {
    const button = page.getByRole('banner').getByRole('button', { name: opener, exact: true });
    await button.focus();
    await page.keyboard.press('Enter');
    const open = dialog ? page.getByRole('dialog', { name: dialog }) : page.getByRole('dialog');
    await expect(open).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(open).toBeHidden();
    await expect(button, opener).toBeFocused();
  }
  await page.goto('/record/duty');
  const record = page.getByRole('button', { name: 'Record duty' }).first();
  await record.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Record duty' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(record).toBeFocused();
});

test('a busy button keeps focus, and a refused sign-in leaves it there', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Username' }).fill(OPERATOR.username);
  await page.locator('input[type=password]').fill(`${PASSWORD}-wrong`);
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
  await signIn.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: /incorrect/i })).toBeVisible();
  await expect(signIn).toBeFocused();
});

test('a refused save puts focus on the first field to fix', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/settings?tab=profile');
  const first = page.getByLabel('First name');
  await first.fill('');
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await expect(first).toBeFocused();
  // The field that took focus looks focused: a field to fix is red either way, so red alone does not say where focus is.
  const outline = () => first.evaluate((el) => { const s = getComputedStyle(el); return `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`; });
  const bad = await page.evaluate(() => `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--bad').trim().split(/\s+/).join(', ')})`);
  expect(await outline(), 'the invalid field while it has focus').toBe(`2px solid ${bad}`);
  await page.keyboard.press('Tab');
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  expect(await outline(), 'the invalid field once focus has left it').not.toContain('solid');
});

test('single-key shortcuts can be turned off, and on again', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/settings?tab=appearance');
  const toggle = page.getByRole('switch', { name: /Keyboard shortcuts/i });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'Log activity' })).toHaveCount(0);
  await page.goto('/settings?tab=appearance');
  await page.getByRole('switch', { name: /Keyboard shortcuts/i }).click();
  await expect(page.getByRole('switch', { name: /Keyboard shortcuts/i })).toBeChecked();
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog', { name: 'Log activity' })).toBeVisible();
});

test('tabs move with the arrow keys and name their panel', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/settings');
  const list = page.getByRole('tablist', { name: 'Settings sections' });
  const tabs = list.getByRole('tab');
  await expect(tabs.first()).toBeVisible();
  const selected = list.getByRole('tab', { selected: true });
  await selected.focus();
  const before = await selected.textContent();
  await page.keyboard.press('ArrowRight');
  const now = list.getByRole('tab', { selected: true });
  await expect(now).toBeFocused();
  expect(await now.textContent()).not.toEqual(before);
  const panel = await now.getAttribute('aria-controls');
  expect(panel, 'the tab names its panel').toBeTruthy();
  await expect(page.locator(`[id="${panel}"]`)).toHaveAttribute('role', 'tabpanel');
});

test('the view switcher outlines the view the arrow keys move to, inside the list', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const short = unique('VK').toUpperCase();
  const created = await page.request.post('/api/org/units', { headers: { 'x-vantage-client': '1' }, data: { name: `Views Team ${short}`, short_name: short, parent_id: 'G8' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId('view-switcher')).toContainText('G8');
  await page.keyboard.press('v');
  const options = page.getByRole('listbox', { name: 'Views' }).getByRole('option');
  await expect(options.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const next = options.nth(1);
  await expect(next).toBeFocused();
  const accent = await page.evaluate(() => `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().split(/\s+/).join(', ')})`);
  await expect(next).toHaveCSS('outline-style', 'solid');
  await expect(next).toHaveCSS('outline-width', '2px');
  await expect(next).toHaveCSS('outline-color', accent);
  // The list clips what is drawn outside its own edge, so the outline sits inside the option.
  expect(await next.evaluate((el) => parseFloat(getComputedStyle(el).outlineOffset))).toBeLessThanOrEqual(0);
});

test('in Search, the arrow keys keep the highlighted result in view, and the pointer leaves the list where it is', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // A laptop's screen. With nothing typed, Search lists what was opened lately, Log activity and every page: more than fit.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search' });
  await expect(search).toBeFocused();
  const list = page.getByRole('listbox');
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), 'more results than the list shows at once').toBeTruthy();
  // Focus stays in the search box, which names the highlighted result, so the browser scrolls nothing by itself.
  const highlighted = async () => page.locator(`[id="${await search.getAttribute('aria-activedescendant')}"]`);
  for (let press = 1; press <= 12; press += 1) {
    await page.keyboard.press('ArrowDown');
    await expect(await highlighted(), `the result highlighted by ArrowDown, press ${press}`).toBeInViewport({ ratio: 1 });
  }
  // Tab stays in the dialog after the list has moved.
  await page.keyboard.press('Tab');
  await expect(search).toBeFocused();
  for (let press = 1; press <= 12; press += 1) await page.keyboard.press('ArrowUp');
  await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await expect(list.getByRole('option').first()).toBeInViewport({ ratio: 1 });

  // A result the pointer comes to rest on is highlighted where it lies, even one the list's edge cuts in half: the list
  // does not slide under the pointer.
  const cut = await list.evaluate((el) => {
    const row = el.children[9] as HTMLElement;
    el.scrollTop += row.getBoundingClientRect().top + row.offsetHeight / 2 - el.getBoundingClientRect().bottom;
    const box = el.getBoundingClientRect();
    return { id: row.id, x: box.left + box.width / 2, y: box.bottom - row.offsetHeight / 4, at: el.scrollTop };
  });
  await page.mouse.move(cut.x, cut.y);
  await expect(search).toHaveAttribute('aria-activedescendant', cut.id);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await list.evaluate((el) => el.scrollTop), 'the list stays where the pointer found it').toBe(cut.at);
});

test('in Search, a new list of results starts at its top, where the highlight is', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search' });
  await expect(search).toBeFocused();
  const list = page.getByRole('listbox');
  // The list as the arrow keys, a wheel or a finger leave it: scrolled well past its first results.
  await list.evaluate((el) => { el.scrollTop = 300; });
  expect(await list.evaluate((el) => el.scrollTop), 'the list scrolled').toBe(300);
  // Typing lists other results and highlights the first of them, the one Enter opens: it has to be in view.
  await page.keyboard.type('re');
  const first = list.getByRole('option').first();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), 'still more results than the list shows at once').toBeTruthy();
  await expect(first).toBeInViewport({ ratio: 1 });
});
