/**
 * A part of a whole as a percent, to one decimal unless `places` says otherwise. It says 100 only of the whole and 0
 * only of none: 1,999 of 2,000 is 99.9%, never "100%" with one still open, and 1 of 2,001 is 0.1%, never "0%".
 * What is no part of a whole (more than it, or a credit) is rounded as it is.
 */
export function shareOf(part: number, whole: number, places = 1): number {
  if (!whole) return 0;
  const step = 10 ** places;
  const rounded = Math.round((part / whole) * 100 * step) / step || 0;
  if (part > 0 && part < whole) return Math.min((100 * step - 1) / step, Math.max(1 / step, rounded));
  return rounded;
}
