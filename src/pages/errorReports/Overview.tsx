import { ArrowRight, FileWarning, Upload } from 'lucide-react';
import { Button, EmptyState, Panel } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { cn } from '@/lib/utils';
import { formatCents } from '../../../shared/money';
import { formatNumber, NO_VALUE } from '../../../shared/metrics';
import type { ErrorReportsOverview } from '../../../shared/errorReports';
import { day } from './shared';
import { RowHead } from './RowHead';

// Every series of the unit

export function Overview({ data, onOpen, onFile }: { data: ErrorReportsOverview; onOpen: (unitId: string, typeId: string) => void; onFile?: () => void }) {
  if (!data.series.length) {
    return (
      <div className="card">
        <EmptyState icon={FileWarning} title={`No error report is filed for ${data.unit.name} yet`}
          description="File each report the unit is sent, such as the ULO, OCMT, UMT, invoices on hold or sync errors. Each is kept as it stood on its day, and the next of its kind is compared with it."
          action={onFile ? <Button variant="primary" onClick={onFile}><Upload className="h-4 w-4" aria-hidden />File the first report</Button> : undefined} />
      </div>
    );
  }
  return (
    <Panel title={`${data.unit.name} and the units beneath it`} subtitle="Each kind of report a unit files is a series. Open one to compare its reports." padded={false}>
      <Table label="Error report series" minWidth={760} head={<>
        <th scope="col">Report</th><th scope="col">Unit</th><th scope="col" className="text-right">Filed</th><th scope="col">Latest</th>
        <th scope="col" className="text-right">Open</th><th scope="col" className="text-right">Value open</th><th scope="col" className="text-right">Since the one before</th><th scope="col" className="relative"><span className="sr-only">Actions</span></th>
      </>}>
        {data.series.map((s) => {
          const change = s.latest && s.previous ? s.latest.open_count - s.previous.open_count : null;
          return (
            <tr key={`${s.unit_id}-${s.type_id}`}>
              <RowHead><span className="font-medium text-ink">{s.code}</span><span className="block text-xs text-ink-3">{s.name}</span></RowHead>
              <td className="text-ink-2">{s.unit_name}</td>
              <td className="fig text-right">{formatNumber(s.reports)}{s.withdrawn ? <span className="block text-2xs text-ink-3">{formatNumber(s.withdrawn)} withdrawn</span> : null}</td>
              <td>{s.latest ? <span className="fig">{day(s.latest.as_of)}</span> : <span className="text-ink-3">None standing</span>}</td>
              <td className="fig text-right">{s.latest ? formatNumber(s.latest.open_count) : NO_VALUE}</td>
              <td className="fig text-right">{s.latest ? formatCents(s.latest.open_cents) : NO_VALUE}</td>
              <td className={cn('fig text-right', change != null && change > 0 && 'text-bad', change != null && change < 0 && 'text-good')}>
                {change == null ? <span className="text-ink-3">First report</span> : change === 0 ? 'No change' : `${change > 0 ? '+' : ''}${formatNumber(change)}`}
              </td>
              <td className="text-right"><Button size="sm" onClick={() => onOpen(s.unit_id, s.type_id)} data-tutorial="error-reports-series" aria-label={`Open the ${s.code} reports of ${s.unit_name}`}>Open<ArrowRight className="h-3.5 w-3.5" aria-hidden /></Button></td>
            </tr>
          );
        })}
      </Table>
    </Panel>
  );
}
