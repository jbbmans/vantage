import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, registerAs, unique } from './fixtures';

const H = { 'x-vantage-client': '1' };

test('the narrative studio writes JEPES input in the order’s form, explains each sentence, and takes the Marine’s choices', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('writer'));
  const today = new Date().toISOString().slice(0, 10);
  const M = 'MOS / Mission Accomplishment';
  for (const data of [
    { title: 'Reconciled 31 ULOs in DAI', quantity: 31, unit_label: 'ULOs', dollar_amount: 77000, dollar_type: 'reconciled', result: 'all cleared on the next report', eval_area: M },
    { title: 'Processing 18 MIPRs for G-8', quantity: 18, unit_label: 'MIPRs', dollar_amount: 240000, dollar_type: 'obligated', result: 'zero returned for correction', eval_area: M },
    { title: 'Trained 4 junior Marines on requisitions', quantity: 4, unit_label: 'Marines', result: 'all four now reconcile unaided', eval_area: 'Leadership' },
    { title: 'Volunteered 10 hours coaching base little league', quantity: 10, unit_label: 'hours', result: 'team finished the season', eval_area: 'Individual Character' },
    { title: 'Completed annual Cyber Awareness training', eval_area: 'Individual Character' },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, date: today, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }

  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  await expect(narrative).toBeVisible();
  // The order's form: a heading per command input line, dash bullets, the tense put right, acronyms spelled out once.
  await expect(narrative.getByRole('heading', { name: 'MOS and/or Mission Accomplishment' })).toBeVisible();
  await expect(narrative.getByRole('heading', { name: 'Leadership' })).toBeVisible();
  await expect(narrative).toContainText('-Processed 18 military interdepartmental purchase requests (MIPRs)');
  await expect(narrative).toContainText('unliquidated obligations (ULOs)');
  await expect(narrative).not.toContainText('Cyber Awareness');
  await expect(page.getByText('Required annual training is not a billet accomplishment (MCO 1616.1, Appendix E).').first()).toBeVisible();

  const mipr = narrative.getByRole('button', { name: /Processed 18/ });
  await mipr.click();
  await expect(mipr).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/Why it made the cut:/)).toBeVisible();
  // (The entry is also listed under Sources; this is the sentence's own card.)
  await expect(page.getByTestId('sentence-card').getByRole('link', { name: 'Processed 18 MIPRs for G-8' })).toBeVisible();
  await page.getByTestId('sentence-card').getByRole('button', { name: 'Leave out' }).click();
  await expect(narrative).not.toContainText('Processed 18');
  await expect(page.getByText('1 left out by you.')).toBeVisible();
  await page.getByRole('button', { name: 'Put them back' }).click();
  await expect(narrative).toContainText('Processed 18');

  await page.getByRole('tab', { name: 'Paragraph' }).click();
  await expect(narrative).toContainText('MISSION:');
  await page.getByRole('button', { name: 'Another wording' }).click();
  await expect(narrative).toContainText('$77,000');
  await expect(page.getByText(/Reviewer/).first()).toBeVisible();

  // One grade: pressing Edit text without changing a word keeps it, and each part names the field it read.
  const ring = page.getByRole('group', { name: /^Grade \d+ of 100, / });
  const written = await ring.getAttribute('aria-label');
  const parts = page.getByRole('list', { name: 'How the grade is made' });
  await expect(parts.getByText('From: Result', { exact: true })).toBeVisible();
  // The heading counts what is shown: the written version's sentences, and of an edit its characters alone.
  const counts = page.getByText(/^[\d,]+ of [\d,]+ characters · /);
  await expect(counts).toHaveText(/ · \d+ sentences?/);
  const writtenCounts = await counts.textContent();
  await page.getByRole('button', { name: 'Edit text' }).click();
  await expect(page.getByText('Reading your edited text')).toBeVisible();
  await expect(ring).toHaveAttribute('aria-label', written!);
  await expect(parts.getByText('From: Result', { exact: true })).toBeVisible();

  const box = page.getByRole('textbox', { name: 'Narrative text' });
  const typed = 'MISSION: I helped with several ULOs. Outstanding Marine.';
  await box.fill(typed);
  await expect(page.getByText(/leaves out the first person/)).toBeVisible();
  await expect(page.getByText(/rates the work instead of stating it/)).toBeVisible();
  await expect(parts.getByText('From: Your edited text').first()).toBeVisible();
  await expect(ring).not.toHaveAttribute('aria-label', written!);
  await expect(counts, 'the written version\'s sentences are not counted over other words').toHaveText(new RegExp(`^${typed.length} of [\\d,]+ characters · your edited text$`));
  await page.getByRole('button', { name: 'Back to the written version' }).click();
  await expect(narrative).toBeVisible();
  await expect(counts).toHaveText(writtenCounts!);

  // Edited, then the record changes under it: the text stays as written, and the studio says what changed.
  await page.getByRole('button', { name: 'Edit text' }).click();
  await page.getByRole('textbox', { name: 'Narrative text' }).fill('-Reconciled 31 ULOs in DAI.');
  // Density, format, length and spelling rewrite the text, so they wait while the edit stands.
  await expect(page.getByRole('tablist', { name: 'Format' }).getByRole('tab', { name: 'Bullets' })).toBeDisabled();
  await expect(page.getByRole('tablist', { name: 'Density' }).getByRole('tab', { name: 'Compact' })).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Length' })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: 'Spell out acronyms' })).toBeDisabled();
  const added = await page.request.post('/api/records/activities', { headers: H, data: { title: 'Cleared 12 OCMTs in DAI', quantity: 12, unit_label: 'OCMTs', eval_area: M, date: today, visibility: 'private' } });
  expect(added.ok(), await added.text()).toBeTruthy();
  await page.reload();
  const note = page.getByRole('status').filter({ hasText: 'The record changed after this text was edited' });
  await expect(note).toContainText('1 added (“Cleared 12 OCMTs in DAI”)');
  await expect(page.getByRole('textbox', { name: 'Narrative text' })).toHaveValue('-Reconciled 31 ULOs in DAI.');
  // The PDFs use the edit, so the other views say it is out of date too.
  const view = page.getByRole('tablist', { name: 'View' });
  await view.getByRole('tab', { name: 'Bullets' }).click();
  const elsewhere = page.getByRole('status').filter({ hasText: 'The record changed after the narrative was edited.' });
  await expect(elsewhere).toBeVisible();
  await elsewhere.getByRole('button', { name: 'Check the narrative' }).click();
  await expect(page.getByRole('textbox', { name: 'Narrative text' })).toHaveValue('-Reconciled 31 ULOs in DAI.');
  await note.getByRole('button', { name: 'Keep my text' }).click();
  await expect(note).toHaveCount(0);
  await page.reload();
  // The view saved last may not have reached the server before the reload; open the narrative either way.
  await page.getByRole('tablist', { name: 'View' }).getByRole('tab', { name: 'Narrative' }).click();
  await expect(page.getByRole('textbox', { name: 'Narrative text' })).toHaveValue('-Reconciled 31 ULOs in DAI.');
  await expect(note).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the written version' }).click();
  await expect(narrative).toContainText('Cleared 12 OCMTs');

  // An edit is kept in this tab until it closes or the Marine signs out: the next person on this browser cannot read it.
  await page.getByRole('button', { name: 'Edit text' }).click();
  await page.getByRole('textbox', { name: 'Narrative text' }).fill('-Reconciled 31 ULOs in DAI.');
  const kept = () => page.evaluate(() => [sessionStorage, localStorage].flatMap((s) => Object.keys(s).filter((k) => k.startsWith('vantage.narrative.')).map((k) => s.getItem(k) || '')).join(' '));
  await expect.poll(kept).toContain('Reconciled 31 ULOs');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await kept()).toBe('');
});

