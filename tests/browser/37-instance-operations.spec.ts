import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { SERVICE_ARCHIVE_MAX_MB } from '../../shared/dataTransfer';
import { ensureSetup, confirmSudoIfAsked, holdAnswer, loginAs, OPERATOR } from './fixtures';

/**
 * MCEN operations in both consoles (ADR-0014): each Unit Instance's version, upgrades, health, backup and
 * restores for Vantage staff; Backup and restore, with the data exports that are not backups; a feature withheld from
 * one Unit Instance and given back; and the Unit Manager console's own Operations page. Each reads cleanly to
 * assistive technology.
 */

test.use({ contextOptions: { reducedMotion: 'reduce' } });
test.beforeEach(async ({ request }) => { await ensureSetup(request); });

const serious = (violations: Array<{ impact?: string | null; id: string; nodes: unknown[] }>) => violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`);
const axe = async (page: Page) => serious((await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze()).violations);
const panel = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, level: 2, exact: true }) });

async function openAdmin(page: Page, path: string, heading: string) {
  await page.goto(`/admin/${path}`);
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
}

test('Unit Instance operations lists each Unit Instance, opens one, and reads cleanly', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'instances', 'Unit Instance operations');
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Instance operations' })).toBeVisible();
  await expect(panel(page, 'The service they run on')).toContainText(/runs Vantage \d+\.\d+\.\d+ at schema \d+/);
  await expect(panel(page, 'The service they run on').getByRole('link', { name: 'Database page', exact: true })).toBeVisible();
  const list = panel(page, 'Unit Instances');
  await list.getByRole('textbox', { name: 'Find a Unit Instance' }).fill('G-8');
  const open = list.getByRole('button', { name: OPERATOR.unit_name });
  await expect(open).toBeVisible();
  expect(await axe(page)).toEqual([]);

  await open.click();
  const dialog = page.getByRole('dialog', { name: OPERATOR.unit_name });
  await expect(dialog).toBeVisible();
  for (const name of ['Health', 'Version and upgrades', 'Backup and restore', 'Turned off by Vantage']) await expect(dialog.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(dialog.getByText('The service', { exact: true })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Backup and restore keeps infrastructure backups apart from the data exports, which are not backups', async ({ page }) => {
  // A drill runs on the host; the test server records one that passed, one that failed and one that stopped, as the script would.
  expect((await page.request.post('/api/__test/drills')).ok()).toBeTruthy();
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'data', 'Backup and restore');
  for (const name of ['Database backup', 'Restore', 'Restore drills', 'Restores', 'Service archive', 'Not backups: data exports']) await expect(panel(page, name), name).toBeVisible();
  await expect(panel(page, 'Restore')).toContainText('VANTAGE_RESTORE=1 node scripts/restore.ts REPLACE-DATABASE');
  // A drill rehearses the restore with the service running; the console says how and when the last one ran (ADR-0041).
  await expect(panel(page, 'Restore')).toContainText('node scripts/restore.ts DRILL --from <backup.db>');
  const drills = panel(page, 'Restore drills');
  await expect(drills.getByRole('row', { name: /nightly\.db/ })).toContainText('Passed');
  await expect(drills.getByRole('row', { name: /damaged\.db/ })).toContainText('Failed');
  await expect(drills.getByRole('row', { name: /damaged\.db/ })).toContainText("It fails SQLite's integrity check");
  // A drill that stopped on the host's error says nothing about its backup, and is not shown as a failed one.
  await expect(drills.getByRole('row', { name: /interrupted\.db/ })).toContainText('Stopped');
  await expect(drills.getByRole('row', { name: /interrupted\.db/ })).not.toContainText('Failed');
  await expect(panel(page, 'Restore')).toContainText('stopped before it finished, so drill it again');
  const exports = panel(page, 'Not backups: data exports');
  for (const name of ['Personal export', 'Unit configuration', 'Roster']) await expect(exports.getByRole('cell', { name: new RegExp(`^${name}`) }).first(), name).toBeVisible();
  await expect(exports).not.toContainText('Database backup');
  expect(await axe(page)).toEqual([]);
});

test('with browser downloads off, the service archive says why it cannot be exported and still imports', async ({ page }) => {
  await page.route('**/api/platform/recovery', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: body.backups ? { ...body, backups: { ...body.backups, browserBackups: false } } : body });
  });
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'data', 'Backup and restore');
  const archive = panel(page, 'Service archive');
  await expect(archive.getByRole('button', { name: 'Export the service' })).toBeDisabled();
  await expect(archive).toContainText('Set VANTAGE_BROWSER_BACKUPS=true');
  await expect(archive).toContainText(`at most ${SERVICE_ARCHIVE_MAX_MB} MB`);
  const choose = archive.getByLabel('Choose a service export');
  await expect(choose).toBeEnabled();
  await choose.setInputFiles({ name: 'service.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(archive.getByRole('button', { name: 'Import and replace' })).toBeEnabled();
  expect(await axe(page)).toEqual([]);

  // A file the import would refuse is refused here, before it is read or sent.
  await choose.evaluate((input: HTMLInputElement, size: number) => {
    const file = new File(['{}'], 'large.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: size });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, (SERVICE_ARCHIVE_MAX_MB + 1) * 1024 * 1024);
  await expect(archive.getByRole('alert')).toContainText(`large.json is larger than ${SERVICE_ARCHIVE_MAX_MB} MB`);
  await expect(choose, 'said with the control too').toHaveAccessibleDescription(new RegExp(`^large\\.json is larger than ${SERVICE_ARCHIVE_MAX_MB} MB`));
  await expect(archive.getByRole('button', { name: 'Import and replace' })).toBeHidden();
});

test('a feature withheld from one Unit Instance shows in both consoles and is given back', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  await openAdmin(page, 'flags', 'Feature flags');
  const withheld = panel(page, 'Withheld from one Unit Instance');
  await expect(withheld.getByText('Nothing is withheld.')).toBeVisible();
  await withheld.getByRole('combobox', { name: 'Unit Instance' }).click();
  await page.getByRole('option', { name: OPERATOR.unit_name }).click();
  await withheld.getByRole('combobox', { name: 'Feature' }).click();
  await page.getByRole('option', { name: 'Spreadsheet intake' }).click();
  await withheld.getByRole('textbox', { name: 'Why' }).fill('Imports paused for the quarterly data call');
  await withheld.getByRole('button', { name: 'Turn off for this Unit Instance' }).click();
  const confirm = page.getByRole('dialog', { name: `Turn spreadsheet intake off for ${OPERATOR.unit_name}?` });
  await confirm.getByRole('button', { name: 'Turn off' }).click();
  const row = withheld.getByRole('row', { name: /Imports paused for the quarterly data call/ });
  await expect(row).toBeVisible();
  expect(await axe(page)).toEqual([]);

  await page.goto('/console/G8/operations');
  await confirmSudoIfAsked(page);
  await expect(page.getByRole('heading', { name: 'Operations', level: 1 })).toBeVisible();
  const off = panel(page, 'Turned off by Vantage');
  await expect(off.getByText('Spreadsheet intake')).toBeVisible();
  await expect(off.getByText('Imports paused for the quarterly data call')).toBeVisible();
  await expect(panel(page, 'Backup and restore')).toContainText('they are not backups and restore nothing');
  expect(await axe(page)).toEqual([]);

  await openAdmin(page, 'flags', 'Feature flags');
  await panel(page, 'Withheld from one Unit Instance').getByRole('row', { name: /Imports paused/ }).getByRole('button', { name: 'Give it back' }).click();
  await page.getByRole('dialog', { name: `Give ${OPERATOR.unit_name} spreadsheet intake back?` }).getByRole('button', { name: 'Give it back' }).click();
  await expect(panel(page, 'Withheld from one Unit Instance').getByText('Nothing is withheld.')).toBeVisible();
});

test('a feature given back or withheld late leaves alone the question asked since, and the reason being typed', async ({ page }) => {
  await loginAs(page, OPERATOR.username);
  // Two are laid over the page's own answer, and no change here reaches the server.
  const off = (flag: string, label: string) => ({ org_id: 'EARLIER', org_name: 'Earlier Command', flag, label, reason: 'Paused for the quarterly data call', set_at: new Date().toISOString(), set_by: null, set_by_name: null });
  let withheld = [off('attachments', 'Attachments'), off('intake', 'Spreadsheet intake')];
  let reading = Promise.resolve();
  await page.route('**/api/platform/flags', async (route) => {
    await reading;
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, runtime: body.runtime.map((f: { key: string }) => (f.key === 'selfServiceUnits' ? { ...f, on: true } : f)), instances: { ...body.instances, withheld } } });
  });
  const change = /\/api\/platform\/orgs\/[^/]+\/features\/[^/]+$/;
  await openAdmin(page, 'flags', 'Feature flags');
  const area = panel(page, 'Withheld from one Unit Instance');
  const giveBack = (feature: string) => area.getByRole('row').filter({ hasText: feature }).getByRole('button', { name: 'Give it back' });
  let answered = await holdAnswer(page, change, { method: 'PUT', answered: async (route) => { withheld = withheld.slice(1); await route.fulfill({ json: { withheld } }); } });
  await giveBack('Attachments').click();
  await page.getByRole('dialog', { name: 'Give Earlier Command attachments back?' }).getByRole('button', { name: 'Give it back' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await giveBack('Spreadsheet intake').click();
  const next = page.getByRole('dialog', { name: 'Give Earlier Command spreadsheet intake back?' });
  await expect(next.getByRole('button', { name: 'Give it back' }), 'the other one’s wait is not this one’s').not.toHaveAttribute('aria-busy', 'true');
  answered();
  await expect(page.locator('tr').filter({ hasText: 'Attachments' }).filter({ hasText: 'Earlier Command' })).toHaveCount(0);
  await expect(next, 'nor does its answer close it').toBeVisible();
  await next.getByRole('button', { name: 'Cancel' }).click();

  // Withholding one is the same, and the reason typed for the next stays.
  await area.getByRole('combobox', { name: 'Unit Instance' }).click();
  await page.getByRole('option', { name: OPERATOR.unit_name }).click();
  await area.getByRole('combobox', { name: 'Feature' }).click();
  await page.getByRole('option', { name: 'Attachments' }).click();
  const why = area.getByRole('textbox', { name: 'Why' });
  await why.fill('Attachments paused for the records review');
  answered = await holdAnswer(page, change, { method: 'PUT', answered: (route) => route.fulfill({ json: { withheld } }) });
  await area.getByRole('button', { name: 'Turn off for this Unit Instance' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await why.fill('Attachments paused until the command asks');
  answered();
  await expect(page.locator('[data-toasts] [role="status"]').filter({ hasText: `Attachments off for ${OPERATOR.unit_name}.` })).toBeAttached();
  await expect(why).toHaveValue('Attachments paused until the command asks');

  // The number beside a switch is the same: what was typed since stays, and once saved it shows before the page is read again.
  const number = page.getByRole('textbox', { name: 'Unit Instances one person may start' });
  const save = page.getByRole('button', { name: 'Save limit' });
  const runtime = (selfServiceUnitLimit: number) => holdAnswer(page, /\/api\/platform\/runtime$/, { method: 'PUT', answered: (route) => route.fulfill({ json: { selfServiceUnits: true, selfServiceUnitLimit } }) });
  answered = await runtime(41);
  await number.fill('41');
  await save.click();
  await number.fill('42');
  let read = () => {};
  reading = new Promise<void>((resolve) => { read = resolve; });
  answered();
  await expect(page.locator('[data-toasts] [role="status"]').filter({ hasText: 'Limit saved.' })).toBeAttached();
  await expect(number).toHaveValue('42');
  answered = await runtime(42);
  await save.click();
  answered();
  await expect(save, 'nothing is left to save').toHaveCount(0);
  await expect(number).toHaveValue('42');
  read();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
