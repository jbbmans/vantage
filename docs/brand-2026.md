# Vantage Brand System, 2026

## Brand direction

Vantage should feel like a modern enterprise operating system: disciplined, clear, reliable, and forward-looking. The product may be used in a military environment, but the interface should not look like a recruiting poster or a tactical game. Inside the application, information architecture and decision support come before decoration.

**Brand line:** Performance · Productivity · Readiness  
**Primary message:** Higher insight. Greater impact.  
**Supporting message:** Turn possibility into progress.

## Logo

The mark is Inlay: a flat `V` with a diamond cut into its base, and a blue diamond, the sight, set in the cut. Its geometry and fills are defined once, in `shared/brand.ts`; the in-app logo, `public/mark.svg`, the reversed, monochrome and white files, the lockups, the favicon, the app icons and the social card are all generated from that one definition.

- Ink `#37352F` forms the V and Blue `#1F6FC5` the sight. On dark surfaces they become Light ink `#E6E6E3` and Sky `#5EA2E0`.
- The name is Vantage, in normal case: Figtree Bold tracked -1.5%, at three quarters of the mark's box and half its cap height away from the mark. `public/brand/lockup.svg` and `lockup-reversed.svg` carry it as outlines and need no font; inside the product it is live text in the interface font, at the same proportions.
- Keep one sight's height clear on every side of the mark. The smallest size is 16 px.
- The mark must remain flat color. Do not apply gradients, bevels, chrome, glow, or 3D effects.
- Use `public/brand/mark-reversed.svg` on dark surfaces, `mark-monochrome.svg` when only one ink is available, and `mark-white.svg` on blue or a photograph.

## Core palette

These are the interface's colors. The logo keeps its own four, listed above, so it looks the same in every palette.

The look is Paper (ADR-0063, ADR-0064), on the public page, the application, both consoles and sign-in alike.

| Token | Hex | Role |
| --- | --- | --- |
| Ink | `#37352F` | text and headings, warm grey rather than black |
| Blue | `#1F6FC5` | primary action, selected state, data emphasis; the mark's sight |
| Paper | `#FFFFFF` | the page and its cards |
| Sidebar | `#F7F7F5` | the sidebar and quiet fills |
| Hairline | `#E9E9E7` | edges and rules |
| Night | `#191919` | the page in the dark theme |

Semantic success, warning, and error colors remain separate from the brand colors so status is never confused with decoration.

## Typography

Everything is set in Figtree, the wordmark's face: the public page (ADR-0063), the application, both consoles and sign-in (ADR-0064). JetBrains Mono appears only where tabular or technical data benefits from fixed-width alignment.

- Page titles: sentence case, bold, compact tracking.
- Section labels: short, small, sentence case, in the muted ink.
- UI labels: sentence case; avoid shouting in all caps.
- Numeric metrics: tabular figures.

## Product UI principles

1. **Quiet, not decorative.** White surfaces, hairline edges, soft radii, restrained shadows.
2. **Grey navigation.** The sidebar is a quiet grey beside the white page; the page you are on is a soft grey pill with its label set heavier.
3. **One primary action.** Blue is the strongest action color on a page. Secondary controls remain neutral.
4. **Flat color.** Do not introduce gradients into the logo or core product chrome.
5. **Data first.** Charts, tables, deadlines, money, readiness, and outcomes should visually dominate over illustrations.
6. **Dense but calm.** Prefer aligned grids and clear hierarchy over large empty marketing-style panels inside the authenticated product.
7. **Same identity everywhere.** Login, app shell, mobile shell, generated icons, social cards, reports, and presentation exports should use the same mark and palette.

## Implementation

The brand lives in the tokens of `src/styles/index.css`, the single stylesheet the product loads (the former `brand-2026.css` override layer was folded into it). The public page and the sign-in page keep their own scoped stylesheets, both in the Paper look (ADR-0063, ADR-0064). See `docs/design/DESIGN_SYSTEM.md` for the tokens, depth, type and motion rules.

When changing the mark, edit `shared/brand.ts` and regenerate every asset with:

```bash
npm run icons
```

This rewrites the mark SVGs, the lockups, `favicon.svg` and `favicon.ico` (16, 32 and 48 px), the PWA icons (the mark on a paper tile), the Apple touch icon (full-bleed, since iOS rounds it and fills transparency with black), the maskable icon, the email mark and `og.png`. The favicon is the mark alone: ink on a light tab strip and light ink on a dark one. The build stamps the icon set's content hash into every icon URL, so browsers pick up a new icon without a manual version bump.
