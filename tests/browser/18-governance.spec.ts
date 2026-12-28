import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, OPERATOR, confirmSudoIfAsked } from './fixtures';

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
  await dialog.getByRole('button', { name: 'Create 2 accounts' }).click();
  await confirmSudoIfAsked(page);
  await expect(dialog.getByRole('heading', { name: 'Accounts created' })).toBeVisible();
  await expect(dialog.getByText('Created', { exact: true })).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(`@riley.${tag}`)).toBeVisible();
});
