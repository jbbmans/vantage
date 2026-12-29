import type { AppContext, SessionUser } from '../../context.ts';
import { zonedDay } from '../../lib/clock.ts';
import { zoneOf } from '../../lib/zone.ts';
import { stageOf } from '../cases.ts';
import { PROCEDURES } from '../../../shared/procedures.ts';
import { STAGE_LABEL } from '../../../shared/caseModel.ts';
import { CASE_STATES, type ReportQuery } from '../../../shared/reportCatalog.ts';
import { LIMIT_WORDS, cutNote, r2, addTo, words, pct, table, namesOf, unitLabel } from './helpers.ts';
import { type ReportTarget, type Period, type Built, sourceNote } from './target.ts';
import {
  type CaseRow, CASE_AGE_BANDS, type CaseOptions, readCases, caseTotals, caseDay, isClosed, procedureOfCase, procedureLabel, ageOf, amountOf,
} from './caseReads.ts';

/**
 * Financial work: cases, by procedure. The financial KPI report and the error report.
 */

const procedureFilter = (q: ReportQuery) => (q.procedure ? [{ label: 'Procedure', value: q.procedure === 'none' ? 'No procedure' : PROCEDURES[q.procedure]?.short || q.procedure }] : []);

export function buildFinancial(ctx: AppContext, user: SessionUser, t: ReportTarget, q: ReportQuery, period: Period): Built {
  const at = Date.now();
  const today = zonedDay(zoneOf(ctx, user));
  const from = period.from || '0000-01-01';
  const to = period.to || '9999-12-31';
  // The period's days are days on the reader's calendar, as "today" is: a case is opened, resolved and closed on the
  // day it was where the reader is, not on the UTC date of the instant (caseDay).
  const zone = zoneOf(ctx, user);
  const liveRead = readCases(ctx, t, q, { from: period.from, to: period.to, timezone: zone });
  // Open now is read as open in SQL, so a long closed history never crowds an open case out of the read.
  const openRead = readCases(ctx, t, q, null, { state: 'open' });
  const live = liveRead.rows;
  const open = openRead.rows.filter((c) => !isClosed(c));
  const opened = live.filter((c) => caseDay(zone, c.created_at)! >= from);
  const resolvedIn = live.filter((c) => stageOf(c as never) === 'resolved' && c.resolved_at && caseDay(zone, c.resolved_at)! <= to);
  const avg = (list: number[]) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null);
  const median = (list: number[]) => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const overdue = (c: CaseRow) => Boolean(c.due_date && c.due_date < today);

  // The two reads return their own rows, so a case is known by its id: open now, in the period, or both, it counts once.
  const ids = (list: CaseRow[]) => new Set(list.map((c) => c.id));
  const [openIds, liveIds, openedIds, resolvedIds] = [ids(open), ids(live), ids(opened), ids(resolvedIn)];
  const every = new Map<string, CaseRow>();
  for (const c of [...live, ...open]) if (!every.has(c.id)) every.set(c.id, c);
  const groups = new Map<string, CaseRow[]>();
  for (const c of every.values()) addTo(groups, procedureLabel(c), c);
  const byProcedure = [...groups.entries()].map(([name, list]) => {
    const o = list.filter((c) => openIds.has(c.id));
    const r = list.filter((c) => resolvedIds.has(c.id));
    const inPeriod = list.filter((c) => liveIds.has(c.id));
    return {
      procedure: name, family: words(procedureOfCase(list[0])?.family ?? null), open: o.length, value: amountOf(o), overdue: o.filter(overdue).length,
      opened: list.filter((c) => openedIds.has(c.id)).length, resolved: r.length, rate: pct(r.length, inPeriod.length), days: avg(r.map((c) => ageOf(c, at))),
    };
  }).sort((a, b) => b.open - a.open || b.value - a.value);
  const aging = CASE_AGE_BANDS.map(({ label: band, test }) => { const list = open.filter((c) => test(ageOf(c, at))); return { band, open: list.length, value: amountOf(list) }; });
  // Open now, cut at its cap, is totalled over every open case.
  const openNow = openRead.cut ? caseTotals(ctx, t, q, today, { state: 'open' })
    : { count: open.length, amount: amountOf(open), overdue: open.filter(overdue).length, unassigned: open.filter((c) => !c.claimed_by).length };
  return {
    summary: [
      { label: 'Open now', value: openNow.count, kind: 'number' }, { label: 'Amount open', value: r2(openNow.amount), kind: 'money' },
      { label: 'Overdue', value: openNow.overdue, kind: 'number' }, { label: 'Unassigned', value: openNow.unassigned, kind: 'number' },
      { label: 'Opened in the period', value: opened.length, kind: 'number' }, { label: 'Resolved in the period', value: resolvedIn.length, kind: 'number' },
      { label: 'Resolution rate', value: pct(resolvedIn.length, live.length), kind: 'percent', hint: 'Resolved in the period, of the documents open in it' },
      { label: 'Median age open', value: median(open.map((c) => ageOf(c, at))), kind: 'number', hint: 'Days' },
      { label: 'Days to resolve', value: avg(resolvedIn.map((c) => ageOf(c, at))), kind: 'number', hint: 'Average, for those resolved in the period' },
      { label: 'Amount resolved', value: amountOf(resolvedIn), kind: 'money' },
    ],
    sections: [
      {
        id: 'procedures', heading: 'By procedure',
        chart: { title: 'Open documents by procedure', kind: 'number', bars: byProcedure.filter((p) => p.open).map((p) => ({ label: p.procedure, value: p.open })), table: 'procedures', column: 'open' },
        tables: [table('procedures', 'By procedure', [
          { key: 'procedure', label: 'Procedure', width: 14 }, { key: 'family', label: 'Kind', width: 12 }, { key: 'open', label: 'Open now', kind: 'number', width: 7 },
          { key: 'value', label: 'Amount open', kind: 'money', width: 11 }, { key: 'overdue', label: 'Overdue', kind: 'number', width: 7 }, { key: 'opened', label: 'Opened', kind: 'number', width: 7 },
          { key: 'resolved', label: 'Resolved', kind: 'number', width: 7 }, { key: 'rate', label: 'Resolution rate', kind: 'percent', width: 9 }, { key: 'days', label: 'Days to resolve', kind: 'number', width: 9 },
        ], byProcedure, 'No case was open in the period.')],
      },
      { id: 'aging', heading: 'How old the open documents are', chart: { title: 'Open documents by age', kind: 'number', bars: aging.map((a) => ({ label: String(a.band), value: Number(a.open) })), table: 'aging', column: 'open' }, tables: [table('aging', 'By age', [{ key: 'band', label: 'Open for', width: 16 }, { key: 'open', label: 'Open', kind: 'number', width: 8 }, { key: 'value', label: 'Amount', kind: 'money', width: 12 }], aging, 'No open documents.')] },
    ],
    primary: 'procedures',
    notes: [
      sourceNote(ctx, t),
      'Amounts are added as each document records them. A document does not say what kind of amount it holds, so read totals with the documents behind them.',
      'A document is in the period when it was open on any day of it. Open now, the amount open, overdue and age are as of today.',
      ...(openRead.cut ? [`Only the ${LIMIT_WORDS} open documents due soonest are in the tables and the median age; the figures for open now count every one.`] : []),
      // A document still open is in every period that ends today, so when those alone pass the cap no shorter one helps.
      ...(liveRead.cut ? [cutNote('documents open in the period', { dated: !openRead.cut })] : []),
    ],
    filters: procedureFilter(q),
  };
}

