import { test, expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { confirmSudoIfAsked, ensureSetup, joinUnit, loginAs, logout, OPERATOR, PASSWORD, unique } from './fixtures';
import { ACCENTS } from '../../shared/constants.ts';

test.use({ contextOptions: { reducedMotion: 'reduce' } });

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
/** WCAG 2.2 AA. axe leaves target size (2.5.8) off unless its tag is asked for. */
const WCAG22 = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const noSidewaysScroll = async (page: Page, what: string) => {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, `${what} scrolls sideways`).toBeLessThanOrEqual(width + 1);
};

/** Why axe may still leave a contrast check open: what is behind the text cannot be known from the page alone. */
const CONTRAST_UNKNOWABLE = new Set(['pseudoContent', 'bgOverlap', 'elmPartiallyObscured', 'elmPartiallyObscuring', 'outsideViewport', 'shortTextContent', 'nonBmp', 'equalRatio', 'imgNode', 'bgImage', 'fgAlpha']);
/**
 * Text contrast where axe does not look by itself. A table's and a tab strip's scroll shadows (.scroll-x) are background
 * gradients, and axe leaves the contrast of any text over a gradient unchecked. With the shadows off, it measures that
 * text too, and a check it still leaves open, on the page or in the frame around it, fails unless the reason is one no
 * page could settle.
 */
async function contrastPass(page: Page, what: string) {
  const style = await page.addStyleTag({ content: '.scroll-x,.scroll-x-canvas{background-image:none!important}' });
  try {
    const results = await new AxeBuilder({ page }).withRules(['color-contrast']).exclude('[data-radix-popper-content-wrapper]').analyze();
    const failed = results.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')}: ${n.any[0]?.message ?? n.failureSummary ?? ''}`));
    expect(failed, `${what}: text below 4.5:1`).toEqual([]);
    const open = results.incomplete.flatMap((v) => v.nodes)
      .map((n) => ({ target: String(n.target[0]), reason: String((n.any[0]?.data as { messageKey?: string } | null)?.messageKey ?? 'unknown') }))
      .filter((n) => !CONTRAST_UNKNOWABLE.has(n.reason));
    expect(open.map((n) => `${n.target} (${n.reason})`), `${what}: contrast axe could not check`).toEqual([]);
  } finally {
    await style.evaluate((el) => (el as Element).remove());
  }
}

/** The outline a control is drawn with, as the browser paints it, and any ring drawn beside it as a shadow. */
const focusMark = (control: Locator) => control.evaluate((el) => {
  const s = getComputedStyle(el);
  return `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}${/[1-9]\d*px( inset)?(,|$)/.test(s.boxShadow) ? ` and a ring: ${s.boxShadow}` : ''}`;
});
/** The one focus mark (docs/design/DESIGN_SYSTEM.md): two pixels in the accent of the palette and theme on the page. */
const sharedMark = (page: Page) => page.evaluate(() => `2px solid rgb(${getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().split(/\s+/).join(', ')})`);

test('sign-in page has no serious accessibility violations', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(serious(results.violations)).toEqual([]);
});

test('public display page has no serious accessibility violations', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.goto('/display');
  await expect(page.getByRole('heading', { name: 'Vantage', level: 1, exact: true })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(serious(results.violations)).toEqual([]);
});

test('the plain-language pages have no serious accessibility violations', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  for (const path of ['/security', '/privacy', '/accessibility', '/changes']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(serious(results.violations), path).toEqual([]);
  }
});

test('core pages have no serious accessibility violations in light and dark themes', async ({ page, request }) => {
  test.setTimeout(240_000);
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  for (const theme of ['light', 'dark']) {
    for (const path of ['/', '/record', '/record/activities', '/record/drafts', '/career/readiness', '/team/workload', '/reports', '/reports/analysis', '/settings?tab=security', '/team', '/career', '/work/correspondence', '/work/queue', '/work/tasks', '/operator?tab=usage', '/reference', '/reference?tab=conditions']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      // Once the page has settled: the theme saved on the account is put on when the server says who this is.
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
      expect(serious(results.violations), `${path} in ${theme}`).toEqual([]);
    }
  }
});

