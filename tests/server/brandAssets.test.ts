import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BRAND, brandSvgs } from '../../shared/brand.ts';

// The app and the PDFs draw the mark from shared/brand.ts as they run, while the tab icon and the files under
// public/brand are written from it by `npm run icons`. The PNG icons and the social card need a browser to draw, so
// they are not compared here.
const PUBLIC = new URL('../../public/', import.meta.url);

test('every brand SVG on disk is what shared/brand.ts draws today', () => {
  for (const [name, svg] of Object.entries(brandSvgs())) {
    assert.equal(readFileSync(new URL(name, PUBLIC), 'utf8'), svg, `public/${name} is out of date: run npm run icons`);
  }
});

test('no brand SVG is kept by hand beside the ones the script writes', () => {
  const kept = readdirSync(new URL('brand/', PUBLIC)).filter((name) => name.endsWith('.svg')).map((name) => `brand/${name}`);
  assert.deepEqual(kept.sort(), Object.keys(brandSvgs()).filter((name) => name.startsWith('brand/')).sort());
});

test('the logo in the app takes the mark colours from its own tokens, and they match the mark in both themes', () => {
  const css = readFileSync(new URL('../../src/styles/index.css', import.meta.url), 'utf8');
  const hexes = (token: string) => [...css.matchAll(new RegExp(`--${token}:\\s*(\\d+) (\\d+) (\\d+);`, 'g'))]
    .map((m) => `#${m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase());
  assert.deepEqual(hexes('logo-ink'), [BRAND.ink, BRAND.lightInk], 'light, then dark');
  assert.deepEqual(hexes('logo-sight'), [BRAND.blue, BRAND.sky], 'light, then dark');
});
