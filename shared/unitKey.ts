/**
 * One key for a unit's singular and plural, read as unitFor in bullets.ts reads a plural ("discrepancies",
 * "boxes", "ULOs"). The singulars of the -ie and -ches/-xes words fold the same way, so "calorie" and "calories" meet.
 */
export function unitKeyOf(unit: string | null | undefined): string {
  const text = (String(unit ?? '').trim() || 'items').toLowerCase();
  if (text.length <= 3) return text;
  if (/ies?$/.test(text)) return text.replace(/ies?$/, 'y');
  if (/(ch|sh|ss|x|z)es?$/.test(text)) return text.replace(/es?$/, '');
  return /[^s]s$/.test(text) ? text.slice(0, -1) : text;
}
