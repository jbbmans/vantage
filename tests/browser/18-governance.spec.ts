import { test, expect } from '@playwright/test';
import { ensureSetup, joinUnit, loginAs, registerAs, unique, OPERATOR, PASSWORD, confirmSudoIfAsked } from './fixtures';

const H = { 'x-vantage-client': '1' };

test('the personnel console plans a roster before it applies one', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/operator?tab=personnel');

  await expect(page.getByRole('heading', { name: 'Load a roster extract' })).toBeVisible();
  await page.getByLabel('Extract').fill('DoD ID,Last,First,Grade\n1234567890,Bolger,Evan,Sgt\n9876543210,Rivera,Ana,LCpl');
  await page.getByRole('button', { name: 'See what would change' }).click();

  await expect(page.getByRole('heading', { name: 'What this extract would do' })).toBeVisible();
  await expect(page.getByText('2 new')).toBeVisible();
  await expect(page.getByText('On the roster', { exact: true })).toBeVisible();
});

test('a changed extract is previewed again before it can be applied', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/operator?tab=personnel');
  const box = page.getByLabel('Extract');
  const see = page.getByRole('button', { name: 'See what would change' });
  const apply = page.getByRole('button', { name: 'Apply this roster' });
  const preview = page.getByRole('heading', { name: 'What this extract would do' });
  const one = 'DoD ID,Last,First,Grade\n4100000001,Avery,Noor,Sgt';
  const two = `${one}\n4100000002,Banks,Theo,LCpl`;

  await box.fill(two);
  await see.click();
  await expect(preview).toBeVisible();
  await expect(apply).toBeEnabled();

  // What the preview says is about the extract it read, so another extract, or another source, is read first.
  await box.fill(one);
  await expect(preview).toBeHidden();
  await expect(apply).toBeDisabled();
  await see.click();
  await expect(page.getByText('1 new')).toBeVisible();
  await expect(apply).toBeEnabled();
  await page.getByLabel('Source').fill('Another system');
  await expect(preview).toBeHidden();
  await expect(apply).toBeDisabled();

  // A preview that answers after the extract was changed is about the one before.
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route('**/personnel/sync*', async (route) => { await held; await route.continue(); });
  await see.click();
  await box.fill(two);
  const answered = page.waitForResponse('**/personnel/sync*');
  answer();
  await answered;
  await expect(see).toBeEnabled();
  await expect(preview).toBeHidden();
  await expect(apply).toBeDisabled();
});

