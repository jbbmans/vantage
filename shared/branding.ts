import { ACCENTS, DEFAULT_ACCENT, type AccentId } from './constants.ts';

/**
 * Branding, bounded (ADR-0078): a palette from the twelve already checked for contrast in light and dark, a density, a
 * text size, and an uploaded mark. Never HTML, CSS, script or a font. The service sets each for everyone, a Unit
 * Instance for its own people, and a person for themselves; the nearest choice wins. Vantage's own mark is in
 * shared/brand.ts. No schema library here: every page loads this at startup.
 */

export const DENSITIES = ['comfortable', 'compact'] as const;
export type Density = (typeof DENSITIES)[number];
export const DENSITY_LABELS: Record<Density, string> = { comfortable: 'Comfortable', compact: 'Compact' };

export const TEXT_SIZES = ['standard', 'large'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const TEXT_SIZE_LABELS: Record<TextSize, string> = { standard: 'Standard', large: 'Large' };

export const ACCENT_IDS = ACCENTS.map((a) => a.id) as unknown as readonly [AccentId, ...AccentId[]];

/** A brand's choices: null where it follows the one above it, the service's or Vantage's own. */
export interface BrandChoices { accent: AccentId | null; density: Density | null; textSize: TextSize | null }
export type BrandSetting = keyof BrandChoices;
export const BRAND_SETTINGS: readonly BrandSetting[] = ['accent', 'density', 'textSize'];

/** A brand as a page reads it: its choices, and its mark by version (changes when the image does), or null for none. */
export interface Brand extends BrandChoices { mark: string | null }
export const NO_BRAND: Brand = { accent: null, density: null, textSize: null, mark: null };

export const isAccent = (value: unknown): value is AccentId => typeof value === 'string' && ACCENTS.some((a) => a.id === value);
export const isDensity = (value: unknown): value is Density => typeof value === 'string' && (DENSITIES as readonly string[]).includes(value);
export const isTextSize = (value: unknown): value is TextSize => typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value);

/** Whether a value is one this brand setting may hold: one of its choices, or null to follow. */
export function brandValueOk(setting: BrandSetting, value: unknown): boolean {
  if (value === null) return true;
  return setting === 'accent' ? isAccent(value) : setting === 'density' ? isDensity(value) : isTextSize(value);
}

/** A stored brand's choices, each read back only if it is still one the setting may hold. */
export function readBrandChoices(raw: Partial<Record<BrandSetting, unknown>> | null | undefined): BrandChoices {
  return {
    accent: isAccent(raw?.accent) ? raw.accent : null,
    density: isDensity(raw?.density) ? raw.density : null,
    textSize: isTextSize(raw?.textSize) ? raw.textSize : null,
  };
}

/** What a person sees: their own choice, else their Unit Instance's, else the service's, else Vantage's own. */
export function effectiveBrand(person: Partial<BrandChoices> | null | undefined, unit: Partial<BrandChoices> | null | undefined, service: Partial<BrandChoices> | null | undefined) {
  return {
    accent: person?.accent ?? unit?.accent ?? service?.accent ?? DEFAULT_ACCENT,
    density: person?.density ?? unit?.density ?? service?.density ?? 'comfortable',
    textSize: person?.textSize ?? unit?.textSize ?? service?.textSize ?? 'standard',
  } satisfies { accent: AccentId; density: Density; textSize: TextSize };
}

/** An uploaded mark: a PNG, square or near it, small enough to send with every page. */
export const MARK_TYPE = 'image/png';
export const MARK_MAX_BYTES = 256 * 1024;
export const MARK_MIN_SIDE = 32;
export const MARK_MAX_SIDE = 1024;
