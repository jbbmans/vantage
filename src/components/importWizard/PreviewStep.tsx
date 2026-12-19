import { ShieldAlert } from 'lucide-react';
import { formatNumber } from '../../../shared/metrics';
import { cn } from '@/lib/utils';
import { PROCEDURES } from '../../../shared/procedures';
import type { PreviewResult } from '../../../shared/api/work';

/** How many rows to check are listed one by one. */
const LISTED = 50;
/** From this many rows to check, the reasons that repeat are counted above the list. */
const SUMMED_FROM = 10;

/** The reasons more than one row shares, most rows first, and how many rows have a reason nobody else has. */
function kindsOf(rejections: PreviewResult['rejections']) {
  const byReason = new Map<string, number>();
  for (const r of rejections) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
  const repeated = [...byReason].filter(([, rows]) => rows > 1).sort((a, b) => b[1] - a[1]);
  return { repeated, others: rejections.length - repeated.reduce((sum, [, rows]) => sum + rows, 0) };
}

export function PreviewStep({ preview }: { preview: PreviewResult }) {
  const kinds = kindsOf(preview.rejections);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['New', preview.will_insert.length, 'accent'],
          ['Updated', preview.will_update.length, 'accent'],
          ['Unchanged', preview.unchanged, 'neutral'],
          ['Issues', preview.rejections.length, preview.rejections.length ? 'warn' : 'neutral'],
        ].map(([label, value, tone]) => (
          <div key={String(label)} className={cn('rounded-md border px-3 py-2', tone === 'warn' ? 'border-warn/40 bg-warn/5' : 'border-line')}>
            <p className="eyebrow">{label}</p>
            <p className="fig mt-0.5 text-xl font-semibold text-ink">{formatNumber(Number(value))}</p>
          </div>
        ))}
      </div>

      {preview.procedures && Object.keys(preview.procedures).length > 0 && (
        <div className="rounded-xl px-3.5 py-2.5 ring-1 ring-inset ring-line">
          <p className="eyebrow">Procedures for the new rows</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {Object.entries(preview.procedures).sort((a, b) => b[1] - a[1]).map(([key, n]) => (
              <li key={key} className="chip">{key === 'none' ? 'No procedure fits' : PROCEDURES[key]?.short || key} · {formatNumber(n)}</li>
            ))}
          </ul>
        </div>
      )}

      {preview.readings && preview.readings.some((r) => r.issue) && (
        <div className="rounded-xl px-3.5 py-2.5 ring-1 ring-inset ring-line">
          <p className="eyebrow">What the document diagnoser reads in the new rows</p>
          <ul aria-label="What the document diagnoser reads in the new rows" className="mt-1.5 flex flex-wrap gap-1.5">
            {preview.readings.map((r) => (
              <li key={`${r.issue}-${r.how}`} className="chip" title={r.how === 'words' ? 'Read from the words on the row only: a lead to check, never a reading of the figures.' : r.how === 'figures' ? 'Read from the commitment, obligation, delivered and paid figures.' : r.how === 'error_label' ? 'Read from an error label the reference names.' : undefined}>
                {r.short ? `${r.short}${r.how === 'words' ? ' (words only)' : ''}` : 'Not identified'} · {formatNumber(r.rows)}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-2xs text-ink-3">Each document opens with its full diagnosis. A reading from words alone ranks as inference until somebody applies a procedure.</p>
        </div>
      )}

      {preview.unchanged > 0 && preview.will_insert.length === 0 && preview.will_update.length === 0 && (
        <p className="rounded-md border border-line bg-surface-2 px-3 py-2 text-sm text-ink-2">
          No rows to add or update. Matching rows are unchanged.
        </p>
      )}

      {preview.will_update.some((r) => r.claimed_by) && (
        <p className="rounded-md border border-warn/40 bg-warn/5 px-3 py-2 text-sm text-ink">
          Some of these rows are being worked right now. Their claims are kept, and the person holding each one is told the source changed.
        </p>
      )}

      {preview.rejections.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-md font-semibold text-ink"><ShieldAlert className="h-4 w-4 text-warn" />Rows to check</h3>
          {/* A whole column that went unread is said once, ahead of its rows: fifty rows saying the same thing hide it. */}
          {preview.column_warnings.map((warning) => (
            <p key={warning} role="alert" className="mb-2 rounded-md border border-warn/40 bg-warn/5 px-3 py-2 text-sm text-ink">{warning}</p>
          ))}
          {kinds.repeated.length > 0 && preview.rejections.length > SUMMED_FROM && (
            <ul aria-label="Issues by kind" className="mb-2 space-y-0.5 text-xs">
              {kinds.repeated.map(([reason, rows]) => (
                <li key={reason}><span className="fig font-medium text-ink">{formatNumber(rows)} rows</span> <span className="text-ink-3">{reason}</span></li>
              ))}
              {kinds.others > 0 && <li><span className="fig font-medium text-ink">{formatNumber(kinds.others)} {kinds.others === 1 ? 'row' : 'rows'}</span> <span className="text-ink-3">each with a reason of its own, listed below.</span></li>}
            </ul>
          )}
          {preview.rejections.length > LISTED && <p className="text-xs text-ink-2">The first {LISTED} of {formatNumber(preview.rejections.length)} are listed.</p>}
          <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
            {preview.rejections.slice(0, LISTED).map((r, i) => (
              <li key={`${r.source_row}-${i}`} className="rounded-md border border-line px-3 py-1.5">
                <span className="font-medium text-ink">{r.field_warning ? 'Field warning' : 'Skipped'} · Row {r.source_row}{r.value ? `: ${r.value}` : ''}</span>
                <span className="block text-ink-3">{r.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {preview.will_update.length > 0 && (
        <details className="rounded-md border border-line">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink">What changed on the {preview.will_update.length} updated rows</summary>
          <ul className="space-y-1 px-3 pb-3 text-xs">
            {preview.will_update.slice(0, 50).map((r) => (
              <li key={r.existing_id} className="border-b border-line py-1">
                <span className="fig font-medium text-ink">{r.natural_key}</span>
                <span className="ml-2 text-ink-3">{r.changes.join(', ') || 'a kept column'}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
