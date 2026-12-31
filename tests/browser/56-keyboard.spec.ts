import { test, expect, type Locator, type Page } from '@playwright/test';
import { clearLongAgo, confirmSudoIfAsked, dueLongAgo, ensureSetup, holdAnswer, instanceDay, joinUnit, loginAs, logout, registerAs, unique, OPERATOR, PASSWORD } from './fixtures';

/**
 * The keyboard walk (ADR-0032; WCAG 2.2 AA): where focus is can always be seen (2.4.7) and is never hidden under
 * the sticky header or the phone's tab bar (2.4.11); a dialog gives focus back to what opened it, and so does the phone
 * menu (2.4.3); a button that is busy keeps focus; a form that refuses a save puts focus on the first field to fix
 * (3.3.1); single-key shortcuts can be turned off (2.1.4).
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });

interface Stop { name: string; outline: number; changed: boolean; chrome: boolean; covered: string | null }

/** What the page can say about the control that has focus. */
async function focused(page: Page): Promise<Stop> {
  return page.evaluate(async () => {
    // The page keeps focus clear of its chrome a frame after focus moves; read it after that.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { name: 'BODY', outline: 0, changed: false, chrome: true, covered: null };
    const style = getComputedStyle(el);
    // A tab, and a link of a strip of pages, draws its ring around its word, before it.
    const ring = style.outlineStyle === 'none' ? getComputedStyle(el, '::before') : style;
    // An outline can be there and not be drawn: Tailwind's outline-none is 2px, solid and transparent.
    const clear = ring.outlineStyle === 'none' || ring.outlineColor === 'transparent' || /^rgba\(.*,\s*0\)$|\/\s*0%?\)$/.test(ring.outlineColor);
    // A field may show focus by its border and its halo. It has a shadow at rest too, so having one says nothing: it is
    // read against the same field without focus, a copy that is gone before the page is drawn again.
    let changed = false;
    if (el.matches('input, select, textarea, .field')) {
      const rest = el.cloneNode(false) as HTMLElement;
      rest.removeAttribute('name');
      el.after(rest);
      const still = getComputedStyle(rest);
      changed = still.boxShadow !== style.boxShadow || still.borderColor !== style.borderColor;
      rest.remove();
    }
    const rect = el.getBoundingClientRect();
    // What is drawn at the middle of the focused control: the sticky header or the tab bar there means it is hidden
    // under them (2.4.11). A control that is itself fixed on top, like the skip link, is never covered.
    const hit = document.elementFromPoint(Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1), Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1));
    const over = hit && !el.contains(hit) && !hit.contains(el) ? hit.closest('header.sticky, nav.tabbar') : null;
    return {
      name: `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || ''}`,
      outline: clear ? 0 : parseFloat(ring.outlineWidth) || 0,
      changed,
      chrome: Boolean(el.closest('header.sticky, nav.tabbar, [role=dialog], aside')),
      covered: over ? (over.matches('nav.tabbar') ? 'the tab bar' : 'the header') : null,
    };
  });
}

/** Whether a person looking at the page can tell this control has focus. */
const showsFocus = (stop: Stop) => stop.outline >= 2 || stop.changed;

/** Tab `n` times; for each stop, what the page can say about it. */
async function walk(page: Page, n: number) {
  const stops: Stop[] = [];
  for (let i = 0; i < n; i += 1) {
    await page.keyboard.press('Tab');
    stops.push(await focused(page));
  }
  return stops;
}

test('the walk tells a control that shows focus from one that draws nothing', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // Controls put in ahead of everything else on the page, each with its own answer to focus.
  await page.evaluate(() => {
    const controls: Array<[string, string, string]> = [
      ['button', 'the shared outline', ''],
      ['button', 'a transparent outline', 'outline: 2px solid transparent'],
      ['button', 'no outline', 'outline: none'],
      ['input', 'a field that draws its own focus', ''],
      ['input', 'a field with the same shadow either way', 'outline: 2px solid transparent; border-color: gray; box-shadow: 0 0 0 3px red'],
    ];
    document.body.prepend(...controls.map(([tag, label, css]) => {
      const el = document.createElement(tag);
      el.setAttribute('aria-label', label);
      el.style.cssText = css;
      if (tag === 'input') el.className = 'field';
      return el;
    }));
  });
  expect((await walk(page, 5)).map((stop) => `${stop.name}: ${showsFocus(stop) ? 'shown' : 'not shown'}`)).toEqual([
    'button the shared outline: shown',
    'button a transparent outline: not shown',
    'button no outline: not shown',
    'input a field that draws its own focus: shown',
    'input a field with the same shadow either way: not shown',
  ]);
});