test('F8, F9: pages reflow at 320 and 390, and every target is at least 24px, at three widths', async ({ page, request }) => {
  test.setTimeout(420_000);
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const app = ['/team/workload', '/help', '/reports/analysis', '/career/awards', '/reference', '/reference?tab=conditions', '/record/timeline', '/settings'];
  const admin = ['/admin/ai', '/admin/separation', '/admin/instances', '/admin/access'];
  await page.goto('/admin/audit');
  await confirmSudoIfAsked(page);
  for (const [width, height] of [[1280, 800], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    for (const path of [...app, ...admin]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await noSidewaysScroll(page, `${path} at ${width}`);
      const results = await new AxeBuilder({ page }).withTags(WCAG22).exclude('[data-radix-popper-content-wrapper]').analyze();
      expect(serious(results.violations), `${path} at ${width}`).toEqual([]);
    }
  }
});

test('F10, F11: text keeps 4.5:1 in every accent, light and dark, including over table and tab-strip shadows', async ({ page, request }) => {
  test.setTimeout(300_000);
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const paint = async (theme: string, accent: string) => {
    await page.evaluate(([t, a]) => { document.documentElement.setAttribute('data-theme', t); document.documentElement.setAttribute('data-accent', a); }, [theme, accent]);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('html')).toHaveAttribute('data-accent', accent);
  };
  // The record timeline's filter chips carry a count, and the pressed one sits on the accent. Ten records make it two
  // digits: axe does not judge the contrast of a single character.
  for (let i = 0; i < 10; i++) {
    const made = await page.request.post('/api/records/activities', { headers: { 'x-vantage-client': '1' }, data: { title: `Reconciled aged ULO list ${i + 1}`, date: '2026-08-03' } });
    expect(made.ok(), await made.text()).toBeTruthy();
  }
  await page.goto('/record/timeline');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole('button', { pressed: true }).locator('.fig').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const theme of ['light', 'dark']) {
    for (const { id } of ACCENTS) {
      await paint(theme, id);
      await contrastPass(page, `/record/timeline in ${id} ${theme}`);
    }
  }
  // Tables, audit lists and tab strips, in the default accent.
  for (const theme of ['light', 'dark']) {
    for (const path of ['/record/activities', '/record/duty', '/work/queue', '/work/tasks', '/team/workload', '/team', '/settings?tab=security']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await paint(theme, ACCENTS[0].id);
      await contrastPass(page, `${path} in ${theme}`);
    }
  }
});