export function buildErrors(ctx: AppContext, user: SessionUser, t: ReportTarget, q: ReportQuery): Built {
  const state = q.state && CASE_STATES.some((s) => s.value === q.state) ? q.state : 'open';
  const today = zonedDay(zoneOf(ctx, user));
  const at = Date.now();
  // Open or closed, and overdue, are decided in the read, so the cases asked for are the ones read however many others
  // there are. The same tests run again on what was read.
  const opts: CaseOptions = { ...(state === 'all' ? {} : { state: state === 'open' ? 'open' : 'closed' }), ...(q.overdue === '1' ? { overdueOn: today } : {}) };
  const read = readCases(ctx, t, q, null, opts);
  let cases = read.rows.filter((c) => state === 'all' || (state === 'open' ? !isClosed(c) : isClosed(c)));
  if (q.overdue === '1') cases = cases.filter((c) => !isClosed(c) && c.due_date && c.due_date < today);
  const names = namesOf(ctx, cases.map((c) => c.claimed_by));
  const units = new Map<string, string>();
  const teamOf = (id: string) => { if (!units.has(id)) units.set(id, unitLabel(ctx, id) || ''); return units.get(id)!; };
  const rows = cases.sort((a, b) => procedureLabel(a).localeCompare(procedureLabel(b)) || (a.due_date || '9999').localeCompare(b.due_date || '9999')).map((c) => ({
    procedure: procedureLabel(c), reference: c.reference, title: c.title, stage: STAGE_LABEL[stageOf(c as never)] || null, amount: c.amount == null ? null : Number(c.amount),
    holder: c.claimed_by ? names.get(c.claimed_by) || null : 'Unassigned', team: t.unitIds.length > 1 ? teamOf(c.unit_id) : null, due: c.due_date, age: ageOf(c, at),
    waiting: words(c.waiting_category), overdue: !isClosed(c) && c.due_date && c.due_date < today ? 1 : 0,
  }));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) addTo(groups, r.procedure, r);
  const byType = [...groups.entries()].map(([procedure, list]) => ({
    procedure, cases: list.length, amount: amountOf(list), overdue: list.filter((r) => r.overdue).length,
    unassigned: list.filter((r) => r.holder === 'Unassigned').length, oldest: Math.max(...list.map((r) => r.age)),
  })).sort((a, b) => b.cases - a.cases);
  // A read cut at its cap is totalled over every case it would have held.
  const totals = read.cut ? caseTotals(ctx, t, q, today, opts)
    : { count: rows.length, amount: amountOf(rows), overdue: rows.filter((r) => r.overdue).length, unassigned: rows.filter((r) => r.holder === 'Unassigned').length };
  return {
    summary: [
      { label: 'Documents', value: totals.count, kind: 'number' }, { label: 'Amount', value: r2(totals.amount), kind: 'money' },
      { label: 'Overdue', value: totals.overdue, kind: 'number' }, { label: 'Unassigned', value: totals.unassigned, kind: 'number' },
      { label: 'Error types', value: byType.length, kind: 'number' },
    ],
    sections: [
      {
        id: 'types', heading: 'By error type',
        tables: [table('types', 'By error type', [
          { key: 'procedure', label: 'Error type', width: 16 }, { key: 'cases', label: 'Documents', kind: 'number', width: 7 }, { key: 'amount', label: 'Amount', kind: 'money', width: 12 },
          { key: 'overdue', label: 'Overdue', kind: 'number', width: 7 }, { key: 'unassigned', label: 'Unassigned', kind: 'number', width: 8 }, { key: 'oldest', label: 'Oldest (days)', kind: 'number', width: 8 },
        ], byType, 'No cases match these filters.')],
      },
      {
        id: 'cases', heading: 'Every document',
        tables: [table('cases', 'Documents', [
          { key: 'procedure', label: 'Error type', width: 11 }, { key: 'reference', label: 'Reference', width: 12 }, { key: 'title', label: 'Document', width: 24 },
          { key: 'stage', label: 'Stage', width: 11 }, { key: 'amount', label: 'Amount', kind: 'money', width: 10 }, { key: 'holder', label: 'Held by', width: 14 },
          ...(t.unitIds.length > 1 ? [{ key: 'team', label: 'Team', width: 10 }] : []),
          { key: 'due', label: 'Due', kind: 'date', width: 9 }, { key: 'age', label: 'Age (days)', kind: 'number', width: 7 }, { key: 'waiting', label: 'Waiting on', width: 10 },
          { key: 'overdue', label: 'Overdue', kind: 'flag', width: 7 },
        ], rows, 'No cases match these filters.', { total: totals.count })],
      },
    ],
    primary: 'cases',
    notes: [
      sourceNote(ctx, t), 'A document’s error type is the procedure it follows. Age runs from when the document was opened to when it was closed, or to now.',
      ...(read.cut ? [`Only the ${LIMIT_WORDS} documents due soonest are listed, and the error types count those; the totals count every document. Choose a procedure, or open documents only, to see the rest.`] : []),
    ],
    filters: [
      { label: 'Documents', value: CASE_STATES.find((s) => s.value === state)!.label }, ...procedureFilter(q),
      ...(q.overdue === '1' ? [{ label: 'Overdue', value: 'Only overdue documents' }] : []),
    ],
  };
}
