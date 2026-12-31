import type { AnalysisReport } from './analytics.ts';
import type { Narrative } from '../../shared/narrative.ts';
import type { Kpi } from '../../shared/analytics.ts';
import type { Movement } from '../../shared/delta.ts';
import { notShown, type PackageGroup } from '../../shared/bullets.ts';
import { formatDollars, formatDollarsExact, formatNumber, NO_VALUE } from '../../shared/metrics.ts';
import { shareOf } from '../../shared/share.ts';
import { headlinesOf, monthName, takeawaysOf } from '../../shared/analysisStory.ts';
import { labelledColumn } from '../../shared/reportCatalog.ts';
import { newPdf, pdfBytes, textWidth } from '../lib/pdfDocument.ts';
import { INK, MARGINS, MUTED, chapter, cover, facts, frame, hairline, paragraph, points, subhead, takeaways, tiles, type NavEntry, type Tile } from '../lib/pdfDesign.ts';
import { table, type Column } from '../lib/pdfTable.ts';
import { barChart, columnChart, meters, shareBar } from '../lib/pdfCharts.ts';

interface AnalysisPdfInput { report: AnalysisReport; narrative?: Narrative; pkg?: PackageGroup[]; classification?: string }

/**
 * The performance analysis as a printed report, in the design every report shares (ADR-0070). A cover with the
 * contents; an executive summary of key figures and takeaways; then activity, composition, the largest entries, how
 * complete the record is, goals and the career record, each under a headline that says what its figures show; the
 * narrative and bullet package where they were asked for; the entry ledger; and what each figure counts, in plain
 * words. Every sentence is drawn from the figures (shared/analysisStory.ts); the screen says the same.
 */
export function renderAnalysisPdf(input: AnalysisPdfInput): Promise<Buffer> {
  const doc = newPdf({ margins: MARGINS.portrait, bufferPages: true, title: `Performance analysis · ${input.report.subject} · ${input.report.label}`, subject: input.report.subject });
  return pdfBytes(doc, () => draw(doc, input));
}

const n = formatNumber;
const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
const count = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const either = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const pctOf = (part: number, whole: number) => `${shareOf(part, whole, 0)}%`;
const right = (key: string, label: string, width: number): Column => ({ key, label, width, align: 'right', whole: true });

