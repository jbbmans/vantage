/**
 * The Vantage mark, defined once. The in-app logo (src/components/Logo.tsx) draws these paths, and scripts/icons.mjs
 * writes every SVG, lockup, favicon, app icon and the social card from them, so the tab icon cannot drift from the logo
 * on the page. Change the mark here, then run `npm run icons`.
 */

/** The mark's own colours: ink and blue on light grounds, light ink and sky on dark ones. */
export const BRAND = {
  ink: '#37352F',
  blue: '#1F6FC5',
  lightInk: '#E6E6E3',
  sky: '#5EA2E0',
  paper: '#FFFFFF',
  hairline: '#E3E2DE',
} as const;

/**
 * Inlay, on a 120-unit square: the V with a diamond cut into its base, and the blue sight set in the cut. The mark's
 * ink spans x 8 to 112 and y 18 to 102, so its box is centred on (60, 60).
 */
export const MARK_PATHS = {
  v: 'M8 18L36 18L47.54 38.2L40 48L60 74L80 48L72.46 38.2L84 18L112 18L60 102Z',
  sight: 'M60 32L72 48L60 64L48 48Z',
} as const;

export type MarkVariant = 'primary' | 'reversed' | 'monochrome' | 'white';

/** Fills for each ground. Reversed is for the navy rail and other dark panels; white is one colour on blue or a photograph. */
export const MARK_FILLS: Record<MarkVariant, Record<keyof typeof MARK_PATHS, string>> = {
  primary: { v: BRAND.ink, sight: BRAND.blue },
  reversed: { v: BRAND.lightInk, sight: BRAND.sky },
  monochrome: { v: BRAND.ink, sight: BRAND.ink },
  white: { v: BRAND.paper, sight: BRAND.paper },
};

/**
 * The name, "Vantage" in Figtree Bold tracked -1.5%, as outlines in the mark's units, so a lockup needs no font. Placed
 * for the horizontal lockup: its cap height centred on the mark's centre, its ink 32 units (half the cap height) to the
 * right of the mark's.
 */
export const WORDMARK = 'M169.1 91.5 144 28.5H157.2L175.8 76.9L194.3 28.5H207.5L182.5 91.5ZM223 92.6Q214.9 92.6 210.4 89Q206 85.4 206 78.8Q206 71.6 210.8 68Q215.6 64.3 224.4 64.3H235Q234.3 60.2 232.4 58Q230.4 55.8 226.7 55.8Q223.8 55.8 221.5 57Q219.1 58.3 217.5 60.9L207.1 57.3Q208.3 54.4 210.8 51.7Q213.2 48.9 217.1 47.2Q221 45.4 226.7 45.4Q233.5 45.4 238.1 48Q242.6 50.6 244.8 55.4Q247 60.1 246.9 66.6L246.7 91.5H235.6L235.4 86.3Q233.7 89.3 230.6 91Q227.5 92.6 223 92.6ZM225 82.7Q227.9 82.7 230.2 81.3Q232.5 80 233.9 77.8Q235.2 75.7 235.2 73.3V73.1H228.5Q222.6 73.1 220.4 74.5Q218.1 75.9 218.1 78.5Q218.1 80.4 219.9 81.6Q221.7 82.7 225 82.7ZM255 91.5V46.5H266.2L266.7 52.6Q268.9 49.1 272.3 47.3Q275.7 45.4 279.9 45.4Q285.3 45.4 289.1 47.6Q292.8 49.8 294.8 54.3Q296.8 58.8 296.7 66V91.5H284.9V68.5Q284.9 63.9 283.8 61.4Q282.8 58.8 280.9 57.7Q279 56.6 276.5 56.6Q271.9 56.5 269.4 59.4Q266.9 62.3 266.9 67.9V91.5ZM323.4 92.6Q315.9 92.6 312 88.9Q308.2 85.2 308.2 78.4V56.6H300.9V46.5H308.2V32.5H320.1V46.5H331.4V56.6H320.1V75.7Q320.1 78.7 321.3 80.1Q322.6 81.6 325.1 81.6Q326 81.6 327 81.2Q328.1 80.8 329.3 80L333.4 88.9Q331.2 90.5 328.6 91.6Q325.9 92.6 323.4 92.6ZM353.4 92.6Q345.3 92.6 340.9 89Q336.4 85.4 336.4 78.8Q336.4 71.6 341.2 68Q346 64.3 354.8 64.3H365.4Q364.8 60.2 362.8 58Q360.8 55.8 357.1 55.8Q354.2 55.8 351.9 57Q349.5 58.3 347.9 60.9L337.5 57.3Q338.7 54.4 341.2 51.7Q343.6 48.9 347.5 47.2Q351.4 45.4 357.1 45.4Q363.9 45.4 368.5 48Q373 50.6 375.2 55.4Q377.4 60.1 377.4 66.6L377.1 91.5H366L365.8 86.3Q364.1 89.3 361 91Q357.9 92.6 353.4 92.6ZM355.4 82.7Q358.3 82.7 360.6 81.3Q363 80 364.3 77.8Q365.7 75.7 365.7 73.3V73.1H358.9Q353.1 73.1 350.8 74.5Q348.6 75.9 348.6 78.5Q348.6 80.4 350.4 81.6Q352.2 82.7 355.4 82.7ZM405.7 110.7Q400.5 110.7 396.6 109.9Q392.7 109.2 390 108.1Q387.2 106.9 385.6 105.7L390.2 96.2Q391.5 96.9 393.5 97.8Q395.6 98.8 398.5 99.5Q401.4 100.2 405.2 100.2Q408.7 100.2 411.5 98.8Q414.3 97.4 415.8 94.5Q417.4 91.5 417.4 87V82.7Q415.2 86.2 411.6 88.2Q408 90.2 403.4 90.2Q397.2 90.2 392.6 87.5Q388 84.9 385.5 80Q383 75.1 383 68.5Q383 61.4 385.5 56.3Q388 51.1 392.6 48.3Q397.2 45.4 403.4 45.4Q408 45.4 411.6 47.5Q415.2 49.6 417.4 53.5V46.5H429.3V86.6Q429.3 94.2 426.4 99.6Q423.6 105.1 418.3 107.9Q413 110.7 405.7 110.7ZM406.8 80.3Q409.8 80.3 412.1 78.7Q414.4 77.1 415.7 74.4Q416.9 71.6 416.9 68.1Q416.9 64.5 415.6 61.8Q414.3 59.1 412.1 57.6Q409.8 56 406.7 56Q403.5 56 401.1 57.6Q398.7 59.1 397.3 61.8Q396 64.5 395.9 68.1Q396 71.6 397.3 74.4Q398.7 77.1 401.2 78.7Q403.6 80.3 406.8 80.3ZM458.5 92.6Q451.9 92.6 446.7 89.6Q441.6 86.5 438.7 81.2Q435.8 75.9 435.8 69Q435.8 62.1 438.8 56.8Q441.8 51.5 447.1 48.4Q452.3 45.4 459.2 45.4Q465.1 45.4 470.1 48.5Q475.1 51.6 478.1 57.6Q481.1 63.6 481.1 72.2H448.2Q448.6 76.7 452.1 79.3Q455.5 82 459.8 82Q463.5 82 465.8 80.4Q468.2 78.8 469.4 76.3L480 80.4Q478.2 84.2 475.1 87Q472.1 89.7 468 91.1Q463.8 92.6 458.5 92.6ZM448.8 63.3H468.3Q468 60.5 466.5 58.8Q464.9 57.1 462.9 56.3Q460.8 55.5 458.8 55.5Q456.9 55.5 454.7 56.3Q452.5 57 450.8 58.7Q449.2 60.5 448.8 63.3Z';