test('the studio lists every figure with the entry it comes from, names a typed figure the record does not give, and the PDF asks before printing it', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('figures'));
  const today = new Date().toISOString().slice(0, 10);
  for (const data of [
    { title: 'Reconciled 31 ULOs in DAI', quantity: 31, unit_label: 'ULOs', dollar_amount: 77000, dollar_type: 'reconciled', result: 'all cleared on the next report', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Trained 4 junior Marines on requisitions', quantity: 4, unit_label: 'Marines', result: 'all four now reconcile unaided', eval_area: 'Leadership' },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, date: today, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const figures = page.getByRole('list', { name: 'Figures in the text' });
  const figure = (text: string) => figures.getByRole('listitem').filter({ has: page.getByText(text, { exact: true }) });
  // What the writer wrote: each figure with its entry, and none in question.
  await expect(figure('31')).toContainText('From: Reconciled 31');
  await expect(page.getByText('Every figure is in your record.')).toBeVisible();

  await page.getByRole('button', { name: 'Edit text' }).click();
  await page.getByRole('textbox', { name: 'Narrative text' }).fill('-Reconciled 45 ULOs in DAI and trained 4 Marines.');
  await expect(page.getByRole('status').filter({ hasText: 'One figure is not in your record: 45' })).toBeVisible();
  await expect(figure('45')).toContainText('No entry gives this figure.');
  await expect(figure('4')).toContainText('From: Trained 4');

  // The PDF asks first, naming the figure; with the author's word that it is theirs, it prints.
  await page.getByRole('button', { name: 'Export analysis PDF' }).click();
  const ask = page.getByRole('dialog', { name: 'A figure is not in your record' });
  await expect(ask).toContainText('45');
  const downloading = page.waitForEvent('download');
  await ask.getByRole('button', { name: 'Print as written' }).click();
  expect((await downloading).suggestedFilename()).toMatch(/\.pdf$/);
});

test('a figure typed back in from an entry the Marine left out is in the record, and the list says its entry was left out', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('aside'));
  const today = new Date().toISOString().slice(0, 10);
  for (const data of [
    { title: 'Reconciled 31 ULOs in DAI', quantity: 31, unit_label: 'ULOs', result: 'all cleared on the next report', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Processed 17 MIPRs', quantity: 17, unit_label: 'MIPRs', eval_area: 'MOS / Mission Accomplishment' },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, date: today, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  await expect(page.getByTestId('narrative')).toBeVisible();
  const row = page.getByRole('list', { name: 'Sources' }).getByRole('listitem').filter({ hasText: 'Processed 17 MIPRs' });
  await row.getByRole('button', { name: /^Leave out: / }).click();
  await expect(row).toContainText('Left out by you');
  await expect(page.getByTestId('narrative')).not.toContainText('17');

  await page.getByRole('button', { name: 'Edit text' }).click();
  await page.getByRole('textbox', { name: 'Narrative text' }).fill('-Reconciled 31 ULOs in DAI and processed 17 MIPRs.');
  const figure = (text: string) => page.getByRole('list', { name: 'Figures in the text' }).getByRole('listitem').filter({ has: page.getByText(text, { exact: true }) });
  await expect(figure('17')).toContainText('From an entry left out by you: Processed 17 MIPRs.');
  await expect(page.getByText('Every figure in your text is in your record.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'not in your record' })).toHaveCount(0);
});

test('a total left out and typed back in is in the record, and the list says that it adds up entries left out', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('total'));
  const today = new Date().toISOString().slice(0, 10);
  for (const data of [
    { title: 'Reconciled 31 ULOs in DAI', quantity: 31, unit_label: 'ULOs', result: 'all cleared on the next report', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Issued 14 cards', quantity: 14, unit_label: 'cards', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Issued 9 cards', quantity: 9, unit_label: 'cards', eval_area: 'MOS / Mission Accomplishment' },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, date: today, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  await narrative.getByRole('button', { name: /Issued 23 cards/ }).click();
  await page.getByTestId('sentence-card').getByRole('button', { name: 'Leave out' }).click();
  await expect(narrative).not.toContainText('cards');
  await expect(page.getByRole('list', { name: 'Sources' }).getByRole('listitem').filter({ hasText: 'Issued 14 cards' })).toContainText('Left out by you, with its total');

  await page.getByRole('button', { name: 'Edit text' }).click();
  await page.getByRole('textbox', { name: 'Narrative text' }).fill('-Reconciled 31 ULOs in DAI and issued 23 cards.');
  const figure = page.getByRole('list', { name: 'Figures in the text' }).getByRole('listitem').filter({ has: page.getByText('23', { exact: true }) });
  await expect(figure).toContainText('Adds up cards across 2 entries left out by you: ');
  await expect(figure).toContainText('Issued 14 cards');
  await expect(figure).toContainText('Issued 9 cards');
  await expect(page.getByText('Every figure in your text is in your record.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'not in your record' })).toHaveCount(0);
});

test('the studio offers different work on the same thing as one statement; the Marine groups it, adds to it, takes a statement out, and puts it back apart', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('groups'));
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  for (const data of [
    { title: 'Researched 12 ULOs in DAI', quantity: 12, unit_label: 'ULOs', result: 'found the missing receiving reports', date: day(9) },
    { title: 'Corrected 9 ULOs in SABRS', quantity: 9, unit_label: 'ULOs', date: day(6) },
    { title: 'Reconciled 30 ULOs in SABRS', quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', result: 'cleared the aged backlog', date: day(3) },
    { title: 'Briefed the comptroller on the reconciliation', date: day(1) },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, eval_area: 'MOS / Mission Accomplishment', visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  await expect(narrative).toBeVisible();
  // Acronyms as typed, so the statements read here as they do under Groups.
  await page.getByRole('checkbox', { name: 'Spell out acronyms' }).uncheck();
  const groups = page.getByRole('list', { name: 'Groups' });
  const offered = groups.locator('li[data-group="offered"]');
  const kept = groups.locator('li[data-group="kept"]');
  const ONE = 'Researched 12 ULOs in DAI, corrected 9 in SABRS and reconciled 30 totaling $41,806 in SABRS, clearing the aged backlog.';

  // Offered, with what it would stand in place of and the outcome it would leave out. Nothing is grouped yet.
  await expect(offered).toContainText('Different work on ULOs');
  await expect(offered).toContainText(ONE);
  await expect(offered).toContainText('Researched 12 ULOs in DAI, finding the missing receiving reports.');
  await expect(offered).toContainText('It would leave out: “found the missing receiving reports”.');
  await expect(narrative).toContainText('-Corrected 9 ULOs in SABRS.');

  await offered.getByRole('button', { name: 'Group them' }).click();
  await expect(narrative).toContainText(`-${ONE}`);
  await expect(narrative).not.toContainText('-Corrected 9 ULOs in SABRS.');
  await expect(kept).toContainText('Different work on ULOs, grouped by you');
  await expect(offered).toHaveCount(0);
  await narrative.getByRole('button', { name: /Researched 12 ULOs in DAI, corrected 9/ }).click();
  await expect(page.getByText(/One statement for 3 entries you grouped\./)).toBeVisible();
  // Every figure of the group still traces to its entry.
  await expect(page.getByText('Every figure is in your record.')).toBeVisible();

  // Add a statement the record did not offer: the outcome stays with the work that gave it.
  await kept.getByText('Add a statement').click();
  // The group, with its list of statements open, passes WCAG 2.2 AA (target size included) and fits a phone's width.
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('ul[aria-label="Groups"]').analyze();
  expect(scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`)).toEqual([]);
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, 'the studio with a group scrolls sideways on a phone').toBeLessThanOrEqual(width + 1);
  await page.setViewportSize(desktop);
  await kept.getByRole('button', { name: 'Add: Briefed the comptroller on the reconciliation.' }).click();
  await expect(narrative).toContainText('-Researched 12 ULOs in DAI; corrected 9 in SABRS; reconciled 30 totaling $41,806 in SABRS, clearing the aged backlog; and briefed the comptroller on the reconciliation.');
  await expect(kept).toContainText('Grouped by you');

  // Take one out: it is written on its own again.
  await kept.getByRole('button', { name: 'Take out: Corrected 9 ULOs in SABRS.' }).click();
  const three = '-Researched 12 ULOs in DAI; reconciled 30 totaling $41,806 in SABRS, clearing the aged backlog; and briefed the comptroller on the reconciliation.';
  await expect(narrative).toContainText(three);
  await expect(narrative).toContainText('-Corrected 9 ULOs in SABRS.');

  // The PDF is asked for the same groups, and they are kept for this tab.
  const asked = page.waitForRequest((r) => r.url().includes('/api/reports/analysis.pdf') && /[?&]themes=[^&]+/.test(r.url()));
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export analysis PDF' }).click();
  await asked;
  expect((await downloading).suggestedFilename()).toMatch(/\.pdf$/);
  await page.reload();
  await page.getByRole('tablist', { name: 'View' }).getByRole('tab', { name: 'Narrative' }).click();
  await expect(narrative).toContainText(three);

  // Put back apart: the statements stand alone and the record offers its group again.
  await kept.getByRole('button', { name: 'Ungroup' }).click();
  await expect(kept).toHaveCount(0);
  await expect(narrative).toContainText('-Briefed the comptroller on the reconciliation.');
  await expect(offered).toContainText(ONE);

  // From a sentence's card: group it with any other statement of its area.
  await narrative.getByRole('button', { name: /Briefed the comptroller/ }).click();
  await page.getByText('Group with another statement').click();
  await page.getByRole('button', { name: 'Group: Reconciled 30 ULOs totaling $41,806 in SABRS, clearing the aged backlog.' }).click();
  await expect(narrative).toContainText('-Reconciled 30 ULOs totaling $41,806 in SABRS, clearing the aged backlog, and briefed the comptroller on the reconciliation.');
  await expect(kept).toContainText('Grouped by you');
  await expect(offered).toContainText('Researched 12 ULOs in DAI, finding the missing receiving reports, and corrected 9 in SABRS.');
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(kept).toHaveCount(0);
});

test('the studio lists a statement’s versions side by side; the Marine chooses one, it stays in the text in those words, and the writer takes it back', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('versions'));
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  for (const data of [
    { title: 'Reconciled 30 ULOs', quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: day(3) },
    { title: 'Validated 12 MIPRs', quantity: 12, unit_label: 'MIPRs', result: 'zero returned for correction', date: day(6) },
    { title: 'Corrected 9 rejects', quantity: 9, unit_label: 'rejects', system: 'SABRS', date: day(8) },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, eval_area: 'MOS / Mission Accomplishment', visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  await expect(narrative).toBeVisible();
  // Acronyms as typed, so a version reads in the list as it does in the text.
  await page.getByRole('checkbox', { name: 'Spell out acronyms' }).uncheck();
  const FULL = 'Reconciled 30 ULOs totaling $41,806 in SABRS, clearing the aged backlog.';
  const LED = 'Cleared the aged backlog by reconciling 30 ULOs totaling $41,806 in SABRS.';
  await expect(narrative).toContainText(`-${FULL}`);

  // The statement's card lists its four versions and the writer's choice, which is where it starts. Each version is
  // named with its length, and the one in the text is marked.
  await narrative.getByRole('button', { name: /Reconciled 30 ULOs/ }).click();
  const versions = page.getByRole('group', { name: 'Versions' });
  const option = (name: RegExp) => versions.getByRole('radio', { name });
  await expect(versions.getByRole('radio')).toHaveCount(5);
  await expect(option(/^Writer’s choice/)).toBeChecked();
  // The writer's choice says what the writer does under the Density that is set.
  await expect(option(/^Writer’s choice Full, or compact when that is what fits\./)).toBeVisible();
  const density = page.getByRole('tablist', { name: 'Density' });
  await density.getByRole('tab', { name: 'Compact' }).click();
  await expect(option(/^Writer’s choice Compact, as Density is set\./)).toBeVisible();
  await density.getByRole('tab', { name: 'Full' }).click();
  await expect(option(/^Writer’s choice Full, as Density is set\./)).toBeVisible();
  await density.getByRole('tab', { name: 'Best fit' }).click();
  await expect(option(/^Writer’s choice Full, or compact when that is what fits\./)).toBeVisible();
  await expect(option(new RegExp(`^Full, ${FULL.length} characters In the text now Reconciled 30 ULOs totaling \\$41,806 in SABRS, clearing the aged backlog\\.$`))).toBeVisible();
  await expect(option(/^Compact, \d+ characters Reconciled 30 ULOs totaling \$41\.8K, clearing the aged backlog\.$/)).toBeVisible();
  await expect(option(new RegExp(`^Outcome first, ${LED.length} characters Cleared the aged backlog by reconciling 30 ULOs totaling \\$41,806 in SABRS\\.$`))).toBeVisible();
  await expect(option(/^Outcome first, compact, \d+ characters Cleared the aged backlog by reconciling 30 ULOs totaling \$41\.8K\.$/)).toBeVisible();
  await expect(versions.getByText('In the text now')).toHaveCount(1);

  // Side by side on a wide screen, full beside compact. One under another on a phone, where nothing scrolls sideways.
  // (Both are measured at one moment, so a page still settling after the click moves neither against the other.)
  const fullAndCompact = () => versions.locator('label').evaluateAll((labels) => labels.slice(1, 3).map((label) => { const r = label.getBoundingClientRect(); return { x: r.left, y: r.top, right: r.right, bottom: r.bottom }; }));
  const wide = await fullAndCompact();
  expect(wide[1].y).toBeCloseTo(wide[0].y, 0);
  expect(wide[1].x).toBeGreaterThan(wide[0].right - 1);
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await fullAndCompact();
  expect(narrow[1].x).toBeCloseTo(narrow[0].x, 0);
  expect(narrow[1].y).toBeGreaterThan(narrow[0].bottom - 1);
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, 'the studio with the versions open scrolls sideways on a phone').toBeLessThanOrEqual(width + 1);

  // Chosen on the phone: the outcome leads in the text, the card says whose version it is, and every figure still traces.
  await option(/^Outcome first, \d/).check();
  await expect(narrative).toContainText(`-${LED}`);
  await expect(narrative).not.toContainText(FULL);
  await expect(option(/^Outcome first, \d/)).toBeChecked();
  await expect(page.getByText('Your version', { exact: true })).toBeVisible();
  await expect(versions.getByText('In the text now')).toHaveCount(0);
  await page.setViewportSize(desktop);
  await expect(page.getByText('Every figure is in your record.')).toBeVisible();
  // The list, with a version chosen, passes WCAG 2.2 AA (target size included).
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('fieldset[data-versions]').analyze();
  expect(scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`)).toEqual([]);
  // The scan read the list: its colours and its targets were among what passed.
  expect(scan.passes.map((p) => p.id)).toEqual(expect.arrayContaining(['color-contrast', 'target-size']));

  // Another wording for the whole text changes the word it changes everywhere; the statement still leads with its outcome.
  await page.getByRole('button', { name: 'Another wording' }).click();
  await expect(narrative).toContainText('-Cleared the aged backlog by reconciling 30 ULOs worth $41,806 in SABRS.');

  // The PDF is asked for the same version, and the choice is kept for this tab.
  const asked = page.waitForRequest((r) => r.url().includes('/api/reports/analysis.pdf') && /[?&]wording=[^&]+/.test(r.url()));
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export analysis PDF' }).click();
  await asked;
  expect((await downloading).suggestedFilename()).toMatch(/\.pdf$/);
  await page.reload();
  await page.getByRole('tablist', { name: 'View' }).getByRole('tab', { name: 'Narrative' }).click();
  await expect(narrative).toContainText('-Cleared the aged backlog by reconciling 30 ULOs worth $41,806 in SABRS.');

  // Given back: the writer writes it as it would.
  await narrative.getByRole('button', { name: /Cleared the aged backlog by reconciling/ }).click();
  await expect(option(/^Outcome first, \d/)).toBeChecked();
  await option(/^Writer’s choice/).check();
  await expect(narrative).toContainText('-Reconciled 30 ULOs worth $41,806 in SABRS, clearing the aged backlog.');
  await expect(page.getByText('Your version', { exact: true })).toHaveCount(0);
  await expect(versions.getByText('In the text now')).toHaveCount(1);

  // A statement with nothing to shorten or lead with says it has one version; work with no outcome is full or compact.
  await narrative.getByRole('button', { name: /Validated 12 MIPRs/ }).click();
  await expect(page.getByText('This statement has one version.')).toBeVisible();
  await expect(versions).toHaveCount(0);
  await narrative.getByRole('button', { name: /Corrected 9 rejects/ }).click();
  await expect(versions.getByRole('radio')).toHaveCount(3);
  await option(/^Compact, \d/).check();
  await expect(narrative).toContainText('-Corrected 9 rejects.');

  // Start over clears the choice with the rest (the acronyms are spelled out again, so they are turned off once more).
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('checkbox', { name: 'Spell out acronyms' }).uncheck();
  await expect(narrative).toContainText('-Corrected 9 rejects in SABRS.');
  await expect(narrative).toContainText(`-${FULL}`);
});

test('the studio lists every entry and where it went; the Marine leaves one out, puts it back, keeps what the writer left, and opens an entry’s sentence', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('sources'));
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const M = 'MOS / Mission Accomplishment';
  for (const data of [
    { title: 'Reconciled 30 ULOs', quantity: 30, unit_label: 'ULOs', dollar_amount: 41806, dollar_type: 'reconciled', system: 'SABRS', result: 'cleared the aged backlog', date: day(3), eval_area: M },
    { title: 'Processed 40 vouchers', quantity: 40, unit_label: 'vouchers', system: 'DTS', result: 'cut the backlog to zero', date: day(5), eval_area: M },
    { title: 'Processed 25 vouchers', quantity: 25, unit_label: 'vouchers', system: 'DTS', result: 'cut the backlog to zero', date: day(6), eval_area: M },
    { title: 'Completed annual Cyber Awareness training', date: day(7), eval_area: 'Individual Character' },
    { title: 'Helped with the close out', date: day(8), eval_area: M },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  await expect(narrative).toBeVisible();
  await page.getByRole('checkbox', { name: 'Spell out acronyms' }).uncheck();
  const sources = page.getByRole('list', { name: 'Sources' });
  const row = (title: string) => sources.getByRole('listitem').filter({ hasText: title });
  const show = page.getByRole('tablist', { name: 'Show' });

  // Every entry of the period is listed, each with where it went: three in the text, one a rule holds, one that says too little.
  await expect(sources.getByRole('listitem')).toHaveCount(5);
  await expect(show.getByRole('tab', { name: 'All (5)' })).toHaveAttribute('aria-selected', 'true');
  await expect(row('Reconciled 30 ULOs')).toContainText('In the text');
  await expect(row('Processed 40 vouchers')).toContainText('In the text, in a total of 2 entries');
  await expect(row('Processed 25 vouchers')).toContainText('In the text, in a total of 2 entries');
  await expect(row('Completed annual Cyber Awareness training')).toContainText('Required annual training is not a billet accomplishment (MCO 1616.1, Appendix E).');
  await expect(row('Helped with the close out')).toContainText('Says too little to stand as a sentence');
  await show.getByRole('tab', { name: 'Not in the text (2)' }).click();
  await expect(sources.getByRole('listitem')).toHaveCount(2);
  await show.getByRole('tab', { name: 'In the text (3)' }).click();
  await expect(sources.getByRole('listitem')).toHaveCount(3);
  await show.getByRole('tab', { name: 'All (5)' }).click();

  // An entry in the text opens its sentence, with its card: the sentence is selected and has the focus.
  await row('Reconciled 30 ULOs').getByRole('button', { name: /^In the text\. Show the sentence for Reconciled 30 ULOs$/ }).click();
  await expect(narrative.getByRole('button', { name: /Reconciled 30 ULOs/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(narrative.getByRole('button', { name: /Reconciled 30 ULOs/ })).toBeFocused();
  await expect(page.getByText(/Why it made the cut:/)).toBeVisible();

  // Leave out one entry of a total: the other is written on its own, and the one left out can be put back from its row.
  await expect(narrative).toContainText('-Processed 65 vouchers in DTS, cutting the backlog to zero.');
  await row('Processed 25 vouchers').getByRole('button', { name: 'Leave out: Processed 25 vouchers' }).click();
  await expect(narrative).toContainText('-Processed 40 vouchers in DTS, cutting the backlog to zero.');
  await expect(row('Processed 25 vouchers')).toContainText('Left out by you');
  await expect(row('Processed 40 vouchers')).not.toContainText('in a total');
  await expect(page.getByText('1 left out by you.')).toBeVisible();
  await expect(show.getByRole('tab', { name: 'Not in the text (3)' })).toBeVisible();
  await row('Processed 25 vouchers').getByRole('button', { name: 'Put back: Processed 25 vouchers' }).click();
  await expect(narrative).toContainText('-Processed 65 vouchers in DTS, cutting the backlog to zero.');
  await expect(page.getByText('1 left out by you.')).toHaveCount(0);

  // Keep what a rule holds, on the Marine's word, and what says too little: both are in the text and marked as kept.
  await row('Completed annual Cyber Awareness training').getByRole('button', { name: 'Keep anyway: Completed annual Cyber Awareness training' }).click();
  await expect(narrative).toContainText('-Completed annual Cyber Awareness training.');
  await expect(row('Completed annual Cyber Awareness training')).toContainText('Kept by you');
  await row('Helped with the close out').getByRole('button', { name: 'Always keep: Helped with the close out' }).click();
  await expect(narrative).toContainText('-Helped with the close out.');
  await expect(show.getByRole('tab', { name: 'In the text (5)' })).toBeVisible();
  await show.getByRole('tab', { name: 'Not in the text (0)' }).click();
  await expect(page.getByText('Every entry is in the text.')).toBeVisible();
  await show.getByRole('tab', { name: 'All (5)' }).click();

  // The list passes WCAG 2.2 AA (target size included) and fits a phone's width.
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('ul[aria-label="Sources"]').analyze();
  expect(scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length})`)).toEqual([]);
  expect(scan.passes.map((p) => p.id)).toEqual(expect.arrayContaining(['color-contrast', 'target-size']));
  await page.setViewportSize({ width: 390, height: 844 });
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, 'the studio with the sources listed scrolls sideways on a phone').toBeLessThanOrEqual(width + 1);

  // On a short screen the text is out of sight from the list: opening an entry's sentence brings the sentence into view.
  await page.setViewportSize({ width: 390, height: 480 });
  const said = narrative.getByRole('button', { name: /Helped with the close out/ });
  const open = row('Helped with the close out').getByRole('button', { name: /Show the sentence for Helped with the close out$/ });
  await open.scrollIntoViewIfNeeded();
  await expect(said).not.toBeInViewport();
  await open.click();
  await expect(said).toBeFocused();
  await expect(said).toBeInViewport();
});

test('a volunteer entry kept in the Section C draft leaves the worksheet’s Other block, and goes back to it when left out', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('blocks'), { rank_id: 'SSgt' });
  const today = new Date().toISOString().slice(0, 10);
  for (const data of [
    { title: 'Reconciled 30 ULOs in SABRS', quantity: 30, unit_label: 'ULOs', result: 'cleared the aged backlog', category: 'Fiscal & Financial' },
    { title: 'Volunteered at the base food pantry', quantity: 12, unit_label: 'hours', category: 'Volunteer Service' },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, date: today, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  const other = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Other', exact: true }) });
  const row = page.getByRole('list', { name: 'Sources' }).getByRole('listitem').filter({ hasText: 'Volunteered' });
  await expect(narrative).not.toContainText('food pantry');
  await expect(other).toContainText('12 hours at the base food pantry');

  await row.getByRole('button', { name: /^Keep anyway: / }).click();
  await expect(narrative).toContainText('12 hours at the base food pantry');
  await expect(other).toContainText('Nothing in this period.');

  await row.getByRole('button', { name: /^Leave out: / }).click();
  await expect(narrative).not.toContainText('food pantry');
  await expect(other).toContainText('12 hours at the base food pantry');
});

test('both PDFs are asked for the number of bullets the page shows', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('perarea'));
  const res = await page.request.post('/api/records/activities', { headers: H, data: { title: 'Reconciled 30 ULOs in SABRS', quantity: 30, unit_label: 'ULOs', date: new Date().toISOString().slice(0, 10), visibility: 'private' } });
  expect(res.ok(), await res.text()).toBeTruthy();
  await page.goto('/reports/analysis?view=bullets');
  const limitOf = async (button: RegExp, path: string) => {
    const asked = page.waitForRequest((r) => new URL(r.url()).pathname === path);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    await downloading;
    return new URL((await asked).url()).searchParams.get('limit');
  };
  const perArea = page.getByRole('combobox', { name: 'Bullets per area' });
  await expect(perArea).toContainText('8 per area');
  expect(await limitOf(/^Export JEPES input PDF$/, '/api/reports/pdf')).toBe('8');
  await perArea.click();
  await page.getByRole('option', { name: '4 per area' }).click();
  expect(await limitOf(/^Export JEPES input PDF$/, '/api/reports/pdf')).toBe('4');
  expect(await limitOf(/^Export analysis PDF$/, '/api/reports/analysis.pdf')).toBe('4');
});

test('a total left out in the studio is left out of the PDF when its unit was typed with a comma', async ({ page, request }) => {
  await ensureSetup(request);
  await registerAs(page, unique('comma'));
  const today = new Date().toISOString().slice(0, 10);
  for (const data of [
    { title: 'Issued 14 cards, GTCC', quantity: 14, unit_label: 'cards, GTCC', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Issued 9 cards, GTCC', quantity: 9, unit_label: 'cards, GTCC', eval_area: 'MOS / Mission Accomplishment' },
    { title: 'Trained 6 Marines on DTS', quantity: 6, unit_label: 'Marines', result: 'cut late vouchers from 22 to 3', eval_area: 'Leadership' },
  ]) {
    const res = await page.request.post('/api/records/activities', { headers: H, data: { ...data, date: today, visibility: 'private' } });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await page.goto('/reports/analysis');
  const narrative = page.getByTestId('narrative');
  await narrative.getByRole('button', { name: /Issued 23 cards, GTCC/ }).click();
  await page.getByTestId('sentence-card').getByRole('button', { name: 'Leave out' }).click();
  await expect(narrative).not.toContainText('cards');

  // The PDF is asked for what is on screen: the total's key, comma and all, as one key.
  const asked = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/reports/analysis.pdf');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export analysis PDF' }).click();
  await downloading;
  const sent = new URL((await asked).url()).searchParams;
  expect(sent.get('exclude')).toMatch(/^group:[^,]*cards%2C gtcc$/);
  // What the server writes from that request is the text on screen.
  const written = await page.request.get(`/api/reports?${new URLSearchParams({ from: sent.get('from') ?? '', to: sent.get('to') ?? '', exclude: sent.get('exclude')!, format: 'bullets', spell: sent.get('spell') ?? '1' })}`, { headers: H });
  expect(written.ok(), await written.text()).toBeTruthy();
  const text = (await written.json() as { narrative: { text: string } }).narrative.text;
  expect(text).toContain('Trained 6 Marines');
  expect(text).not.toContain('cards');
});
