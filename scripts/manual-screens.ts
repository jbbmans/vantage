/**
 * Takes the pictures the manual shows (ADR-0082) from the application as built: a server of its own, in memory, with
 * the DoD notice and consent banner on as an MCEN deployment has it; a demonstration instance, whose people and records
 * are all invented; and Chromium at 1280 by 800 in the light theme. Every picture in shared/manual/screens.ts has a way
 * to be taken here, and the run fails while one has none. Run it after changing a screen the manual shows:
 *
 *   npm run build && npm run manual:screens
 *
 * Nothing leaves this machine: the server listens on localhost, sends no mail and asks no AI service.
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { loadConfig, PROJECT_ROOT } from '../server/config.ts';
import { createApp, createContext } from '../server/app.ts';
import { SCREENS } from '../shared/manual/screens.ts';
import type { DemoInstance, DemoPeopleAdded } from '../shared/demoInstances.ts';

const port = Number(process.env.VANTAGE_SCREENS_PORT || 8795);
const base = `http://localhost:${port}`;
const OUT = join(PROJECT_ROOT, 'public', 'manual');
/** For accounts on a server that lives in memory for this run only. */
const PASSWORD = 'harbor-lantern-quartz-meadow-418';
const NEW_PASSWORD = 'copper-thistle-orbit-canyon-205';

if (!existsSync(join(PROJECT_ROOT, 'dist', 'index.html'))) {
  console.error('dist/index.html is missing. Run `npm run build` first.');
  process.exit(1);
}
const config = loadConfig({
  ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_DB: ':memory:', VANTAGE_EMAIL_PROVIDER: 'memory', VANTAGE_MARADMIN_ENABLED: 'false',
  VANTAGE_AI_ENABLED: 'false', VANTAGE_SECRET: 'manual-screens-secret-manual-screens-secret', VANTAGE_PUBLIC_URL: base, VANTAGE_OPERATOR: '',
  VANTAGE_SELF_REGISTRATION: 'false', VANTAGE_CONSENT_BANNER: 'dod', VANTAGE_STAFF_SECOND_FACTOR: 'false', VANTAGE_TIMEZONE: 'America/New_York',
  VANTAGE_MUTATIONS_PER_15_MINUTES: '3000', VANTAGE_CONSOLE_READS_PER_15_MINUTES: '20000',
} as NodeJS.ProcessEnv);
const ctx = createContext(config);
const server = createServer(createApp(ctx));
await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

async function api<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const res = await fetch(base + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    // The operator's sign-in accepts the notice, as the sign-in page sends it once I agree is selected.
    headers: { 'content-type': 'application/json', 'x-vantage-client': '1', 'x-vantage-consent': '1', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

// Every name, unit and figure below is invented.
const operator = await api<{ token: string }>('POST', '/api/auth/setup', {
  username: 'rowan.ellis', password: PASSWORD, first_name: 'Rowan', last_name: 'Ellis', rank_id: 'GySgt', mos: '3451',
  email: 'rowan.ellis@example.com', unit_name: 'Example Headquarters', unit_short_name: 'EXHQ',
});
const instance = await api<DemoInstance>('POST', '/api/platform/demo-instances', { name: 'Example Budget Section' }, operator.token);
const add = async (person: { rank: string; first_name: string; last_name: string; email: string }, access: 'member' | 'manager_and_leader') =>
  (await api<DemoPeopleAdded>('POST', `/api/platform/demo-instances/${instance.orgId}/people`, { people: [person], access }, operator.token)).added[0];
const lead = await add({ rank: 'SSgt', first_name: 'Quinn', last_name: 'Harper', email: 'quinn.harper@example.com' }, 'manager_and_leader');
const marine = await add({ rank: 'LCpl', first_name: 'Reese', last_name: 'Calloway', email: 'reese.calloway@example.com' }, 'member');

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const contexts: BrowserContext[] = [];
async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light', reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'America/New_York' });
  contexts.push(context);
  return context.newPage();
}

mkdirSync(OUT, { recursive: true });
const taken = new Set<string>();
async function shot(page: Page, id: string) {
  const screen = SCREENS.find((s) => s.id === id);
  if (!screen) throw new Error(`${id} is not in shared/manual/screens.ts`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, screen.file), type: 'jpeg', quality: 78 });
  taken.add(id);
  console.log(`took ${screen.file}`);
}

