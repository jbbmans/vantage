import { test, expect, request as playwrightRequest, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, holdAnswer, joinUnit, loginAs, logout, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

const H = { 'x-vantage-client': '1' };
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const inDays = (n: number) => daysAgo(-n);

test.beforeEach(async ({ page, request }) => { await ensureSetup(request); await loginAs(page, OPERATOR.username); });

async function seedRecord(page: any, title: string, extra: Record<string, unknown> = {}) {
  const res = await page.request.post('/api/records/activities', {
    headers: H,
    data: { title, visibility: 'private', date: daysAgo(3), quantity: 8, unit_label: 'studio-items', ...extra },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

test('a report is written against chosen records and saved as a revision', async ({ page }) => {
  await seedRecord(page, 'Reconciled the aged obligations');

  await page.goto('/reports');
  await page.getByRole('button', { name: 'New report' }).first().click();
  const start = page.getByRole('dialog', { name: 'New report' });
  await start.getByLabel('Title').fill('Studio walkthrough');
  // A record from three days ago is in the last 90 days whatever the date; this quarter can have begun since.
  await start.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Last 90 days' }).click();
  await start.getByRole('button', { name: 'Start' }).click();

  await expect(page.getByText('Not saved yet. Pick the records this report is built from, then save a revision.')).toBeVisible();
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await picker.getByText('Reconciled the aged obligations').click();
  await picker.getByRole('button', { name: /Use 1 selected/ }).click();

  await page.getByLabel('Mission accomplishment text').fill('Reconciled every aged obligation before the fiscal year closed.');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved as a new revision.')).toBeVisible();
  await expect(page.getByText('Saved through revision 1.')).toBeVisible();
});

test('a cited record and its own page show its amount to the cent, with the value type by name', async ({ page }) => {
  const title = unique('Exact amount ');
  const record = await seedRecord(page, title, { dollar_amount: 12549.37, dollar_type: 'reconciled' });
  const draft = await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title: `${title} report`, period_start: daysAgo(30), period_end: today() },
  })).json();
  await page.goto(`/reports?open=${draft.id}`);
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await expect(picker.locator('label').filter({ hasText: title })).toContainText('$12,549.37 Reconciled');
  await picker.getByText(title).click();
  await picker.getByRole('button', { name: /Use 1 selected/ }).click();
  await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText('$12,549.37 Reconciled');
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll at 320px').toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('dialog', { name: title })).toContainText('$12,549.37 · Reconciled');

  await page.goto(`/records/${record.id}`);
  await expect(page.getByText('$12,549.37 · Reconciled')).toBeVisible();
});

test('a save is refused when a cited record changed, and goes through once the author has read it', async ({ page }) => {
  const record = await seedRecord(page, 'A record that will move');
  const draft = await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title: 'Drift check', period_start: daysAgo(30), period_end: today() },
  })).json();

  await page.goto('/reports');
  await page.getByText('Drift check').click();
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await picker.getByText('A record that will move').click();
  await picker.getByRole('button', { name: /Use 1 selected/ }).click();
  await page.getByLabel('Mission accomplishment text').fill('A claim about the record that is about to move.');

  // The record is edited elsewhere while the author is still typing.
  const edited = await page.request.put(`/api/records/activities/${record.id}`, { headers: H, data: { quantity: 400, version: record.version } });
  expect(edited.ok(), await edited.text()).toBeTruthy();

  await page.getByRole('button', { name: 'A record that will move', exact: true }).click();
  const peek = page.getByRole('dialog', { name: 'A record that will move' });
  await expect(peek.getByText('This changed after you cited it.', { exact: false })).toBeVisible();
  await expect(peek.getByText('400 studio-items')).toBeVisible();
  await peek.getByRole('button', { name: 'Back to writing' }).click();
  await expect(peek).toHaveCount(0);
  await expect(page.getByLabel('Mission accomplishment text')).toHaveValue('A claim about the record that is about to move.');

  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('alert').getByText('This was not saved')).toBeVisible();
  await expect(page.getByText(/facts changed after this wording was written/i)).toBeVisible();

  // It changes once more after the refusal: reading the facts reads them as they are now, not as the refusal saw them.
  const again = await page.request.put(`/api/records/activities/${record.id}`, { headers: H, data: { quantity: 401, version: record.version + 1 } });
  expect(again.ok(), await again.text()).toBeTruthy();

  await page.getByRole('button', { name: 'I have read the updated facts' }).click();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved as a new revision.')).toBeVisible();
  void draft;
});