test('every Tab stop shows where focus is', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  for (const path of ['/', '/record/activities', '/team', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    for (const stop of await walk(page, 30)) {
      if (stop.name === 'BODY') continue;
      expect(showsFocus(stop), `${path}: ${stop.name}`).toBeTruthy();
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

test('a refused account form on the sign-in page puts focus on the first field to fix', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ensureSetup(request);
  await logout(page);
  await page.goto('/register');
  await page.getByLabel('First name').fill('Evan');
  await page.getByLabel('Last name').fill('Bolger');
  const username = page.getByLabel('Username');
  await username.fill(OPERATOR.username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  const create = page.getByRole('button', { name: 'Create account' });
  await create.focus();
  await page.keyboard.press('Enter');
  await expect(username).toHaveAttribute('aria-invalid', 'true');
  await expect(username).toBeFocused();
  await expect(username).toBeInViewport();
  await expect(username).toHaveAccessibleDescription(/unavailable|taken/i);
  await expect(page.getByText('Check the highlighted fields.')).toBeVisible();
});

/** Whether a heading or a field has focus: something that says where the person now is, not the bare page. */
const landed = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.matches('h1, input')));

test('another step of the sign-in page starts without the last one’s error, and with focus on it', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.route('**/api/auth/login', (route) => route.fulfill({ status: 401, json: { error: 'Username or password is incorrect.' } }));
  await page.goto('/login');
  const refused = page.getByRole('alert').filter({ hasText: /incorrect/i });
  for (const [link, heading] of [['Create an account', 'Create your account'], ['Forgot your password?', 'Reset your password'], ['Need help?', 'Ask for help']]) {
    await page.getByRole('textbox', { name: 'Username' }).fill('nobody-here');
    await page.locator('input[type=password]').fill(`${PASSWORD}-wrong`);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(refused).toBeVisible();
    await page.getByRole('button', { name: link }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(refused, link).toHaveCount(0);
    expect(await landed(page), link).toBe(true);
    await page.getByRole('button', { name: 'Back to sign in' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Username' }), `back from ${heading}`).toBeFocused();
  }
});

test('an error a sign-in return brought stays, and the page takes no focus by itself', async ({ page, request }) => {
  await ensureSetup(request);
  await logout(page);
  await page.goto('/register?sso_error=oidc_state');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create your account' })).not.toBeFocused();
});

test.describe('on a touch screen, where no field takes focus by itself', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('each step of the sign-in page puts focus on its heading', async ({ page, request }) => {
    await ensureSetup(request);
    await logout(page);
    await page.route('**/api/auth/login', (route) => route.fulfill({ json: { ok: false, mfa: 'totp', challenge: 'sample' } }));
    await page.goto('/login');
    const at = (name: string) => expect(page.getByRole('heading', { name, exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Forgot your password?' }).tap();
    await at('Reset your password');
    await page.getByRole('button', { name: 'Ask for help' }).tap();
    await at('Ask for help');
    await page.getByRole('button', { name: 'Back to sign in' }).tap();
    await at('Sign in');
    // The two steps a form takes by itself: back to sign in once a link is asked for, and on to the code.
    await page.getByRole('button', { name: 'Forgot your password?' }).tap();
    await page.getByLabel('Username or email').fill('nobody-here');
    await page.getByRole('button', { name: 'Send reset link' }).tap();
    await at('Sign in');
    await page.getByRole('textbox', { name: 'Username' }).fill('nobody-here');
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).tap();
    await at('Second step');
  });

  test('a tap in a list of people chooses the person under it, and one beside the open list lands where it was aimed', async ({ page, request }) => {
    await ensureSetup(request);
    await loginAs(page, OPERATOR.username);
    const results = Array.from({ length: 8 }, (_, i) => ({ id: `person-${i + 1}`, username: `example${i + 1}`, first_name: 'Pat', last_name: `Example${i + 1}`, rank_abbr: 'LCpl' }));
    await page.route(/\/api\/org\/directory\?/, (route) => route.fulfill({ json: { results, more: false } }));
    await page.goto('/team/roster?unit=G8');
    await page.getByRole('button', { name: 'Enroll an existing account' }).tap();
    const form = page.getByRole('dialog', { name: 'Enroll in G8' });
    const find = form.getByRole('combobox', { name: 'Find by username or name' });
    const people = form.getByRole('option');
    await find.tap();
    await find.fill('exam');
    await expect(people).toHaveCount(8);
    await people.filter({ hasText: 'Example3' }).tap();
    await expect(find).toHaveCount(0);
    await expect(form.getByText('LCpl Example3, Pat')).toBeVisible();
    await form.getByRole('button', { name: 'Change from Example3 to someone else' }).tap();
    await find.tap();
    await find.fill('exam');
    await expect(people).toHaveCount(8);
    // The form stands on the foot of the screen, so what is above the list moves down as the list folds away.
    const now = form.getByRole('radio', { name: /^Add them now/ });
    await now.tap();
    await expect(now).toBeChecked();
    await expect(people).toHaveCount(0);
  });
});

const H = { 'x-vantage-client': '1' };

test.afterEach(clearLongAgo);

/** A document nobody holds, made for one test; with a due date long gone, one of the five Today lists. */
async function openDocument(page: Page, reference: string, { due_date }: { due_date?: string } = {}) {
  if (due_date) return dueLongAgo(page, { reference, title: 'Synthetic focus check', due_date });
  const made = await page.request.post('/api/work/items', { headers: H, data: { unit_id: 'G8', title: 'Synthetic focus check', reference } });
  expect(made.ok(), await made.text()).toBeTruthy();
  return (await made.json()) as { id: string };
}

/** Holds each request to `url` until `go`, and counts them, so what a control does while it is busy can be read. */
async function held(page: Page, url: RegExp) {
  const state = { sent: 0, go: () => {} };
  await page.route(url, async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    state.sent += 1;
    await new Promise<void>((go) => { state.go = go; });
    await route.continue();
  });
  return state;
}

test('the stage button pressed on a document keeps focus while it works and once it is the stage', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const { id } = await openDocument(page, unique('STAGE-'));
  await page.goto(`/work/items/${id}`);
  const stage = page.getByRole('group', { name: 'Stage' });
  const working = stage.getByRole('button', { name: 'Working', exact: true });
  const claim = await held(page, /\/api\/work\/items\/[^/]+\/claim$/);
  await working.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => claim.sent).toBe(1);
  await expect(working, 'while the request runs').toBeFocused();
  await page.keyboard.press('Enter');
  claim.go();
  await expect(page.getByRole('status').filter({ hasText: 'Moved to Working.' })).toBeVisible();
  await expect(working).toHaveAttribute('aria-pressed', 'true');
  await expect(working, 'once it is the stage').toBeFocused();
  expect(showsFocus(await focused(page))).toBeTruthy();
  expect(claim.sent, 'a second press while busy sends nothing').toBe(1);

  // Release goes away once nobody holds the document: focus moves to the stage it is left at, not to the top of the page.
  const release = page.getByRole('button', { name: 'Release', exact: true });
  await release.focus();
  await page.keyboard.press('Enter');
  await expect(release).toHaveCount(0);
  await expect(stage.locator('button[aria-pressed="true"]')).toBeFocused();
});

test('Claim and Release on a queue row keep focus while they work, and take one press', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const reference = unique('HOLDROW-');
  await openDocument(page, reference);
  await page.goto('/work/queue?view=open');
  await page.getByLabel('Search the queue').fill(reference);
  await page.getByRole('group', { name: 'Whose work' }).getByRole('button', { name: 'All open work' }).click();
  await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(1);
  await expect(page.getByRole('main').locator('[inert]')).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: reference });
  for (const [press, then, path] of [['Claim', 'Release', 'claim'], ['Release', 'Claim', 'release']]) {
    const move = await held(page, new RegExp(`/api/work/items/[^/]+/${path}$`));
    const button = row.getByRole('button', { name: press, exact: true });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => move.sent).toBe(1);
    await expect(button, `${press} while it works`).toBeFocused();
    await page.keyboard.press('Enter');
    move.go();
    await expect(row.getByRole('button', { name: then, exact: true }), `after ${press}`).toBeFocused();
    expect(move.sent, `a second ${press} while busy sends nothing`).toBe(1);
  }

  // The menu under the holder's name gives focus back to the name, also when what was chosen locks the row.
  await page.unrouteAll();
  await row.getByRole('button', { name: 'Claim', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Release', exact: true })).toBeVisible();
  const release = await held(page, /\/api\/work\/items\/[^/]+\/release$/);
  await row.getByRole('button', { name: /^Held by You/ }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Back to the queue' }).press('Enter');
  await expect.poll(() => release.sent).toBe(1);
  const holder = row.getByRole('button', { name: /^Held by / });
  await expect(holder, 'while the release runs').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem'), 'the menu stays shut while the row is busy').toHaveCount(0);
  release.go();
  await expect(row.getByRole('button', { name: /^Held by Nobody/ })).toBeFocused();
});

/** A join code for G-8 made by its leader, and the page signed in as a new Marine at the box it is typed into. */
async function withJoinCodes(page: Page, name: string, notes: string[]) {
  await loginAs(page, OPERATOR.username);
  const codes: string[] = [];
  for (const note of notes) {
    const made = await page.request.post('/api/org/units/G8/join-codes', { headers: H, data: { max_uses: 1, note } });
    expect(made.ok(), await made.text()).toBeTruthy();
    codes.push(((await made.json()) as { code: string }).code);
  }
  // The page is left first, so no page still open for the leader moves itself as the Marine arrives.
  await page.goto('about:blank');
  await logout(page);
  await registerAs(page, unique(name));
  await page.goto('/settings');
  await expect(page.getByLabel('Join code')).toBeVisible();
  return codes;
}

test('Join keeps focus and says it is busy while it works, and takes one press', async ({ page, request }) => {
  await ensureSetup(request);
  const [code] = await withJoinCodes(page, 'joiner', ['For the budget section']);
  await page.getByLabel('Join code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
  const dialog = page.getByRole('dialog', { name: /^Join / });
  const button = dialog.getByRole('button', { name: 'Join', exact: true });
  const join = await held(page, /\/api\/org\/join-codes\/[^/]+\/join$/);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => join.sent).toBe(1);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(join.sent, 'a second press while busy sends nothing').toBe(1);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button, 'while it works').toBeFocused();
  join.go();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /^You joined / })).toHaveCount(1);
  await expect(page.getByText(/You are already in|is not valid/)).toHaveCount(0);
  expect(join.sent).toBe(1);
});

