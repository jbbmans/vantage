import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { wholeCaseView } from './fixtures';

const PORT = 8798;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;

test.describe.configure({ mode: 'serial' });
test.use({ baseURL: BASE });

test.beforeAll(async () => {
  server = spawn(process.execPath, ['tests/browser/demo-server.ts'], { env: { ...process.env, VANTAGE_DEMO_PORT: String(PORT) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('demo server did not start');
});
test.afterAll(() => { server?.kill(); });

const todayHeading = (page: Page) => page.getByRole('heading', { name: 'Today', exact: true });
const serious = (v: Array<{ id: string; impact?: string | null; nodes: unknown[] }>) => v.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${x.id} (${x.nodes.length})`);

test('the demo opens on Today with no sign-in form and one clear synthetic indicator', async ({ page }) => {
  await page.goto('/');
  await expect(todayHeading(page)).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  const banner = page.getByRole('region', { name: 'Synthetic demo' });
  await expect(banner).toContainText('LCpl Jordan Avery');
  await page.reload();
  await expect(banner).toContainText('LCpl Jordan Avery');
});

test('the demo has no Unit Manager console, but its entry shows what a Unit Manager governs and the live data inventory', async ({ page }) => {
  await page.goto('/');
  // The demo's only Administration page is this entry, so the group's own link opens it.
  await page.getByRole('link', { name: 'Administration', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Unit Manager console', level: 1 })).toBeVisible();
  await expect(page.getByText(/^How a Unit Instance is governed\./)).toBeVisible();
  await expect(page.getByText('Retention and legal holds')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Data inventory' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Export for the PIA/ })).toHaveCount(0);
});

test('the demo’s field guide sends nobody to Support, which the demo does not have', async ({ page }) => {
  await page.goto('/help');
  const help = page.locator('#find-your-way dl > div').filter({ has: page.getByText('Where do I get help?', { exact: true }) });
  await expect(help).toContainText('? for the keyboard shortcuts');
  await expect(help).not.toContainText('Support');
});

test('a Marine claims, researches, calculates, decides, hands off, and keeps a private draft', async ({ page }) => {
  // The walk reads the history and keeps a draft from "Who worked this", both in the case's extended view.
  await wholeCaseView(page);
  await page.goto('/work');
  await page.getByRole('button', { name: 'Open to claim', exact: true }).click();
  await page.getByText('SYN-26-P-0047').first().click();
  await expect(page).toHaveURL(/\/work\/items\//);
  const itemUrl = page.url();
  await page.getByRole('button', { name: 'Claim', exact: true }).click();
  await expect(page.getByText(/It is on your assigned list now/)).toBeVisible();

  // Claimed work is on the Record at once, and is not credit.
  await page.goto('/record');
  await expect(page.getByText('SYN-26-P-0047')).toBeVisible();
  await page.goto(itemUrl);

  await page.getByLabel('Current award amount').fill('91,250.00');
  await page.getByLabel('Invoice amount').fill('45,000.00');
  await page.getByRole('button', { name: '+ Add another' }).click();
  await page.getByLabel('Invoice 2').fill('44,725.00');
  await page.getByRole('button', { name: 'Record what you found' }).click();
  await expect(page.getByText('3 values recorded.')).toBeVisible();
  await page.getByLabel('Unobligated requisition balance').fill('1,500.00');
  await page.getByRole('button', { name: 'Record what you found' }).click();
  await page.getByRole('button', { name: 'Calculate the candidate', exact: true }).click();

  const calc = page.getByRole('region', { name: 'Candidate calculation' }).or(page.locator('section', { hasText: 'Candidate calculation' })).first();
  await expect(calc).toContainText('$89,725.00');
  await expect(calc).toContainText('$94,025.00');
  await expect(calc).toContainText('+$2,775.00');
  await expect(calc).toContainText('From the imported source file');
  await expect(calc).toContainText('Candidate only');

  await page.getByLabel('Amend the requisition first').check();
  await page.getByLabel('Why', { exact: true }).fill('Requisition shows $1,500.00 available against a candidate increase of $2,775.00.');
  await page.getByRole('button', { name: 'Record the decision' }).click();
  await expect(page.getByRole('heading', { name: 'Amend the requisition' })).toBeVisible();

  await page.getByRole('button', { name: 'Hand off' }).click();
  const dialog = page.getByRole('dialog', { name: 'Hand this off' });
  await dialog.getByRole('combobox', { name: 'To', exact: true }).click();
  await page.getByRole('option', { name: /Morgan Diaz/ }).click();
  await dialog.getByLabel('What they need to know').fill('Research and decision recorded. The requisition amendment is next.');
  await dialog.getByRole('button', { name: 'Hand off' }).click();
  await expect(page.getByText('Handed off.')).toBeVisible();
  await expect(page.getByText(/handed this to/)).toBeVisible();

  await page.getByRole('button', { name: 'View as the section lead' }).click();
  await expect(todayHeading(page)).toBeVisible();
  await page.goto(itemUrl);
  await page.getByLabel('Reference').first().fill('SYN-REQ-AMD-1');
  await page.getByRole('button', { name: 'Record as submitted' }).click();
  await expect(page.getByText(/Submitted is not approved/)).toBeVisible();
  const who = page.locator('section', { hasText: 'Who worked this' }).first();
  await expect(who).toContainText('LCpl Jordan Avery');
  await expect(who).toContainText('You');

  await page.getByRole('button', { name: 'View as the Marine' }).click();
  await expect(todayHeading(page)).toBeVisible();
  await page.goto(itemUrl);
  await page.getByRole('button', { name: 'Prepare a private draft from my work' }).click();
  await expect(page).toHaveURL(/\/record\/drafts/);
  await expect(page.getByText(/Recorded current award amount: \$91,250\.00/)).toBeVisible();
  await expect(page.getByText(/No leader, reviewer or administrator can open them/)).toBeVisible();
  await page.getByRole('button', { name: 'Keep in my record' }).click();
  await expect(page.getByText('Kept in your record as a private entry.')).toBeVisible();
});

test('personal value: an activity logged from Today, a goal update, and a career step', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log activity' }).first().click();
  const log = page.getByRole('dialog', { name: 'Log activity' });
  await log.getByLabel('What did you do?').fill('Volunteered 4 hours at the base food pantry');
  await log.getByRole('button', { name: 'Save activity' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Activity logged.' })).toBeVisible();
  await page.goto('/record/activities');
  await expect(page.getByRole('link', { name: /Volunteered 4 hours/ })).toBeVisible();

  await page.goto('/goals');
  const pft = page.locator('article, .card', { hasText: 'Raise PFT score to 270' }).first();
  await pft.getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Current').fill('252');
  await edit.getByRole('button', { name: /Save/ }).click();
  await expect(pft).toContainText('252');

  await page.goto('/career');
  await page.getByRole('button', { name: 'Add a step' }).click();
  const step = page.getByRole('dialog', { name: 'Add a next step' });
  await step.getByLabel('Step').fill('Enroll in Sergeants Course DEP');
  await step.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Enroll in Sergeants Course DEP')).toBeVisible();
  await expect(page.getByText('Not verified').first()).toBeVisible();
});

test('the section lead sees workload with its definitions and limits', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'View as the section lead' }).click();
  await expect(page.getByRole('heading', { name: 'G-8 BE' })).toBeVisible();
  await page.goto('/team/workload');
  const table = page.getByRole('table', { name: /Workload and recorded contributions by person/ });
  await expect(table).toContainText('Cpl Riley Chen');
  await expect(table).toContainText('PFC Casey Brooks');
  await page.getByText('How to read these numbers').click();
  await expect(page.getByText('Zero recorded activity is not evidence of zero work.')).toBeVisible();
});

test('the section lead’s FITREP input: a Section C draft by section, read the same way on Readiness', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'View as the section lead' }).click();
  await expect(page.getByRole('heading', { name: 'G-8 BE' })).toBeVisible();

  await page.goto('/reports/analysis');
  await expect(page.getByRole('heading', { name: 'Section C draft' })).toBeVisible();
  const narrative = page.getByTestId('narrative');
  // Section C has no headings; the section each line evidences is a guide beside it. JEPES input the SSgt owed the
  // section is an evaluation duty: Section H, not leadership.
  await expect(narrative.getByRole('heading')).toHaveCount(0);
  await expect(narrative.getByText('Section H · Fulfillment of Evaluation Responsibilities')).toBeVisible();
  await expect(narrative).toContainText('-Submitted JEPES command input for 5 section Marines');
  // The SNCO Academy goes in the worksheet's own PME block, not into Section C's characters.
  await expect(narrative).not.toContainText('SNCO Academy');
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'PME and self-education' }) })).toContainText('SNCO Academy Advanced Course DEP');
  await narrative.getByRole('button', { name: /Checked on every section Marine/ }).click();
  await expect(page.getByText('Ensuring Well-Being of Subordinates', { exact: true })).toBeVisible();

  await page.goto('/career/readiness');
  await expect(page.getByRole('heading', { name: 'FITREP readiness' })).toBeVisible();
  const sectionH = page.getByRole('region', { name: 'Section H: Fulfillment of Evaluation Responsibilities' });
  await expect(sectionH).toContainText('1 entry');
  // One entry at 4 of 5 strength points: some evidence, not yet strong.
  await expect(sectionH.getByRole('listitem').filter({ hasText: 'Evaluations' })).toContainText('Some');
  // The lead's three reports off their MBS; the newest RS has written two on SSgts, so it has no value yet.
  const reports = page.locator('section', { has: page.getByRole('heading', { name: 'Your fitness reports', exact: true }) });
  await expect(reports.getByRole('article')).toHaveCount(3);
  await expect(reports).toContainText('The RS profile holds 2 reports on the grade.');
  await expect(reports).toContainText('Upper third');
  // Distance-education PME is PME complete for grade; nothing tells this SSgt to go resident.
  await expect(page.getByText(/resident PME/i)).toHaveCount(0);
});

test('a section lead with no spreadsheet to hand imports the synthetic sample sheet', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'View as the section lead' }).click();
  await expect(page.getByRole('heading', { name: 'G-8 BE' })).toBeVisible();
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Import work' }).first().click();
  await page.getByRole('button', { name: 'Use the synthetic sample sheet' }).click();
  await expect(page.getByRole('dialog')).toContainText('Document Number');
});

test('demo pages have no serious accessibility violations in either theme', async ({ page }) => {
  await page.goto('/');
  await expect(todayHeading(page)).toBeVisible();
  const item = (await (await page.request.get('/api/work/items?q=SYN-26-P-0047')).json()).items[0].id;
  // A theme set by hand fades in over a moment, and colours read halfway through are neither theme's.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of ['light', 'dark']) {
    for (const path of ['/', '/work', `/work/items/${item}`, '/record', '/record/contributions', '/career', '/goals']) {
      await page.goto(path);
      // Set once the page has settled: the app puts the person's own theme on as it starts, over one set before that.
      await page.waitForLoadState('networkidle');
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const results = await new AxeBuilder({ page }).exclude('[data-radix-popper-content-wrapper]').analyze();
      expect(serious(results.violations), `${path} in ${theme}`).toEqual([]);
    }
  }
});

test('the main screens fit phone, tablet and desktop widths without sideways scrolling', async ({ page }) => {
  await page.goto('/');
  await expect(todayHeading(page)).toBeVisible();
  const item = (await (await page.request.get('/api/work/items?q=SYN-26-P-0047')).json()).items[0].id;
  for (const [w, h] of [[1440, 900], [1280, 800], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const path of ['/', '/work', `/work/items/${item}`, '/record', '/career']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${path} at ${w}px`).toBeLessThanOrEqual(1);
    }
  }
});
