const MAX_CENTS = Number.MAX_SAFE_INTEGER;

export function parseMoney(input: unknown): { ok: true; cents: number } | { ok: false; error: string } {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ok: false, error: 'Not a number.' };
    return parseMoney(String(input));
  }
  if (typeof input !== 'string') return { ok: false, error: 'Enter an amount.' };
  let text = input.trim().replace(/[\s,$]/g, '').replace(/^USD/i, '');
  if (!text) return { ok: false, error: 'Enter an amount.' };
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  if (text.startsWith('-')) { negative = !negative; text = text.slice(1); }
  else if (text.startsWith('+')) text = text.slice(1);
  if (/e/i.test(text)) return { ok: false, error: 'Write the amount out in full.' };
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return { ok: false, error: 'That is not an amount.' };
  const [, whole, fraction = ''] = match;
  if (fraction.length > 2) return { ok: false, error: 'Use at most two decimal places.' };
  const big = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (big > BigInt(MAX_CENTS)) return { ok: false, error: 'That amount is too large.' };
  const cents = Number(big);
  // No negative zero: "-0.00" is zero.
  return { ok: true, cents: negative && cents !== 0 ? -cents : cents };
}

/**
 * An amount as a spreadsheet cell holds it, as whole cents (ADR-0005). Two decimals or fewer read as parseMoney reads
 * them. A cell that came from arithmetic can carry a float's noise beyond the cent (1234.5600000001, 0.2999999999):
 * that is the cent it stands for, and it is taken on the digits, never by multiplying a float. A real third decimal
 * (1.005, 12.345) is not noise and is refused with `decimals`, since a dollar figure is never rounded here; the caller
 * says so beside the row. Noise is at least four zeros, or four nines, straight after the cent: within a millionth of
 * a dollar of it, far inside what a sum of two-decimal figures can drift and far outside a deliberate third decimal.
 */
export function parseSheetMoney(input: string): { ok: true; cents: number } | { ok: false; error: string; decimals?: true } {
  const plain = parseMoney(input);
  if (plain.ok) return plain;
  let text = String(input).trim().replace(/[\s,$]/g, '').replace(/^USD/i, '');
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  if (text.startsWith('-')) { negative = !negative; text = text.slice(1); }
  else if (text.startsWith('+')) text = text.slice(1);
  const match = /^(\d*)\.(\d{3,})$/.exec(text);
  if (!match) return plain;
  const [, whole, fraction] = match;
  const tail = fraction.slice(2);
  const up = /^9{4,}/.test(tail);
  if (!up && !/^0+$/.test(tail) && !/^0{4,}/.test(tail)) return { ok: false, error: 'Use at most two decimal places.', decimals: true };
  const big = BigInt(whole || '0') * 100n + BigInt(fraction.slice(0, 2)) + (up ? 1n : 0n);
  if (big > BigInt(MAX_CENTS)) return { ok: false, error: 'That amount is too large.' };
  const cents = Number(big);
  return { ok: true, cents: negative && cents !== 0 ? -cents : cents };
}

export function assertCents(value: number): number {
  if (!Number.isSafeInteger(value)) throw new Error(`Not a whole number of cents: ${value}`);
  return value;
}

export function sumCents(values: number[]): number {
  let total = 0n;
  for (const v of values) total += BigInt(assertCents(v));
  if (total > BigInt(MAX_CENTS) || total < -BigInt(MAX_CENTS)) throw new Error('Sum is out of range.');
  return Number(total);
}

export function formatCents(cents: number, opts: { signed?: boolean } = {}): string {
  assertCents(cents);
  const negative = cents < 0;
  const abs = BigInt(Math.abs(cents));
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % 100n).toString().padStart(2, '0');
  const sign = negative ? '−' : opts.signed && cents > 0 ? '+' : '';
  return `${sign}$${whole}.${fraction}`;
}

/** Plain decimal text for an input field: 91250.00 → "91250.00". */
export const centsToInput = (cents: number) => {
  assertCents(cents);
  const negative = cents < 0;
  const abs = Math.abs(cents);
  return `${negative ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/**
 * Money is kept and added up in whole cents (VANTAGE-REP-001). A figure is stored rounded to the cent, and a running
 * total adds whole cents and turns back into dollars at each step, so a total of any length is exact to the cent rather
 * than drifting with binary fractions (0.1 + 0.2 is 0.30000000000000004; addMoney(0.1, 0.2) is 0.3).
 */

/**
 * Whole cents in a dollar figure. Scaled first to six places, so 1.005 (stored as 1.00499...) is 101 cents, as typed. The
 * size is rounded and the sign put back, so a credit comes to the same cents as a charge of that size; Math.round alone
 * takes a negative half toward zero, which SQL's ROUND does not. The + 0 makes minus nothing plain nothing.
 */
export const toCents = (dollars: number): number => Math.sign(dollars) * Math.round(Number((Math.abs(dollars) * 100).toFixed(6))) + 0;

/** A dollar figure rounded to the cent; null and undefined pass through. */
export function roundMoney(dollars: number): number;
export function roundMoney<T extends null | undefined>(dollars: number | T): number | T;
export function roundMoney(dollars: number | null | undefined) {
  return dollars == null ? dollars : toCents(dollars) / 100;
}

/** a + b, exact to the cent. Anything that is not a finite number counts as 0. */
export const addMoney = (a: unknown, b: unknown): number => {
  const x = Number(a); const y = Number(b);
  return (toCents(Number.isFinite(x) ? x : 0) + toCents(Number.isFinite(y) ? y : 0)) / 100;
};

/** The total of a list of dollar figures, exact to the cent. */
export const sumMoney = (values: Iterable<unknown>): number => {
  let cents = 0;
  for (const v of values) { const n = Number(v); if (Number.isFinite(n)) cents += toCents(n); }
  return cents / 100;
};

/** A SQL total of a dollar column or expression, added in whole cents. */
export const sqlSumMoney = (expr: string) => `(COALESCE(SUM(CAST(ROUND((${expr}) * 100) AS INTEGER)), 0) / 100.0)`;