test('a cited record deleted while the author writes stops being cited once they have read it, so the save goes through', async ({ page }) => {
  await seedRecord(page, 'A record that stays cited');
  const gone = await seedRecord(page, 'A record that will be deleted');
  await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title: 'Deleted source check', period_start: daysAgo(30), period_end: today() },
  })).json();

  await page.goto('/reports');
  await page.getByText('Deleted source check').click();
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await picker.getByText('A record that stays cited').click();
  await picker.getByText('A record that will be deleted').click();
  await picker.getByRole('button', { name: /Use 2 selected/ }).click();
  await page.getByLabel('Mission accomplishment text').fill('A claim that rests on two records.');

  // The record is deleted elsewhere while the author is still typing.
  const deleted = await page.request.delete(`/api/records/activities/${gone.id}`, { headers: H });
  expect(deleted.ok(), await deleted.text()).toBeTruthy();

  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('alert').getByText('This was not saved')).toBeVisible();
  await expect(page.getByRole('alert').getByText('A record that will be deleted: It was deleted after you cited it.')).toBeVisible();

  await page.getByRole('button', { name: 'I have read the updated facts' }).click();
  await expect(page.getByText('One record you cited was deleted or moved, so it is no longer cited.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved as a new revision.')).toBeVisible();
});

/** A course beside the entries: a package cites both, and only the kind it is sent under finds it again. */
async function seedCourse(page: any, title: string) {
  const res = await page.request.post('/api/records/trainings', { headers: H, data: { title, visibility: 'private', date: daysAgo(3), hours: 8 } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}

test('a course and an entry moved outside the period stay cited, are marked as changed, and can be kept or removed', async ({ page }) => {
  const entry = await seedRecord(page, 'An entry moved before the period');
  const course = await seedCourse(page, 'A course moved before the period');
  const draft = await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title: 'Moved out check', period_start: daysAgo(30), period_end: today() },
  })).json();
  const saved = await page.request.post(`/api/studio/reports/${draft.id}/revisions`, {
    headers: H,
    data: {
      sections: [{ heading: 'Mission accomplishment', body: 'A claim that rests on both.', source_ids: [] }],
      sources: [{ table: 'activities', id: entry.id, version: entry.version }, { table: 'trainings', id: course.id, version: course.version }],
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  // Both dates are put right: the work was done before this package's period began.
  for (const [table, record] of [['activities', entry], ['trainings', course]] as const) {
    const moved = await page.request.put(`/api/records/${table}/${record.id}`, { headers: H, data: { date: daysAgo(60), version: record.version } });
    expect(moved.ok(), await moved.text()).toBeTruthy();
  }

  await page.goto('/reports');
  await page.getByText('Moved out check').click();
  await expect(page.getByText('2 cited records')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove An entry moved before the period' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove A course moved before the period' })).toBeVisible();
  await expect(page.getByText('This changed after you cited it.')).toHaveCount(2);

  // The picker still offers only what falls in the period.
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await expect(picker.getByRole('button', { name: /Use 2 selected/ })).toBeVisible();
  await expect(picker.getByText('A course moved before the period')).toHaveCount(0);
  await picker.getByRole('button', { name: /Use 2 selected/ }).click();

  await page.getByRole('button', { name: 'Save revision' }).click();
  const refusal = page.getByRole('alert').filter({ hasText: 'This was not saved' });
  await expect(refusal.getByText('Its facts changed after this wording was written.')).toHaveCount(2);
  await expect(refusal.getByText('A course moved before the period')).toBeVisible();
  await expect(refusal.getByText('It was deleted', { exact: false })).toHaveCount(0);

  await page.getByRole('button', { name: 'I have read the updated facts' }).click();
  await expect(page.getByText('This changed after you cited it.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved through revision 2.')).toBeVisible();
  const kept = await (await page.request.get(`/api/studio/reports/${draft.id}`, { headers: H })).json();
  expect(kept.latest.source_snapshots.map((s: { table: string; date: string }) => `${s.table} ${s.date}`).sort()).toEqual([`activities ${daysAgo(60)}`, `trainings ${daysAgo(60)}`]);

  await page.getByRole('button', { name: 'Remove An entry moved before the period' }).click();
  await expect(page.getByText('1 cited record', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved through revision 3.')).toBeVisible();
});

test('a course chosen and then moved outside the period before the first save is still saved as a course', async ({ page }) => {
  const course = await seedCourse(page, 'A course moved while writing');
  const draft = await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title: 'Moved while writing check', period_start: daysAgo(30), period_end: today() },
  })).json();

  await page.goto('/reports');
  await page.getByText('Moved while writing check').click();
  await page.getByRole('button', { name: 'Choose', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Choose the records this report cites' });
  await picker.getByText('A course moved while writing').click();
  await picker.getByRole('button', { name: /Use 1 selected/ }).click();
  await page.getByLabel('Mission accomplishment text').fill('A claim about the course.');

  const moved = await page.request.put(`/api/records/trainings/${course.id}`, { headers: H, data: { date: daysAgo(60), version: course.version } });
  expect(moved.ok(), await moved.text()).toBeTruthy();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('alert').getByText('Its facts changed after this wording was written.', { exact: false })).toBeVisible();

  // Reading the facts reads the list again, and the list no longer reaches the course.
  await page.getByRole('button', { name: 'I have read the updated facts' }).click();
  await expect(page.getByText('1 cited record', { exact: true })).toBeVisible();
  await expect(page.getByText('This changed after you cited it.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved through revision 1.')).toBeVisible();
  const kept = await (await page.request.get(`/api/studio/reports/${draft.id}`, { headers: H })).json();
  expect(kept.latest.source_snapshots.map((s: { table: string }) => s.table)).toEqual(['trainings']);
});