test('Save on a setting edited in place keeps focus while it works and when it is refused', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/console/G8/settings');
  await confirmSudoIfAsked(page);
  await page.getByRole('button', { name: 'Edit short name' }).click();
  const setting = page.locator('[data-setting="Short name"]');
  await setting.getByRole('textbox', { name: 'Short name' }).fill('Held');
  // The save is held, then refused, so nothing is changed for the tests that share this server.
  const state = { sent: 0, refuse: () => {} };
  await page.route(/\/api\/orgs\/G8$/, async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    state.sent += 1;
    await new Promise<void>((go) => { state.refuse = go; });
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'That short name is taken.' }) });
  });
  const save = setting.getByRole('button', { name: 'Save', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => state.sent).toBe(1);
  await expect(save, 'while it works').toBeFocused();
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await setting.getByRole('textbox', { name: 'Short name' }).press('Enter');
  await save.focus();
  state.refuse();
  await expect(setting.getByRole('alert')).toHaveText('That short name is taken.');
  await expect(save, 'once it is refused').toBeFocused();
  await expect(save).not.toHaveAttribute('aria-disabled', 'true');
  expect(state.sent, 'a second press while busy sends nothing').toBe(1);
});

test('a question cancelled while it works leaves the next one open and ready', async ({ page, request }) => {
  await ensureSetup(request);
  const [first, second] = await withJoinCodes(page, 'canceller', ['For the budget section', 'For the travel section']);
  const dialog = page.getByRole('dialog', { name: /^Join / });
  await page.getByLabel('Join code').fill(first);
  await page.getByRole('button', { name: 'Continue' }).click();
  const join = await held(page, /\/api\/org\/join-codes\/[^/]+\/join$/);
  await dialog.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => join.sent).toBe(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByLabel('Join code').fill(second);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog).toContainText('For the travel section');
  await expect(dialog.getByRole('button', { name: 'Join', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  join.go();
  await expect(page.getByRole('status').filter({ hasText: /^You joined / })).toBeVisible();
  await expect(dialog, 'the answer to the first closes nothing it did not open').toContainText('For the travel section');

  // The box still holds the second code, so Join sends that one. Both codes are for G-8, which the first has joined by now.
  await expect(page.getByLabel('Join code'), 'the answer to the first leaves the code typed since').toHaveValue(second);
  const next = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/org\/join-codes\//.test(r.url()));
  await dialog.getByRole('button', { name: 'Join', exact: true }).click();
  expect(new URL((await next).url()).pathname).toBe(`/api/org/join-codes/${encodeURIComponent(second)}/join`);
  await expect.poll(() => join.sent).toBe(2);
  join.go();
  await expect(dialog).toHaveCount(0);
});

test('on Today, joining with one code leaves the question about the next one open', async ({ page, request }) => {
  await ensureSetup(request);
  const [first, second] = await withJoinCodes(page, 'todayjoiner', ['For the budget section', 'For the travel section']);
  await page.goto('/');
  const panel = page.getByRole('heading', { name: 'Join your unit' });
  await expect(panel).toBeVisible();
  const dialog = page.getByRole('dialog', { name: /^Join / });
  await page.getByLabel('Join code').fill(first);
  await page.getByRole('button', { name: 'Continue' }).click();
  const join = await held(page, /\/api\/org\/join-codes\/[^/]+\/join$/);
  await dialog.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => join.sent).toBe(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByLabel('Join code').fill(second);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog).toContainText('For the travel section');
  const read = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/me');
  join.go();
  // The page learns that its reader is in a unit now, and the question still stands.
  await read;
  await page.waitForTimeout(300);
  await expect(dialog).toContainText('For the travel section');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel, 'with nothing left to answer, the box goes').toHaveCount(0);
});

test('Join sends the code the question was about, whatever is typed while it is looked up', async ({ page, request }) => {
  await ensureSetup(request);
  const [first, second] = await withJoinCodes(page, 'editor', ['For the budget section', 'For the travel section']);
  let answer = () => {};
  await page.route(/\/api\/org\/join-codes\/[^/]+$/, async (route) => {
    await new Promise<void>((go) => { answer = go; });
    await route.continue();
  });
  const box = page.getByLabel('Join code');
  await box.fill(first);
  const looked = page.waitForRequest((r) => /\/api\/org\/join-codes\/[^/]+$/.test(r.url()));
  await page.getByRole('button', { name: 'Continue' }).click();
  await looked;
  await box.fill(second);
  answer();
  const dialog = page.getByRole('dialog', { name: /^Join / });
  await expect(dialog).toContainText('For the budget section');
  const join = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/org\/join-codes\//.test(r.url()));
  await dialog.getByRole('button', { name: 'Join', exact: true }).click();
  expect(new URL((await join).url()).pathname).toBe(`/api/org/join-codes/${encodeURIComponent(first)}/join`);
  await expect(page.getByRole('status').filter({ hasText: /^You joined / })).toBeVisible();
  await expect(box, 'and the code typed since is still there').toHaveValue(second);
});

