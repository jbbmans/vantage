import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { ensureSetup, joinUnit, loginAs, logout, registerAs, unique, OPERATOR } from './fixtures';

const H = { 'x-vantage-client': '1' };
const NOT_A_VIEW = 'The team in the link you followed is not among your views.';

test('a link to a team the reader does not view says so above the page it opens, and a link to one they do says nothing', async ({ page, browser, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const tag = unique('').toUpperCase();
  const team = async (name: string) => {
    const made = await page.request.post('/api/org/units', { headers: H, data: { name: `${name} Team ${tag}`, short_name: `${name}${tag}`, parent_id: 'G8' } });
    expect(made.ok(), await made.text()).toBeTruthy();
    return ((await made.json()) as { id: string }).id;
  };
  const alpha = await team('Alpha');
  const bravo = await team('Bravo');

  // A Fire Team Leader of Bravo Team, holding a link to Alpha Team from before they moved.
  const context = await browser.newContext();
  const reader = await context.newPage();
  // Whether the notice has been drawn since the page loaded, however briefly.
  await reader.addInitScript((words) => {
    const w = window as unknown as { noticeDrawn: boolean };
    w.noticeDrawn = false;
    new MutationObserver(() => { if (document.body?.textContent?.includes(words)) w.noticeDrawn = true; }).observe(document, { childList: true, subtree: true, characterData: true });
  }, NOT_A_VIEW);
  const drawn = () => reader.evaluate(() => (window as unknown as { noticeDrawn: boolean }).noticeDrawn);
  try {
    const username = unique('ftl');
    await registerAs(reader, username);
    await joinUnit(page.request, reader.request, bravo);
    const me = await (await reader.request.get('/api/me')).json();
    const given = await page.request.post(`/api/org/team/${me.user.id}/roles`, { headers: H, data: { role_id: `${bravo}:fire-team-leader`, unit_id: bravo } });
    expect(given.ok(), await given.text()).toBeTruthy();
    await logout(reader);
    await loginAs(reader, username);

    const main = reader.getByRole('main');
    const notice = main.getByRole('status').filter({ hasText: NOT_A_VIEW });
    await reader.goto(`/team/workload?unit=${alpha}`);
    await expect(notice).toHaveText(`${NOT_A_VIEW} You are in the Bravo${tag} view.`);
    await expect(main.locator('.eyebrow').first(), 'and the page beneath is their own team’s').toContainText(`Bravo${tag}`);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Workload');
    expect(await drawn(), 'the watch sees the notice when it is drawn').toBe(true);
    const results = await new AxeBuilder({ page: reader }).include('main [role="status"]').analyze();
    expect(results.violations.filter((v) => ['serious', 'critical'].includes(v.impact || '')), 'the notice').toEqual([]);

    // A team that exists and one that does not read the same: the notice does not say which this was.
    await reader.goto('/team?unit=NOSUCHTEAM');
    await expect(notice).toHaveText(`${NOT_A_VIEW} You are in the Bravo${tag} view.`);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(`Bravo${tag}`);

    // Picking a view answers it.
    await main.getByRole('combobox', { name: 'View' }).click();
    await reader.getByRole('option', { name: /^\s*G8/ }).click();
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('G8');
    await expect(notice).toHaveCount(0);
    await expect(reader).not.toHaveURL(/unit=/);

    // The Access log opens for whoever may read one in any unit, so on a view without it the log is their own team's.
    // The notice names the view they are in and never says the page beneath shows that view.
    const log = await page.request.post(`/api/org/team/${me.user.id}/roles`, { headers: H, data: { role_id: `${bravo}:snco`, unit_id: bravo } });
    expect(log.ok(), await log.text()).toBeTruthy();
    const read = reader.waitForResponse((r) => /\/api\/org\/units\/[^/]+\/audit/.test(r.url()));
    await reader.goto(`/team/access-log?unit=${alpha}`);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Access log');
    expect(new URL((await read).url()).pathname, 'the log shown is their own team’s').toContain(`/${bravo}/audit`);
    await expect(notice).toHaveText(`${NOT_A_VIEW} You are in the G8 view.`);
    await expect(main.locator('.eyebrow').first(), 'and the page names the team whose log it is').toHaveText(`Administration · Bravo${tag}`);
    await reader.goto('/team/access-log');
    await expect(main.getByRole('combobox', { name: 'View' })).toContainText('G8');
    await expect(main.locator('.eyebrow').first(), 'with no link too').toHaveText(`Administration · Bravo${tag}`);

    // The list of every unit can be slow to answer: the line names the team meanwhile, never the id it is kept under.
    let answer = () => {};
    const held = new Promise<void>((go) => { answer = go; });
    await reader.route((url) => url.pathname === '/api/me/org', async (route) => { await held; await route.continue(); });
    await reader.goto('/team/access-log');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Access log');
    await expect(main.locator('.eyebrow').first(), 'while the list of units is on its way').toHaveText(`Administration · Bravo${tag}`);
    answer();
    await reader.unrouteAll({ behavior: 'wait' });

    // Invitations go the same way: a leader who manages their team's members alone is inviting to that team.
    const members = await page.request.post(`/api/org/team/${me.user.id}/roles`, { headers: H, data: { role_id: `${bravo}:sncoic`, unit_id: bravo } });
    expect(members.ok(), await members.text()).toBeTruthy();
    await reader.goto('/team/invitations');
    await expect(main.getByRole('heading', { name: `Invite to Bravo${tag}` })).toBeVisible();
    await expect(main.getByRole('combobox', { name: 'View' })).toContainText('G8');
    await expect(main.locator('.eyebrow').first()).toHaveText(`Administration · Bravo${tag}`);

    // A link to a team they do view opens it from the view they are on, and the notice is never drawn on the way.
    await reader.goto(`/team?unit=${bravo}`);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(`Bravo${tag}`);
    await expect(reader).not.toHaveURL(/unit=/);
    expect(await drawn()).toBe(false);
  } finally { await context.close(); }
});