test('a field, a field under the pointer and an off switch are drawn at 3:1 in every palette, light and dark', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/settings?tab=appearance');
  const field = page.getByRole('combobox', { name: 'New entries are' });
  const off = page.getByRole('switch', { checked: false }).first();
  await expect(field).toBeVisible();
  await expect(off).toBeVisible();
  await page.waitForLoadState('networkidle');
  // Axe measures text and not the edge of a control (WCAG 1.4.11), so the colours the browser drew are compared here.
  const ratio = (control: Locator, part: 'edge' | 'knob') => control.evaluate((el, what) => {
    const parts = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const luminance = (color: string) => {
      const [r, g, b] = parts(color).slice(0, 3).map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const painted = (from: Element | null): string => {
      if (!from) return getComputedStyle(document.body).backgroundColor;
      const color = getComputedStyle(from).backgroundColor;
      return (parts(color)[3] ?? 1) === 1 ? color : painted(from.parentElement);
    };
    const [front, behind] = what === 'edge'
      ? [getComputedStyle(el).borderTopColor, painted(el.parentElement)]
      : [getComputedStyle(el.firstElementChild!).backgroundColor, painted(el)];
    if ((parts(front)[3] ?? 1) < 1) throw new Error(`the ${what} is see-through (${front}), so its colour is not the one a person sees`);
    const [x, y] = [luminance(front), luminance(behind)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }, part);
  for (const theme of ['light', 'dark']) {
    for (const { id } of ACCENTS) {
      await page.evaluate(([t, a]) => { document.documentElement.setAttribute('data-theme', t); document.documentElement.setAttribute('data-accent', a); }, [theme, id]);
      await page.mouse.move(0, 0);
      const seen = { edge: await ratio(field, 'edge'), track: await ratio(off, 'edge'), knob: await ratio(off, 'knob') };
      for (const [what, value] of Object.entries(seen)) expect(value, `${what} in ${id} ${theme}`).toBeGreaterThanOrEqual(3);
      await field.hover();
      expect(await ratio(field, 'edge'), `a field under the pointer in ${id} ${theme}`).toBeGreaterThan(seen.edge);
    }
  }
});

test('a document keeps a stale figure and a corrected entry readable, and dims only the circle of a choice it closes', async ({ page, request }) => {
  test.setTimeout(120_000);
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const send = async (path: string, data: Record<string, unknown>) => {
    const res = await page.request.post(`/api/work/items${path}`, { headers: { 'x-vantage-client': '1' }, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
    return (await res.json()) as { id: string; event: { id: string } };
  };
  const { id } = await send('', { unit_id: 'G8', title: 'Synthetic award check', reference: unique('DIM-') });
  await send(`/${id}/procedure`, { key: 'umt_2way_po_qty' });
  await send(`/${id}/claim`, {});
  const read = (step: string, field: string, amount: string, more: Record<string, unknown> = {}) => send(`/${id}/entries`, { kind: 'observation', step, field, amount, ...more });
  await read('identify', 'umt_amount', '4,300.00');
  const award = await read('research_award', 'current_award', '91,250.00');
  await read('research_award', 'invoice_amount', '89,725.00', { reference: 'INV-1' });
  await read('record_funding', 'requisition_funding', '1,500.00');
  await send(`/${id}/calculate`, { step: 'calculate' });

  // The balance does not cover the increase, so one of the two choices is closed. Its words say why, and stay readable:
  // axe leaves the words of a disabled control unchecked, so how dim they are drawn is read here.
  await page.goto(`/work/items/${id}`);
  const closed = page.getByRole('radio', { disabled: true });
  await expect(closed).toHaveCount(1);
  await expect(page.locator('label').filter({ has: closed })).toContainText('The figures on this document do not support it.');
  const dim = await closed.evaluate((el) => ({ circle: Number(getComputedStyle(el).opacity), words: Number(getComputedStyle(el.closest('label')!).opacity) }));
  expect(dim.words, 'the words of a closed choice are drawn in full').toBe(1);
  expect(dim.circle, 'its circle is dimmed').toBeLessThan(1);

  await read('research_award', 'current_award', '91,000.00', { supersedes: award.event.id });
  await page.goto(`/work/items/${id}`);
  await expect(page.getByText('This figure no longer describes the document', { exact: false })).toBeVisible();
  await expect(page.getByText('Corrected later', { exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await contrastPass(page, `a document with a stale figure in ${theme}`);
  }
});

test('KB-11: a file is chosen from a control that shows focus, and the input behind it takes no Tab stop', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const tabUntil = async (found: () => Promise<boolean>, stops = 20) => {
    for (let i = 0; i < stops; i++) { await page.keyboard.press('Tab'); if (await found()) return true; }
    return false;
  };

  // A drop zone: its hidden input is the one stop, so the zone draws the focus ring.
  await page.goto('/records?import=1&period=all');
  const csv = page.getByRole('dialog', { name: 'Import activities from CSV' });
  await expect(csv).toBeVisible();
  expect(await tabUntil(() => page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type === 'file')), 'the drop zone takes Tab').toBe(true);
  // Its colour too: an outline in the colour of what it lies on is there and cannot be seen.
  expect(await focusMark(csv.locator('label:has(input[type=file])')), 'the drop zone shows where the keyboard is').toBe(await sharedMark(page));

  // A button that opens the picker: the input behind it is never focused.
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  const wizard = page.getByRole('dialog', { name: 'Import work from a spreadsheet' });
  await expect(wizard).toBeVisible();
  const stops: string[] = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => { const el = document.activeElement as HTMLInputElement | null; return el?.type === 'file' ? 'file input' : (el?.textContent || el?.getAttribute('aria-label') || el?.tagName || '').trim(); }));
  }
  expect(stops.some((s) => s.includes('Choose a file')), stops.join(' | ')).toBe(true);
  expect(stops, 'no Tab stop is the hidden file input').not.toContain('file input');
});