/** A report saved once, and a way to save the next revision of it from another device. */
async function savedReport(page: any, title: string) {
  const record = await seedRecord(page, `${title} record`);
  const draft = await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title, period_start: daysAgo(30), period_end: today() },
  })).json();
  const saveElsewhere = async (body: string, base_revision: number) => {
    const res = await page.request.post(`/api/studio/reports/${draft.id}/revisions`, {
      headers: H,
      data: { base_revision, sections: [{ heading: 'Mission accomplishment', body, source_ids: [] }], sources: [{ table: 'activities', id: record.id, version: record.version }] },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
  const latest = async () => (await (await page.request.get(`/api/studio/reports/${draft.id}`, { headers: H })).json()).latest;
  await saveElsewhere('Written first.', 0);
  return { id: draft.id as string, saveElsewhere, latest };
}

/** Coming back to the tab after it has been away long enough for the page to read its report again. */
async function returnToTab(page: any) {
  await page.clock.fastForward(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
}

test('text edited here is not saved over a revision saved elsewhere since, and stays on screen', async ({ page }) => {
  const report = await savedReport(page, 'Two places check');
  await page.clock.install();
  await page.goto(`/reports?open=${report.id}`);
  const text = page.getByLabel('Mission accomplishment text');
  await expect(text).toHaveValue('Written first.');

  // Each save here is the revision the next one is written from.
  for (const [body, revision] of [['Written here.', 2], ['Written here again.', 3]] as const) {
    await text.fill(body);
    await page.getByRole('button', { name: 'Save revision' }).click();
    await expect(page.getByText(`Saved through revision ${revision}.`)).toBeVisible();
  }

  await text.fill('Typed here and not saved yet.');
  await report.saveElsewhere('Written on the other device.', 3);
  await returnToTab(page);
  await expect(page.getByText('Saved through revision 4.')).toBeVisible();
  await expect(text).toHaveValue('Typed here and not saved yet.');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('This report is now at revision 4. Copy what you have written, then reload the report before saving again.')).toBeVisible();
  await expect(text).toHaveValue('Typed here and not saved yet.');
  const kept = await report.latest();
  expect([kept.revision, kept.sections[0].body]).toEqual([4, 'Written on the other device.']);
});

test('a report nobody has edited here shows the newest revision when it is read again, and saves from it', async ({ page }) => {
  const report = await savedReport(page, 'Reopened check');
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, instance: { ...me.instance, aiEnabled: true } } });
  });
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { available: true, models: ['synthetic-model'], default_model: 'synthetic-model' } }));
  await page.route('**/api/ai/assist', (route) => route.fulfill({ json: { output: { draft: 'Drafted from what was cited.' }, model: 'synthetic-model', usage: { total_tokens: 12 } } }));
  await page.clock.install();
  await page.goto('/reports');
  await page.getByText('Reopened check').click();
  const text = page.getByLabel('Mission accomplishment text');
  await expect(text).toHaveValue('Written first.');

  // Left, and opened again a moment after it was saved on another device.
  await page.getByRole('button', { name: 'All reports' }).click();
  await report.saveElsewhere('Written on the other device.', 1);
  await page.getByText('Reopened check').click();
  await expect(text).toHaveValue('Written on the other device.');

  // Left open, and returned to.
  await report.saveElsewhere('Written there once more.', 2);
  await returnToTab(page);
  await expect(text).toHaveValue('Written there once more.');
  await expect(page.getByText('1 cited record', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved through revision 4.')).toBeVisible();
  const kept = await report.latest();
  expect([kept.revision, kept.sections[0].body]).toEqual([4, 'Written there once more.']);

  // A draft of a section stays under it through a save here, and goes with the text it was made beside.
  const suggestion = page.getByRole('main').getByText('Drafted from what was cited.');
  await page.getByRole('button', { name: 'Draft from the cited records' }).first().click();
  await expect(suggestion).toBeVisible();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved through revision 5.')).toBeVisible();
  await expect(suggestion).toBeVisible();
  await report.saveElsewhere('Written there last.', 5);
  await returnToTab(page);
  await expect(text).toHaveValue('Written there last.');
  await expect(suggestion).toHaveCount(0);
});

