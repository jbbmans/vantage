import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { TrendingUp, TrendingDown, Minus, FileDown } from 'lucide-react';
import { Panel, Skeleton, Badge, Button, Select } from '@/components/ui/primitives';
import { clientVisual, DrillDialog, VisualView, type DrillList, type DrillTarget } from '@/components/analytics';
import { Table, StatusBadge } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { keys, useMetrics } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatDollars, formatNumber, NO_VALUE } from '../../shared/metrics';
import { hasOutcome } from '../../shared/outcome';
import type { Analysis, Kpi, LedgerRow } from '../../shared/analytics';
import type { DrillRecord } from '../../shared/unitAnalytics';
import type { Movement } from '../../shared/delta';
import { cn, humanize } from '@/lib/utils';

type Q = Record<string, string | number | undefined | null>;

const fmtBy = (kind: Kpi['format']) => (n: number) => (kind === 'money' ? formatDollars(n) : kind === 'percent' ? `${formatNumber(n)}%` : kind === 'hours' ? `${formatNumber(n)} h` : formatNumber(n));

function Delta({ m, kind = 'number' }: { m: Movement; kind?: Kpi['format'] }) {
  const Icon = m.direction === 'up' ? TrendingUp : m.direction === 'down' ? TrendingDown : Minus;
  const f = fmtBy(kind);
  return <span className={cn('fig inline-flex items-center gap-1 text-xs', m.direction === 'up' ? 'text-good' : m.direction === 'down' ? 'text-bad' : 'text-ink-3')}><Icon className="h-3.5 w-3.5" aria-hidden />{m.isNew ? 'new' : m.lapsed ? 'lapsed' : m.pct == null ? f(m.diff) : `${m.pct > 0 ? '+' : ''}${m.pct}%`}</span>;
}

type Measure = 'entries' | 'value';

/** Which entries of the ledger a bar of the analysis counts: by the month it counts in, its area or its category. */
function inBar(row: LedgerRow, visual: string, key: string, measure: Measure): boolean {
  if (visual === 'trend') return row.month === key && (measure === 'entries' || Boolean(row.summable && row.value));
  if (visual === 'area') return (row.area || 'Unassigned') === key;
  if (visual === 'category') return (row.category || 'Other') === key;
  return false;
}

/** The entries behind one bar, from the ledger the analysis already holds: every entry counts once, or its value. */
function analysisDrill(a: Analysis, t: DrillTarget, measure: Measure): DrillList {
  const money = t.visual.id === 'trend' && measure === 'value';
  const rows = a.appendix.filter((r) => inBar(r, t.visual.id, t.bucket.key, measure));
  const records: DrillRecord[] = rows.map((r, i) => ({
    id: r.id || `row-${i}`, kind: 'activity', title: r.title || 'Untitled entry', detail: [r.category, r.area].filter(Boolean).join(' · ') || null,
    date: r.date, who: null, unit: null, status: hasOutcome(r.result) ? 'Has an outcome' : 'No outcome yet', value: money ? Number(r.value) || 0 : 1, to: r.id ? `/records/${r.id}` : null,
  }));
  return { count: records.length, value: records.reduce((n, r) => n + r.value, 0), format: money ? 'money' : 'number', noun: 'entry', records };
}

/** The ledger rows shown at a time: a long record opens without mounting thousands of rows, and grows on request. */
const LEDGER_PAGE = 100;