const paths = (variant: MarkVariant, indent = '  ') =>
  (Object.keys(MARK_PATHS) as Array<keyof typeof MARK_PATHS>)
    .map((part) => `${indent}<path fill="${MARK_FILLS[variant][part]}" d="${MARK_PATHS[part]}"/>`)
    .join('\n');

export function markSvg(variant: MarkVariant, title = 'Vantage'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="${title}">\n${paths(variant)}\n</svg>\n`;
}

/** The mark and the name side by side, trimmed to their ink, `width` pixels wide (473 is its size in the mark's units). */
export function lockupSvg(variant: 'primary' | 'reversed', width = 473): string {
  const height = Math.round((width * 92.7) / 473.1);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="8 18 473.1 92.7" width="${width}" height="${height}" role="img" aria-label="Vantage">`,
    paths(variant),
    `  <path fill="${MARK_FILLS[variant].v}" d="${WORDMARK}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/** The browser tab: the mark alone, trimmed to its box, in ink on a light tab strip and in light ink on a dark one. */
export function faviconSvg(): string {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="6 6 108 108" role="img" aria-label="Vantage">',
    `  <style>.v{fill:${BRAND.ink}}.s{fill:${BRAND.blue}}@media (prefers-color-scheme:dark){.v{fill:${BRAND.lightInk}}.s{fill:${BRAND.sky}}}</style>`,
    `  <path class="v" d="${MARK_PATHS.v}"/>`,
    `  <path class="s" d="${MARK_PATHS.sight}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/** Every SVG kept under public/, by its path there. `npm run icons` writes these, and a test holds the files to them. */
export function brandSvgs() {
  return {
    'mark.svg': markSvg('primary'),
    'brand/mark-reversed.svg': markSvg('reversed'),
    'brand/mark-monochrome.svg': markSvg('monochrome'),
    'brand/mark-white.svg': markSvg('white'),
    'brand/lockup.svg': lockupSvg('primary'),
    'brand/lockup-reversed.svg': lockupSvg('reversed'),
    'favicon.svg': faviconSvg(),
  };
}

/**
 * The app icon: the mark on a paper tile with a hairline edge. `scale` is the share of the tile's width the mark's ink
 * spans; `radius` 0 gives a full-bleed square, with no edge, for platforms that apply their own mask (iOS, maskable icons).
 */
export function tileSvg({ scale = 0.62, radius = 27 }: { scale?: number; radius?: number } = {}): string {
  const k = +((scale * 120) / 104).toFixed(4);
  const tile = radius
    ? `  <rect x="0.3" y="0.3" width="119.4" height="119.4" rx="${radius}" fill="${BRAND.paper}" stroke="${BRAND.hairline}" stroke-width="0.6"/>`
    : `  <rect width="120" height="120" fill="${BRAND.paper}"/>`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="Vantage">',
    tile,
    `  <g transform="translate(60 60) scale(${k}) translate(-60 -60)">`,
    paths('primary', '    '),
    '  </g>',
    '</svg>',
    '',
  ].join('\n');
}