test('what is drafted for a section stays with that section when one above it is removed', async ({ page }) => {
  const report = await savedReport(page, 'Sections check');
  await page.route('**/api/me', async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, instance: { ...me.instance, aiEnabled: true } } });
  });
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { available: true, models: ['synthetic-model'], default_model: 'synthetic-model' } }));
  let drafts = 0;
  const drafted = (n: number) => `Synthetic wording ${n}.`;
  await page.route('**/api/ai/assist', (route) => { drafts += 1; return route.fulfill({ json: { output: { draft: drafted(drafts) }, model: 'synthetic-model', usage: { total_tokens: 12 } } }); });
  await page.goto(`/reports?open=${report.id}`);
  await expect(page.getByLabel('Mission accomplishment text')).toHaveValue('Written first.');
  for (const [n, name] of [[2, 'Leadership'], [3, 'Individual character']] as const) {
    await page.getByRole('button', { name: 'Add a section' }).click();
    await page.getByLabel(`Section ${n} heading`).fill(name);
  }
  const section = (name: string) => page.locator('section').filter({ has: page.getByLabel(`${name} text`) });
  const ask = (name: string) => section(name).getByRole('button', { name: 'Draft from the cited records' }).click();

  await ask('Leadership');
  await expect(section('Leadership').getByText(drafted(1))).toBeVisible();
  // Another is on its way when the section above both is removed.
  const answer = await holdAnswer(page, /\/api\/ai\/assist$/, { answered: (route) => route.fulfill({ json: { output: { draft: drafted(2) }, model: 'synthetic-model', usage: { total_tokens: 12 } } }) });
  await ask('Individual character');
  await page.getByRole('button', { name: 'Remove Mission accomplishment' }).click();
  await expect(page.getByLabel('Section 1 heading'), 'the section that takes its place has the focus').toBeFocused();
  answer();
  await expect(section('Individual character').getByText(drafted(2))).toBeVisible();
  await expect(section('Leadership').getByText(drafted(1))).toBeVisible();
  await section('Leadership').getByRole('button', { name: 'Use this text' }).click();
  await expect(page.getByLabel('Leadership text')).toHaveValue(drafted(1));
  await expect(page.getByLabel('Individual character text')).toHaveValue('');
  await page.getByRole('button', { name: 'Remove Individual character' }).click();
  await expect(page.getByLabel('Section 1 heading'), 'with none after it, the section before it has the focus').toBeFocused();
});

test('moving through the browser history from one open report to another shows the other one, not the first one\'s text', async ({ page }) => {
  const first = await savedReport(page, 'History first');
  const second = await savedReport(page, 'History second');
  await second.saveElsewhere('Written in the second report.', 1);
  await first.saveElsewhere('Written in the first report.', 1);
  await page.goto(`/reports?open=${first.id}`);
  const text = page.getByLabel('Mission accomplishment text');
  await expect(text).toHaveValue('Written in the first report.');
  // What a jump of several pages back does: the address names the other report and no page in between is shown.
  await page.evaluate((id) => { window.history.pushState(null, '', `/reports?open=${id}`); window.dispatchEvent(new PopStateEvent('popstate')); }, second.id);
  await expect(page.getByLabel('Report title')).toHaveValue('History second');
  await expect(text).toHaveValue('Written in the second report.');
});

