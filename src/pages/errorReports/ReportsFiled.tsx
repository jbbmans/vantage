import { useState } from 'react';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { cn, formatStamp } from '@/lib/utils';
import { formatCents } from '../../../shared/money';
import { formatNumber, NO_VALUE, pluralFormatted } from '../../../shared/metrics';
import type { SnapshotSummary } from '../../../shared/errorReports';
import { day } from './shared';
import { RowHead } from './RowHead';
import { RefusedDialog } from './RefusedDialog';

/** The reports a series lists before it is asked for every one: those its trend shows. */
const REPORTS_SHOWN = 26;

/**
 * Every report of a series, newest first: a withdrawn one is kept, with who withdrew it and why. A long series lists
 * its latest reports, as many as its trend shows, and says so, until it is asked for every one. The number a report
 * refused opens those rows.
 */
export function ReportsFiled({ reports, afterId, beforeId, onCompare, onWithdraw }: {
  reports: SnapshotSummary[]; afterId?: string; beforeId?: string;
  onCompare?: (s: SnapshotSummary) => void; onWithdraw?: (s: SnapshotSummary) => void;
}) {
  const [every, setEvery] = useState(false);
  const [refused, setRefused] = useState<SnapshotSummary | null>(null);
  const long = reports.length > REPORTS_SHOWN;
  const shown = every ? reports : reports.slice(0, REPORTS_SHOWN);
  const cut = shown.length < reports.length;
  return (
    <Panel title="Every report filed" subtitle="Newest first. A withdrawn report is kept, with why, and is in no comparison." padded={false}
      // One button that stays where it is, so focus stays on it whichever way it turns.
      action={long ? <Button size="sm" variant="ghost" onClick={() => setEvery((v) => !v)}>{every ? `Show the latest ${REPORTS_SHOWN}` : `Show every report (${formatNumber(reports.length)})`}</Button> : null}>
      {cut ? <p className="px-4 pt-3 text-xs text-ink-3">The latest {formatNumber(shown.length)} of {pluralFormatted(reports.length, 'report')}. Each can still be chosen above to compare.</p> : null}
      <Table label="Every report filed" minWidth={820} head={<>
        <th scope="col">Stands on</th><th scope="col">File</th><th scope="col" className="text-right">Rows</th><th scope="col" className="text-right">Open</th><th scope="col" className="text-right">Value open</th>
        <th scope="col" className="text-right">Refused</th><th scope="col">Filed</th><th scope="col" className="relative"><span className="sr-only">Actions</span></th>
      </>}>
        {shown.map((s) => (
          <tr key={s.id} className={cn(s.withdrawn && 'text-ink-3')}>
            <RowHead className="fig">{day(s.as_of)}{s.id === afterId ? <Badge tone="accent" className="ml-2">This report</Badge> : s.id === beforeId ? <Badge tone="neutral" className="ml-2">Compared with</Badge> : null}</RowHead>
            <td className="max-w-[16rem] truncate">{s.filename}{s.note ? <span className="block truncate text-xs text-ink-3">{s.note}</span> : null}</td>
            <td className="fig text-right">{formatNumber(s.row_count)}</td>
            <td className="fig text-right">{formatNumber(s.open_count)}</td>
            <td className="fig text-right">{formatCents(s.open_cents)}</td>
            <td className="fig text-right">{s.rejected_rows ? <button type="button" className="link" onClick={() => setRefused(s)} aria-label={`Refused in the report of ${day(s.as_of)}: ${formatNumber(s.rejected_rows)}. Show the rows`}>{formatNumber(s.rejected_rows)}</button> : NO_VALUE}</td>
            <td className="text-xs">{s.filed_by}<span className="block text-ink-3">{formatStamp(s.filed_at)}</span>
              {s.withdrawn ? <span className="mt-1 block"><Badge tone="warn">Withdrawn</Badge> <span className="text-ink-2">{s.withdrawn.by}, {formatStamp(s.withdrawn.at)}: {s.withdrawn.reason}</span></span> : null}
            </td>
            <td className="whitespace-nowrap text-right">
              {!s.withdrawn && onCompare && s.id !== afterId ? <Button size="xs" variant="ghost" onClick={() => onCompare(s)} aria-label={`Compare the report of ${day(s.as_of)}`}>Compare</Button> : null}
              {!s.withdrawn && onWithdraw ? <Button size="xs" variant="ghost" onClick={() => onWithdraw(s)} aria-label={`Withdraw the report of ${day(s.as_of)}`}>Withdraw</Button> : null}
            </td>
          </tr>
        ))}
      </Table>
      {refused ? <RefusedDialog report={refused} onClose={() => setRefused(null)} /> : null}
    </Panel>
  );
}
