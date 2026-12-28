import { Info, RefreshCw } from 'lucide-react';
import { Badge, Panel } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { VALUE_SOURCES } from '../../../shared/caseModel';
import { METHODS } from '../../../shared/fmra';
import { formatCents } from '../../../shared/money';
import type { CaseView } from '../../../shared/caseView';
import { NO_VALUE } from '../../../shared/metrics';

export function CalculationPanel({ calc }: { calc: NonNullable<CaseView['latest_calculation']> }) {
  const badge = calc.stale ? <Badge tone="warn">Stale</Badge> : <Badge tone={calc.requires_review ? 'warn' : 'accent'}>{calc.requires_review ? 'Needs review' : 'Candidate'}</Badge>;
  return (
    <Panel title={calc.formula === 'lifecycle_residual' ? 'Open residual' : calc.formula === 'closeout_excess' ? 'Excess at closeout' : 'Candidate calculation'} subtitle={[calc.title, calc.formula_text].filter(Boolean).join(' · ')} action={badge}>
      {calc.stale && (
        <p className="mb-4 flex items-start gap-2 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25"><RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />This figure no longer describes the document: {calc.reasons?.join('; ')}. Calculate again to include the current values.</p>
      )}
      {/* The badge and the line above say a figure is stale. The figures themselves are still read, so they are not dimmed. */}
      <div>
        {(!calc.formula || calc.formula === 'umt2way_award_adjustment') && (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Figure label="Invoice total" cents={calc.invoice_total_cents} />
            <Figure label="Target award" cents={calc.target_award_cents} />
            <Figure label={`Award adjustment (${calc.direction})`} cents={calc.adjustment_cents} signed accent />
          </dl>
        )}
        {(!calc.formula || calc.formula === 'umt2way_award_adjustment') && calc.pending_invoices ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25" data-testid="pending-invoices"><Info className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
            <span>Pending: {formatCents(calc.pending_invoice_cents ?? 0)} of the invoice total is {calc.pending_invoices === 1 ? 'one invoice' : `${calc.pending_invoices} invoices`} billed but not yet posted. It counts in the total; verify it posts.</span>
          </p>
        ) : null}
        {calc.formula === 'umt_award_shortfall' && (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Figure label="PO line" cents={calc.po_line_cents} />
            <Figure label="Billed" cents={calc.billed_cents} />
            <Figure label={`Shortfall (${calc.direction})`} cents={calc.shortfall_cents} signed accent />
          </dl>
        )}
        {calc.formula === 'closeout_excess' && (
          <>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Figure label="Obligated" cents={calc.obligation_cents} />
              <Figure label="Paid" cents={calc.paid_cents} />
              <Figure label="Excess to de-obligate" cents={calc.excess_cents} accent />
            </dl>
            {calc.requisition_left_cents != null && (
              <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Figure label="Committed" cents={calc.commitment_cents ?? 0} />
                <Figure label="Left on the requisition" cents={calc.requisition_left_cents} />
              </dl>
            )}
            {calc.review && <p className="mt-3 flex items-start gap-2 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25"><Info className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />{calc.review}</p>}
          </>
        )}
        {calc.formula === 'lifecycle_residual' && (
          <div className="flex flex-wrap gap-2">
            {(calc.findings || []).map((f) => <span key={f.condition} className="inline-flex items-center gap-2 rounded-lg bg-warn/10 px-2.5 py-1.5 text-sm ring-1 ring-inset ring-warn/25"><span className="font-semibold text-ink">{f.abbr}</span><span className="text-ink-2">{f.pattern}</span><span className="fig font-semibold text-ink">{formatCents(f.residual_cents)}</span></span>)}
            {(calc.anomalies || []).map((a) => <span key={a.key} className="inline-flex items-center gap-2 rounded-lg bg-bad/10 px-2.5 py-1.5 text-sm text-bad ring-1 ring-inset ring-bad/25">{a.title}</span>)}
            {calc.complete && <span className="inline-flex items-center gap-2 rounded-lg bg-good/10 px-2.5 py-1.5 text-sm text-good ring-1 ring-inset ring-good/25">Nothing open between phases</span>}
          </div>
        )}
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">Inputs to the calculation</caption>
          <thead><tr className="text-left text-xs text-ink-3"><th className="py-1 font-medium">Input</th><th className="py-1 font-medium">Source</th><th className="py-1 text-right font-medium">Amount</th></tr></thead>
          <tbody>
            {(calc.inputs || []).map((i) => (
              <tr key={i.event_id} className="border-t border-line">
                <td className="py-2 text-ink">{i.label}</td>
                <td className="py-2 text-xs text-ink-3">{VALUE_SOURCES[i.source as keyof typeof VALUE_SOURCES]}</td>
                <td className="fig py-2 text-right text-ink">{i.field === 'purchase_method' ? ((calc.formula === 'lifecycle_residual' && calc.method ? METHODS[calc.method]?.short : null) || NO_VALUE) : i.not_shown ? 'Not shown' : i.cents == null ? NO_VALUE : formatCents(i.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 flex items-start gap-2 text-xs text-ink-3"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{calc.applicability}</p>
    </Panel>
  );
}

function Figure({ label, cents, signed = false, accent = false }: { label: string; cents: number; signed?: boolean; accent?: boolean }) {
  return (
    <div className={cn('rounded-xl px-3.5 py-2.5 ring-1 ring-inset', accent ? 'bg-accent-soft/60 ring-accent/25' : 'ring-line')}>
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="fig mt-0.5 text-xl font-semibold tracking-[-0.02em] text-ink">{formatCents(cents, { signed })}</dd>
    </div>
  );
}
