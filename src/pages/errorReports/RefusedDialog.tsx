import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { QueryFailure } from '@/components/QueryFailure';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatNumber, pluralFormatted } from '../../../shared/metrics';
import type { SnapshotSummary } from '../../../shared/errorReports';
import { day, errorKeys } from './shared';
import { RowNotes } from './RowNotes';
import { useFocusBack } from './useFocusBack';

/** The rows a filed report refused, each with its row in the sheet and why, so a row in no count can be traced to its line. */
export function RefusedDialog({ report, onClose }: { report: Pick<SnapshotSummary, 'id' | 'as_of' | 'filename' | 'rejected_rows'>; onClose: () => void }) {
  useFocusBack();
  // A filed report never changes and each read of it is audited, so it is read once while the dialog is open.
  const refused = useQuery({ queryKey: errorKeys.refused(report.id), queryFn: () => api.errorReportRefused(report.id), staleTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const d = refused.data;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} size="lg" title={`Refused in the report of ${day(report.as_of)}`}
      description={`${pluralFormatted(report.rejected_rows, 'row')} of ${report.filename}, left out of every count.`}>
      {refused.isPending ? <Skeleton className="h-32" /> : readFailed(refused) || !d ? <QueryFailure error={refused.error} what="The refused rows" onRetry={() => refused.refetch()} className="py-2" /> : (
        <div className="space-y-2">
          {d.total > d.rows.length ? <p className="text-xs text-ink-2">The first {formatNumber(d.rows.length)} of {formatNumber(d.total)} are listed.</p> : null}
          <RowNotes label="Refused rows" notes={d.rows} className="max-h-96" />
        </div>
      )}
    </Dialog>
  );
}
