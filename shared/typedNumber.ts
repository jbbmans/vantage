export type TypedNumber = { ok: true; value: number | null; error?: undefined } | { ok: false; error: string };

/**
 * A figure as a person types it into a form: "1,200", "$1,118.38". Nothing typed, or a "$" on its own, is no figure
 * (null). Text that is not a number is refused and never becomes NaN, which JSON sends as null: the server would read
 * the figure as left blank and save without it. A form's own limits, and the cent, stay with the server.
 */
export function typedNumber(input: string | number | null | undefined): TypedNumber {
  const text = String(input ?? '').replace(/[$,\s]/g, '');
  if (!text) return { ok: true, value: null };
  const value = Number(text);
  return Number.isFinite(value) ? { ok: true, value } : { ok: false, error: 'That is not a number.' };
}
