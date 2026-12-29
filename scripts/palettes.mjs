import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CSS = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles', 'index.css');

const toLin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const fromLin = (c) => { const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; return Math.round(Math.min(1, Math.max(0, v)) * 255); };
function oklch([r, g, b]) {
  const [R, G, B] = [r, g, b].map(toLin);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(a, bb)];
}
function rgb(L, C, h) {
  for (let c = C; c >= 0; c -= 0.002) { // the most colour that stays in gamut
    const a = c * Math.cos((h * Math.PI) / 180); const b = c * Math.sin((h * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3; const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3; const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s; const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s; const B = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    if ([R, G, B].every((x) => x >= -0.0005 && x <= 1.0005)) return [R, G, B].map(fromLin);
  }
  // The steps above can skip zero, and at the extremes of lightness no colour fits but grey: give the grey itself.
  const grey = fromLin(L ** 3);
  return [grey, grey, grey];
}
const lum = ([r, g, b]) => 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
const contrast = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };

// Paper (ADR-0064): warm grey ink on white, the sidebar (the rail) a quieter grey beside it, one blue. Must match the base
// blocks in index.css.
const LIGHT = { canvas: [255, 255, 255], surface: [255, 255, 255], 'surface-2': [247, 247, 245], 'surface-3': [239, 239, 237], line: [233, 233, 231], 'line-strong': [221, 220, 216], control: [140, 139, 135], ink: [55, 53, 47], 'ink-2': [74, 73, 69], 'ink-3': [107, 106, 102], rail: [247, 247, 245], 'rail-ink': [74, 73, 69], 'rail-active': [234, 234, 231], deep: [47, 47, 47], 'deep-2': [63, 63, 63] };
const DARK = { canvas: [25, 25, 25], surface: [32, 32, 32], 'surface-2': [38, 38, 38], 'surface-3': [47, 47, 47], line: [47, 47, 47], 'line-strong': [58, 58, 58], control: [116, 115, 112], ink: [230, 230, 227], 'ink-2': [195, 194, 190], 'ink-3': [163, 162, 158], rail: [32, 32, 32], 'rail-ink': [195, 194, 190], 'rail-active': [44, 44, 44], deep: [15, 15, 15], 'deep-2': [38, 38, 38] };

const TINT = { surface: 0.014, canvas: 0.009, 'surface-2': 0.012, 'surface-3': 0.016, line: 0.016, 'line-strong': 0.02, control: 0.026, ink: 0.042, 'ink-2': 0.034, 'ink-3': 0.03, rail: 0.02, 'rail-ink': 0.03, 'rail-active': 0.03, deep: 0.03, 'deep-2': 0.035 };

// Each palette names its accent, the accent's ink, its soft fill and a second accent; the marker (the page you are on, a
// key figure's rule) is the accent itself, and the signal (the one global action) is too unless the palette names one.
const PALETTES = {
  // The default: the mark's blue for action and the one global action, on Paper's warm greys.
  cobalt: { neutrals: null, light: { accent: [31, 111, 197], 'accent-ink': [255, 255, 255], 'accent-soft': [238, 244, 252], 'accent-2': [137, 99, 42], signal: [31, 111, 197], 'signal-ink': [255, 255, 255] }, dark: { accent: [111, 176, 238], 'accent-ink': [13, 26, 38], 'accent-soft': [29, 42, 54], 'accent-2': [232, 192, 111], signal: [31, 111, 197], 'signal-ink': [255, 255, 255] } },
  ocean: { hue: 222, tint: 1.25, light: { accent: [3, 105, 161], 'accent-ink': [255, 255, 255], 'accent-soft': [228, 243, 250], 'accent-2': [15, 118, 110] }, dark: { accent: [125, 200, 240], 'accent-ink': [3, 22, 30], 'accent-soft': [12, 52, 66], 'accent-2': [79, 209, 192] } },
  teal: { hue: 188, tint: 1.1, light: { accent: [15, 118, 110], 'accent-ink': [255, 255, 255], 'accent-soft': [228, 246, 243], 'accent-2': [30, 90, 200] }, dark: { accent: [94, 234, 212], 'accent-ink': [4, 30, 27], 'accent-soft': [12, 56, 52], 'accent-2': [147, 197, 253] } },
  forest: { hue: 155, tint: 1.05, light: { accent: [21, 122, 58], 'accent-ink': [255, 255, 255], 'accent-soft': [231, 245, 236], 'accent-2': [15, 108, 110] }, dark: { accent: [110, 231, 183], 'accent-ink': [4, 32, 20], 'accent-soft': [16, 56, 38], 'accent-2': [94, 234, 212] } },
  olive: { hue: 128, tint: 0.85, light: { accent: [56, 94, 56], 'accent-ink': [255, 255, 255], 'accent-soft': [233, 243, 233], 'accent-2': [146, 91, 4] }, dark: { accent: [141, 200, 141], 'accent-ink': [10, 32, 10], 'accent-soft': [28, 54, 30], 'accent-2': [225, 182, 110] } },
  coyote: { hue: 62, tint: 0.8, light: { accent: [133, 88, 40], 'accent-ink': [255, 255, 255], 'accent-soft': [247, 239, 229], 'accent-2': [15, 108, 100] }, dark: { accent: [226, 190, 142], 'accent-ink': [40, 24, 8], 'accent-soft': [60, 44, 26], 'accent-2': [125, 211, 196] } },
  desert: { hue: 82, tint: 0.85, light: { accent: [128, 92, 10], 'accent-ink': [255, 255, 255], 'accent-soft': [249, 242, 222], 'accent-2': [29, 78, 216] }, dark: { accent: [234, 205, 138], 'accent-ink': [42, 30, 4], 'accent-soft': [62, 50, 22], 'accent-2': [147, 197, 253] } },
  ember: { hue: 55, tint: 0.95, light: { accent: [175, 72, 12], 'accent-ink': [255, 255, 255], 'accent-soft': [253, 238, 228], 'accent-2': [146, 91, 4] }, dark: { accent: [255, 162, 106], 'accent-ink': [44, 16, 2], 'accent-soft': [66, 34, 18], 'accent-2': [225, 182, 110] } },
  scarlet: { hue: 22, tint: 1.05, light: { accent: [182, 26, 26], 'accent-ink': [255, 255, 255], 'accent-soft': [253, 235, 234], 'accent-2': [146, 91, 4] }, dark: { accent: [255, 138, 138], 'accent-ink': [46, 8, 8], 'accent-soft': [62, 27, 27], 'accent-2': [225, 182, 110] } },
  rose: { hue: 355, tint: 1.0, light: { accent: [190, 24, 93], 'accent-ink': [255, 255, 255], 'accent-soft': [253, 234, 243], 'accent-2': [109, 40, 217] }, dark: { accent: [249, 168, 212], 'accent-ink': [48, 6, 26], 'accent-soft': [70, 22, 44], 'accent-2': [196, 181, 253] } },
  violet: { hue: 295, tint: 1.1, light: { accent: [109, 40, 217], 'accent-ink': [255, 255, 255], 'accent-soft': [241, 236, 254], 'accent-2': [15, 118, 110] }, dark: { accent: [196, 181, 253], 'accent-ink': [26, 10, 56], 'accent-soft': [44, 32, 82], 'accent-2': [94, 234, 212] } },
  steel: { hue: 250, tint: 0.3, light: { accent: [60, 78, 102], 'accent-ink': [255, 255, 255], 'accent-soft': [236, 240, 246], 'accent-2': [90, 103, 125] }, dark: { accent: [165, 187, 214], 'accent-ink': [14, 26, 42], 'accent-soft': [36, 52, 72], 'accent-2': [143, 160, 182] } },
};

function neutrals(base, p, dark) {
  if (!p.hue && p.hue !== 0) return { ...base };
  const out = {};
  for (const [role, value] of Object.entries(base)) {
    if (role === 'surface' && !dark) { out[role] = value; continue; } // cards stay white in light
    const [L] = oklch(value);
    out[role] = rgb(L, TINT[role] * p.tint * (dark ? 1.35 : 1), p.hue);
  }
  return out;
}

function check(name, n, s, dark) {
  const bad = [];
  const need = (x, y, min, what) => { const r = contrast(x, y); if (r < min) bad.push(`${what} ${r.toFixed(2)} < ${min}`); };
  need(n.ink, n.surface, 11.5, 'ink on cards');
  need(n['ink-2'], n.surface, 7, 'secondary text on cards');
  for (const f of ['canvas', 'surface-2', 'surface-3']) need(n['ink-3'], n[f], 4.5, `muted text on ${f}`);
  // The edge that shows where a control is (WCAG 1.4.11), on whatever a form stands on.
  for (const f of ['canvas', 'surface', 'surface-2']) need(n.control, n[f], 3, `a control's edge on ${f}`);
  need(n['rail-ink'], n.rail, 7, 'rail text');
  need(s.accent, n.surface, 4.5, 'accent text on cards');
  need(s['accent-ink'], s.accent, 4.5, 'text on the accent');
  need(s.accent, s['accent-soft'], 4.5, 'accent text on its soft fill');
  need(s['accent-2'], n.surface, 4.5, 'accent-2 text on cards');
  need(s.marker, n.rail, 3, 'marker on the rail');
  need(s['signal-ink'], s.signal, 4.5, 'text on the signal');
  return bad.map((b) => `${name}${dark ? ' dark' : ''}: ${b}`);
}

// The sidebar (the rail) stands beside the page in each theme: its muted text, and the page you are on in it, must read.
function checkRail(name, n, dark) {
  const bad = [];
  const need = (x, y, min, what) => { const r = contrast(x, y); if (r < min) bad.push(`${name}${dark ? ' dark' : ''}: ${what} ${r.toFixed(2)} < ${min}`); };
  need(n['ink-3'], n.rail, 4.5, 'muted text on the rail');
  need(n.ink, n['rail-active'], 7, 'the page you are on, in the rail');
  return bad;
}

// The marker is the accent; the signal (the one global action, Log activity) is the accent unless the palette names one.
const withDerived = (s) => ({ ...s, marker: s.accent, signal: s.signal ?? s.accent, 'signal-ink': s['signal-ink'] ?? s['accent-ink'] });

const line = (vars) => Object.entries(vars).map(([k, v]) => `--${k}: ${v.join(' ')};`).join(' ');
const blocks = [];
const problems = [];
for (const [name, raw] of Object.entries(PALETTES)) {
  const p = { ...raw, light: withDerived(raw.light), dark: withDerived(raw.dark) };
  const nl = neutrals(LIGHT, p, false); const nd = neutrals(DARK, p, true);
  problems.push(...check(name, nl, p.light, false), ...check(name, nd, p.dark, true), ...checkRail(name, nl, false), ...checkRail(name, nd, true));
  const light = name === 'cobalt' ? p.light : { ...p.light, ...nl, 'shadow-rgb': nl.ink };
  const dark = name === 'cobalt' ? p.dark : { ...p.dark, ...nd, 'shadow-rgb': [0, 0, 0] };
  blocks.push(`  ${name === 'cobalt' ? ":root, [data-accent='cobalt']" : `[data-accent='${name}']`} { ${line(light)} }`);
  blocks.push(`  ${name === 'cobalt' ? "[data-theme='dark'][data-accent='cobalt'], [data-theme='dark']:not([data-accent])" : `[data-theme='dark'][data-accent='${name}']`} { ${line(dark)} }`);
}
const css = `  /* palettes:begin (generated by scripts/palettes.mjs; edit that, not this) */\n${blocks.join('\n')}\n  /* palettes:end */`;

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
if (process.argv.includes('--write')) {
  const src = readFileSync(CSS, 'utf8');
  const re = / {2}\/\* palettes:begin[\s\S]*?palettes:end \*\//;
  if (!re.test(src)) throw new Error('no palettes block in index.css');
  writeFileSync(CSS, src.replace(re, css));
  console.log(`palettes: ${Object.keys(PALETTES).length} written, every contrast pair passes`);
} else console.log(css);