test('the preview names who would be separated, and what an extract did stays on screen until the next one', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The roster is everyone's in this run, so the answers are written here and no roster is applied to it.
  const plan = {
    source: 'MCTFS', rowsSeen: 9, massSeparation: null, unchanged: 7, counts: { creates: 0, updates: 0, separations: 3, conflicts: 1, rejected: 1 }, creates: [], updates: [],
    separations: [{ edipi: '4100000004', name: 'Cole, Mina', hasAccount: true, listed: false }, { edipi: '4100000005', name: 'Dunn, Iris', hasAccount: false, listed: true }],
    conflicts: [{ edipi: '4100000003', name: 'Reyes, Pat', reason: 'line 4 of the extract could not be read, so nothing about them was changed' }],
    rejected: [{ line: 4, reason: 'missing a name' }],
  };
  await page.route('**/personnel/sync*', (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const partial = asked.get('source') === 'Partial';
    return route.fulfill({ json: { applied: asked.get('apply') === '1', runId: 'run', plan: partial ? { ...plan, separations: [], counts: { ...plan.counts, separations: 0 }, massSeparation: { count: 3, activeBefore: 6, share: 0.5 } } : plan } });
  });
  await page.goto('/operator?tab=personnel');
  const box = page.getByLabel('Extract');
  await box.fill('DoD ID,Last,First\n4100000001,Avery,Noor');
  await page.getByRole('button', { name: 'See what would change' }).click();

  await expect(page.getByText('Would be separated', { exact: true })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Cole, Mina' })).toHaveText('4100000004 Cole, Mina: not on the extract');
  await expect(page.getByRole('listitem').filter({ hasText: 'Dunn, Iris' })).toHaveText('4100000005 Dunn, Iris: marked separated in the extract; has no account');
  await expect(page.getByText('The first 2 of 3 are listed.')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Reyes, Pat' })).toContainText('4100000003 Reyes, Pat: line 4 of the extract could not be read');

  await page.getByRole('button', { name: 'Apply this roster' }).click();
  await page.getByRole('button', { name: 'Apply the roster' }).click();
  await expect(page.getByRole('heading', { name: 'What this extract did' })).toBeVisible();
  await expect(page.getByText('Separated', { exact: true })).toBeVisible();
  await expect(page.getByText('Cole, Mina')).toBeVisible();
  await expect(box).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Apply this roster' })).toBeDisabled();

  // The next extract starts clean, and the way past the guard for a mass separation goes with the extract it was about.
  await page.getByLabel('Source').fill('Partial');
  await box.fill('DoD ID,Last,First\n4100000001,Avery,Noor');
  await expect(page.getByRole('heading', { name: 'What this extract did' })).toBeHidden();
  await page.getByRole('button', { name: 'See what would change' }).click();
  const past = page.getByRole('button', { name: 'The extract really is the whole Unit Instance: separate them' });
  await expect(past).toBeVisible();
  await box.fill('DoD ID,Last,First\n4100000002,Banks,Theo');
  await expect(past).toBeHidden();
});

test('retention shows every record type as unset and disposition previews before it runs', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/operator?tab=retention');

  await expect(page.getByRole('heading', { name: 'Retention schedules' })).toBeVisible();
  await expect(page.getByText('not set').first()).toBeVisible();

  await page.getByRole('button', { name: 'See what is eligible' }).click();
  await expect(page.getByRole('heading', { name: 'What disposition would do now' })).toBeVisible();
  await expect(page.getByText('No schedule is enabled')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Run disposition' })).toBeDisabled();
});

test('a Records Officer places a hold over one person found by name, and the open hold says who it covers', async ({ page, browser, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // Nobody grants a Unit Instance role to an account that came in on their own code (ADR-0013), so a section chief seats them.
  const chiefName = unique('chief');
  const chief = await browser.newPage();
  await registerAs(chief, chiefName, { first_name: 'Section', last_name: 'Chief' });
  const chiefId = (await (await chief.request.get('/api/me')).json()).user.id as string;
  await joinUnit(page.request, chief.request);
  const made = await page.request.post(`/api/org/team/${chiefId}/roles`, { headers: H, data: { role_id: 'G8:sncoic', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  await loginAs(chief, chiefName);
  const username = unique('records');
  const reg = await request.post('/api/auth/register', { headers: H, data: { username, password: PASSWORD, first_name: 'Pat', last_name: 'Quill', rank_id: 'Sgt' } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const officerId = (await (await request.get('/api/me')).json()).user.id as string;
  await joinUnit(chief.request, request);
  const granted = await page.request.post('/api/orgs/G8/roles', { headers: H, data: { user_id: officerId, role: 'records' } });
  expect(granted.ok(), await granted.text()).toBeTruthy();
  await chief.close();
  // The section chief leaves. What they shared stays with the Unit Instance, so a hold may still name them.
  const left = await page.request.delete(`/api/org/units/G8/members/${chiefId}`, { headers: H });
  expect(left.ok(), await left.text()).toBeTruthy();

  const officer = await browser.newPage();
  await loginAs(officer, username);
  await officer.goto('/console/G8/retention');
  await confirmSudoIfAsked(officer);
  await officer.getByRole('button', { name: 'Place a hold' }).click();
  const form = officer.getByRole('dialog', { name: 'Place a legal hold' });
  const covers = async (what: string) => { await form.getByRole('combobox', { name: 'Covers' }).click(); await officer.getByRole('option', { name: what }).click(); };
  await covers('One person');
  await form.getByRole('combobox', { name: 'Person' }).fill('section chief');
  await expect(form.getByRole('option', { name: /Section Chief \(has left\)$/ }).first()).toBeVisible();
  await form.getByRole('combobox', { name: 'Person' }).fill('pat quill');
  await form.getByRole('option', { name: 'Sgt Pat Quill' }).click();
  // Somebody chosen, then something else covered: the choice is let go, never sent with a hold it is not about.
  await covers('Everything the Unit Instance holds');
  await covers('One person');
  await form.getByRole('combobox', { name: 'Person' }).fill('quill');
  await form.getByRole('option', { name: 'Sgt Pat Quill' }).click();
  await expect(form.getByRole('button', { name: 'Change from Sgt Pat Quill to someone else' })).toBeVisible();
  const reason = `IG inquiry ${unique('')}`;
  await form.getByLabel('Reason').fill(reason);
  await form.getByRole('button', { name: 'Place the hold' }).click();
  await expect(officer.getByText('Hold placed.')).toBeVisible();
  const line = officer.getByRole('listitem').filter({ hasText: reason });
  await expect(line).toContainText('One person: Sgt Pat Quill');

  const { holds } = await (await officer.request.get('/api/orgs/G8/retention')).json() as { holds: Array<{ id: string; reason: string }> };
  await officer.request.delete(`/api/orgs/G8/holds/${holds.find((h) => h.reason === reason)!.id}`, { headers: H });
  await officer.close();
});

test('a refused hold or schedule keeps its form open with what was typed, and says why', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/retention');
  await confirmSudoIfAsked(page);

  await page.getByRole('row').filter({ hasText: 'Awards' }).getByRole('button', { name: 'Set' }).click();
  const schedule = page.getByRole('dialog', { name: 'Retention for Awards' });
  await schedule.getByLabel('Keep for').fill('0');
  await schedule.getByLabel('Authority').fill('Example records schedule, item 12');
  await schedule.getByRole('button', { name: 'Save schedule' }).click();
  await expect(schedule.getByRole('alert')).toBeVisible();
  await expect(schedule.getByLabel('Keep for')).toBeFocused();
  await expect(schedule.getByLabel('Authority')).toHaveValue('Example records schedule, item 12');
  await schedule.getByRole('button', { name: 'Cancel' }).click();
  await expect(schedule).toBeHidden();

  await page.getByRole('button', { name: 'Place a hold' }).click();
  const form = page.getByRole('dialog', { name: 'Place a legal hold' });
  const place = form.getByRole('button', { name: 'Place the hold' });
  await expect(place, 'a hold says why it is placed').toBeDisabled();
  const reason = `IG inquiry ${unique('')}`;
  await form.getByLabel('Reason').fill(reason);
  // Two people of one rank and name are told apart by their unit, in the list and once chosen.
  await page.route('**/holds/people?*', (route) => route.fulfill({ json: { people: [{ id: 'one', rank: 'Sgt', name: 'Casey Reed', unit: 'Budget' }, { id: 'two', rank: 'Sgt', name: 'Casey Reed', left: true, unit: 'Travel' }], more: false } }));
  await form.getByRole('combobox', { name: 'Covers' }).click();
  await page.getByRole('option', { name: 'One person' }).click();
  await form.getByRole('combobox', { name: 'Person' }).fill('reed');
  await expect(form.getByRole('option')).toHaveText([/Sgt Casey Reed, Budget$/, /Sgt Casey Reed, Travel \(has left\)$/]);
  await form.getByRole('option', { name: 'Budget' }).click();
  await expect(form.getByText('Sgt Casey Reed, Budget')).toBeVisible();
  await form.getByRole('combobox', { name: 'Covers' }).click();
  await page.getByRole('option', { name: 'One kind of record' }).click();
  await expect(place, 'and which kind of record it covers').toBeDisabled();
  await form.getByRole('combobox', { name: 'Record type' }).click();
  await page.getByRole('option', { name: 'Awards' }).click();
  await page.route('**/api/orgs/G8/holds', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'The service is being updated.' }) }), { times: 1 });
  await place.click();
  await expect(form.getByRole('alert')).toHaveText('The service is being updated.');
  await expect(form.getByLabel('Reason')).toHaveValue(reason);
  await place.click();
  await expect(page.getByText('Hold placed.')).toBeVisible();
  await expect(form).toBeHidden();

  const { holds } = await (await page.request.get('/api/orgs/G8/retention')).json() as { holds: Array<{ id: string; reason: string }> };
  await page.request.delete(`/api/orgs/G8/holds/${holds.find((h) => h.reason === reason)!.id}`, { headers: H });
});

test('releasing a hold asks first, and says what it covers and what follows', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/retention');
  await confirmSudoIfAsked(page);
  const reason = `IG inquiry ${unique('')}`;
  const placed = await page.request.post('/api/orgs/G8/holds', { headers: H, data: { scope: 'record_type', record_type: 'awards', reason } });
  expect(placed.ok(), await placed.text()).toBeTruthy();
  await page.reload();
  const line = page.getByRole('listitem').filter({ hasText: reason });
  const ask = page.getByRole('dialog', { name: 'Release this hold?' });
  await line.getByRole('button', { name: 'Release' }).click();
  await expect(ask).toContainText('Record type: Awards');
  await expect(ask).toContainText(reason);
  await expect(ask).toContainText('can be disposed of again');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(line, 'nothing is released until it is confirmed').toBeVisible();
  await line.getByRole('button', { name: 'Release' }).click();
  await ask.getByRole('button', { name: 'Release' }).click();
  await expect(page.getByText('Hold released.')).toBeVisible();
  await expect(line).toHaveCount(0);
});

test('a hold on everything says so, and one Vantage placed is not offered for release', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/retention');
  await confirmSudoIfAsked(page);
  const [ours, vantage] = [`IG inquiry ${unique('')}`, `Service inquiry ${unique('')}`];
  const holds: string[] = [];
  try {
    for (const [url, data] of [['/api/orgs/G8/holds', { scope: 'instance', reason: ours }], ['/api/platform/holds', { scope: 'record_type', record_type: 'awards', reason: vantage }]] as const) {
      const placed = await page.request.post(url, { headers: H, data });
      expect(placed.ok(), await placed.text()).toBeTruthy();
      holds.push(`${url}/${(await placed.json()).id}`);
    }
    await page.reload();
    const line = (reason: string) => page.getByRole('listitem').filter({ hasText: reason });
    await expect(line(ours)).toContainText('Everything the Unit Instance holds');
    await expect(line(ours).getByRole('button', { name: 'Release' })).toBeVisible();
    await expect(line(vantage)).toContainText('by Vantage staff. Only they can release it.');
    await expect(line(vantage).getByRole('button')).toHaveCount(0);
  } finally {
    for (const url of holds) await page.request.delete(url, { headers: H });
  }
});