test('on Today, a one-click move keeps focus while it works, and a row that goes hands focus to the next', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // Due long ago, so they are first in lists that other tests have filled.
  const references = [unique('NEXT-A'), unique('NEXT-B'), unique('NEXT-C')];
  for (const [i, reference] of references.entries()) await openDocument(page, reference, { due_date: `2000-01-0${i + 1}` });
  const task = unique('File the synthetic memo ');
  const added = await page.request.post('/api/records/tasks', { headers: H, data: { visibility: 'private', title: task, due_date: '2000-01-01' } });
  expect(added.status(), await added.text()).toBe(201);
  await page.goto('/');
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs.getByRole('button', { name: `Complete task: ${task}` })).toBeVisible();

  const claim = await held(page, /\/api\/work\/items\/[^/]+\/claim$/);
  for (const [sent, i] of [1, 0].entries()) {
    const button = page.getByRole('button', { name: `Claim ${references[i]}` });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => claim.sent).toBe(sent + 1);
    await expect(button, 'Claim while it works').toBeFocused();
    await page.keyboard.press('Enter');
    claim.go();
    await expect(button).toHaveCount(0);
    // The second was claimed first, so the third stands in its place, and then in the place of the first.
    await expect(page.locator('li a:focus'), 'the row now in its place').toContainText(references[2]);
    expect(claim.sent, 'a second press while busy sends nothing').toBe(sent + 1);
  }

  const stage = await held(page, /\/api\/work\/items\/[^/]+\/stage$/);
  const done = needs.getByRole('button', { name: `Mark ${references[0]} done` });
  await done.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => stage.sent).toBe(1);
  await expect(done, 'Done while it works').toBeFocused();
  stage.go();
  await expect(done).toHaveCount(0);
  const inNeeds = () => page.evaluate(() => { const el = document.activeElement; return el?.tagName === 'A' && Boolean(el.closest('[aria-labelledby="needs-you"] li')); });
  await expect.poll(inNeeds, { message: 'a row of the list has focus once the one that had it is gone' }).toBe(true);

  const check = await held(page, /\/api\/records\/tasks\/[^/]+$/);
  const circle = needs.getByRole('button', { name: `Complete task: ${task}` });
  await circle.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => check.sent).toBe(1);
  await expect(circle, 'the circle while it works').toBeFocused();
  await page.keyboard.press('Enter');
  check.go();
  await expect(circle).toHaveCount(0);
  await expect.poll(inNeeds, { message: 'a row of the list has focus once the task is gone' }).toBe(true);
  expect(check.sent, 'a second press while busy sends nothing').toBe(1);
});

test('a row that a re-read takes from Today hands focus to the one now in its place', async ({ page, request }) => {
  await ensureSetup(request);
  await page.clock.install();
  await loginAs(page, OPERATOR.username);
  const references = [unique('GONE-A'), unique('GONE-B'), unique('GONE-C')];
  const made = [];
  for (const [i, reference] of references.entries()) made.push(await openDocument(page, reference, { due_date: `1997-01-0${i + 1}` }));
  await page.goto('/');
  // Focus on the second row, and nothing drawn again before somebody else takes that document.
  // Other lists may name it as well, and come first: this is the one it can be claimed from.
  await page.getByRole('main').locator('li').filter({ has: page.getByRole('button', { name: `Claim ${references[1]}` }) }).getByRole('link').focus();
  const taken = await page.request.post(`/api/work/items/${made[1].id}/claim`, { headers: H, data: {} });
  expect(taken.ok(), await taken.text()).toBeTruthy();
  await page.clock.fastForward('01:00');
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('button', { name: `Claim ${references[1]}` })).toHaveCount(0);
  await expect(page.locator('li a:focus')).toContainText(references[2]);
});

test('in the queue, a finished document that stays in the list keeps focus on its row, and a key held down presses once', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const reference = unique('STAYS-');
  await openDocument(page, reference);
  await page.goto('/work/queue?view=open');
  await page.getByLabel('Search the queue').fill(reference);
  const row = page.getByRole('row').filter({ hasText: reference });
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByRole('combobox', { name: 'Stage' }).click();
  await page.getByRole('option', { name: 'Any stage' }).click();
  // The choice gives the focus back to its box, and would take it from the row again.
  await expect(page.getByRole('combobox', { name: 'Stage' })).toBeFocused();
  const claim = row.getByRole('button', { name: 'Claim', exact: true });
  // It takes no focus until the list has been read for that choice.
  await expect(claim).toBeEnabled();
  const moves: string[] = [];
  page.on('request', (sent) => { const move = /\/api\/work\/items\/[^/]+\/(claim|release)$/.exec(sent.url()); if (move && sent.method() === 'POST') moves.push(move[1]); });
  await claim.focus();
  await expect(claim).toBeFocused();
  await page.keyboard.down('Enter');
  const release = row.getByRole('button', { name: 'Release', exact: true });
  await expect(release).toBeFocused();
  await expect(release).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(release).toBeFocused();
  expect(moves, 'the key held on what is now Release gives nothing back').toEqual(['claim']);

  const done = row.getByRole('button', { name: `Mark ${reference} done` });
  await done.focus();
  await page.keyboard.press('Enter');
  await expect(done).toHaveCount(0);
  await expect(row, 'Any stage still lists it').toHaveCount(1);
  await expect(row.getByRole('link', { name: new RegExp(reference) })).toBeFocused();
});

test('a key held down presses once on the queue as cards and on Today, where what it lands on next would act too', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const card = unique('CARDHOLD-');
  await openDocument(page, card);
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto('/work/queue?view=open');
  await page.getByLabel('Search the queue').fill(card);
  const row = page.getByRole('list', { name: 'Work queue cards' }).getByRole('listitem').filter({ hasText: card });
  const moves: string[] = [];
  page.on('request', (sent) => { const move = /\/api\/work\/items\/[^/]+\/(claim|release)$/.exec(sent.url()); if (move && sent.method() === 'POST') moves.push(move[1]); });
  await expect(page.getByText('1 document in this view.')).toBeVisible();
  const claim = row.getByRole('button', { name: 'Claim', exact: true });
  await expect(claim).toBeEnabled();
  await claim.focus();
  await expect(claim).toBeFocused();
  await page.keyboard.down('Enter');
  const release = row.getByRole('button', { name: 'Release', exact: true });
  await expect(release).toBeFocused();
  await expect(release).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(release).toBeFocused();
  expect(moves, 'the key held on what is now Release gives nothing back').toEqual(['claim']);

  // On Today a claimed row leaves, and focus goes to the document in its place: the held key must not open that one. This
  // browser follows no link on a repeated key by itself, so what is asserted is that the repeat was called off.
  const today = [unique('HOLD-A'), unique('HOLD-B')];
  for (const [i, reference] of today.entries()) await openDocument(page, reference, { due_date: `1996-01-0${i + 1}` });
  await page.goto('/');
  await page.evaluate(() => {
    const presses: boolean[] = [];
    Object.assign(window, { presses });
    window.addEventListener('keydown', (e) => { if (e.key === 'Enter') presses.push(e.defaultPrevented); });
  });
  await page.getByRole('button', { name: `Claim ${today[0]}` }).focus();
  await page.keyboard.down('Enter');
  await expect(page.locator('li a:focus')).toContainText(today[1]);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect(await page.evaluate(() => (window as unknown as { presses: boolean[] }).presses), 'the first press works, its repeat does not').toEqual([false, true]);
  await expect(page.getByRole('status').filter({ hasText: `You picked up ${today[0]}` })).toBeVisible();
  await expect(page.locator('li a:focus')).toContainText(today[1]);
  expect(new URL(page.url()).pathname, 'still on Today').toBe('/');
});