async function draw(doc: PDFKit.PDFDocument, input: AnalysisPdfInput) {
  const { report: r } = input;
  const symbol = r.metricsConfig.currency_symbol; const currency = r.metricsConfig.currency_label; const lc = currency.toLowerCase();
  const exact = (v: number) => formatDollarsExact(v, symbol);
  const short = (v: number) => formatDollars(v, symbol);
  const figure = (v: number, kind: Kpi['format']) => (kind === 'money' ? short(v) : kind === 'percent' ? `${n(v)}%` : kind === 'hours' ? `${n(v)} h` : n(v));
  /** A move as a table prints it: "+3 (+300%)", "New", "No change". */
  const change = (m: Movement, kind: Kpi['format'] = 'number') => {
    if (!m.current && !m.prior) return NO_VALUE;
    if (m.isNew) return 'New';
    if (m.direction === 'flat') return 'No change';
    const abs = Math.abs(m.diff);
    const amount = kind === 'money' ? short(abs) : kind === 'percent' ? `${n(abs)} pts` : n(abs);
    return `${m.diff > 0 ? '+' : '-'}${amount}${m.pct == null ? '' : ` (${m.pct > 0 ? '+' : ''}${n(m.pct)}%)`}`;
  };
  /** A key figure, with how it moved against the prior period in words. */
  const tileOf = (k: Kpi): Tile => {
    const m = k.movement; const prior = figure(k.prior, k.format);
    const moved = !m.current && !m.prior ? 'None in either period'
      : m.isNew ? 'New; none in the prior period'
        : m.direction === 'flat' ? `Level with the prior period (${prior})`
          : k.format === 'percent' ? `${m.diff > 0 ? '+' : '-'}${n(Math.abs(m.diff))} pts vs prior (${prior})`
            : `${m.pct != null && m.pct > 0 ? '+' : ''}${m.pct == null ? '' : `${n(m.pct)}% `}vs prior (${prior})`;
    return { label: k.label, value: figure(k.value, k.format), change: moved, direction: m.direction === 'flat' || (!m.current && !m.prior) ? null : m.direction };
  };
  const kpi = (key: string) => r.kpis.find((k) => k.key === key);

  const nav: NavEntry[] = [];
  const said = takeawaysOf(r, r.metricsConfig);
  const head = headlinesOf(r, r.metricsConfig);
  const cur = r.counts.current;
  const track = r.track === 'fitrep' ? 'FITREP' : 'JEPES';
  const area = r.track === 'fitrep' ? 'FITREP section' : 'JEPES area';
  const units = r.units.map((u) => u.short_name || u.name).join(', ');

  const contents = cover(doc, {
    kicker: 'Performance analysis',
    title: r.subject || 'Performance record',
    subtitle: [units, r.person?.mos ? `MOS ${r.person.mos}` : '', `${track} track`].filter(Boolean).join('  ·  '),
    details: [
      ['Period', `${r.period.label}\n${r.period.from} to ${r.period.to}`],
      ['Compared with', `${r.prior.label}\n${r.prior.from} to ${r.prior.to}`],
      ['Prepared', r.generatedAt],
      ['Entries', `${n(cur)} completed in the period`],
    ],
    about: 'Source-backed analysis prepared in Vantage. Every figure traces to a logged record. Official evaluations are written and recorded by the chain of command on MOL.',
  });

  // 01 The figures that matter, and what they say.
  chapter(doc, { number: '01', label: 'Executive summary', title: head.summary, newPage: true }, nav);
  // What the work produced first; the count of entries after it, since a count of entries measures typing.
  tiles(doc, ['value', 'quantity', 'outcome', 'entries', 'training', 'awards', 'counselings', 'reviewed'].map(kpi).filter((k): k is Kpi => Boolean(k)).map(tileOf), { columns: 4 });
  subhead(doc, 'Key takeaways', { keep: 70 });
  takeaways(doc, said);
  if (cur) shareBar(doc, { title: `Entries by ${area}`, parts: r.byArea.map((a) => ({ label: a.name, value: a.entries })), format: (v) => n(v), source: `From the table ${cap(area)}s in detail, section 03.` });

  // 02 When the work was logged.
  chapter(doc, { number: '02', label: 'Activity', title: head.activity, newPage: true }, nav);
  if (r.monthly.length > 1) {
    columnChart(doc, { title: 'Entries per month', bars: r.monthly.map((m) => ({ label: monthName(m.month, 'axis'), value: m.entries })), format: n, labelled: labelledColumn, source: 'From the table Month by month, column Entries.' });
    if (r.monthly.some((m) => m.value)) columnChart(doc, { title: `Headline ${lc} per month`, bars: r.monthly.map((m) => ({ label: monthName(m.month, 'axis'), value: m.value })), format: short, labelled: labelledColumn, source: `From the table Month by month, column Headline ${lc}.` });
  }
  const sum = (f: (m: AnalysisReport['monthly'][number]) => number) => Math.round(r.monthly.reduce((s, m) => s + f(m), 0) * 100) / 100;
  const outcomes = sum((m) => m.withOutcome);
  await table(doc, {
    title: 'Month by month',
    columns: [{ key: 'label', label: 'Month', width: 18 }, right('entries', 'Entries', 12), right('value', `Headline ${lc}`, 22), right('quantity', 'Actions', 14), right('withOutcome', 'With an outcome', 20)],
    rows: r.monthly.map((m) => ({ label: monthName(m.month, 'short'), entries: n(m.entries), value: exact(m.value), quantity: n(m.quantity), withOutcome: `${n(m.withOutcome)} (${pctOf(m.withOutcome, m.entries)})` })),
    total: r.monthly.length > 1 ? { label: 'Total', entries: n(sum((m) => m.entries)), value: exact(sum((m) => m.value)), quantity: n(sum((m) => m.quantity)), withOutcome: `${n(outcomes)} (${pctOf(outcomes, cur)})` } : undefined,
    empty: 'No entries in this period.',
  });
  subhead(doc, 'Pace and cadence', { keep: 80 });
  const rr = r.runRate; const c = r.consistency;
  facts(doc, [
    ['Entries a week', `${n(rr.entriesPerWeek)} (prior ${n(rr.priorEntriesPerWeek)})`],
    [`Headline ${lc} a week`, `${short(rr.valuePerWeek)} (prior ${short(rr.priorValuePerWeek)})`],
    ['Active days', `${n(c.activeDays)} of ${n(c.spanDays)}`],
    ['Weeks with no entry', `${n(c.zeroWeeks)} of ${n(c.weeks)}`],
    ['Longest gap without an entry', `${count(c.longestGapDays, 'day')}`],
    ['Busiest week', c.busiestWeek ? `Week of ${c.busiestWeek.week}, ${count(c.busiestWeek.entries, 'entry', 'entries')}` : NO_VALUE],
    ['Entries per active day', n(c.entriesPerActiveDay)],
    ['Mean entries a week (standard deviation)', `${n(c.meanPerWeek)} (${n(c.stdevPerWeek)})`],
    ...(rr.projectedEntries != null ? [['Projected by the period end', `${count(rr.projectedEntries, 'entry', 'entries')}${rr.projectedValue ? `, ${short(rr.projectedValue)}` : ''}`], ['Share of the period passed', `${n(Math.round((rr.elapsedFraction || 0) * 100))}%`]] as Array<[string, string]> : []),
  ], { columns: 2, rule: true });

  // 03 Where the work falls.
  chapter(doc, { number: '03', label: 'Composition', title: head.composition, newPage: true }, nav);
  const filled = r.byArea.filter((a) => a.entries);
  if (filled.length >= 2) barChart(doc, { title: `Entries by ${area}`, bars: filled.map((a) => ({ label: a.name, value: a.entries })), format: n, source: `From the table ${cap(area)}s in detail.` });
  const share = (v: number) => `${n(v)}%`;
  await table(doc, {
    title: `${cap(area)}s in detail`,
    columns: [{ key: 'name', label: cap(area), width: 32 }, right('entries', 'Entries', 10), right('share', 'Share', 9), right('value', `Headline ${lc}`, 18), right('outcome', 'With an outcome', 13), right('change', 'Change in entries', 18)],
    rows: r.byArea.map((a) => ({ name: a.name, entries: n(a.entries), share: share(a.share), value: exact(a.value), outcome: share(a.outcomeRate), change: change(a.movement) })),
    total: cur ? { name: 'Total', entries: n(cur), share: '100%', value: exact(Math.round(r.byArea.reduce((s, a) => s + a.value, 0) * 100) / 100), outcome: share(kpi('outcome')?.value ?? 0), change: kpi('entries') ? change(kpi('entries')!.movement) : NO_VALUE } : undefined,
    empty: 'No entries in this period.',
  });
  await table(doc, {
    title: 'Entries by category',
    columns: [{ key: 'name', label: 'Category', width: 32 }, right('entries', 'Entries', 10), right('share', 'Share', 9), right('value', `Headline ${lc}`, 18), right('quantity', 'Actions', 13), right('change', 'Change in entries', 18)],
    rows: r.byCategory.filter((x) => x.entries || x.priorEntries).map((x) => ({ name: x.name, entries: n(x.entries), share: share(x.share), value: exact(x.value), quantity: n(x.quantity), change: change(x.movement) })),
    empty: 'No entries in this period.',
  });
  await table(doc, {
    title: `${currency} by value type`, note: `Only the types that count toward the headline add up to headline ${lc}; the others are tracked separately.`,
    columns: [{ key: 'label', label: 'Value type', width: 22 }, { key: 'headline', label: 'Counts toward headline', width: 16 }, right('entries', 'Entries', 10), right('amount', 'Amount', 20), right('share', 'Share', 9), right('change', 'Change', 20)],
    rows: r.byValueType.map((t) => ({ label: t.label, headline: t.summable ? 'Yes' : 'No', entries: n(t.entries), amount: exact(t.amount), share: share(t.share), change: change(t.movement, 'money') })),
    empty: `No ${lc} recorded in this period.`,
  });
  if (r.bySystem.length || r.byOrganization.length || r.byUnitLabel.length) {
    await table(doc, {
      title: 'Systems, organizations and units of work',
      columns: [{ key: 'kind', label: 'Kind', width: 15 }, { key: 'name', label: 'Name', width: 37 }, right('entries', 'Entries', 12), right('value', `Headline ${lc}`, 18), right('quantity', 'Actions', 18)],
      rows: [
        ...r.bySystem.map((s) => ({ kind: 'System', name: s.name, entries: n(s.entries), value: exact(s.value), quantity: n(s.quantity) })),
        ...r.byOrganization.map((s) => ({ kind: 'Organization', name: s.name, entries: n(s.entries), value: exact(s.value), quantity: n(s.quantity) })),
        ...r.byUnitLabel.map((u) => ({ kind: 'Unit of work', name: u.unit, entries: n(u.entries), value: '', quantity: `${n(u.total)} (${change(u.movement)})` })),
      ],
      empty: 'None named in this period.',
    });
  }

  // 04 What carries the most.
  chapter(doc, { number: '04', label: 'Largest entries', title: head.largest, keep: 140 }, nav);
  const headline = kpi('value')?.value ?? 0;
  await table(doc, {
    title: `Largest entries by headline ${lc}`,
    columns: [{ key: 'date', label: 'Date', width: 13, whole: true }, { key: 'title', label: 'Entry', width: 45 }, { key: 'type', label: 'Value type', width: 14 }, right('amount', 'Amount', 17), right('share', 'Share', 11)],
    rows: r.concentration.topByValue.map((e) => ({ date: e.date ?? NO_VALUE, title: e.title, type: e.value_type ?? NO_VALUE, amount: exact(e.value || 0), share: pctOf(e.value || 0, headline) })),
    empty: `No entry carries headline ${lc} in this period.`,
  });
  await table(doc, {
    title: 'Largest entries by actions counted',
    columns: [{ key: 'date', label: 'Date', width: 13, whole: true }, { key: 'title', label: 'Entry', width: 53 }, right('quantity', 'Count', 14), { key: 'unit', label: 'Unit', width: 20 }],
    rows: r.concentration.topByQuantity.map((e) => ({ date: e.date ?? NO_VALUE, title: e.title, quantity: n(e.quantity || 0), unit: e.unit_label ?? NO_VALUE })),
    empty: 'No entry carries a count in this period.',
  });

  // 05 How much of what makes an entry strong the record holds.
  chapter(doc, { number: '05', label: 'Record completeness', title: head.completeness, sub: 'How many of the period’s entries carry each detail.', keep: 150 }, nav);
  meters(doc, r.coverage.fields.map((f) => ({ label: f.label, pct: f.pct, value: `${n(f.count)} of ${n(cur)}  ·  ${n(f.pct)}%` })));
  // An analysis about another Marine gives no average of them: each entry's score stays in the ledger.
  points(doc, [
    r.coverage.avgStrength == null ? '' : `Average strength ${n(r.coverage.avgStrength)} of 5 (${r.coverage.strengthDistribution.map((s) => `${n(s.count)} at ${s.strength}`).join(', ')}).`,
    r.coverage.emptyAreas.length ? `No entries under ${either(r.coverage.emptyAreas)}.` : '',
    r.coverage.unusedCategories.length ? `Categories with no entries: ${r.coverage.unusedCategories.join(', ')}.` : '',
    r.coverage.planned ? `${count(r.coverage.planned, 'planned entry', 'planned entries')} left out of every figure.` : '',
  ].filter(Boolean));
  if (r.quality.length) { subhead(doc, 'Open issues', { keep: 30 }); points(doc, r.quality.map((q) => `${n(q.count)} ${q.label}: ${q.detail}`)); }

  // 06 Goals.
  chapter(doc, { number: '06', label: 'Goals', title: head.goals, keep: 100 }, nav);
  const g = r.goals;
  if (g.total) paragraph(doc, `${n(g.total)} in scope: ${n(g.active)} active, ${n(g.achieved)} achieved, ${n(g.missed)} missed, ${n(g.paused)} paused. Attainment on closed goals: ${n(g.attainment)}%.`);
  await table(doc, {
    title: 'Goals in scope',
    columns: [{ key: 'title', label: 'Goal', width: 42 }, { key: 'status', label: 'Status', width: 13 }, right('progress', 'Progress', 29), right('due', 'Due', 16)],
    rows: g.items.map((x) => ({ title: x.title, status: cap(x.status), progress: `${n(x.current)} of ${n(x.target)}${x.unit_label ? ` ${x.unit_label}` : ''} (${n(x.pct)}%)`, due: x.period_end ?? NO_VALUE })),
    empty: 'No goals in this period.',
  });

  // 07 Training, awards and counseling.
  chapter(doc, { number: '07', label: 'Career record', title: head.career, keep: 120 }, nav);
  const k = r.career;
  facts(doc, [
    ['Training hours', `${n(k.trainingHours)} (prior ${n(k.priorTrainingHours)})`],
    ['Hours by type', k.hoursByType.length ? k.hoursByType.map((t) => `${t.type} ${n(t.hours)} h`).join(', ') : NO_VALUE],
    ['Awards', `${n(k.awards.length)} (prior ${n(k.priorAwards)})`],
    ['Awards by status', k.awardsByStatus.length ? k.awardsByStatus.map((a) => `${n(a.count)} ${a.status.replace('_', ' ')}`).join(', ') : NO_VALUE],
    ['Counselings', n(k.counselings.count)],
    ['Last counseling', k.counselings.lastDate ?? NO_VALUE],
    ['Average time between counselings', k.counselings.avgIntervalDays ? count(k.counselings.avgIntervalDays, 'day') : NO_VALUE],
    ['Not acknowledged', n(k.counselings.unacknowledged)],
  ], { columns: 2, rule: true });
  if (k.trainings.length) await table(doc, { title: 'Training', columns: [{ key: 'date', label: 'Date', width: 14, whole: true }, { key: 'title', label: 'Title', width: 48 }, { key: 'type', label: 'Type', width: 16 }, right('hours', 'Hours', 10), { key: 'status', label: 'Status', width: 12 }], rows: k.trainings.map((t) => ({ date: t.date ?? NO_VALUE, title: t.title, type: t.type ?? NO_VALUE, hours: t.hours == null ? NO_VALUE : n(t.hours), status: cap(t.status ?? NO_VALUE) })), empty: 'No training in this period.' });
  if (k.awards.length) await table(doc, { title: 'Awards and recognition', columns: [{ key: 'date', label: 'Date', width: 14, whole: true }, { key: 'name', label: 'Award', width: 54 }, { key: 'type', label: 'Type', width: 18 }, { key: 'status', label: 'Status', width: 14 }], rows: k.awards.map((a) => ({ date: a.date ?? NO_VALUE, name: a.name, type: (a.type ?? NO_VALUE).replace('_', ' '), status: cap(a.status.replace('_', ' ')) })), empty: 'No awards in this period.' });

  // 08 The narrative and the bullet package, where they were asked for.
  if (input.narrative || input.pkg) {
    const nar = input.narrative;
    chapter(doc, { number: '08', label: `${track} narrative and bullet package`, title: nar?.text ? `A narrative of ${n(nar.length)} characters, written from the period’s entries` : `The ${track} bullet package, area by area`, newPage: true }, nav);
    if (nar?.text) {
      const left = doc.page.margins.left; const width = textWidth(doc);
      subhead(doc, track === 'FITREP' ? 'Section C draft: billet accomplishments' : 'Billet accomplishments', { keep: 60 });
      hairline(doc, left, doc.y, width, INK, 0.8);
      doc.moveDown(0.6);
      paragraph(doc, nar.text, { color: INK, size: 9.5 });
      hairline(doc, left, doc.y + 2, width, INK, 0.8);
      doc.moveDown(0.6);
      paragraph(doc, `${nar.length} of ${nar.limit} characters.`, { color: MUTED, size: 8 });
    }
    for (const group of input.pkg || []) {
      if (!group.count) continue;
      subhead(doc, `${group.area} (${n(group.count)})`, { keep: 30 });
      points(doc, group.bullets.map((b) => b.text), { color: INK, size: 8.8 });
      if (group.rollup) paragraph(doc, group.rollup, { size: 8.6 });
      // Nothing the cap or the writer leaves out goes without a word, so the area's count adds up.
      const unsaid = notShown(group);
      if (unsaid) paragraph(doc, unsaid, { color: MUTED, size: 8 });
      if (group.held?.length) { paragraph(doc, 'Held back from the input:', { color: MUTED, size: 8, gap: 1 }); points(doc, group.held.map((h) => `${h.text} (${h.reason})`), { size: 8, color: MUTED }); }
    }
  }

  // A. Every entry. B. What the figures count.
  chapter(doc, { number: 'A', label: 'Entry ledger', title: `Every completed entry in ${r.period.label}, newest first`, newPage: true, keep: 60 }, nav);
  paragraph(doc, 'Score: one point each for opening with what was done, a number, an outcome, a measured outcome and an area, 5 in all.', { color: MUTED, size: 8 });
  await table(doc, {
    size: 7.4,
    columns: [{ key: 'date', label: 'Date', width: 11, whole: true }, { key: 'title', label: 'Entry', width: 30 }, { key: 'area', label: 'Area', width: 14 }, { key: 'category', label: 'Category', width: 12 }, right('qty', 'Count', 10), { key: 'value', label: currency, width: 13, align: 'right' }, { key: 'result', label: 'Outcome', width: 18 }, right('strength', 'Score', 6)],
    rows: r.appendix.map((e) => ({ date: e.date ?? NO_VALUE, title: e.title, area: e.area ?? NO_VALUE, category: e.category ?? NO_VALUE, qty: e.quantity == null ? NO_VALUE : `${n(e.quantity)}${e.unit_label ? ` ${e.unit_label}` : ''}`, value: e.value == null ? NO_VALUE : `${exact(e.value)}${e.value_type ? ` (${e.value_type})` : ''}`, result: e.result ?? NO_VALUE, strength: n(e.strength) })),
    empty: 'No entries in this period.',
  });

  const counted = r.metricsConfig.value_types.filter((t) => t.summable).map((t) => t.label);
  const apart = r.metricsConfig.value_types.filter((t) => !t.summable).map((t) => t.label);
  chapter(doc, { number: 'B', label: 'How to read this report', title: 'What each figure counts, in plain words', keep: 160 }, nav);
  facts(doc, [
    ['Entries', `Completed entries with a day in the period, each counted once, on its first day there. Planned entries are left out of every figure${r.coverage.planned ? `: ${n(r.coverage.planned)} this period` : ''}.`],
    [`Headline ${lc}`, counted.length ? `The sum of the value types that count toward the headline: ${either(counted)}.` : 'No value type counts toward the headline.'],
    [`${currency} tracked separately`, apart.length ? `Amounts of the other value types (${either(apart)}), shown on their own and never added to the headline.` : 'Every value type counts toward the headline.'],
    ['Actions counted', 'The sum of the counts entries carry: documents, transactions, Marines trained and the like.'],
    ['With an outcome', 'Entries that say what the work achieved.'],
    ['Change', `Against the prior period of the same length, ${r.prior.from} to ${r.prior.to}. “New” means none in the prior period.`],
    ['Share', `A row’s part of the period’s entries, or of its headline ${lc}.`],
    ['Score', 'Each entry scores 0 to 5: one point each for opening with what was done, a number, an outcome, a measured outcome and an area.'],
    ['Concentration index', `The sum of each entry’s squared share of headline ${lc}: near 0 when it is spread over many entries, 10,000 when one entry carries all of it. This period: ${n(r.concentration.hhi)}.`],
    ['Active days and gaps', 'Days with at least one entry, and the longest run of days with none.'],
    ...(rr.projectedEntries != null ? [['Projection', 'The period’s figures carried to its end at the rate so far, in a straight line.']] as Array<[string, string]> : []),
  ], { columns: 1, rule: true, terms: true });

  contents(nav);
  frame(doc, {
    marking: input.classification || 'Working paper',
    title: 'Performance analysis',
    context: `${r.subject}  ·  ${r.period.label}`,
    source: `Prepared ${r.generatedAt} in Vantage. Every figure traces to a logged record.`,
    cover: true,
  });
}
