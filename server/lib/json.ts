/** JSON kept in a column, or `fallback` when the column is empty or does not hold JSON. */
export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  try { return text ? (JSON.parse(text) as T) : fallback; } catch { return fallback; }
}
