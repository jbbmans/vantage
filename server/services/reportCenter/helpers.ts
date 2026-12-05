import type { AppContext } from '../../context.ts';
import { REPORT_ROW_LIMIT, type Cell, type ReportColumn, type ReportTable } from '../../../shared/reportCatalog.ts';

/**
 * The read cap every report stops at and says so, and the small helpers the builders share: words, names, unit labels
 * and tables.
 */

/** The most rows a report reads before it stops and says so. Tables print the first REPORT_ROW_LIMIT of them. */
const SCAN_LIMIT = 50_000;
/** A capped read asks for one row past the cap, so a read that stops at it knows there were more. */
export const SCAN_READ = SCAN_LIMIT + 1;
/** A capped read: the rows it keeps, and whether there were more than it keeps. */
export function scanned<T>(rows: T[]): { rows: T[]; cut: boolean } {
  return rows.length > SCAN_LIMIT ? { rows: rows.slice(0, SCAN_LIMIT), cut: true } : { rows, cut: false };
}
export const LIMIT_WORDS = SCAN_LIMIT.toLocaleString('en-US');
/**
 * What a report says when a read stopped at the cap: what it read, whether its totals still count every one, and, for
 * a read of a period, how to reach the rest.
 */
export const cutNote = (what: string, opts: { totals?: boolean; dated?: boolean } = {}) =>
  `Only the first ${LIMIT_WORDS} ${what} ${opts.totals ? 'are listed; the totals count every one' : 'were read'}.${opts.dated === false ? '' : ' Narrow the period to see the rest.'}`;
export const DAY_MS = 86_400_000;

export const r2 = (n: number) => Math.round(n * 100) / 100;
/** Adds an item to its group in place, so grouping stays linear however many records a report reads. */
export const addTo = <K, V>(groups: Map<K, V[]>, key: K, item: V) => { const list = groups.get(key); if (list) list.push(item); else groups.set(key, [item]); };
const ACRONYMS: Record<string, string> = { pme: 'PME', loa: 'LOA', mos: 'MOS', umt: 'UMT', nulo: 'NULO', ulo: 'ULO' };
/** A stored key as words: personal_award is "Personal award", pme is "PME". */
export const words = (key: string | null | undefined): string | null => {
  if (!key) return null;
  const k = String(key);
  if (ACRONYMS[k.toLowerCase()]) return ACRONYMS[k.toLowerCase()];
  const s = k.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const personName = (p: { rank_abbr?: string | null; first_name?: string | null; last_name?: string | null } | null | undefined) =>
  p ? `${p.rank_abbr || ''} ${p.first_name || ''} ${p.last_name || ''}`.replace(/\s+/g, ' ').trim() : '';
export const day = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10) : null);
export const pct = (num: number, den: number) => (den ? Math.round((num / den) * 1000) / 10 : null);

export function table(id: string, title: string, columns: ReportColumn[], rows: Array<Record<string, Cell>>, empty: string, extra: { note?: string; total?: number } = {}): ReportTable {
  return { id, title, columns, rows: rows.slice(0, REPORT_ROW_LIMIT), total: extra.total ?? rows.length, empty, ...(extra.note ? { note: extra.note } : {}) };
}

/** People by id, named as the record shows them: rank, first and last name. */
export function namesOf(ctx: AppContext, ids: Array<string | null | undefined>): Map<string, string> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!unique.length) return new Map();
  const rows = ctx.db.prepare(`SELECT u.id, u.first_name, u.last_name, r.abbr AS rank_abbr FROM users u LEFT JOIN ranks r ON r.id = u.rank_id WHERE u.id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(unique)) as Array<{ id: string; first_name: string; last_name: string; rank_abbr: string | null }>;
  return new Map(rows.map((r) => [r.id, personName(r)]));
}

export const unitLabel = (ctx: AppContext, unitId: string | null) => {
  if (!unitId) return null;
  const u = ctx.db.prepare('SELECT name FROM units WHERE id = ?').get(unitId) as { name: string } | undefined;
  return u ? u.name : null;
};
/** Every unit read, by name, the anchor first; none when there is no name to give. */
export const unitsLabel = (ctx: AppContext, unitIds: readonly string[]) => unitIds.map((u) => unitLabel(ctx, u)).filter(Boolean).join(', ') || null;