test('a wide sample of a sheet, and a long list of rows to check, are named and take a Tab stop while they scroll', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.setViewportSize({ width: 390, height: 844 });
  const read = async (name: string, lines: string[]) => {
    await page.goto('/work/queue');
    await page.getByRole('button', { name: 'Import work' }).first().click();
    await page.getByLabel('Spreadsheet to import').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) });
  };
  const wizard = page.getByRole('dialog');

  const names = Array.from({ length: 29 }, (_, i) => `Field ${i + 1}`);
  await read('wide.csv', [['Document', ...names].join(','), [unique('WIDE').toUpperCase(), ...names.map((n) => `${n} value`)].join(',')]);
  const sample = wizard.getByRole('region', { name: 'First rows of the sheet' });
  await expect(sample).toHaveAttribute('tabindex', '0');
  await expect(sample.getByRole('table', { name: 'First rows of the sheet' })).toBeVisible();
  await sample.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => sample.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(serious((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations), 'the sample').toEqual([]);

  // A sheet that fits has nothing to scroll to, so it takes no stop.
  await read('narrow.csv', ['Voucher,Office', 'V-1,Desk']);
  await expect(wizard.getByRole('table', { name: 'First rows of the sheet' })).toBeVisible();
  await expect(sample).toHaveCount(0);

  const tag = unique('CHECK').toUpperCase();
  await read('checked.csv', ['Document,Description', `${tag}-1,Clear an aged obligation`, ...Array.from({ length: 12 }, (_, i) => `1.2345${i % 10}E+14,Settle a travel order`)]);
  const toCheck = wizard.getByRole('region', { name: 'Rows to check' });
  await expect(toCheck).toHaveAttribute('tabindex', '0');
  await toCheck.focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => toCheck.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(serious((await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations), 'the rows to check').toEqual([]);
});

test('the reference tables wider than a phone are named and take a Tab stop', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ['lifecycle', 'methods', 'abnormal', 'roles', 'data', 'limits']) {
    await page.goto(`/reference?tab=${tab}`);
    await page.waitForLoadState('networkidle');
    if (tab === 'methods') await page.getByText('The routing table, printed thresholds and approval chain').click();
    await expect(page.getByRole('main').getByRole('table').first(), tab).toBeVisible();
    expect(serious((await new AxeBuilder({ page }).withTags(WCAG22).analyze()).violations), tab).toEqual([]);
  }
  await page.goto('/reference?tab=roles');
  const table = page.getByRole('region', { name: 'DAI responsibilities' });
  await expect(table).toHaveAttribute('tabindex', '0');
  await table.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});

