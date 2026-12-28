import { ShieldAlert } from 'lucide-react';
import { ScrollRegion } from '@/components/common';
import { formatNumber } from '../../../shared/metrics';
import type { Rejection } from '../../../shared/api/common';

/** How many rows to check are listed one by one. */
const LISTED = 50;
/** From this many rows to check, the reasons that repeat are counted above the list. */
const SUMMED_FROM = 10;

/** The reasons more than one row shares, most rows first, and how many rows have a reason nobody else has. */
function kindsOf(rejections: Rejection[]) {
  const byReason = new Map<string, number>();
  for (const r of rejections) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
  const repeated = [...byReason].filter(([, rows]) => rows > 1).sort((a, b) => b[1] - a[1]);
  return { repeated, others: rejections.length - repeated.reduce((sum, [, rows]) => sum + rows, 0) };
}

/**
 * The rows an import skips and the fields it leaves blank, each with its reason: before the import on the preview, and
 * after it on the last step. `total` is how many there are in all, more than are in hand where a job kept only the first.
 */
export function RowsToCheck({ rejections, total, columnWarnings = [] }: { rejections: Rejection[]; total: number; columnWarnings?: string[] }) {
  const kinds = kindsOf(rejections);
  return (
    <div>
      <h3 className="mb-2 flex items-center gap-2 text-md font-semibold text-ink"><ShieldAlert className="h-4 w-4 text-warn" />Rows to check</h3>
      {/* A whole column that went unread is said once, ahead of its rows: fifty rows saying the same thing hide it. */}
      {columnWarnings.map((warning) => (
        <p key={warning} role="alert" className="mb-2 rounded-md border border-warn/40 bg-warn/5 px-3 py-2 text-sm text-ink">{warning}</p>
      ))}
      {/* Counted only with every row in hand: a count of the part a job kept would read as a count of them all. */}
      {kinds.repeated.length > 0 && rejections.length > SUMMED_FROM && rejections.length === total && (
        <ul aria-label="Issues by kind" className="mb-2 space-y-0.5 text-xs">
          {kinds.repeated.map(([reason, rows]) => (
            <li key={reason}><span className="fig font-medium text-ink">{formatNumber(rows)} rows</span> <span className="text-ink-3">{reason}</span></li>
          ))}
          {kinds.others > 0 && <li><span className="fig font-medium text-ink">{formatNumber(kinds.others)} {kinds.others === 1 ? 'row' : 'rows'}</span> <span className="text-ink-3">each with a reason of its own, listed below.</span></li>}
        </ul>
      )}
      {total > LISTED && <p className="text-xs text-ink-2">The first {LISTED} of {formatNumber(total)} are listed.</p>}
      <ScrollRegion label="Rows to check" axis="y" className="max-h-48 overflow-y-auto">
        <ul className="space-y-1 text-xs">
          {rejections.slice(0, LISTED).map((r, i) => (
            <li key={`${r.source_row}-${i}`} className="rounded-md border border-line px-3 py-1.5">
              <span className="font-medium text-ink">{r.field_warning ? 'Field warning' : 'Skipped'} · Row {r.source_row}{r.value ? `: ${r.value}` : ''}</span>
              <span className="block text-ink-3">{r.reason}</span>
            </li>
          ))}
        </ul>
      </ScrollRegion>
    </div>
  );
}
