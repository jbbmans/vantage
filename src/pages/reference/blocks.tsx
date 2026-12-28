import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import { ScrollRegion } from '@/components/common';
import { cn } from '@/lib/utils';
import { STATEMENT_LABEL, citeText, type Cite } from '../../../shared/fmra';

export const CiteChip = ({ c }: { c: Cite }) => (
  <span className={cn('cite', c.kind === 'discrepancy' && 'bg-warn/10 text-warn', c.kind === 'editorial' && 'bg-info/10 text-info')} title={STATEMENT_LABEL[c.kind || 'source']}>
    {citeText(c)}{c.kind && c.kind !== 'source' ? ` · ${STATEMENT_LABEL[c.kind].toLowerCase()}` : ''}
  </span>
);

export function Section({ id, title, lede, cite, children, className }: { id?: string; title: string; lede?: React.ReactNode; cite?: Cite; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={cn('card scroll-mt-24 p-5 sm:p-6', className)}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 max-w-3xl">
          <h2 className="text-lg font-semibold tracking-[-0.015em] text-ink">{title}</h2>
          {lede && <p className="mt-1 text-sm leading-relaxed text-ink-3">{lede}</p>}
        </div>
        {cite && <CiteChip c={cite} />}
      </div>
      {children}
    </section>
  );
}

export function Note({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad'; children: React.ReactNode }) {
  const Icon = tone === 'info' ? Info : tone === 'warn' ? AlertTriangle : ShieldAlert;
  return (
    <p className={cn('flex gap-2.5 rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ring-1 ring-inset',
      tone === 'info' && 'bg-info/[.06] text-ink-2 ring-info/15', tone === 'warn' && 'bg-warn/[.07] text-ink-2 ring-warn/20', tone === 'bad' && 'bg-bad/[.06] text-ink-2 ring-bad/20')}>
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tone === 'info' && 'text-info', tone === 'warn' && 'text-warn', tone === 'bad' && 'text-bad')} aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function Bullets({ items, ordered = false }: { items: readonly string[]; ordered?: boolean }) {
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className="space-y-2">
      {items.map((t, i) => (
        <li key={t} className="flex gap-3 text-sm leading-relaxed text-ink-2">
          {ordered ? <span className="fig mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-surface-2 text-2xs font-semibold text-ink-3 ring-1 ring-inset ring-line">{i + 1}</span> : <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-ink-3/60" aria-hidden />}
          <span>{t}</span>
        </li>
      ))}
    </Tag>
  );
}

export function DataTable({ label, head, rows, minWidth = 560 }: { label: string; head: string[]; rows: React.ReactNode[][]; minWidth?: number }) {
  return (
    <ScrollRegion label={label} className="scroll-x -mx-1 px-1">
      <table className="w-full border-collapse text-sm" style={{ minWidth }}>
        <caption className="sr-only">{label}</caption>
        <thead><tr className="border-b border-line text-left">{head.map((h) => <th key={h} className="table-head px-3 py-2 first:pl-0">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="row align-top">{r.map((c, j) => <td key={j} className={cn('px-3 py-2.5 text-ink-2 first:pl-0', j === 0 && 'font-medium text-ink')}>{c}</td>)}</tr>)}</tbody>
      </table>
    </ScrollRegion>
  );
}