test('a section past its limit says so and keeps the whole paste, and the short boxes stop at theirs', async ({ page }) => {
  const report = await savedReport(page, 'Long text check');
  await page.goto(`/reports?open=${report.id}`);
  const text = page.getByLabel('Mission accomplishment text');
  await expect(text).toHaveValue('Written first.');
  await expect(page.getByLabel('Report title')).toHaveAttribute('maxlength', '200');
  await expect(page.getByLabel('Section 1 heading')).toHaveAttribute('maxlength', '200');
  await expect(page.getByLabel('What changed in this revision')).toHaveAttribute('maxlength', '500');

  const long = 'w'.repeat(20_001);
  const problem = 'Mission accomplishment takes 20,000 characters at most. Shorten it, then save.';
  await text.fill(long);
  await expect(page.getByText('20,001 of 20,000 characters')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: problem })).toHaveCount(1);
  await expect(text, 'read out with the box too').toHaveAccessibleDescription(`20,001 of 20,000 characters ${problem}`);
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText(problem)).toHaveCount(2);
  await expect(text).toHaveValue(long);

  await text.fill(long.slice(1));
  await expect(page.getByText('20,000 of 20,000 characters')).toBeVisible();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByText('Saved through revision 2.')).toBeVisible();
  expect((await report.latest()).sections[0].body.length).toBe(20_000);
});