test('Ctrl+Z presses the Undo a message offers, once for a held key, and not from a field or behind a dialog', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const tag = unique('TAKE-BACK-');
  const ids: string[] = [];
  for (const n of [1, 2]) {
    const made = await page.request.post('/api/work/items', { headers: { 'x-vantage-client': '1' }, data: { unit_id: 'G8', title: 'Synthetic take back check', reference: `${tag}-${n}`, due_date: `2026-01-0${n}` } });
    expect(made.ok(), await made.text()).toBeTruthy();
    ids.push((await made.json()).id);
  }
  const held = () => Promise.all(ids.map(async (id) => Boolean((await (await page.request.get(`/api/work/items/${id}`)).json()).item.claimed_by)));
  const released: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/release')) released.push(r.url()); });
  await page.goto('/work/queue');
  const search = page.getByLabel('Search the queue');
  // The rows take no key until the list for these words is in.
  await Promise.all([page.waitForResponse((r) => r.url().includes(`q=${tag}`)), search.fill(tag)]);
  await expect(page.locator('tr[data-index]')).toHaveCount(2);
  const rows = page.getByRole('region', { name: 'Work queue rows' });
  await expect(rows).not.toHaveAttribute('aria-busy');
  await rows.focus();
  const message = (text: string) => page.getByRole('status').filter({ hasText: text });
  await page.keyboard.press('c');
  await expect(message(`You picked up ${tag}-1.`)).toBeVisible();
  await page.keyboard.press('j');
  await page.keyboard.press('c');
  // The key is written on the newest of them alone, which is the one it presses.
  await expect(message(`You picked up ${tag}-2.`).getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-keyshortcuts', 'Control+Z');
  await expect(message(`You picked up ${tag}-2.`).getByText('Ctrl+Z')).toBeVisible();
  await expect(message(`You picked up ${tag}-1.`).getByText('Ctrl+Z')).toHaveCount(0);

  // In a field it is the browser's own: the typing is undone, and both documents stay.
  await search.focus();
  await page.keyboard.type('x');
  await expect(search).toHaveValue(`${tag}x`);
  await page.keyboard.press('Control+z');
  await expect(search).toHaveValue(tag);
  await page.keyboard.press('Escape');
  await expect(search).not.toBeFocused();
  // A dialog is its own place. This one lists the key.
  await page.keyboard.press('?');
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list.getByRole('listitem').filter({ hasText: 'Undo, while a message offers it' })).toContainText('Ctrl+Z');
  // The message does not show a key that presses nothing from here.
  await expect(page.locator('[data-toasts] kbd')).toBeHidden();
  await page.keyboard.press('Control+z');
  // Nor with the focus gone from the dialog to the page behind it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(page.locator('[data-toasts] kbd')).toBeVisible();
  expect(released, 'nothing is taken back yet').toEqual([]);

  // Held down, it takes back the newest and leaves the one before it.
  await page.keyboard.down('Control');
  for (let n = 0; n < 3; n += 1) await page.keyboard.down('z');
  await page.keyboard.up('z');
  await page.keyboard.up('Control');
  await expect(message(`${tag}-2 is back in the queue.`)).toBeVisible();
  expect(await held()).toEqual([true, false]);
  await page.keyboard.press('Control+z');
  await expect(message(`${tag}-1 is back in the queue.`)).toBeVisible();
  expect(await held()).toEqual([false, false]);
  // No message offers anything now.
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  expect(released).toHaveLength(2);
});

test('a key held to open a menu or a list of choices opens it and chooses nothing in it', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const reference = unique('MENUHOLD-');
  const { id } = await openDocument(page, reference);
  await page.goto('/work/queue?view=open');
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByText('1 document in this view.')).toBeVisible();
  const holder = page.getByRole('button', { name: `Held by Nobody. Assign ${reference}` });
  await expect(holder).toBeEnabled();
  // The names are read the first time. Opened again, the menu opens at the first of them.
  await holder.click();
  const first = page.getByRole('menuitem').first();
  await expect(first).toBeVisible();
  await page.keyboard.press('Escape');
  for (const key of ['Enter', 'Space']) {
    await expect(holder).toBeFocused();
    await page.keyboard.down(key);
    await expect(first).toBeFocused();
    await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(first, `${key}, held, leaves the menu open`).toBeFocused();
    await page.keyboard.press('Escape');
  }
  expect((await (await page.request.get(`/api/work/items/${id}`)).json()).item.claimed_by, 'nobody was given the document').toBeNull();
  // Held while the names are still being read, Space is no letter of a name either: pressed anew at once, it chooses.
  const names = await holdAnswer(page, /\/api\/work\/bulk\/candidates$/);
  await page.reload();
  // A search is kept out of the address, so the page comes back with every document in it.
  await page.getByLabel('Search the queue').fill(reference);
  await expect(page.getByText('1 document in this view.')).toBeVisible();
  await expect(holder).toBeEnabled();
  await holder.focus();
  await page.keyboard.down('Space');
  await expect(page.getByText('Loading who can take it…')).toBeVisible();
  names();
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await expect(first).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('menu')).toHaveCount(0);

  await page.goto('/record/timeline');
  const choices = page.getByRole('listbox');
  await page.getByRole('combobox', { name: 'Period' }).focus();
  await page.keyboard.down('Enter');
  await expect(choices.locator('[role="option"]:focus')).toHaveCount(1);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(choices, 'held, it leaves the list open').toBeVisible();
  await page.keyboard.down('Enter');
  await expect(choices, 'pressed anew, it chooses').toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Period' })).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(choices, 'and held on, it does not open the list again').toHaveCount(0);
});

test('a key held to open the list of views, or Search, chooses nothing in it', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const short = unique('VH').toUpperCase();
  const created = await page.request.post('/api/org/units', { headers: H, data: { name: `Views Team ${short}`, short_name: short, parent_id: 'G8' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.goto('/work/queue');
  const switcher = page.getByTestId('view-switcher');
  await expect(switcher).toContainText('G8');
  const views = page.getByRole('listbox', { name: 'Views' });
  await switcher.focus();
  await page.keyboard.down('Enter');
  await expect(views.getByRole('option', { selected: true })).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(views.getByRole('option', { selected: true }), 'held, it leaves the list open').toBeFocused();
  await page.keyboard.down('Enter');
  await expect(switcher, 'pressed anew, it chooses').toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(views, 'and held on, it does not open the list again').toHaveCount(0);

  const palette = page.getByRole('dialog', { name: 'Search and jump' });
  await page.locator('[data-tutorial="search"]').focus();
  await page.keyboard.down('Enter');
  await expect(palette.getByRole('combobox')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(palette, 'the first result is not opened').toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette, 'pressed anew, it opens it').toHaveCount(0);
});

test('a key held to open the bell opens it and marks nothing read', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const notice = { id: 'held', kind: 'system', group: 'operations', title: 'Synthetic held notice', message: null, label: null, action_url: '/work/queue', count: null, org_name: null, read_at: null as string | null, created_at: '2026-08-03T12:00:00.000Z' };
  let marked = 0;
  await page.route(/\/api\/me\/notifications\?/, (route) => route.fulfill({ json: { rows: [notice], unread: notice.read_at ? 0 : 1, next_cursor: null } }));
  await page.route(/\/api\/me\/notifications\/read-all$/, (route) => { marked += 1; notice.read_at = '2026-08-03T12:01:00.000Z'; return route.fulfill({ json: { ok: true, updated: 1 } }); });
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Notifications, 1 unread' }).focus();
  await page.keyboard.down('Enter');
  const bell = page.getByRole('dialog', { name: 'Notifications' });
  const all = bell.getByRole('button', { name: 'Mark all read' });
  await expect(bell.locator(':focus').or(bell.and(page.locator(':focus')))).toHaveCount(1);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(bell).toContainText('Synthetic held notice');
  expect(marked, 'held, it marks nothing read').toBe(0);
  await expect(bell, 'the bell itself has focus, so its name is read before what it holds').toBeFocused();
  await page.keyboard.press('Tab');
  await expect(all, 'the first Tab goes to Mark all read').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(all).toHaveCount(0);
  expect(marked).toBe(1);
  await expect(bell).toBeFocused();
});

test('a figure among joined tiles draws its focus ring inside its own edge, where nothing covers it', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title: unique('Synthetic tile '), date: instanceDay(), quantity: 3, status: 'completed', dollar_amount: 1200, dollar_type: 'reviewed' } });
  expect(made.status(), await made.text()).toBe(201);
  await page.goto('/reports/analysis');
  // One of the headline figures, and one tracked on its own, which stands in a wrapper for its explanation.
  for (const tile of [page.locator('.hairline-grid > button').first(), page.locator('.hairline-grid > span > button').first()]) {
    await tile.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(tile).toBeFocused();
    // The grid cuts off what is drawn outside it, and the next tile is drawn over what stands between the two.
    const ring = await tile.evaluate((el) => { const s = getComputedStyle(el); return { width: parseFloat(s.outlineWidth), offset: parseFloat(s.outlineOffset) }; });
    expect(ring.width).toBeGreaterThanOrEqual(2);
    expect(ring.offset).toBeLessThanOrEqual(-ring.width);
  }
});