test('a table’s detail in the data inventory opens and closes from the keyboard, right after its row', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/privacy');
  await confirmSudoIfAsked(page);
  const table = page.getByRole('table', { name: 'Data inventory' });
  const users = table.getByRole('button', { name: 'users', exact: true });
  await expect(users).toHaveAttribute('aria-expanded', 'false');
  await users.focus();
  await page.keyboard.press('Enter');
  await expect(users).toHaveAttribute('aria-expanded', 'true');
  await expect(users).toBeFocused();
  const next = users.locator('xpath=ancestor::tr[1]/following-sibling::tr[1]');
  await expect(next, 'the detail is the next thing read').toContainText('Who can see it:');
  await expect(next).toContainText('password_hash · authentication');
  // The table scrolls sideways on a phone; the detail keeps to the screen's width.
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await next.locator('.card').boundingBox();
  expect(card!.x + card!.width, 'the detail fits a phone').toBeLessThanOrEqual(390);
  await page.keyboard.press('Enter');
  await expect(users).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Who can see it:')).toHaveCount(0);
});

test('the privacy inventory reads the live schema and names its gaps', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/operator?tab=privacy');

  await expect(page.getByRole('heading', { name: 'Data inventory' })).toBeVisible();
  await expect(page.getByText('Tables holding personal data')).toBeVisible();
  await expect(page.getByText('Unclassified columns')).toBeVisible();

  await page.getByRole('cell', { name: 'users', exact: true }).click();
  await expect(page.getByText(/password_hash · authentication/)).toBeVisible();
  await expect(page.getByText('edipi · identifier', { exact: true })).toBeVisible();
});

