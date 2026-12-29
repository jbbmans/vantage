import { test, expect } from '@playwright/test';
import { ensureSetup, loginAs, logout, registerAs, unique, OPERATOR } from './fixtures';

const H = { 'x-vantage-client': '1' };

test('a leader switches between the whole command and a team beneath it, from the switcher, the keyboard and search', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  const short = unique('VW').toUpperCase();
  const created = await page.request.post('/api/org/units', { headers: H, data: { name: `Views Team ${short}`, short_name: short, parent_id: 'G8' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.reload();

  const switcher = page.getByTestId('view-switcher');
  await expect(switcher).toContainText('G8');
  await page.keyboard.press('v');
  const list = page.getByRole('listbox', { name: 'Views' });
  await expect(list).toBeVisible();
  await expect(list.getByRole('option', { name: /G8.*Whole command/ })).toHaveAttribute('aria-selected', 'true');
  await list.getByRole('option', { name: new RegExp(short) }).click();
  await expect(list).toBeHidden();
  await expect(switcher).toContainText(short);

  await page.goto('/team');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(short);
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Roster' }), 'a full view offers its roster').toBeVisible();

  await page.keyboard.press('Control+k');
  await page.keyboard.type('view G8');
  await page.getByRole('option', { name: /View G8/ }).click();
  await expect(switcher).toContainText('G8');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('G8');
  await expect(page.getByRole('main').locator('.eyebrow').first()).toHaveText('Personnel · whole command');
});

test('a new Marine gets a first-week list that ticks itself off and can be put away', async ({ page }) => {
  await logout(page);
  await registerAs(page, unique('fresh'));
  const list = page.getByRole('region', { name: 'Your first week' });
  await expect(list).toBeVisible();
  await expect(list).toContainText('1 of 5 done');
  await expect(page.getByRole('link', { name: 'Personnel', exact: true })).toHaveCount(0);
  // The tick of a done step stands out from its circle (WCAG 1.4.11), which is pale green in the dark theme. Axe
  // measures text and not an icon, so its colours are read here.
  for (const [theme, accent] of [['light', 'cobalt'], ['dark', 'cobalt'], ['dark', 'scarlet']]) {
    const ratio = await list.locator('[data-done]').first().evaluate((el, [t, a]) => {
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.setAttribute('data-accent', a);
      const luminance = (color: string) => {
        const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((c) => { const s = Number(c) / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const drawn = getComputedStyle(el);
      const [x, y] = [luminance(drawn.color), luminance(drawn.backgroundColor)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    }, [theme, accent]);
    expect(ratio, `the tick on its circle in ${accent} ${theme}`).toBeGreaterThanOrEqual(3);
  }
  await list.getByRole('button', { name: 'Hide the first-week list' }).click();
  await expect(list).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your first week' })).toHaveCount(0);
});

test('every Field guide walkthrough is recorded, and none is missing words it needs', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/help?topic=walkthroughs');
  await expect(page.getByText(/^All \d+ recorded\./)).toBeVisible();
  await expect(page.getByText('Not recorded yet')).toHaveCount(0);
  expect(await page.locator('video').count()).toBeGreaterThanOrEqual(14);
  // Every film carries an English caption track, served from the site, written from what the film says.
  await expect(page.getByText('Captions have not been added to this video yet.')).toHaveCount(0);
  const tracks = await page.locator('video track[kind="captions"]').evaluateAll((els) => els.map((el) => [el.getAttribute('src'), el.getAttribute('srclang')]));
  expect(tracks.length).toBe(await page.locator('video').count());
  for (const [src, lang] of tracks) {
    expect(lang).toBe('en');
    const res = await page.request.get(src!);
    expect(res.status(), `${src} loads`).toBe(200);
    expect(await res.text(), `${src} is a caption track`).toMatch(/^WEBVTT\n/);
  }

  // The trailer leads Starting out, recorded in the current look, with every line it writes listed beside it (ADR-0036).
  await page.goto('/help?topic=start');
  const trailer = page.locator('#start #video-trailer');
  await expect(trailer.getByRole('heading', { name: 'Vantage, the trailer' })).toBeVisible();
  await expect(trailer).not.toContainText('before the current look');
  await expect(trailer).toContainText('before some names changed: a case is now a document.');
  await trailer.getByText('What the video says', { exact: true }).click();
  await expect(trailer.getByRole('listitem')).toHaveCount(16);
  await expect(trailer.getByRole('listitem').first()).toHaveText('The work gets done every day. Vantage keeps it on the record.');
  await expect(trailer.getByRole('listitem').last()).toHaveText('Unit Managers govern it. Vantage Administrators run the service.');
  await expect(page.locator('#video-ad, #video-tour')).toHaveCount(0);
});

test('the owner console explains sending from your own domain, and a leader can open a team message', async ({ page, request }) => {
  await ensureSetup(request);
  await loginAs(page, OPERATOR.username);
  await page.goto('/operator?tab=email');
  await expect(page.getByRole('heading', { name: 'Send from your own domain' })).toBeVisible();
  await expect(page.getByText('VANTAGE_EMAIL_PROVIDER=direct')).toBeVisible();

  await page.goto('/team?unit=G8');
  await page.getByRole('button', { name: 'Email the team' }).click();
  const dialog = page.getByRole('dialog', { name: /^Email / });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Marines?:|Nobody else is on this roster yet/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled();
});