test('a row that leaves Today takes no focus from someone who has moved on', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const reference = unique('MOVED-');
  await openDocument(page, reference, { due_date: '1999-01-01' });
  await page.goto('/');
  const claim = await held(page, /\/api\/work\/items\/[^/]+\/claim$/);
  const button = page.getByRole('button', { name: `Claim ${reference}` });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => claim.sent).toBe(1);
  const find = page.getByRole('main').getByRole('button', { name: 'Find work' });
  await find.focus();
  claim.go();
  await expect(button).toHaveCount(0);
  await expect(find).toBeFocused();
});

test('a recorded step whose next one has no field puts focus on that step’s heading', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const { id } = await openDocument(page, unique('LAST-'));
  const entry = (data: Record<string, unknown>) => ['entries', data] as const;
  const verified = (step: string, check: string) => entry({ kind: 'verification', step, check, result: 'verified', reference: 'SYN-1' });
  for (const [path, data] of [
    ['procedure', { key: 'feeder_reject' }], ['claim', {}],
    ...[['document_number', 'SYN-1'], ['feeder_system', 'dts'], ['reject_text', 'Synthetic reject']].map(([field, value_text]) => entry({ kind: 'observation', step: 'identify', field, value_text })),
    entry({ kind: 'decision', step: 'cause', decision: 'reject_cause', choice: 'data_mismatch', rationale: 'Synthetic cause.' }),
    entry({ kind: 'action_submitted', step: 'correct_data', reference: 'SYN-1' }),
    entry({ kind: 'external_event', step: 'correct_data', event: 'effective', system: 'DAI', reference: 'SYN-1' }),
    verified('verify_transaction', 'transaction_posted'),
  ] as const) {
    const res = await page.request.post(`/api/work/items/${id}/${path}`, { headers: H, data });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  }
  await page.goto(`/work/items/${id}`);
  const last = page.getByRole('region', { name: /^Step: Verify/ });
  await last.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Verified', exact: true }).click();
  await expect(last.getByRole('combobox'), 'the choice gives the focus back to its box').toBeFocused();
  await last.getByLabel('What you checked').fill('SYN-2');
  await last.getByRole('button', { name: 'Record the verification' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Step: Resolve' }).getByRole('heading', { name: 'Resolve', exact: true })).toBeFocused();
});

test('who can see an entry is one Tab stop, moves with the arrow keys, marks the choice, and keeps the unit chosen', async ({ page, request, browser }) => {
  await ensureSetup(request);
  const leader = await browser.newContext();
  try {
    const lead = await leader.newPage();
    await loginAs(lead, OPERATOR.username);
    const short = unique('RC').toUpperCase();
    const made = await lead.request.post('/api/org/units', { headers: H, data: { name: `Choice Team ${short}`, short_name: short, parent_id: 'G8' } });
    expect(made.ok(), await made.text()).toBeTruthy();
    const team = ((await made.json()) as { id: string }).id;
    await registerAs(page, unique('chooser'));
    await joinUnit(lead.request, page.request);
    await joinUnit(lead.request, page.request, team);

    await page.goto('/career/training');
    await page.getByRole('button', { name: 'New training' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New training' });
    const group = dialog.getByRole('radiogroup', { name: 'Visibility' });
    const onlyMe = group.getByRole('radio', { name: /^Only me/ });
    const share = group.getByRole('radio', { name: /^Share with unit/ });
    await expect(onlyMe).toHaveAttribute('aria-checked', 'true');
    await onlyMe.focus();
    await page.keyboard.press('ArrowRight');
    await expect(share).toBeFocused();
    await expect(share).toHaveAttribute('aria-checked', 'true');
    await expect(onlyMe).toHaveAttribute('aria-checked', 'false');
    // The choice is marked by a check as well as by its colours.
    await expect(share.locator('svg.lucide-check')).toBeVisible();
    await expect(onlyMe.locator('svg.lucide-check')).toHaveCount(0);

    // The unit chosen is still the one shared with after a look at the other choice.
    const unit = dialog.getByRole('combobox', { name: 'Unit' });
    await unit.click();
    await page.getByRole('option', { name: short }).click();
    await expect(unit, 'the choice gives the focus back to its box').toBeFocused();
    await share.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(onlyMe).toBeFocused();
    await expect(unit).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(share, 'round from the first to the last').toBeFocused();
    await expect(unit).toHaveText(short);

    // One Tab leaves the group, and one comes back to the choice made.
    await page.keyboard.press('Tab');
    await expect(unit).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(share).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(group.locator(':focus')).toHaveCount(0);
  } finally { await leader.close(); }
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
  expect(showsFocus(await focused(page)), 'the field to fix shows it has focus').toBeTruthy();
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
  expect(showsFocus(await focused(page)), 'the view the arrow key moved to shows it has focus').toBeTruthy();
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

  // The pointer rests in the middle of the list, where opening Search often leaves it, while the arrow keys move on past
  // the fold. The list then slides other results under it, and the browser tells each that the pointer has entered it:
  // only a pointer that moves takes the highlight.
  const rest = await list.evaluate((el) => {
    el.scrollTop = 0;
    const row = el.children[3] as HTMLElement;
    const at = row.getBoundingClientRect();
    return { id: row.id, x: at.left + at.width / 2, y: at.top + at.height / 2 };
  });
  await page.mouse.move(rest.x, rest.y);
  await expect(search).toHaveAttribute('aria-activedescendant', rest.id);
  const ids = await list.getByRole('option').evaluateAll((rows) => rows.map((row) => row.id));
  const under = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[role="option"]')?.id, rest);
  for (let press = 1; press <= 10; press += 1) {
    await page.keyboard.press('ArrowDown');
    // The browser works out what is under the pointer again a moment after the list has scrolled.
    await page.waitForTimeout(150);
    await expect(search, `the result highlighted over a resting pointer, press ${press}`).toHaveAttribute('aria-activedescendant', ids[3 + press], { timeout: 1000 });
    await expect(await highlighted()).toBeInViewport({ ratio: 1 });
  }
  const slid = await under();
  expect(slid, 'the arrow keys slid another result under the pointer').not.toBe(rest.id);
  // The pointer moves within that result, and takes the highlight again.
  await page.mouse.move(rest.x + 5, rest.y);
  await expect(search).toHaveAttribute('aria-activedescendant', slid ?? '');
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

test('in Search, another list of the same length starts at its top too, so Enter never opens a result nobody chose', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // Three results for either search, none of them the same. What other tests have made is searched too, and their names end
  // in letters and digits drawn from the clock: the mark keeps those out.
  await page.route('**/api/search?*', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ json: { results: [1, 2, 3].map((n) => ({ type: 'activity', id: `${q}-${n}`, title: `Example ${q} ${n}`, subtitle: null, to: `/records/${q}-${n}` })) } });
  });
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search' });
  await expect(search).toBeFocused();
  const options = page.getByRole('listbox').getByRole('option');
  await page.keyboard.type('z~');
  await expect(options.first()).toHaveAttribute('id', 'activity-z~-1');
  const length = await options.count();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', 'activity-z~-3');
  await page.keyboard.type('x');
  await expect(options.first()).toHaveAttribute('id', 'activity-z~x-1');
  expect(await options.count(), 'the new list is as long as the one before').toBe(length);
  await expect(search, 'the highlight is on the first of the new results').toHaveAttribute('aria-activedescendant', 'activity-z~x-1');
  await page.keyboard.press('Enter');
  await expect(page, 'and Enter opens that one').toHaveURL(/\/records\/z~x-1$/);
});

test('in Search, Enter waits for the answer to the words in the box, and opens at once a result the arrow keys reached', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  // The shorter search is answered at once, the longer one when the test says so, as on a slow connection.
  let answer = () => {};
  const waiting = new Promise<void>((resolve) => { answer = resolve; });
  await page.route('**/api/search?*', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (q === 'z~x') await waiting;
    await route.fulfill({ json: { results: [1, 2].map((n) => ({ type: 'activity', id: `${q}-${n}`, title: `Example ${q} ${n}`, subtitle: null, to: `/records/${q}-${n}` })) } }).catch(() => undefined);
  });
  const search = page.getByRole('combobox', { name: 'Search' });
  const options = page.getByRole('listbox').getByRole('option');
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('z~');
  await expect(options.first()).toHaveAttribute('id', 'activity-z~-1');
  await page.keyboard.type('x');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page, 'a result the reader moved to opens at once').toHaveURL(/\/records\/z~-2$/);

  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('z~');
  await expect(options.first()).toHaveAttribute('id', 'activity-z~-1');
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await expect(search, 'Search stays open: nothing listed answers these words yet').toBeFocused();
  answer();
  await expect(options.first()).toHaveAttribute('id', 'activity-z~x-1');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/records\/z~x-1$/);

  // What is not an answer waits for none: an action for the words in the box runs at once, with the search still out.
  let out = false;
  await page.route('**/api/search?*', async () => { out = true; await new Promise(() => undefined); });
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('z~x y~z');
  await expect(options.first()).toHaveText(/Log activity: “z~x y~z”/);
  await expect.poll(() => out).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Log activity' }).getByLabel('What did you do?')).toHaveValue('z~x y~z');
});