test('the owner imports accounts from a roster: a preview first, then the accounts', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/people');
  await confirmSudoIfAsked(page);
  const tag = Date.now().toString(36);
  const roster = [
    'Rank,First Name,Last Name,L2 Command,Fire Team,Username,Temporary Password,Role',
    `Sgt,Riley,Import,Roster Command ${tag},Cell ${tag},riley.${tag},QuartzHarborLane4!,Fire Team Leader`,
    `LCpl,Sam,Import,Roster Command ${tag},Cell ${tag},sam.${tag},CedarMeadowRun7#,Marine`,
  ].join('\n');

  await page.getByRole('button', { name: 'Import accounts' }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(roster) });
  await confirmSudoIfAsked(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('2 to create')).toBeVisible();
  await expect(dialog.getByText(`@riley.${tag}`)).toBeVisible();
  // The password asked for again and not given makes nothing: the roster stays as it was previewed, to create or leave.
  const me = await (await page.request.get('/api/me')).json() as { user: { id: string } };
  expect((await page.request.post(`/api/__test/end-step-up?user=${me.user.id}`)).ok()).toBeTruthy();
  await dialog.getByRole('button', { name: 'Create 2 accounts' }).click();
  const sudo = page.getByRole('dialog', { name: 'Confirm it is you' });
  await sudo.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Confirmation cancelled.')).toBeVisible();
  await expect(sudo).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: 'Accounts created' })).toHaveCount(0);
  // Both are still to be made, so neither was: an account already there would be skipped here.
  await dialog.getByRole('button', { name: 'Create 2 accounts' }).click();
  await confirmSudoIfAsked(page);
  await expect(dialog.getByRole('heading', { name: 'Accounts created' })).toBeVisible();
  await expect(dialog.getByText('Created', { exact: true })).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(`@riley.${tag}`)).toBeVisible();
});

