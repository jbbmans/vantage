import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCENTS, DEFAULT_ACCENT } from '../../shared/constants.ts';

// The colour tokens are the design system's (src/styles/index.css). A token is a bare "r g b" triple, and each accent
// repaints the canvas and the two surfaces under it, so a status colour has to read on every palette, not only on white.
const CSS = readFileSync(new URL('../../src/styles/index.css', import.meta.url), 'utf8');
type Rgb = [number, number, number];
type Palette = Record<string, Rgb>;

function tokens(body: string): Palette {
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(\d+) (\d+) (\d+)/g)].map((m) => [m[1], [+m[2], +m[3], +m[4]] as Rgb]));
}
function rule(selector: RegExp): Palette {
  const m = CSS.match(new RegExp(`^\\s*${selector.source}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(m, `index.css has a rule for ${selector.source}`);
  return tokens(m[1]);
}

const linear = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]: Rgb) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
/** The WCAG contrast ratio of two opaque colours. */
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** A colour at an opacity over a background, as a tinted badge fill is painted. */
const over = (fg: Rgb, bg: Rgb, alpha: number) => fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha))) as Rgb;

/** Every accent's canvas, surface and surface-2 in one theme, falling back to the theme's own where an accent keeps them. */
function grounds(theme: 'light' | 'dark') {
  const base = theme === 'light' ? rule(/:root, \[data-theme='light'\]/) : rule(/\[data-theme='dark'\]/);
  return ACCENTS.map(({ id }) => {
    const own = id === 'cobalt' ? {} : theme === 'light'
      ? rule(new RegExp(`\\[data-accent='${id}'\\]`))
      : rule(new RegExp(`\\[data-theme='dark'\\]\\[data-accent='${id}'\\]`));
    const palette = { ...base, ...own };
    return { id, palette, grounds: (['canvas', 'surface', 'surface-2'] as const).map((name) => ({ name, rgb: palette[name] })) };
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`warn reads at 4.5:1 as text and as a warn badge on every ${theme} palette`, () => {
    for (const { id, palette, grounds: under } of grounds(theme)) {
      const warn = palette.warn;
      assert.ok(warn, `${theme} ${id} has a warn colour`);
      for (const { name, rgb } of under) {
        assert.ok(rgb, `${theme} ${id} has ${name}`);
        const text = contrast(warn, rgb);
        // A Badge in the warn tone is bg-warn/10 text-warn, so its text sits on warn at a tenth over the ground.
        const badge = contrast(warn, over(warn, rgb, 0.1));
        assert.ok(text >= 4.5, `${theme} ${id}: warn on ${name} is ${text.toFixed(2)}:1`);
        assert.ok(badge >= 4.5, `${theme} ${id}: a warn badge on ${name} is ${badge.toFixed(2)}:1`);
      }
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`good, bad and info read at 4.5:1 as text and as badges on every ${theme} palette`, () => {
    for (const { id, palette, grounds: under } of grounds(theme)) {
      for (const tone of ['good', 'bad', 'info']) {
        const rgb = palette[tone];
        assert.ok(rgb, `${theme} ${id} has a ${tone} colour`);
        for (const ground of under) {
          const text = contrast(rgb, ground.rgb);
          // As with warn: a Badge is its tone on a tenth of it, over whatever it stands on.
          const badge = contrast(rgb, over(rgb, ground.rgb, 0.1));
          assert.ok(text >= 4.5, `${theme} ${id}: ${tone} on ${ground.name} is ${text.toFixed(2)}:1`);
          assert.ok(badge >= 4.5, `${theme} ${id}: a ${tone} badge on ${ground.name} is ${badge.toFixed(2)}:1`);
        }
      }
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`the edge of a field and an off switch reads at 3:1 on every ${theme} palette`, () => {
    for (const { id, palette, grounds: under } of grounds(theme)) {
      assert.ok(palette.control, `${theme} ${id} has a colour for the edge of a control`);
      for (const { name, rgb } of under) {
        const edge = contrast(palette.control, rgb);
        assert.ok(edge >= 3, `${theme} ${id}: a control's edge on ${name} is ${edge.toFixed(2)}:1`);
      }
      // Under the pointer the edge takes the muted text's colour, which stands further out.
      const [rest, hover] = [contrast(palette.control, palette.surface), contrast(palette['ink-3'], palette.surface)];
      assert.ok(hover > rest, `${theme} ${id}: a field under the pointer (${hover.toFixed(2)}:1) stands out more than one at rest (${rest.toFixed(2)}:1)`);
    }
  });
}

test('mail and the public page use the application’s light green', () => {
  const good = `#${rule(/:root, \[data-theme='light'\]/).good.map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  const mail = readFileSync(new URL('../../server/services/mailLayout.ts', import.meta.url), 'utf8');
  const site = readFileSync(new URL('../../src/pages/PublicSite.css', import.meta.url), 'utf8');
  assert.equal(mail.match(/good: '(#[0-9A-F]{6})'/)?.[1], good);
  assert.equal(site.match(/--t-green: (#[0-9A-F]{6});/)?.[1], good);
});

test('the Accessibility page gives the contrast figures the palette generator holds and every palette meets', () => {
  const page = readFileSync(new URL('../../src/pages/public/TrustPages.tsx', import.meta.url), 'utf8');
  const generator = readFileSync(new URL('../../scripts/palettes.mjs', import.meta.url), 'utf8');
  const body = Number(page.match(/body text ([\d.]+):1 or better/)?.[1]);
  const muted = Number(page.match(/muted text at least ([\d.]+):1 on every surface/)?.[1]);
  // The body figure holds for the surfaces the sentence names beside it, and for every surface when it names none.
  const named = /body text [\d.]+:1 or better on the page and on cards,/.test(page) ? ['canvas', 'surface'] : ['canvas', 'surface', 'surface-2', 'surface-3'];
  assert.equal(body, Number(generator.match(/need\(n\.ink, n\.surface, ([\d.]+),/)?.[1]), 'body text: the page and the generator name one figure');
  assert.equal(muted, Number(generator.match(/need\(n\['ink-3'\], n\[f\], ([\d.]+),/)?.[1]), 'muted text: the page and the generator name one figure, for every surface');
  for (const theme of ['light', 'dark'] as const) {
    for (const { id, palette } of grounds(theme)) {
      for (const name of named) {
        const ink = contrast(palette.ink, palette[name]);
        assert.ok(ink >= body, `${theme} ${id}: body text on ${name} is ${ink.toFixed(2)}:1`);
      }
      for (const name of ['canvas', 'surface', 'surface-2', 'surface-3']) {
        const quiet = contrast(palette['ink-3'], palette[name]);
        assert.ok(quiet >= muted, `${theme} ${id}: muted text on ${name} is ${quiet.toFixed(2)}:1`);
      }
    }
  }
});

test('every page starts in the accent Settings shows as the default', () => {
  for (const page of ['index.html', 'console.html', 'admin.html']) {
    const html = readFileSync(new URL(`../../${page}`, import.meta.url), 'utf8');
    const accent = html.match(/<html\b[^>]*\bdata-accent="([\w-]+)"/)?.[1];
    assert.equal(accent, DEFAULT_ACCENT, `${page} draws its first frame in ${accent}, but an account that never chose is on ${DEFAULT_ACCENT}`);
  }
});