test('a list kept to a height of its own is named and takes a Tab stop once it is longer than that', async ({ page, request, browser }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const marine = await browser.newContext();
  const joined = await marine.request.post('/api/auth/register', { headers: { 'x-vantage-client': '1' }, data: { username: unique('avery'), password: PASSWORD, first_name: 'Sam', last_name: 'Avery', rank_id: 'LCpl' } });
  expect(joined.ok(), await joined.text()).toBeTruthy();
  await joinUnit(page.request, marine.request);
  await marine.close();
  const many = <T,>(make: (n: number) => T) => Array.from({ length: 40 }, (_, i) => make(i + 1));
  const scrolls = async (name: string) => {
    const list = page.getByRole('region', { name, exact: true });
    await expect(list, name).toHaveAttribute('tabindex', '0');
    await list.focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => list.evaluate((el) => el.scrollTop), name).toBeGreaterThan(0);
  };

  // The personnel feed's three lists of accounts and roster lines that do not match.
  const accounts = many((n) => ({ id: `synthetic-${n}`, first_name: 'Sam', last_name: `Avery ${n}`, username: `savery${n}`, edipi: null, rank_id: null }));
  await page.route('**/api/orgs/G8/personnel/divergence', (route) => route.fulfill({ json: {
    accountsWithoutEdipi: accounts, accountsWithoutRoster: [], rosterWithoutAccount: Array.from({ length: 500 }, (_, i) => ({ edipi: String(5000000000 + i), last_name: `Stone ${i + 1}`, first_name: 'Avery', rank_id: 'LCpl', unit_code: 'G8' })),
    counts: { accountsWithoutEdipi: 40, accountsWithoutRoster: 0, rosterWithoutAccount: 2300 },
  } }));
  await page.goto('/console/G8/personnel');
  await confirmSudoIfAsked(page);
  await scrolls('Accounts with no EDIPI');
  await expect(page.getByRole('region', { name: 'On the roster with no account' }).getByRole('listitem'), 'a list shows its first hundred').toHaveCount(100);
  await expect(page.getByText('The first 100 of 2,300 are listed.'), 'of all there are, not of the most the server sends').toHaveCount(1);

  // What a configuration file would add.
  const plan = { applied: false, settings: {}, counts: { add: 40, restore: 0, exists: 0, skip: 0 }, lines: many((n) => ({ kind: 'unit', label: `Synthetic team ${n}`, outcome: 'add' })) };
  await page.route('**/api/orgs/G8/configuration/import', (route) => route.fulfill({ json: plan }));
  await page.goto('/console/G8/data');
  await page.locator('input[type="file"][accept*="json"]').setInputFiles({ name: 'structure.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await confirmSudoIfAsked(page);
  await scrolls('What the import would do');

  // What a change to several Marines, or to several documents, would do to each.
  await page.route('**/api/org/units/G8/personnel/bulk', (route) => route.fulfill({ json: { batch_id: null, applied: false, dry_run: true, refused: 0, results: many((n) => ({ user_id: `synthetic-${n}`, unit_id: 'G8', ok: true, changed: [] })) } }));
  await page.goto('/team/roster?unit=G8');
  await page.getByRole('table', { name: 'Roster' }).getByRole('checkbox', { name: 'Select LCpl Avery' }).first().check();
  await page.getByRole('region', { name: 'Selected Marines' }).getByRole('button', { name: /^Change / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Preview' }).click();
  await scrolls('What would change for each Marine');

  const reference = unique('LONG-').toUpperCase();
  const made = await page.request.post('/api/work/items', { headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title: 'Synthetic long result', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.route('**/api/work/bulk/preview', (route) => route.fulfill({ json: { succeeded: 40, failed: 0, results: many((n) => ({ id: `synthetic-${n}`, reference: `LONG-${n}`, ok: true, message: 'You will hold this document.' })) } }));
  await page.goto(`/work/queue?q=${reference}`);
  await page.getByRole('checkbox', { name: `Select ${reference}` }).check();
  await page.getByRole('button', { name: 'Update selected', exact: true }).click();
  const bulk = page.getByRole('dialog', { name: 'Update selected work' });
  await bulk.getByLabel('Bulk action').click();
  await page.getByRole('option', { name: 'Claim for myself' }).click();
  await bulk.getByRole('button', { name: 'Preview changes' }).click();
  await scrolls('What would change for each document');

  // The rows of a file of activities: those that cannot be read, and the first of those that can.
  await page.goto('/records?import=1&period=all');
  const rows = [...many((n) => `2026-08-0${(n % 9) + 1},Reconciled lot ${n}`), ...many((n) => `not a date,Unreadable ${n}`)];
  await page.locator('input[type="file"]').setInputFiles({ name: 'log.csv', mimeType: 'text/csv', buffer: Buffer.from(['Date,Title', ...rows].join('\n')) });
  await scrolls('Rows left out, and why');
  await expect(page.getByText('…and 10 more', { exact: true }), 'of forty rows left out, thirty are listed').toHaveCount(1);
  await scrolls('The first rows, as they would be added');
  expect(serious((await new AxeBuilder({ page }).withTags(WCAG22).include('[role=dialog]').analyze()).violations), 'the file of activities').toEqual([]);
});

test('a cited record, a notice read in place and the headings typed on a report show focus as every other control does', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const paint = (theme: string) => page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);

  // A notice about no page is read in place, and focus stays on it once its button has gone.
  const rows = ['first', 'second'].map((id) => ({ id, kind: 'system', group: 'operations', title: `Synthetic ${id} notice`, message: null, label: null, action_url: null, count: null, org_name: null, read_at: null as string | null, created_at: '2026-08-03T12:00:00.000Z' }));
  await page.route(/\/api\/me\/notifications\?/, (route) => route.fulfill({ json: { rows, unread: rows.filter((r) => !r.read_at).length, next_cursor: null } }));
  await page.route(/\/api\/me\/notifications\/first\/read/, (route) => { rows[0].read_at = '2026-08-03T12:01:00.000Z'; return route.fulfill({ json: { ok: true } }); });
  await page.goto('/notifications');
  await page.getByRole('button', { name: 'Mark read: Synthetic first notice' }).focus();
  await page.keyboard.press('Enter');
  const notice = page.locator('#notice-first');
  await expect(notice).toBeFocused();
  for (const theme of ['light', 'dark']) {
    await paint(theme);
    expect(await focusMark(notice), `the notice in ${theme}`).toBe(await sharedMark(page));
  }
  // The list cuts off what is drawn past its edge, so the outline is inside the row.
  expect(await notice.evaluate((el) => getComputedStyle(el).outlineOffset)).toBe('-2px');

  const title = 'Reconciled the synthetic ledger';
  const made = await page.request.post('/api/records/activities', { headers: { 'x-vantage-client': '1' }, data: { title, date: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10), visibility: 'private' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await page.goto('/reports');
  await page.getByRole('button', { name: 'New report' }).first().click();
  const start = page.getByRole('dialog', { name: 'New report' });
  await start.getByLabel('Title').fill('Synthetic focus report');
  await start.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Last 90 days' }).click();
  await start.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await picker.getByText(title).first().click();
  await picker.getByRole('button', { name: /Use 1 selected/ }).click();
  await expect(picker).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose', exact: true }).focus();
  await page.keyboard.press('Tab');
  const cited = page.getByRole('button', { name: title, exact: true });
  await expect(cited).toBeFocused();
  for (const theme of ['light', 'dark']) {
    await paint(theme);
    expect(await focusMark(cited), `the cited record in ${theme}`).toBe(await sharedMark(page));
  }
  for (const heading of [page.getByLabel('Report title'), page.getByLabel('Section 1 heading')]) {
    await heading.focus();
    expect(await focusMark(heading), 'a heading typed on the report').toBe(await sharedMark(page));
  }
  // The panel's heading cuts off what is drawn past its edge, as the list of notices does.
  expect(await page.getByLabel('Section 1 heading').evaluate((el) => getComputedStyle(el).outlineOffset), 'a section heading draws its outline inside').toBe('-2px');
});

test('KB-09: a refused profile save moves focus to the field to fix, and says it once', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/settings?tab=profile');
  const first = page.getByLabel('First name');
  await first.fill('');
  await page.getByRole('button', { name: 'Save', exact: true }).focus();
  await page.keyboard.press('Enter');
  await confirmSudoIfAsked(page);
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await expect(first).toHaveAccessibleDescription('Required.');
  // The field's own message is the alert; no toast repeats the refusal.
  await expect(page.locator('[aria-live="polite"] [role="alert"]')).toHaveCount(0);
  expect(serious((await new AxeBuilder({ page }).withTags(WCAG22).exclude('[data-radix-popper-content-wrapper]').analyze()).violations), 'the refused profile').toEqual([]);
});