test('a corrected roster can be chosen again in the open dialog', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/people');
  await confirmSudoIfAsked(page);
  const username = unique('casey.');
  const header = 'First Name,Last Name,Username,Temporary Password,Role';
  await page.getByRole('button', { name: 'Import accounts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import accounts from a roster' });
  const file = dialog.getByLabel('Choose a roster file');
  await file.setInputFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(`${header}\n,Import,${username},CedarMeadowRun7#,Marine`) });
  await confirmSudoIfAsked(page);
  await expect(dialog.getByText('1 skipped')).toBeVisible();
  // A browser says nothing when the path chosen is the one the field already holds, so the field must hold none.
  await expect(file).toHaveValue('');
  await expect(dialog.getByText('roster.csv'), 'the file is still named').toBeVisible();
  await file.setInputFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(`${header}\nCasey,Import,${username},CedarMeadowRun7#,Marine`) });
  await expect(dialog.getByRole('button', { name: 'Create 1 account' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});

test('temporary passwords made by an import are not lost by closing the dialog before they are downloaded', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/people');
  await confirmSudoIfAsked(page);
  const open = page.getByRole('button', { name: 'Import accounts' });
  const importing = page.getByRole('dialog', { name: 'Import accounts from a roster' });
  const created = page.getByRole('dialog', { name: 'Accounts created' });
  const question = page.getByRole('dialog', { name: 'Close without the temporary passwords?' });
  const choose = async (first: string) => {
    await open.click();
    await importing.getByLabel('Choose a roster file').setInputFiles({ name: 'roster.csv', mimeType: 'text/csv', buffer: Buffer.from(`First Name,Last Name,Username,Role\n${first},Import,${unique(`${first.toLowerCase()}.`)},Marine`) });
    await confirmSudoIfAsked(page);
    await expect(importing.getByRole('button', { name: 'Create 1 account' })).toBeEnabled();
  };

  // While the accounts are being made nothing closes the dialog: the passwords are in the answer still to come.
  let release = () => {};
  const held = new Promise<void>((go) => { release = go; });
  await page.route('**/accounts/import?apply=1', async (route) => { await held; await route.continue(); });
  await choose('Morgan');
  await importing.getByRole('button', { name: 'Create 1 account' }).click();
  await page.keyboard.press('Escape');
  await expect(importing.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await importing.getByRole('button', { name: 'Close' }).click();
  await expect(importing).toBeVisible();
  release();
  await confirmSudoIfAsked(page);
  await expect(created.getByText('1 row had no temporary password, so one was made. It is shown only now.')).toBeVisible();

  // Every way out asks first, and staying keeps the download.
  const ways: Array<() => Promise<void>> = [
    () => page.keyboard.press('Escape'),
    () => created.getByRole('button', { name: 'Close' }).click(),
    () => created.getByRole('button', { name: 'Done' }).click(),
    () => page.mouse.click(5, 5),
  ];
  for (const leave of ways) {
    await leave();
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    await expect(created.getByRole('button', { name: 'Download them' })).toBeVisible();
  }
  const download = page.waitForEvent('download');
  await created.getByRole('button', { name: 'Download them' }).click();
  expect((await download).suggestedFilename()).toBe('vantage-temporary-passwords.csv');
  await page.keyboard.press('Escape');
  await expect(created, 'the file was taken, so there is nothing to ask').toHaveCount(0);
  await expect(question).toHaveCount(0);

  // Left behind on purpose: asked once, then closed.
  await choose('Jordan');
  await importing.getByRole('button', { name: 'Create 1 account' }).click();
  await confirmSudoIfAsked(page);
  await created.getByRole('button', { name: 'Done' }).click();
  await question.getByRole('button', { name: 'Close without them' }).click();
  await expect(question).toHaveCount(0);
  await expect(created).toHaveCount(0);
});