test('an exported revision carries the facts as they were, not as they are now', async ({ page }) => {
  const record = await seedRecord(page, 'Original wording of the source', { quantity: 11 });
  const draft = await (await page.request.post('/api/studio/reports', {
    headers: H, data: { title: 'Export check', period_start: daysAgo(30), period_end: today() },
  })).json();
  const saved = await page.request.post(`/api/studio/reports/${draft.id}/revisions`, {
    headers: H,
    data: { sections: [{ heading: 'Mission', body: 'Eleven items handled.', source_ids: [] }], sources: [{ table: 'activities', id: record.id, version: record.version }] },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();

  await page.request.put(`/api/records/activities/${record.id}`, { headers: H, data: { title: 'Rewritten later', quantity: 900, version: record.version } });

  const exported = await page.request.get(`/api/studio/reports/${draft.id}/revisions/1/export.txt`, { headers: H });
  const text = await exported.text();
  expect(text).toContain('Eleven items handled.');
  expect(text).toContain('Original wording of the source');
  expect(text).not.toContain('Rewritten later');
  expect(text).not.toContain('900');
});

test('a typed goal tracks itself and opens into what counted', async ({ page }) => {
  // A new Marine's goals and entries are only this test's, so the goal is on the first page and counts only these two.
  await logout(page);
  await registerAs(page, unique('tgoal'));
  await seedRecord(page, 'First goal contribution', { quantity: 6, unit_label: 'goal-checks' });
  await seedRecord(page, 'Second goal contribution', { quantity: 4, unit_label: 'goal-checks' });

  const created = await page.request.post('/api/records/goals', {
    headers: H,
    data: {
      title: 'Twenty goal-checks this quarter', status: 'active', visibility: 'private',
      period_start: daysAgo(60), period_end: today(),
      metric_id: 'quantity:goal-check', direction: 'increase', baseline_value: 0, target_value: 20, unit_label: 'goal-checks',
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  await page.goto('/goals');
  const card = page.getByRole('article').filter({ hasText: 'Twenty goal-checks this quarter' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('10 of 20 goal-checks');
  await expect(card).toContainText('50%');
  // Half the target on the period's last day is behind an even pace.
  await expect(card).toContainText('Behind pace');

  await card.getByRole('button', { name: 'What counted?' }).click();
  const dialog = page.getByRole('dialog', { name: /What counted toward/ });
  await expect(dialog.getByText('First goal contribution')).toBeVisible();
  await expect(dialog.getByText('Second goal contribution')).toBeVisible();
  await expect(dialog.getByText(/2 outcomes, 10 in total/)).toBeVisible();
});

test('a course that counted toward a goal opens as that course, and another Marine’s is listed without a link', async ({ page, browser }) => {
  // The operator reads the unit's records, so a goal that measures the unit lists a member's course to them as well.
  const context = await browser.newContext();
  const member = await context.newPage();
  try {
    await registerAs(member, unique('coursed'));
    await joinUnit(page.request, member.request);
    const tag = unique('Fiscal law ');
    const course = async (by: Page, title: string) => {
      const res = await by.request.post('/api/records/trainings', { headers: H, data: { title, type: 'course', status: 'completed', date: today(), hours: 3, visibility: 'unit', unit_id: 'G8' } });
      expect(res.ok(), await res.text()).toBeTruthy();
      return (await res.json()).id as string;
    };
    const own = await course(page, `${tag} basics`);
    await course(member, `${tag} advanced`);
    const goal = unique('Hours in the classroom ');
    const made = await page.request.post('/api/records/goals', { headers: H, data: {
      title: goal, status: 'active', visibility: 'unit', unit_id: 'G8', period_start: today(), period_end: today(),
      metric_id: 'duration:hours', direction: 'increase', baseline_value: 0, target_value: 500, unit_label: 'hours', measure_scope: 'unit',
    } });
    expect(made.ok(), await made.text()).toBeTruthy();
    await page.goto('/goals');
    await page.getByRole('article').filter({ hasText: goal }).getByRole('button', { name: 'What counted?' }).click();
    const dialog = page.getByRole('dialog', { name: /What counted toward/ });
    await expect(dialog.getByText(`${tag} advanced`)).toBeVisible();
    await expect(dialog.getByRole('link', { name: new RegExp(`${tag} advanced`) }), 'another Marine’s course opens nowhere').toHaveCount(0);
    await dialog.getByRole('link', { name: new RegExp(`${tag} basics`) }).click();
    await expect(page).toHaveURL(new RegExp(`/career/training\\?open=${own}$`));
    await expect(page.getByRole('dialog', { name: `${tag} basics` })).toBeVisible();
  } finally { await context.close(); }
});

test('a goal to reduce a number starts where it stands, neither met nor behind, until work is logged', async ({ page }) => {
  await logout(page);
  await registerAs(page, unique('rgoal'));
  const created = await page.request.post('/api/records/goals', {
    headers: H,
    data: {
      title: 'Aged backlog under fifty', status: 'active', visibility: 'private',
      period_start: daysAgo(30), period_end: inDays(30),
      metric_id: 'quantity:backlog-item', direction: 'decrease', baseline_value: 100, target_value: 50, aggregation: 'latest', unit_label: 'backlog-items',
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  await page.goto('/goals');
  const card = page.getByRole('article').filter({ hasText: 'Aged backlog under fifty' });
  await expect(card).toContainText('100 of 50 backlog-items');
  await expect(card).toContainText('Nothing has counted yet, so it stands where it starts.');
  await expect(card.getByText('0%', { exact: true })).toBeVisible();
  await expect(card.getByText('Met', { exact: true })).toHaveCount(0);
  await expect(card).not.toContainText('Behind pace');
  // Today's list of goals says the same.
  await page.goto('/');
  const line = page.getByRole('listitem').filter({ hasText: 'Aged backlog under fifty' });
  await expect(line).toContainText('100 / 50');
  await expect(line).not.toContainText('Behind pace');

  await seedRecord(page, 'Backlog counted', { quantity: 90, unit_label: 'backlog-items' });
  await page.goto('/goals');
  await expect(card).toContainText('90 of 50 backlog-items');
  await expect(card).toContainText('20%');
  await expect(card).toContainText('Behind pace');
});

test('a goal recorded before typed goals says plainly that it counts entries', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await registerAs(page, unique('ogoal'));
  const created = await page.request.post('/api/records/goals', {
    headers: H,
    data: { title: 'An older goal', status: 'active', visibility: 'private', metric: 'activity_count', current_value: 12, target_value: 50, period_start: daysAgo(60), period_end: today() },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  await page.goto('/goals');
  const card = page.getByRole('article').filter({ hasText: 'An older goal' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('counts entries, not outcomes');
  await expect(card.getByRole('button', { name: 'What counted?' })).toHaveCount(0);
});

test('the goals list shows 50 at a time, those ending soonest first, with the active or all filter on the server', async ({ page }) => {
  test.setTimeout(120_000);
  await logout(page);
  await registerAs(page, unique('gpage'));
  // 55 active goals, each ending a day after the one before, and one achieved goal that only the list of all of them shows.
  const goals = [
    ...Array.from({ length: 55 }, (_, i) => ({ title: `Paged goal ${String(i + 1).padStart(2, '0')}`, status: 'active', period_end: inDays(i + 1) })),
    { title: 'Paged goal finished', status: 'achieved', period_end: daysAgo(1) },
  ];
  for (let start = 0; start < goals.length; start += 20) {
    await Promise.all(goals.slice(start, start + 20).map(async (g) => {
      const res = await page.request.post('/api/records/goals', { headers: H, data: { ...g, visibility: 'private', current_value: 1, target_value: 10, period_start: daysAgo(30) } });
      expect(res.ok(), await res.text()).toBeTruthy();
    }));
  }

  await page.goto('/goals');
  const status = page.getByRole('status').filter({ hasText: /^Showing / });
  await expect(status).toHaveText('Showing 50 of 55, those ending soonest first.');
  await expect(page.getByRole('article')).toHaveCount(50);
  await expect(page.getByRole('heading', { name: 'Paged goal 01' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paged goal 51' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(status).toHaveText('Showing 55 of 55, those ending soonest first.');
  await expect(page.getByRole('article')).toHaveCount(55);
  await expect(page.getByRole('heading', { name: 'Paged goal 51' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Paged goal finished' })).toHaveCount(0);

  // All of them: the server counts the achieved one too, and it comes first, having ended.
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  await expect(status).toHaveText('Showing 50 of 56, those ending soonest first.');
  await expect(page.getByRole('article').first()).toContainText('Paged goal finished');
});

test('a report written about somebody is theirs to read, not to rewrite', async ({ page }) => {
  const subjectName = unique('subj');
  await registerAs(page, subjectName, { rank_id: 'Cpl' });
  const subject = await (await page.request.get('/api/me')).json();
  const leader = await playwrightRequest.newContext({ baseURL: page.url().replace(/^(https?:\/\/[^/]+).*$/, '$1') });
  const signedIn = await leader.post('/api/auth/login', { headers: H, data: { username: OPERATOR.username, password: PASSWORD } });
  expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
  await joinUnit(leader, page.request);
  await leader.dispose();
  await logout(page);
  await loginAs(page, OPERATOR.username);

  const created = await page.request.post('/api/studio/reports', {
    headers: H,
    data: { title: 'Counseling package', subject_id: subject.user.id, unit_id: 'G8', visibility: 'unit', period_start: '2026-01-01', period_end: '2026-03-31' },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  await logout(page);
  await loginAs(page, subjectName);
  await page.goto('/reports');
  await page.getByText('Counseling package').first().click();
  await expect(page.getByRole('heading', { name: 'Counseling package' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save revision' })).toBeDisabled();
});

test('RPT-14: the package list shows 100 at a time, and the rest on Show more', async ({ page }) => {
  test.setTimeout(120_000);
  await logout(page);
  await registerAs(page, unique('pager'));
  for (let start = 0; start < 101; start += 20) {
    await Promise.all(Array.from({ length: Math.min(20, 101 - start) }, async (_, k) => {
      const res = await page.request.post('/api/studio/reports', { headers: H, data: { title: `Package ${start + k + 1}`, period_start: daysAgo(30), period_end: today() } });
      expect(res.ok(), await res.text()).toBeTruthy();
    }));
  }
  await page.goto('/reports');
  const list = page.getByRole('list', { name: 'Reports', exact: true });
  await expect(list.getByRole('listitem')).toHaveCount(100);
  await expect(page.getByRole('status').filter({ hasText: 'Showing the 100 most recently changed.' })).toBeVisible();
  const more = page.getByRole('button', { name: 'Show more' });
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(list.getByRole('listitem')).toHaveCount(101);
  await expect(more).toHaveCount(0);
  // The button is gone, so the keyboard is left on the count, which says the list is whole.
  await expect(page.getByRole('status').filter({ hasText: '101 reports.' })).toBeFocused();
  const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
  expect(serious, 'the package list').toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll, 'the package list scrolls sideways at 390px').toBeLessThanOrEqual(width + 1);
});
