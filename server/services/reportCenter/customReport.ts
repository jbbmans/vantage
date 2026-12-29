import type { AppContext } from '../../context.ts';
import { badRequest, forbidden } from '../../lib/errors.ts';
import { zonedDay } from '../../lib/clock.ts';
import { recordPeriodClause } from '../timeframes.ts';
import { stageOf } from '../cases.ts';
import { withGoalProgress } from '../records.ts';
import { isDone, isSummable, summableKeys, valueType } from '../../../shared/constants.ts';
import { STAGE_LABEL } from '../../../shared/caseModel.ts';
import { CUSTOM_DATASETS, type Cell, type ReportColumn, type ReportFigure, type ReportQuery, type ReportSection } from '../../../shared/reportCatalog.ts';
import { SCAN_READ, scanned, LIMIT_WORDS, r2, addTo, words, day, table, namesOf } from './helpers.ts';
import { type ReportTarget, ownership, type Period, type Built, sourceNote } from './target.ts';
import { readCases, caseTotals, caseDay, procedureLabel, ageOf } from './caseReads.ts';

/**
 * Custom: a dataset, its columns, its grouping and its order.
 */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthOf = (d: Cell) => (typeof d === 'string' && /^\d{4}-\d{2}/.test(d) ? `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : 'Undated');
const monthOrder = (g: string) => { if (g === 'Undated') return '0'; const [m, y] = g.split(' '); return `${y}-${String(MONTH_NAMES.indexOf(m) + 1).padStart(2, '0')}`; };

/** The key a row's own flag sits under when its value is of a type that is listed but never added up. */
const COUNTS = '__counts';
/** And the key it sits under when the row is work planned and not yet done (isDone), which is listed but adds nothing. */
const PLANNED = '__planned';
/** A row's measure as a total adds it: a value of a type that is not added up adds nothing, nor does work only planned. */
const measureOf = (r: Record<string, Cell>, m: string) => (r[PLANNED] === 1 || (m === 'dollar_amount' && r[COUNTS] === 0) ? 0 : Number(r[m]) || 0);

/**
 * The rows a custom report lists, newest first, and when the read stopped at its cap, the count and the measures of
 * every record it would have held (`whole`). A goal's progress is worked out from its rows, so on a cut read its
 * measures add up the goals listed (`listedMeasures`). `narrows` is whether a shorter period can bring the rest in.
 */
interface CustomRead { rows: Array<Record<string, Cell>>; cut: boolean; whole: { count: number; measures: Record<string, number> } | null; listedMeasures: boolean; narrows: boolean }

/** The column a custom dataset is newest by, so a read cut at its cap keeps the latest records. */
const CUSTOM_NEWEST: Record<string, string> = { activities: 'date', trainings: 'date', awards: 'date', counselings: 'date', goals: 'period_end', tasks: 'due_date' };

/** Each measure a custom dataset adds up, in SQL on alias t, as measureOf adds it from a row. */
function measureSql(dataset: string, m: string, summable: string): { sql: string; params: unknown[] } {
  if (m === 'dollar_amount') return { sql: `COALESCE(SUM(CASE WHEN t.status <> 'planned' AND (t.dollar_type IS NULL OR t.dollar_type = '' OR t.dollar_type IN (SELECT value FROM json_each(?))) THEN t.dollar_amount END), 0) AS ${m}`, params: [summable] };
  if (dataset === 'activities') return { sql: `COALESCE(SUM(CASE WHEN t.status <> 'planned' THEN t.${m} END), 0) AS ${m}`, params: [] };
  return { sql: `COALESCE(SUM(t.${m}), 0) AS ${m}`, params: [] };
}

function customRows(ctx: AppContext, t: ReportTarget, dataset: string, q: ReportQuery, period: Period | null): CustomRead {
  const cfg = ctx.runtime.metrics;
  if (dataset === 'work') {
    // The period's days are the reader's (periodOf), so a case's instants are read on the same calendar.
    const days = period && { ...period, timezone: t.zone };
    const read = readCases(ctx, t, { ...q, procedure: undefined }, days);
    const cases = read.rows;
    const names = namesOf(ctx, cases.map((c) => c.claimed_by));
    const at = Date.now();
    const whole = read.cut ? caseTotals(ctx, t, { ...q, procedure: undefined }, zonedDay(t.zone), {}, days) : null;
    // A document still open is in every period that ends today, so when those alone pass the cap no shorter one helps.
    const openPastCap = read.cut && caseTotals(ctx, t, { ...q, procedure: undefined }, zonedDay(t.zone), { state: 'open' }).count >= SCAN_READ;
    return {
      cut: read.cut, listedMeasures: false, narrows: !openPastCap,
      whole: whole && { count: whole.count, measures: { amount: whole.amount } },
      rows: cases.map((c) => ({
        reference: c.reference, title: c.title, procedure: procedureLabel(c), stage: STAGE_LABEL[stageOf(c as never)] || null, amount: c.amount == null ? null : Number(c.amount),
        // The day each happened on the reader's calendar, which is the calendar the period above was cut on.
        holder: c.claimed_by ? names.get(c.claimed_by) || null : 'Unassigned', due_date: c.due_date, opened: caseDay(t.zone, c.created_at), age_days: ageOf(c, at),
        resolved_on: caseDay(t.zone, c.resolved_at),
      })),
    };
  }
  const own = ownership(t, dataset);
  const where = [own.sql, 't.deleted_at IS NULL'];
  const params: unknown[] = [...own.params];
  // A task is in a period by its due date, a counseling by its date, as the record lists have them.
  const span = recordPeriodClause(dataset, 't', period?.from, period?.to);
  where.push(span.sql); params.push(...span.params);
  const table = { activities: 'activities', trainings: 'trainings', awards: 'awards', counselings: 'counselings', goals: 'goals', tasks: 'tasks' }[dataset]!;
  // A counseling counts once it is final (ADR-0027): a draft is its counselor's working copy.
  if (table === 'counselings') where.push("t.stage = 'final'");
  const read = scanned(ctx.db.prepare(`SELECT t.* FROM ${table} t WHERE ${where.join(' AND ')} ORDER BY t.${CUSTOM_NEWEST[table]} DESC, t.id DESC LIMIT ${SCAN_READ}`).all(...params) as Array<Record<string, unknown>>);
  let rows = read.rows;
  if (table === 'goals') rows = withGoalProgress(ctx, rows);
  let whole: CustomRead['whole'] = null;
  if (read.cut) {
    // A goal's current value is its progress, worked out from its rows, so only its count is taken from every goal.
    const measures = table === 'goals' ? [] : CUSTOM_DATASETS[dataset].measures.map((m) => measureSql(dataset, m, JSON.stringify(summableKeys(cfg))));
    const sums = ctx.db.prepare(`SELECT COUNT(*) AS count${measures.map((m) => `, ${m.sql}`).join('')} FROM ${table} t WHERE ${where.join(' AND ')}`)
      .get(...measures.flatMap((m) => m.params), ...params) as Record<string, number>;
    const { count, ...rest } = sums;
    whole = { count, measures: rest };
  }
  const names = namesOf(ctx, rows.flatMap((r) => [r.user_id as string, r.assignee_id as string, r.counselor_id as string]));
  const owner = (r: Record<string, unknown>) => names.get(r.user_id as string) || null;
  const s = (v: unknown) => (v == null || v === '' ? null : String(v));
  const n = (v: unknown) => (v == null || v === '' ? null : Number(v));
  const map: Record<string, (r: Record<string, unknown>) => Record<string, Cell>> = {
    activities: (r) => ({
      date: day(r.date as string), end_date: day(r.end_date as string), owner: owner(r), title: s(r.title), category: s(r.category), eval_area: s(r.eval_area),
      quantity: n(r.quantity), unit_label: s(r.unit_label), dollar_amount: n(r.dollar_amount), dollar_type: r.dollar_type ? valueType(r.dollar_type as string, cfg)?.label || s(r.dollar_type) : null,
      result: s(r.result), organization: s(r.organization), system: s(r.system), status: words(s(r.status)), visibility: r.visibility === 'unit' ? 'Unit' : 'Private',
      // Whether its value counts toward a total, as the activity report counts it; never a column of its own.
      [COUNTS]: isSummable(r.dollar_type as string | null, cfg) ? 1 : 0, [PLANNED]: isDone(r) ? 0 : 1,
    }),
    trainings: (r) => ({ date: day(r.date as string), end_date: day(r.end_date as string), owner: owner(r), title: s(r.title), type: words(s(r.type)), hours: n(r.hours), provider: s(r.provider), status: words(s(r.status)) }),
    awards: (r) => ({ date: day(r.date as string), period_start: day(r.period_start as string), owner: owner(r), name: s(r.name), type: words(s(r.type)), status: words(s(r.status)), recommending_official: s(r.recommending_official), approving_authority: s(r.approving_authority) }),
    // The dates and the people, never what was said.
    counselings: (r) => ({ date: day(r.date as string), owner: owner(r), type: words(s(r.type)), counselor: s(r.counselor_name) || names.get(r.counselor_id as string) || null, follow_up_date: day(r.follow_up_date as string), acknowledged: r.acknowledged_at ? 1 : 0 }),
    goals: (r) => ({ title: s(r.title), owner: owner(r), category: s(r.category), status: words(s(r.status)), current_value: n(r.current_value), target_value: n(r.target_value), unit_label: s(r.unit_label), period_start: day(r.period_start as string), period_end: day(r.period_end as string) }),
    tasks: (r) => ({ title: s(r.title), owner: owner(r), assignee: names.get((r.assignee_id || r.user_id) as string) || null, status: words(s(r.status)), priority: words(s(r.priority)), due_date: day(r.due_date as string) }),
  };
  return { cut: read.cut, whole, listedMeasures: read.cut && table === 'goals', narrows: true, rows: rows.map(map[table]) };
}

export function buildCustom(ctx: AppContext, t: ReportTarget, q: ReportQuery, period: Period | null): Built {
  const key = q.dataset && Object.prototype.hasOwnProperty.call(CUSTOM_DATASETS, q.dataset) ? q.dataset : 'activities';
  const ds = CUSTOM_DATASETS[key];
  if (ds.unitOnly && t.subject !== 'unit') throw badRequest(`${ds.label} belong to a unit. Run this report for a unit.`, { fieldErrors: { dataset: 'For a unit.' } });
  // Counselings by Marine across a unit read like their member pages: opening member records.
  if (key === 'counselings' && t.subject === 'unit' && !t.detail) throw forbidden('Counselings across a unit need opening member records in it.');
  const asked = (q.columns || '').split(',').map((c) => c.trim()).filter((c) => ds.columns.some((x) => x.key === c));
  // The Marine column says nothing on a report about one Marine, unless it is asked for.
  const picked = [...new Set(asked.length ? asked : ds.defaults.filter((c) => c !== 'owner' || t.subject === 'unit'))];
  const columns = picked.map((c) => ds.columns.find((x) => x.key === c)!);
  const { rows, cut, whole, listedMeasures, narrows } = customRows(ctx, t, key, q, period);
  const sortKey = q.sort && ds.sorts.includes(q.sort) ? q.sort : ds.sorts[0];
  const dir = q.direction === 'asc' ? 1 : q.direction === 'desc' ? -1 : ds.columns.find((c) => c.key === sortKey)?.kind === 'date' ? -1 : 1;
  rows.sort((a, b) => {
    const x = a[sortKey]; const y = b[sortKey];
    if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
  });
  const group = q.group && ds.groups.includes(q.group) ? q.group : null;
  const label = (k: string) => (k === 'month' ? 'Month' : ds.columns.find((c) => c.key === k)?.label || k);
  const sections: ReportSection[] = [];
  if (group) {
    const by = new Map<string, Array<Record<string, Cell>>>();
    const dateCol = ds.columns.find((c) => c.kind === 'date')?.key;
    for (const r of rows) {
      const g = group === 'month' ? monthOf(dateCol ? r[dateCol] : null) : r[group] == null || r[group] === '' ? 'None' : String(r[group]);
      addTo(by, g, r);
    }
    const groups: Array<Record<string, Cell>> = [...by.entries()].map(([g, list]) => ({
      group: g, count: list.length, ...Object.fromEntries(ds.measures.map((m) => [m, r2(list.reduce((sum, r) => sum + measureOf(r, m), 0))])),
    }));
    if (group === 'month') groups.sort((a, b) => monthOrder(String(b.group)).localeCompare(monthOrder(String(a.group))));
    else groups.sort((a, b) => Number(b.count) - Number(a.count));
    const measures: ReportColumn[] = ds.measures.map((m) => ds.columns.find((c) => c.key === m)!).map((c) => ({ key: c.key, label: `${c.label}, total`, kind: c.kind, width: 10 }));
    const by_label = label(group).toLowerCase();
    sections.push({
      id: 'groups', heading: `By ${by_label}`,
      chart: { title: `${ds.label} by ${by_label}`, kind: 'number', bars: groups.slice(0, 30).map((g) => ({ label: String(g.group), value: Number(g.count) })), table: 'groups', column: 'count' },
      tables: [table('groups', `By ${by_label}`, [{ key: 'group', label: label(group), width: 22 }, { key: 'count', label: 'Records', kind: 'number', width: 8 }, ...measures], groups, 'Nothing matches.')],
    });
  }
  sections.push({ id: 'rows', heading: ds.label, tables: [table('rows', ds.label, columns, rows.map((r) => Object.fromEntries(picked.map((c) => [c, r[c] ?? null]))), 'Nothing matches these choices.', { total: whole?.count ?? rows.length })] });
  // A read cut at its cap counts and adds up every record it would have held, where SQL can add them as the rows would.
  const totals: ReportFigure[] = ds.measures.filter((m) => picked.includes(m)).map((m) => {
    const c = ds.columns.find((x) => x.key === m)!;
    const value = whole && m in whole.measures ? Number(whole.measures[m]) || 0 : rows.reduce((sum, r) => sum + measureOf(r, m), 0);
    return { label: `${c.label}, total`, value: r2(value), kind: c.kind, ...(key === 'activities' && m === 'dollar_amount' ? { hint: 'Value types that count toward the total' } : {}) };
  });
  return {
    summary: [{ label: ds.label, value: whole?.count ?? rows.length, kind: 'number' }, ...totals],
    sections, primary: 'rows',
    notes: [
      sourceNote(ctx, t),
      ...(rows.some((r) => r[PLANNED] === 1) ? ['Planned entries are listed, and left out of the totals until they are done.'] : []),
      ...(key === 'tasks' ? ['A task is in the period by its due date; one with no due date is left out of a dated period.'] : []),
      ...(key === 'counselings' ? ['Counselings are dated, never quoted.'] : []),
      ...(key === 'work' ? ['A document is in the period when it was open on any day of it.'] : []),
      ...(cut ? [`Only the ${LIMIT_WORDS} ${key === 'work' ? 'documents due soonest' : 'newest records'} are listed, and a grouping counts those; ${listedMeasures ? 'the count is of every record, and the totals add up the ones listed' : 'the count and the totals are of every record'}.${narrows ? ' Narrow the period to see the rest.' : ''}`] : []),
    ],
    filters: [
      { label: 'Records', value: ds.label }, { label: 'Columns', value: columns.map((c) => c.label).join(', ') },
      ...(group ? [{ label: 'Grouped by', value: label(group) }] : []),
      { label: 'Sorted by', value: `${label(sortKey)}, ${dir > 0 ? 'ascending' : 'descending'}` },
    ],
  };
}
