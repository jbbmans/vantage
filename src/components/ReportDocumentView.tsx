import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/primitives';
import { ScrollRegion } from '@/components/common';
import { REPORT_SPECS, chartBars, formatCell, isRightAligned, labelledColumn, printsWide, type ReportChart, type ReportDocument, type ReportFigure, type ReportTable, type ReportColumn } from '../../shared/reportCatalog';

/**
 * One report document, drawn as the PDF draws it (ADR-0020). The library shows it on screen and the print page prints
 * it. Printed, each table's header repeats on every page it reaches, a row never splits across pages, and the handling
 * line heads and foots every page.
 */
export default function ReportDocumentView({ doc, variant = 'screen' }: { doc: ReportDocument; variant?: 'screen' | 'print' }) {
  const Title = variant === 'print' ? 'h1' : 'h2';
  const Heading = variant === 'print' ? 'h2' : 'h3';
  const fmt = (f: ReportFigure) => formatCell(f.value, f.kind, doc.currency);
  const body = (
    <>
      <header className="report-cover">
        <p className="eyebrow">Vantage · {doc.title}</p>
        <Title id="report-title" className="report-title">{doc.title}</Title>
        <p className="report-about">{doc.about}</p>
        <p className="report-question">{REPORT_SPECS[doc.type]?.question}</p>
        <dl className="report-facts">
          {doc.unit ? <div><dt>Unit</dt><dd>{doc.unit}</dd></div> : null}
          {doc.period ? <div><dt>Period</dt><dd>{doc.period.label}{doc.period.from && doc.period.to ? ` (${doc.period.from} to ${doc.period.to})` : ''}</dd></div> : null}
          <div><dt>Generated</dt><dd>{doc.generated.on} by {doc.generated.by}</dd></div>
        </dl>
        {doc.filters.length ? (
          <div className="report-filters">
            <p className="report-filters-head">Scope</p>
            <dl>{doc.filters.map((f) => <div key={`${f.label}:${f.value}`}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>
          </div>
        ) : null}
      </header>

      {doc.privacy ? (
        <section className="report-section" aria-labelledby="report-privacy">
          <Heading id="report-privacy" className="report-heading report-kicker">Privacy Act statement</Heading>
          {doc.privacy.split('\n').filter((p) => p.trim()).map((p, i) => <p key={i} className="report-lede">{p}</p>)}
        </section>
      ) : null}

      {doc.summary.length ? (
        <section className="report-section" aria-labelledby="report-summary">
          <Heading id="report-summary" className="report-heading report-kicker">Summary</Heading>
          <Figures list={doc.summary} fmt={fmt} label="Summary" />
        </section>
      ) : null}

      {doc.sections.map((s) => (
        <section key={s.id} className="report-section" aria-labelledby={`report-${s.id}`}>
          {/* With the sentence its figures support, the section's name stands over it in small capitals, as in the PDF. */}
          <Heading id={`report-${s.id}`} className={cn('report-heading', s.headline && 'report-kicker')}>{s.heading}</Heading>
          {s.headline ? <p className="report-headline">{s.headline}</p> : null}
          {s.lede ? <p className="report-lede">{s.lede}</p> : null}
          {s.figures?.length ? <Figures list={s.figures} fmt={fmt} label={s.heading} /> : null}
          {s.chart ? <Bars chart={s.chart} currency={doc.currency} source={s.tables.find((t) => t.id === s.chart!.table)} /> : null}
          {s.tables.map((t) => <Table key={t.id} table={t} currency={doc.currency} all={variant === 'print'} />)}
          {s.notes?.length ? <ul className="report-notes">{s.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
        </section>
      ))}

      {doc.notes.length ? (
        <section className="report-section report-about-figures" aria-labelledby="report-about-figures">
          <Heading id="report-about-figures" className="report-heading report-kicker">About these figures</Heading>
          <ul className="report-notes">{doc.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </section>
      ) : null}
    </>
  );

  if (variant === 'screen') {
    return (
      <article className="report-doc report-screen" aria-labelledby="report-title">
        <p className="report-marking">{doc.marking}</p>
        {body}
        <p className="report-marking report-marking-foot">{doc.marking}</p>
      </article>
    );
  }
  // A table's header and footer repeat on every printed page it reaches: the frame carries the handling line and the
  // report's name to each page. It lays the page out and holds no data, so it is presentational.
  const running = (
    <p className="report-running">
      <span className="report-running-marking">{doc.marking}</span>
      <span className="report-running-title">Vantage · {doc.title}</span>
      <span className="report-running-about">{doc.about}{doc.period ? ` · ${doc.period.label}` : ''}</span>
    </p>
  );
  // Wider than the PDF prints portrait, it prints landscape here too.
  const wide = printsWide(doc);
  return (
    <article className={cn('report-doc report-print', wide && 'report-wide')} aria-labelledby="report-title">
      <table className="report-frame" role="presentation">
        <thead><tr><td>{running}</td></tr></thead>
        <tfoot><tr><td><p className="report-running report-running-foot"><span>Prepared {doc.generated.on} by {doc.generated.by} in Vantage. Every figure is drawn from the records it names.</span><span className="report-running-marking">{doc.marking}</span></p></td></tr></tfoot>
        <tbody><tr><td>{body}</td></tr></tbody>
      </table>
    </article>
  );
}

function Figures({ list, fmt, label }: { list: ReportFigure[]; fmt: (f: ReportFigure) => string; label: string }) {
  return (
    <dl className="report-figures" aria-label={label}>
      {list.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd className="fig">{fmt(f)}</dd>
          {f.hint ? <dd className="report-hint">{f.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/**
 * A chart with its labels and figures in words, so it reads without its picture; it names the table beneath that holds
 * the same numbers in full, and the column it draws. A figure over time stands in columns, anything else in bars.
 */
function Bars({ chart, currency, source }: { chart: ReportChart; currency: string; source: ReportTable | undefined }) {
  const { bars, left } = chartBars(chart);
  if (bars.length < 2 || !bars.some((b) => b.value)) return null;
  const max = Math.max(...bars.map((b) => Math.abs(b.value)), 1);
  const column = source?.columns.find((c) => c.key === chart.column)?.label;
  const cut = left ? ` ${chart.shape === 'columns' ? `The latest ${bars.length}` : `The first ${bars.length}`} of ${chart.bars.length} are drawn; the table holds them all.` : '';
  const from = source ? <p className="report-chart-source">From the table {source.title}{column ? `, column ${column}` : ''}.{cut}</p> : null;
  if (chart.shape === 'columns') {
    return (
      <figure className="report-chart report-chart-columns">
        <figcaption className="report-chart-title">{chart.title}</figcaption>
        <ol className="report-columns">
          {bars.map((b, i) => (
            <li key={`${b.label}-${i}`}>
              <span className="sr-only">{b.label}: {formatCell(b.value, chart.kind, currency)}</span>
              <span className="report-column-value fig" aria-hidden>{bars.length <= 12 ? formatCell(b.value, chart.kind, currency) : ''}</span>
              <span className="report-column-track" aria-hidden><span className="report-bar report-column" style={{ height: `${b.value ? Math.max(1, (Math.abs(b.value) / max) * 100) : 0}%` }} /></span>
              <span className="report-column-label" aria-hidden>{labelledColumn(i, bars.length) ? b.label : ''}</span>
            </li>
          ))}
        </ol>
        {from}
      </figure>
    );
  }
  return (
    <figure className="report-chart">
      <figcaption className="report-chart-title">{chart.title}</figcaption>
      <ul>
        {bars.map((b, i) => (
          <li key={`${b.label}-${i}`}>
            <span className="report-bar-label">{b.label}</span>
            <span className="report-bar-track" aria-hidden><span className="report-bar" style={{ width: `${b.value ? Math.max(1, (Math.abs(b.value) / max) * 100) : 0}%` }} /></span>
            <span className="report-bar-value fig">{formatCell(b.value, chart.kind, currency)}</span>
          </li>
        ))}
      </ul>
      {from}
    </figure>
  );
}

/**
 * On screen a table draws this many rows, and this many more at each press, so a report of thousands of rows opens at
 * once on a phone. Printed, every row the document holds is drawn.
 */
export const SCREEN_ROWS = 200;
const count = (n: number) => n.toLocaleString('en-US');

function Table({ table, currency, all }: { table: ReportTable; currency: string; all: boolean }) {
  const total = table.columns.reduce((n, c) => n + (c.width || 10), 0);
  const [limit, setLimit] = useState(SCREEN_ROWS);
  const rows = all ? table.rows : table.rows.slice(0, limit);
  const left = table.rows.length - rows.length;
  const paged = !all && table.rows.length > SCREEN_ROWS;
  // The last press takes its button away, so the keyboard is left on the count that says every row is shown.
  const status = useRef<HTMLParagraphElement>(null);
  const [moveFocus, setMoveFocus] = useState(false);
  useEffect(() => { if (moveFocus && !left) { status.current?.focus(); setMoveFocus(false); } }, [moveFocus, left]);
  const more = () => { if (left <= SCREEN_ROWS) setMoveFocus(true); setLimit((n) => n + SCREEN_ROWS); };
  return (
    <div className="report-table">
      {table.note ? <p className="report-table-note">{table.note}</p> : null}
      {!table.rows.length ? (
        <><p className="report-table-title">{table.title}</p><p className="report-empty">{table.empty}</p></>
      ) : (
        // A table wider than the screen scrolls inside itself, and only then is it a stop for the keyboard to scroll it.
        <ScrollRegion label={table.title} className="report-table-scroll">
          <table>
            <caption>{table.title}</caption>
            <colgroup>{table.columns.map((c) => <col key={c.key} style={{ width: `${((c.width || 10) / total) * 100}%` }} />)}</colgroup>
            <thead><tr>{table.columns.map((c) => <th key={c.key} scope="col" className={cn(isRightAligned(c.kind) && 'num', c.kind === 'date' && 'date')}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>{table.columns.map((c) => { const text = formatCell(r[c.key], c.kind, currency); return <td key={c.key} className={cellClass(c, text)}>{text}</td>; })}</tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {paged ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <p ref={status} tabIndex={-1} role="status" className="report-table-note">
            {left ? `Showing ${count(rows.length)} of ${count(table.rows.length)} rows.` : `Showing all ${count(table.rows.length)} rows.`}
          </p>
          {left ? <Button size="sm" onClick={more}>Show {count(Math.min(SCREEN_ROWS, left))} more of {count(left)}</Button> : null}
        </div>
      ) : null}
      {table.total > table.rows.length ? <p className="report-table-note">The first {table.rows.length} of {table.total} rows. Narrow the filters for the rest.</p> : null}
    </div>
  );
}

/**
 * A figure or a date stays on one line and a word is never split; a run of text with no space in it long enough to
 * push the table off the page (a reference, a link) may break anywhere, so nothing is cut off at the page's edge.
 */
const cellClass = (c: ReportColumn, text: string) => cn(isRightAligned(c.kind) && 'num fig', c.kind === 'date' && 'date', /\S{32,}/.test(text) && 'long');