test('in Search, a search that fails says so and can be tried again, and one that finds nothing does not', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  let down = true;
  await page.route('**/api/search?*', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (down) return route.abort();
    return route.fulfill({ json: { results: q === 'M6700126EX041' ? [{ type: 'activity', id: 'found', title: 'Example found', subtitle: null, to: '/records/found' }] : [] } });
  });
  const search = page.getByRole('combobox', { name: 'Search' });
  const palette = page.getByRole('dialog', { name: 'Search and jump' });
  const options = page.getByRole('listbox').getByRole('option');
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();
  await page.keyboard.type('M6700126EX041');
  await expect(palette.getByRole('status')).toHaveText('Cannot reach the Vantage server. Check your connection.');
  await expect(options.first(), 'the highlight stays on the first of what is listed').toHaveAttribute('aria-selected', 'true');
  down = false;
  await palette.getByRole('button', { name: 'Try again' }).click();
  await expect(options.first()).toHaveAttribute('id', 'activity-found');
  await expect(palette.getByRole('status')).toBeEmpty();
  await expect(search, 'the keyboard is back in the box').toBeFocused();

  // Nothing found is an answer: no failure is shown for it, nor for words typed after a failure.
  const empty = page.waitForResponse((r) => r.url().includes('q=M6700126EX042'));
  await search.fill('M6700126EX042');
  await empty;
  await expect(page.locator('#activity-found')).toHaveCount(0);
  await expect(palette.getByRole('status')).toBeEmpty();
  await expect(palette.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  // A failed search has been answered, so Enter still opens what is listed, and not what the search before it found.
  await search.fill('M6700126EX041');
  await expect(options.first()).toHaveAttribute('id', 'activity-found');
  down = true;
  await search.fill('reports');
  await expect(palette.getByRole('status')).toContainText('Cannot reach the Vantage server.');
  await page.keyboard.press('Enter');
  await expect(palette).toHaveCount(0);
});

test('hiding a card on Today moves focus to what follows it', async ({ page, request }) => {
  await ensureSetup(request);
  await page.route('**/api/me/welcome', (route) => route.fulfill({ json: { messages: ['A', 'B'].map((n) => ({ orgId: `ORG-${n}`, orgName: `Example ${n}`, message: 'Start with Today.', updatedAt: '2026-01-05T12:00:00.000Z' })) } }));
  await registerAs(page, unique('hider'));
  await page.goto('/');
  const list = page.getByRole('region', { name: 'Your first week' });
  await expect(list).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Needs you', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Hide the message from Example A' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'From Example A' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'From Example B' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Hide the message from Example B' }), 'and Tab goes on from there').toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Your first week' })).toBeFocused();
  await list.getByRole('button', { name: 'Hide the first-week list' }).press('Enter');
  await expect(list).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Needs you', exact: true })).toBeFocused();
});

