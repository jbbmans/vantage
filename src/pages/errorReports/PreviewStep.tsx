import { AlertTriangle } from 'lucide-react';
import { ScrollRegion } from '@/components/common';
import { cn } from '@/lib/utils';
import { formatCents } from '../../../shared/money';
import { formatNumber, pluralFormatted } from '../../../shared/metrics';
import { FLAG_LABELS, STANDING_LABELS, normalStatus, type ErrorReportPreview } from '../../../shared/errorReports';
import { day } from './shared';
import type { FileFlow } from './useFileDialog';

export function PreviewStep({ preview, asOf, busy, closed, toggleClosed }: Pick<FileFlow, 'asOf' | 'busy' | 'closed' | 'toggleClosed'> & { preview: ErrorReportPreview }) {
  return (
      <div className="space-y-4">
        {preview.same_file ? <Blocker>This file is already filed in this series, as the report of {day(preview.same_file.as_of)}.</Blocker> : null}
        {preview.same_day ? <Blocker>A {preview.type.code} report for {day(asOf)} is already filed ({preview.same_day.filename}). Withdraw it first, then file this one.</Blocker> : null}
        {!preview.rows ? <Blocker>No row of this sheet has an identifier Vantage can read, so there is nothing to file.</Blocker> : null}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([['Rows', formatNumber(preview.rows)], ['Open', formatNumber(preview.open)], ['Value open', formatCents(preview.open_cents)], ['Refused', formatNumber(preview.rejected)]] as const).map(([label, value]) => (
            <div key={label} className={cn('rounded-md border px-3 py-2', label === 'Refused' && preview.rejected ? 'border-warn/40 bg-warn/5' : 'border-line')}>
              <p className="eyebrow">{label}</p><p className="fig mt-0.5 text-xl font-semibold text-ink">{value}</p>
            </div>
          ))}
        </div>
        {preview.previous && preview.changes ? (
          <div className="rounded-xl px-3.5 py-2.5 ring-1 ring-inset ring-line">
            <p className="eyebrow">Against the report of {day(preview.previous.as_of)} ({pluralFormatted(preview.previous.open_count, 'open error')})</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {(['new', 'still_open', 'reopened', 'resolved'] as const).map((k) => <li key={k} className="chip">{STANDING_LABELS[k].label} · {formatNumber(preview.changes![k])}</li>)}
              {(['amount_changed', 'owner_changed', 'status_changed'] as const).map((k) => <li key={k} className="chip">{FLAG_LABELS[k].label} · {formatNumber(preview.changes![k])}</li>)}
            </ul>
          </div>
        ) : <p className="text-sm text-ink-2">No report of this series stands on an earlier day, so this one starts it: the next is compared with it.</p>}
        <fieldset aria-busy={busy || undefined}>
          <legend className="mb-1 text-base font-medium text-ink">Which statuses mean closed</legend>
          {!preview.statuses.length ? <p className="text-sm text-ink-3">No column holds a status, so every row is open. An error gone from the next report is resolved.</p> : (
            <>
              <p className="mb-2 text-xs text-ink-3">A row with a ticked status is closed: it is not counted open, and an error open before and closed now is resolved. The next report of the series starts with these.</p>
              <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {preview.statuses.map((s) => (
                  <li key={s.status}><label className="flex items-center gap-2 text-sm text-ink-2">
                    <input type="checkbox" className="h-4 w-4 accent-accent" checked={(closed ?? []).includes(normalStatus(s.status))} onChange={(e) => toggleClosed(s.status, e.target.checked)} />
                    <span className="text-ink">{s.status}</span><span className="fig text-xs text-ink-3">{pluralFormatted(s.rows, 'row')}</span>
                  </label></li>
                ))}
              </ul>
            </>
          )}
        </fieldset>
        {preview.owners.named ? <p className="text-sm text-ink-2">{pluralFormatted(preview.owners.named, 'row names an owner', 'rows name an owner')}; {formatNumber(preview.owners.matched)} of them name exactly one Marine of the unit, and count toward that Marine.</p> : null}
        {preview.rejection_count > 0 && (
          <div>
            <h3 className="mb-2 flex items-center gap-2 text-md font-semibold text-ink"><AlertTriangle className="h-4 w-4 text-warn" aria-hidden />{pluralFormatted(preview.rejection_count, 'note')} on the file</h3>
            <ScrollRegion label="Notes on the file" axis="y" className="max-h-48 overflow-y-auto">
              <ul className="space-y-1 text-xs">
                {preview.rejections.map((x, i) => (
                  <li key={`${x.source_row}-${i}`} className="rounded-md border border-line px-3 py-1.5"><span className="font-medium text-ink">Row {x.source_row}{x.value ? `: ${x.value}` : ''}</span><span className="block text-ink-3">{x.reason}</span></li>
                ))}
              </ul>
            </ScrollRegion>
          </div>
        )}
      </div>
  );
}

const Blocker = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-2 rounded-md border border-bad/40 bg-bad/5 px-3 py-2 text-sm text-ink" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" aria-hidden />{children}</p>
);