const agree = async (page: Page) => {
  await page.goto(`${base}/login`);
  await page.getByRole('button', { name: 'I agree' }).click();
};

/** Signs in with the temporary password, takes the page that asks for a new one if asked, and chooses one. */
async function firstSignIn(page: Page, who: { username: string; password: string | null }, picture?: string) {
  await agree(page);
  await page.getByLabel('Username', { exact: true }).fill(who.username);
  await page.getByLabel('Password', { exact: true }).fill(who.password ?? '');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Choose your own password' }).waitFor();
  if (picture) await shot(page, picture);
  await page.getByLabel('Temporary password').fill(who.password ?? '');
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Set password and continue' }).click();
  await page.getByRole('heading', { name: 'Today', level: 1 }).waitFor();
  // A demonstration instance's people come with a rank and no MOS; these two are budget analysts.
  const res = await page.request.put(`${base}/api/me/profile`, { headers: { 'x-vantage-client': '1' }, data: { mos: '3451' } });
  if (!res.ok()) throw new Error(`the profile: ${res.status()} ${await res.text()}`);
}

try {
  // Signed out: the banner, then the form, filled in as a Marine would.
  const door = await newPage();
  await door.goto(`${base}/login`);
  await door.getByRole('button', { name: 'I agree' }).waitFor();
  await shot(door, 'sign-in-notice');
  await door.getByRole('button', { name: 'I agree' }).click();
  await door.getByLabel('Username', { exact: true }).fill(marine.username);
  await door.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
  await shot(door, 'sign-in');

  // The Marine: the first sign-in, a few entries of the kind a 3451 logs, then Today and the parts every page shares.
  const m = await newPage();
  await firstSignIn(m, marine, 'choose-password');
  const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  for (const entry of [
    { title: 'Reconciled aged unliquidated obligations', date: day(1), quantity: 18, unit_label: 'ULOs', result: 'cleared the 120-day list' },
    { title: 'Prepared MIPR acceptance packages', date: day(2), quantity: 4, unit_label: 'MIPRs', result: 'all four accepted on first submission' },
    { title: 'Validated travel vouchers for the section', date: day(3), quantity: 12, unit_label: 'vouchers', result: 'two returned for receipts' },
    { title: 'Built the weekly budget execution brief', date: day(4), quantity: 1, unit_label: 'brief', result: 'used at the staff meeting' },
  ]) {
    const res = await m.request.post(`${base}/api/records/activities`, { headers: { 'x-vantage-client': '1' }, data: entry });
    if (!res.ok()) throw new Error(`an entry: ${res.status()} ${await res.text()}`);
  }
  await m.goto(`${base}/`);
  await m.getByRole('heading', { name: 'Today', level: 1 }).waitFor();
  await shot(m, 'today-marine');
  await m.getByRole('button', { name: /Account menu/ }).click();
  await m.getByRole('menuitem', { name: 'Sign out' }).waitFor();
  await shot(m, 'account-menu');
  await m.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  await m.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
  await shot(m, 'shortcuts');
  await m.keyboard.press('Escape');
  await m.getByRole('button', { name: /^Notifications/ }).click();
  await m.getByText('Mark all read').or(m.getByText('You are caught up')).first().waitFor();
  await shot(m, 'notifications');
  await m.keyboard.press('Escape');
  await m.keyboard.press('Control+k');
  await m.getByRole('combobox', { name: 'Search' }).or(m.getByLabel('Search', { exact: true })).first().fill('reconciled');
  await m.getByText('Reconciled aged unliquidated obligations').first().waitFor();
  await shot(m, 'search');
  await m.keyboard.press('Escape');
  await m.goto(`${base}/settings?tab=profile`);
  await m.getByText('Join with a code').waitFor();
  await shot(m, 'settings-profile');
  await m.goto(`${base}/settings?tab=security`);
  await m.getByText('Signed-in devices').waitFor();
  await shot(m, 'settings-security');
  await m.goto(`${base}/help`);
  await m.getByRole('heading', { name: 'Field guide', level: 1 }).waitFor();
  await shot(m, 'field-guide');

  // Chapters 5 and 6: tasks, the reference, Quick Log reading a sentence, and an entry's own page.
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  for (const task of [
    { title: 'Answer the mid-year review tasker', status: 'active', priority: 'high', due_date: ahead(3) },
    { title: 'Collect receiving reports for open MIPRs', status: 'planned', priority: 'medium', due_date: ahead(9) },
    { title: 'Brief the ULO aging trend at the staff meeting', status: 'waiting', priority: 'low', due_date: ahead(14) },
  ]) {
    const res = await m.request.post(`${base}/api/records/tasks`, { headers: { 'x-vantage-client': '1' }, data: task });
    if (!res.ok()) throw new Error(`a task: ${res.status()} ${await res.text()}`);
  }
  await m.goto(`${base}/work/tasks`);
  await m.getByText('Answer the mid-year review tasker').waitFor();
  await shot(m, 'tasks');
  await m.goto(`${base}/reference`);
  await m.getByText('Diagnose a balance').waitFor();
  await shot(m, 'reference');
  await m.goto(`${base}/`);
  await m.getByRole('heading', { name: 'Today', level: 1 }).waitFor();
  await m.getByRole('button', { name: 'Log activity' }).first().click();
  await m.getByLabel('What did you do?').fill('Reconciled 22 ULOs totaling $48,350 in DAI yesterday, clearing the 120-day list');
  await m.getByLabel('Result').waitFor();
  await m.waitForTimeout(800);
  await shot(m, 'quick-log');
  await m.keyboard.press('Escape');
  const listed = await (await m.request.get(`${base}/api/records/activities`, { headers: { 'x-vantage-client': '1' } })).json() as unknown;
  const rows = (Array.isArray(listed) ? listed : ((listed as { items?: unknown[]; rows?: unknown[] }).items ?? (listed as { rows?: unknown[] }).rows ?? [])) as Array<{ id: string; title: string }>;
  const entry = rows.find((a) => a.title.startsWith('Reconciled aged'));
  if (!entry) throw new Error('the entry to show is not listed');
  await m.goto(`${base}/records/${entry.id}`);
  await m.getByRole('heading', { name: 'Reconciled aged unliquidated obligations' }).waitFor();
  await shot(m, 'entry');

  // The section lead, who also runs the demonstration instance: Today with the leader's menu, and the list of views.
  const l = await newPage();
  await firstSignIn(l, lead);
  await l.goto(`${base}/`);
  await l.getByRole('heading', { name: 'Today', level: 1 }).waitFor();
  await shot(l, 'today-leader');
  await l.getByRole('button', { name: /Switch view/ }).click();
  await l.getByRole('listbox', { name: 'Views' }).or(l.getByText('Views', { exact: true })).first().waitFor();
  await shot(l, 'view-switcher');
  await l.keyboard.press('Escape');

  // Chapter 4: the unit's roles, and the form for a new one.
  await l.goto(`${base}/team/roles`);
  await l.getByRole('button', { name: 'New role' }).waitFor();
  await shot(l, 'roles-page');
  await l.getByRole('button', { name: 'New role' }).click();
  await l.getByLabel('Name', { exact: true }).fill('Budget lead');
  await l.getByLabel('Description').fill('Posts tasking and reviews duty for the budget team.');
  await shot(l, 'role-editor');
  await l.keyboard.press('Escape');

  // Chapters 7 and 8: a sheet of invented open balances imported for the unit, the queue it fills, one case and its diagnosis.
  const sheet = [
    ['Document Number', 'Description', 'Commitment', 'Obligation', 'Delivered', 'Disbursed', 'Due Date', 'Office'],
    ['SYN-26-RC-0101', 'Office furniture, building 12', '14200.00', '14200.00', '0.00', '0.00', ahead(5), 'Budget section'],
    ['SYN-26-RC-0102', 'Printer toner, second quarter', '2350.00', '2350.00', '2350.00', '0.00', ahead(9), 'Budget section'],
    ['SYN-26-RC-0103', 'Course seats, financial management', '6800.00', '0.00', '0.00', '0.00', ahead(12), 'Budget section'],
    ['SYN-26-RC-0104', 'Network switch maintenance', '9900.00', '9900.00', '9900.00', '7425.00', ahead(3), 'Budget section'],
    ['SYN-26-RC-0105', 'Vehicle rental, field exercise', '3180.00', '3180.00', '0.00', '0.00', ahead(20), 'Budget section'],
    ['SYN-26-RC-0106', 'Conference room displays', '11450.00', '11450.00', '11450.00', '0.00', ahead(14), 'Budget section'],
  ].map((r) => r.map((c) => (c.includes(',') ? `"${c}"` : c)).join(',')).join('\n');
  await l.goto(`${base}/work/queue`);
  await l.getByRole('button', { name: 'Import work' }).first().click();
  const wizard = l.getByRole('dialog');
  await l.getByLabel('Spreadsheet to import').setInputFiles({ name: 'ULO-review-week-50 (synthetic).csv', mimeType: 'text/csv', buffer: Buffer.from(sheet) });
  // A sheet Vantage reads by itself opens on its preview; the manual's picture is the column step, one link away. A
  // sheet that needs the questions still opens on the first of them.
  const readAlone = wizard.getByRole('button', { name: 'Change how it is read' });
  const firstQuestion = wizard.getByRole('button', { name: 'Next' });
  await readAlone.or(firstQuestion).first().waitFor();
  if (await readAlone.isVisible()) await readAlone.click();
  // From there, Next past the step that asks which row holds the headings, to the columns.
  const columns = wizard.getByLabel('Which column identifies each row');
  for (let step = 0; step < 3 && !(await columns.isVisible()); step++) {
    await firstQuestion.click();
    await columns.or(firstQuestion).first().waitFor();
  }
  await columns.waitFor();
  await wizard.getByLabel('Put new rows under a procedure').click();
  await l.getByRole('option', { name: 'Choose per row from its figures and text' }).click();
  await shot(l, 'import-work');
  await wizard.getByRole('button', { name: 'Preview' }).click();
  await wizard.getByRole('button', { name: /^Import \d+ rows/ }).click();
  await wizard.getByRole('button', { name: 'Open the queue' }).click();
  await l.getByRole('link', { name: 'SYN-26-RC-0101' }).waitFor();
  await shot(l, 'queue');
  await l.getByRole('link', { name: 'SYN-26-RC-0101' }).click();
  await l.getByRole('button', { name: 'Claim', exact: true }).first().click();
  await l.getByText('Next step').first().waitFor();
  // The claim's message closes by itself; the pictures show the page without it.
  await l.getByText('It is yours. It is on your assigned list now.').waitFor({ state: 'hidden', timeout: 15_000 });
  await shot(l, 'case');
  // The case opens short; its diagnosis and history are in the whole case, which a person opens once and keeps.
  await l.evaluate(() => { try { localStorage.setItem('vantage.caseView', 'extended'); } catch { /* no storage */ } });
  await l.reload();
  await l.getByText('Next step').first().waitFor();
  await l.locator('#diagnosis').evaluate((el) => { el.scrollIntoView({ block: 'start' }); el.ownerDocument.defaultView?.scrollBy(0, -72); });
  await shot(l, 'case-diagnosis');

  // Chapter 9: the unit's casework in figures.
  await l.goto(`${base}/team/dashboard`);
  await l.getByRole('tab', { name: 'Documents' }).click();
  await l.waitForTimeout(500);
  await shot(l, 'unit-dashboard');

  // Chapter 9: the Marine's analysis, and a report from the Report library.
  await m.goto(`${base}/reports/analysis`);
  await m.getByRole('heading', { name: 'JEPES input', level: 1 }).waitFor();
  await shot(m, 'analysis');
  await m.goto(`${base}/reports/library?type=individual&period=month`);
  await m.getByRole('button', { name: 'Run report' }).click();
  await m.getByRole('button', { name: 'Print', exact: true }).waitFor();
  await shot(m, 'report-library');

  // Chapter 10: the narrative the Marine's entries draft, and a written report citing them.
  await m.goto(`${base}/reports/analysis?view=narrative`);
  const narrative = m.getByRole('heading', { name: 'Billet accomplishments' });
  await narrative.waitFor();
  await narrative.evaluate((el) => { el.scrollIntoView({ block: 'start' }); el.ownerDocument.defaultView?.scrollBy(0, -96); });
  await shot(m, 'narrative');
  await m.goto(`${base}/reports`);
  await m.getByRole('button', { name: 'New report' }).first().click();
  await m.getByRole('dialog').getByLabel('Title').fill('Fourth quarter evaluation input');
  await m.getByRole('button', { name: 'Start' }).click();
  await m.getByRole('button', { name: 'Choose records' }).first().click();
  const picker = m.getByRole('dialog');
  for (const box of (await picker.getByRole('checkbox').all()).slice(0, 3)) await box.check();
  await picker.getByRole('button', { name: /^Use \d+ selected/ }).click();
  await m.getByLabel('Mission accomplishment text').fill('Reconciled 18 aged unliquidated obligations and cleared the 120-day list, and prepared four MIPR acceptance packages, all accepted on first submission.');
  await shot(m, 'report-studio');

  // Chapter 11: a counseling the section lead writes for the Marine.
  await l.goto(`${base}/team/roster`);
  await l.getByRole('link', { name: 'Open LCpl Calloway' }).click();
  await l.getByRole('button', { name: 'New counseling' }).click();
  const form = l.getByRole('dialog');
  await form.getByLabel('Date', { exact: true }).fill(day(1));
  await form.getByLabel('Summary').fill('Reviewed the quarter’s reconciliation work and the open MIPR packages. Agreed to take the lead on the weekly ULO review.');
  await form.getByLabel('Strengths').fill('Accurate, fast reconciliation; clear notes on every case.');
  await form.getByLabel('Areas to improve').fill('Ask for help sooner when a case waits on another office.');
  await form.getByLabel('Goals set').fill('Complete the next distance course by the end of the quarter.');
  await shot(l, 'counseling');
  // Finalized, it reaches the Marine as a notice asking for the acknowledgement chapter 16 shows.
  await form.getByRole('button', { name: 'Finalize', exact: true }).click();
  const finalize = l.getByRole('alertdialog').or(l.getByRole('dialog', { name: 'Finalize this counseling?' }));
  if (await finalize.isVisible().catch(() => false)) await finalize.getByRole('button', { name: 'Finalize', exact: true }).click();
  await l.getByText('Finalized. The Marine is asked to acknowledge it.').first().waitFor();

  // Chapter 12: the unit's workload, and the Unit Manager console after the password is confirmed.
  await l.goto(`${base}/team/workload`);
  await l.getByText('Where open work stands').first().waitFor();
  await shot(l, 'workload');
  await l.goto(`${base}/console`);
  // A sign-in in the last ten minutes counts as the confirmation; past that, the console asks for the password.
  const asked = l.getByLabel('Current password');
  await asked.or(l.getByText('Waiting on you').first()).first().waitFor();
  if (await asked.isVisible()) {
    await asked.fill(NEW_PASSWORD);
    await l.getByRole('button', { name: 'Confirm', exact: true }).click();
  }
  await l.getByText('Waiting on you').first().waitFor();
  await shot(l, 'console-overview');

  // Chapters 13 and 14: the console's modules, and the unit's invitations and join codes.
  await l.goto(`${base}/console/${instance.orgId}/modules`);
  await l.getByText('Correspondence', { exact: true }).first().waitFor();
  await shot(l, 'console-modules');
  await l.goto(`${base}/team/invitations`);
  await l.getByRole('button', { name: 'Create join code' }).first().waitFor();
  await shot(l, 'invitations');

  // Chapter 15: the operator's Demonstration page, after signing in and confirming the password.
  const o = await newPage();
  await agree(o);
  await o.getByLabel('Username', { exact: true }).fill('rowan.ellis');
  await o.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await o.getByRole('button', { name: 'Sign in', exact: true }).click();
  await o.getByRole('heading', { name: 'Today', level: 1 }).waitFor();
  await o.goto(`${base}/admin/demo`);
  const confirmAdmin = o.getByLabel('Current password');
  await confirmAdmin.or(o.getByText('People in the demonstration').first()).first().waitFor();
  if (await confirmAdmin.isVisible()) {
    await confirmAdmin.fill(PASSWORD);
    await o.getByRole('button', { name: 'Confirm', exact: true }).click();
  }
  await o.getByText('People in the demonstration').first().waitFor();
  await shot(o, 'demonstration');

  // Chapter 16: the Marine's notifications, after the unit's activity reached them.
  await m.goto(`${base}/notifications`);
  await m.getByRole('heading', { name: 'Notifications', level: 1 }).waitFor();
  await shot(m, 'notifications-page');

  const missing = SCREENS.filter((s) => !taken.has(s.id)).map((s) => s.id);
  if (missing.length) throw new Error(`no way to take: ${missing.join(', ')}. Add each to scripts/manual-screens.ts.`);
  console.log(`${taken.size} pictures in public/manual/`);
} finally {
  for (const c of contexts) await c.close();
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  ctx.db.close();
}