test('in a list of people, the arrow keys keep the highlighted person in view, and a resting pointer does not take the highlight back', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const made = await page.request.post('/api/records/tasks', { headers: H, data: { title: unique('Synthetic people check '), visibility: 'unit', unit_id: 'G8' } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = (await made.json()) as { id: string };
  // As many people as the server ever lists at once: more than the list shows.
  const people = Array.from({ length: 10 }, (_, i) => ({ id: `person-${i + 1}`, username: `example${i + 1}`, name: `Example ${i + 1}`, rank: null }));
  await page.route(/\/api\/records\/tasks\/[^/]+\/people\?/, (route) => route.fulfill({ json: { people, more: false } }));
  for (const [width, height] of [[1366, 768], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/records/tasks/${id}`);
    await page.locator('label').filter({ hasText: 'Ask a question' }).click();
    const whom = page.getByRole('combobox', { name: 'Ask whom' });
    const list = page.getByRole('listbox', { name: 'Ask whom' });
    const options = list.getByRole('option');
    await whom.focus();
    await page.keyboard.press('ArrowDown');
    await expect(options).toHaveCount(10);
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight), 'more people than the list shows at once').toBeTruthy();
    const ids = await options.evaluateAll((rows) => rows.map((row) => row.id));
    /** The person the field names is the one expected, and all of their row can be seen, clear of the header and the tab bar. */
    const named = async (at: number, press: string) => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await expect(whom, press).toHaveAttribute('aria-activedescendant', ids[at], { timeout: 1000 });
      await expect(options.nth(at), press).toBeInViewport({ ratio: 1 });
      expect(await options.nth(at).evaluate((el) => {
        const row = el.getBoundingClientRect();
        return [row.top + 2, row.bottom - 2].every((y) => el.contains(document.elementFromPoint(row.left + row.width / 2, y)));
      }), `${press}: nothing is drawn over it`).toBe(true);
    };
    for (let press = 1; press <= 10; press += 1) {
      await page.keyboard.press('ArrowDown');
      await named(press - 1, `${width} px, ArrowDown press ${press}`);
    }
    // Down from the last goes to the first, and Up from the first to the last.
    await page.keyboard.press('ArrowDown');
    await named(0, `${width} px, round to the first`);
    await page.keyboard.press('ArrowUp');
    await named(9, `${width} px, back to the last`);

    // Rows slide under a pointer left resting on the list: only one that moves takes the highlight.
    await page.keyboard.press('ArrowDown');
    const spot = await options.nth(2).evaluate((el) => { const at = el.getBoundingClientRect(); return { x: at.left + at.width / 2, y: at.top + at.height / 2 }; });
    await page.mouse.move(spot.x, spot.y);
    await expect(whom).toHaveAttribute('aria-activedescendant', ids[2]);
    for (let press = 1; press <= 7; press += 1) {
      await page.keyboard.press('ArrowDown');
      // The browser works out what is under the pointer again a moment after the list has scrolled.
      await page.waitForTimeout(150);
      await named(2 + press, `${width} px, over a resting pointer, press ${press}`);
    }
    await page.mouse.move(0, 0);
  }
});

/**
 * The ring of the control that has focus: how wide it is, and how much of one side is cut off by a box that scrolls or
 * hides what is outside it, or by the edge of the window.
 */
const ringOf = (page: Page) => page.evaluate(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const el = document.activeElement as HTMLElement;
  const at = el.getBoundingClientRect();
  let ring = getComputedStyle(el);
  let [left, top, width, height] = [at.left, at.top, at.width, at.height];
  if (ring.outlineStyle === 'none') {
    ring = getComputedStyle(el, '::before');
    [left, top, width, height] = [at.left + el.clientLeft + parseFloat(ring.left), at.top + el.clientTop + parseFloat(ring.top), parseFloat(ring.width), parseFloat(ring.height)];
  }
  const drawn = ring.outlineStyle === 'none' ? 0 : parseFloat(ring.outlineWidth);
  const out = drawn + parseFloat(ring.outlineOffset);
  let cut = Math.max(out - left, left + width + out - innerWidth);
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    const edge = box.getBoundingClientRect();
    const [x, y] = [edge.left + box.clientLeft, edge.top + box.clientTop];
    if (overflowX !== 'visible') cut = Math.max(cut, x - (left - out), left + width + out - (x + box.clientWidth));
    if (overflowY !== 'visible' && overflowY !== 'clip') cut = Math.max(cut, y - (top - out), top + height + out - (y + box.clientHeight));
  }
  return { name: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || el.tagName, drawn, cut: Math.max(0, Math.round(cut * 10) / 10) };
});

test('on a phone, the ring of the control that has focus is whole and in sight: in a strip of pages, a row of filters, a list in a card', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const title = unique('Synthetic ring check');
  const made = await page.request.post('/api/records/activities', { headers: H, data: { title, date: instanceDay() } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const { id } = await openDocument(page, unique('RINGS-'));
  expect((await page.request.post(`/api/work/items/${id}/procedure`, { headers: H, data: { key: 'feeder_reject' } })).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  const wrong: string[] = [];
  /** Tabs from one control to another and reads the ring at every stop on the way. */
  const read = async (from: Locator, to: Locator) => {
    await from.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    for (let i = 0; ; i += 1) {
      const { name, drawn, cut } = await ringOf(page);
      if (drawn < 2 || cut > 0.5) wrong.push(`${new URL(page.url()).pathname} ${name}: ${drawn} px wide, ${cut} px of a side cut off`);
      if (await to.evaluate((el) => el === document.activeElement)) return;
      expect(i, 'the way from one to the other is short').toBeLessThan(60);
      await page.keyboard.press('Tab');
    }
  };
  await page.goto('/record/timeline');
  await read(page.getByRole('navigation', { name: 'Records pages' }).getByRole('link').first(), page.getByRole('main').getByRole('link', { name: title }).first());
  await page.goto('/work/queue');
  const whose = page.getByRole('group', { name: 'Whose work' }).getByRole('button');
  await read(whose.first(), whose.last());
  // A strip of choices, links that fill a card, and the first notice in the bell's list: each box cuts off what is outside it.
  const choice = page.getByRole('tablist', { name: 'Whose duty' }).getByRole('tab', { selected: true });
  await page.goto('/record/duty');
  await read(choice, choice);
  const procedures = page.getByRole('main').locator('a[href^="/work?procedure="]');
  await page.goto('/');
  await read(procedures.first(), procedures.last());
  await page.route(/\/api\/me\/notifications\?/, (route) => route.fulfill({ json: { rows: [{ id: 'ring', kind: 'system', group: 'operations', title: 'Synthetic ring notice', message: null, label: null, action_url: '/work/queue', count: null, org_name: null, read_at: '2026-08-03T12:00:00.000Z', created_at: '2026-08-03T12:00:00.000Z' }], unread: 0, next_cursor: null } }));
  await page.goto('/work/queue');
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  const notice = page.getByRole('dialog', { name: 'Notifications' }).getByRole('link', { name: /^Synthetic ring notice/ });
  await read(notice, notice);
  expect(wrong).toEqual([]);
});

test('a list of links taller than the window, beside its page, shows the link that has focus', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/changes');
  const links = page.getByRole('navigation', { name: 'On this page' }).getByRole('link');
  await links.first().focus();
  await page.keyboard.press('Tab');
  await links.last().focus();
  await expect(links.last()).toBeInViewport({ ratio: 1 });
});