export default function ReportAnalysis({ q, areaLabel, onDownload }: { q: Q; areaLabel: string; onDownload: () => void }) {
  const cfg = useMetrics();
  // The analysis does not depend on the narrative's style or length, so changing those does not read it again. Reading
  // another Marine's analysis is audited, so it is not read again on focus or failure either.
  const { period, from, to, track, user_id, unit_id } = q;
  const ask = useMemo(() => ({ period, from, to, track, user_id, unit_id }), [period, from, to, track, user_id, unit_id]);
  const query = useQuery({ queryKey: keys.analysis(ask), queryFn: () => api.reportAnalysis(ask), staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerShown, setLedgerShown] = useState(LEDGER_PAGE);
  const ledgerId = useId();
  const [measure, setMeasure] = useState<Measure>('entries');
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  if (query.isPending) return <Skeleton className="h-96" />;
  if (readFailed(query) || !query.data) return <QueryFailure error={query.error} onRetry={() => query.refetch()} what="The analysis" />;
  const a = query.data;
  const ledger = a.appendix.slice(0, ledgerShown);
  const money = cfg.currency_label;
  const valued = (month: string) => a.appendix.filter((r) => r.month === month && r.summable && r.value).length;
  const trend = clientVisual({
    id: 'trend', kind: 'columns', noun: 'entry', format: measure === 'value' ? 'money' : 'number',
    question: measure === 'value' ? `How much ${money.toLowerCase()} was logged each month?` : 'How many entries were logged each month?',
    note: a.monthly.length > 1 ? undefined : 'A period of one month has no trend to draw; its figure is the one month.',
    buckets: a.monthly.map((m) => ({ key: m.month, label: m.label, values: [measure === 'value' ? m.value : m.entries], counts: [measure === 'value' ? valued(m.month) : m.entries] })),
  });
  const areas = clientVisual({
    id: 'area', kind: 'bars', noun: 'entry', format: 'number', question: `Which ${areaLabel.toLowerCase()} did the work go to?`,
    buckets: a.byArea.filter((x) => x.entries).map((x) => ({ key: x.name, label: x.name, hint: `${x.share}% · ${x.outcomeRate}% with outcome`, values: [x.entries], counts: [x.entries] })),
  });
  const categories = clientVisual({
    id: 'category', kind: 'bars', noun: 'entry', format: 'number', question: 'What kind of work was it?',
    buckets: a.byCategory.filter((c) => c.entries).map((x) => ({ key: x.name, label: x.name, hint: x.value ? formatDollars(x.value) : `${x.share}%`, values: [x.entries], counts: [x.entries] })),
  });
  return (
    <div className="space-y-4" data-testid="analysis">
      <Panel title="Executive summary" subtitle={`${a.period.label} against ${a.prior.label}`} action={<Button size="sm" variant="primary" onClick={onDownload}><FileDown className="h-4 w-4" />Export analysis PDF</Button>}>
        <ol className="space-y-1.5 text-sm leading-relaxed text-ink-2" aria-label="Key takeaways">
          {a.takeaways.map((t, i) => <li key={i} className="flex gap-3"><span className="fig w-4 shrink-0 font-semibold text-accent" aria-hidden>{i + 1}</span><span><strong className="font-semibold text-ink">{t.lead}</strong> {t.text}</span></li>)}
        </ol>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {a.kpis.map((k) => (
            <div key={k.key} className="rounded-lg border border-line p-3">
              <p className="text-xs text-ink-3">{k.label}</p>
              <p className="fig mt-1 text-lg font-semibold text-ink">{fmtBy(k.format)(k.value)}</p>
              <p className="mt-0.5 flex items-center justify-between gap-2 text-xs text-ink-3"><span className="fig">prior {fmtBy(k.format)(k.prior)}</span><Delta m={k.movement} kind={k.format} /></p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-ink-3">
          {a.runRate.projectedEntries != null
            ? `Pace: ${Math.round((a.runRate.elapsedFraction || 0) * 100)}% of the period elapsed at ${a.runRate.entriesPerWeek} entries and ${formatDollars(a.runRate.valuePerWeek)} per week; straight-line finish near ${formatNumber(a.runRate.projectedEntries)} entries${a.runRate.projectedValue ? ` and ${formatDollars(a.runRate.projectedValue)}` : ''}.`
            : `Run rate ${a.runRate.entriesPerWeek} entries and ${formatDollars(a.runRate.valuePerWeek)} per week over ${a.runRate.weeks} weeks; prior period ${a.runRate.priorEntriesPerWeek} and ${formatDollars(a.runRate.priorValuePerWeek)}.`}
        </p>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <VisualView
          className="lg:col-span-2"
          first="Month"
          visual={trend}
          onDrill={setDrill}
          actions={<Select aria-label="Measure" className="w-40" value={measure} onValueChange={(v) => setMeasure(v as Measure)} options={[{ value: 'entries', label: 'Entries' }, { value: 'value', label: money }]} />}
        />
        <Panel title="Logging cadence">
          <dl className="space-y-1.5 text-sm">
            {([['Active days', `${a.consistency.activeDays} of ${a.consistency.spanDays}`], ['Entries per active day', String(a.consistency.entriesPerActiveDay)], ['Weeks with nothing logged', `${a.consistency.zeroWeeks} of ${a.consistency.weeks}`], ['Longest gap', `${a.consistency.longestGapDays} days`], ['Mean per week (σ)', `${a.consistency.meanPerWeek} (${a.consistency.stdevPerWeek})`], ['Busiest week', a.consistency.busiestWeek ? `${a.consistency.busiestWeek.week}: ${a.consistency.busiestWeek.entries}` : NO_VALUE]] as Array<[string, string]>).map(([k, v]) => <div key={k} className="flex items-center justify-between gap-2"><dt className="text-ink-2">{k}</dt><dd className="fig text-ink">{v}</dd></div>)}
          </dl>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-2">
          <VisualView visual={areas} onDrill={setDrill} first={areaLabel} />
          {a.byArea.some((x) => x.priorEntries || x.entries) && <ul className="space-y-1 px-1 text-xs text-ink-3" aria-label={`Change by ${areaLabel} on ${a.prior.label}`}>{a.byArea.map((x) => <li key={x.name} className="flex justify-between"><span>{x.name}</span><Delta m={x.movement} /></li>)}</ul>}
        </div>
        <VisualView visual={categories} onDrill={setDrill} first="Category" />
        <Panel title={`${money} by type`}>
          {a.byValueType.some((t) => t.amount) ? <ul className="space-y-1.5 text-sm">{a.byValueType.filter((t) => t.amount || t.prior).map((t) => <li key={t.key} className="flex items-center justify-between gap-2"><span className="text-ink">{t.label}{!t.summable && <Badge className="ml-1">separate</Badge>}</span><span className="flex items-center gap-2"><span className="fig text-ink">{formatDollars(t.amount)}</span><span className="fig text-xs text-ink-3">{t.share}%</span><Delta m={t.movement} kind="money" /></span></li>)}</ul> : <p className="text-sm text-ink-3">No {money.toLowerCase()} recorded in this period.</p>}
          <p className="mt-3 text-xs text-ink-3">Top three entries carry {a.concentration.top3ValueShare}% of the headline; concentration index {formatNumber(a.concentration.hhi)}.</p>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title={`Largest entries by ${money.toLowerCase()}`} padded={false}>
          <Table label={`Largest entries by ${money.toLowerCase()}`} head={<><th>Date</th><th>Entry</th><th className="text-right">Amount</th></>} minWidth={360}>{a.concentration.topByValue.map((e) => <tr key={e.id}><td className="fig text-xs">{e.date}</td><td className="text-ink"><EntryTitle row={e} /><span className="block text-xs text-ink-3">{e.value_type}</span></td><td className="fig text-right">{formatDollars(e.value || 0)}</td></tr>)}{!a.concentration.topByValue.length && <tr><td colSpan={3} className="text-sm text-ink-3">Nothing valued this period.</td></tr>}</Table>
        </Panel>
        <Panel title="Largest entries by actions counted" padded={false}>
          <Table label="Largest entries by actions counted" head={<><th>Date</th><th>Entry</th><th className="text-right">Count</th></>} minWidth={360}>{a.concentration.topByQuantity.map((e) => <tr key={e.id}><td className="fig text-xs">{e.date}</td><td className="text-ink"><EntryTitle row={e} /></td><td className="fig text-right">{formatNumber(e.quantity || 0)} {e.unit_label}</td></tr>)}{!a.concentration.topByQuantity.length && <tr><td colSpan={3} className="text-sm text-ink-3">Nothing counted this period.</td></tr>}</Table>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* No average of another Marine's entries: each keeps its own score in the ledger. */}
        <Panel title="Coverage" subtitle={a.coverage.avgStrength == null ? undefined : `average strength ${a.coverage.avgStrength} of 5`}>
          <ul className="space-y-2">{a.coverage.fields.map((f) => <li key={f.key}><div className="flex items-center justify-between text-sm"><span className="text-ink">{f.label}</span><span className="fig text-xs text-ink-3">{f.count} · {f.pct}%</span></div><div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-3"><div className={cn('h-full', f.pct >= 80 ? 'bg-good' : f.pct >= 50 ? 'bg-warn' : 'bg-bad')} style={{ width: `${f.pct}%` }} /></div></li>)}</ul>
          {(a.coverage.emptyAreas.length > 0 || a.coverage.unusedCategories.length > 0) && <p className="mt-3 text-xs text-ink-3">{a.coverage.emptyAreas.length ? `Nothing under ${a.coverage.emptyAreas.join(', ')}. ` : ''}{a.coverage.unusedCategories.length ? `Unused: ${a.coverage.unusedCategories.join(', ')}.` : ''}</p>}
        </Panel>
        <Panel title="Data quality">
          {a.quality.length ? <ul className="space-y-2 text-sm">{a.quality.map((qi) => <li key={qi.key}><span className="fig font-semibold text-ink">{qi.count}</span> <span className="text-ink">{qi.label}</span><span className="block text-xs text-ink-3">{qi.detail}</span></li>)}</ul> : <p className="text-sm text-ink-3">No open issues. Every entry is dated, tagged, and carries an outcome.</p>}
        </Panel>
        <Panel title="Goals" subtitle={`${a.goals.active} active · ${a.goals.achieved} achieved · attainment ${a.goals.attainment}%`}>
          {a.goals.items.length ? <ul className="space-y-2">{a.goals.items.slice(0, 8).map((g, i) => <li key={i}><div className="flex items-center justify-between gap-2 text-sm"><span className="truncate text-ink">{g.title}</span><span className="flex items-center gap-2"><StatusBadge value={g.status} /><span className="fig text-xs text-ink-3">{g.pct}%</span></span></div><div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-3"><div className="h-full bg-accent" style={{ width: `${g.pct}%` }} /></div></li>)}</ul> : <p className="text-sm text-ink-3">No goals in this period.</p>}
        </Panel>
      </div>

      <Panel title="Career record" subtitle={`${formatNumber(a.career.trainingHours)} training hours · ${a.career.awards.length} awards · ${a.career.counselings.count} counselings`}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-sm">
          <div><p className="eyebrow mb-1">Training</p>{a.career.hoursByType.length ? <ul className="space-y-1">{a.career.hoursByType.map((t) => <li key={t.type} className="flex justify-between"><span className="text-ink">{humanize(t.type)}</span><span className="fig text-ink-2">{formatNumber(t.hours)} h · {t.count}</span></li>)}</ul> : <p className="text-ink-3">None in period.</p>}</div>
          <div><p className="eyebrow mb-1">Awards</p>{a.career.awards.length ? <ul className="space-y-1">{a.career.awards.map((w, i) => <li key={i} className="flex justify-between gap-2"><span className="truncate text-ink">{w.name}</span><StatusBadge value={w.status} /></li>)}</ul> : <p className="text-ink-3">None in period.</p>}</div>
          <div><p className="eyebrow mb-1">Counseling</p><p className="text-ink-2">{a.career.counselings.count ? `${a.career.counselings.count} sessions${a.career.counselings.avgIntervalDays ? `, every ${a.career.counselings.avgIntervalDays} days` : ''}${a.career.counselings.lastDate ? `, last ${a.career.counselings.lastDate}` : ''}${a.career.counselings.unacknowledged ? `, ${a.career.counselings.unacknowledged} unacknowledged` : ''}.` : 'None in period.'}</p></div>
        </div>
      </Panel>

      <Panel title="Entry ledger" subtitle={`${a.appendix.length} completed entries in ${a.period.label}`} action={<Button size="sm" variant="ghost" aria-expanded={ledgerOpen} aria-controls={ledgerId} onClick={() => setLedgerOpen((v) => !v)}>{ledgerOpen ? 'Hide the ledger' : 'Show the ledger'}</Button>} padded={false}>
        <div id={ledgerId}>
          {ledgerOpen ? (
            <>
              <Table label="Entry ledger" head={<><th>Date</th><th>Entry</th><th>Area</th><th className="text-right">Count</th><th className="text-right">{money}</th><th>Outcome</th><th className="text-right">Score</th></>} minWidth={760}>
                {ledger.map((e, i) => <tr key={e.id || `row-${i}`}><td className="fig text-xs">{e.date}</td><td className="text-ink"><EntryTitle row={e} /></td><td className="text-xs text-ink-2">{e.area}</td><td className="fig text-right text-xs">{e.quantity == null ? '' : `${formatNumber(e.quantity)} ${e.unit_label || ''}`}</td><td className="fig text-right text-xs">{e.value == null ? '' : formatDollars(e.value)}</td><td className="text-xs text-ink-2">{e.result}</td><td className="fig text-right text-xs">{e.strength}</td></tr>)}
                {!a.appendix.length && <tr><td colSpan={7} className="text-sm text-ink-3">No entries in this period.</td></tr>}
              </Table>
              {a.appendix.length > LEDGER_PAGE && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2 text-xs text-ink-3">
                  <span role="status">Showing {formatNumber(ledger.length)} of {formatNumber(a.appendix.length)}.</span>
                  {/* One button that changes its words, so focus stays on it when the last rows arrive. */}
                  <button type="button" className="link" onClick={() => setLedgerShown((n) => (ledger.length < a.appendix.length ? n + LEDGER_PAGE : LEDGER_PAGE))}>
                    {ledger.length < a.appendix.length ? `Show ${formatNumber(Math.min(LEDGER_PAGE, a.appendix.length - ledger.length))} more` : 'Show fewer'}
                  </button>
                </p>
              )}
            </>
          ) : <p className="px-4 py-3 text-sm text-ink-3">The PDF always includes the full ledger as an appendix.</p>}
        </div>
      </Panel>
      {drill && (
        <DrillDialog
          title={drill.bucket.label}
          description={drill.visual.question}
          queryKey={['analysis-drill', ask, drill.visual.id, drill.bucket.key, measure]}
          load={async () => analysisDrill(a, drill, measure)}
          expected={drill.bucket.value}
          onClose={() => setDrill(null)}
        />
      )}
    </div>
  );
}

function EntryTitle({ row }: { row: LedgerRow }) {
  return row.id ? <Link to={`/records/${row.id}`} className="hover:underline">{row.title}</Link> : <>{row.title}</>;
}
