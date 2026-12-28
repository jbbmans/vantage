import type { UseQueryResult } from '@tanstack/react-query';
import { FileText, Printer } from 'lucide-react';
import { Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import DownloadMenu, { type DownloadChoice } from '@/components/DownloadMenu';
import ReportDocumentView from '@/components/ReportDocumentView';
import { QueryFailure } from '@/components/QueryFailure';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import type { ReportRun } from '../../../shared/api/reportCenter';

export function ReportResult({ ran, run, invalid, doc, files, print }: {
  ran: Record<string, string> | null; run: UseQueryResult<ReportRun>; invalid: api.ApiError | null; doc: ReportRun | undefined; files: DownloadChoice[]; print: () => void;
}) {
  return !ran ? <div className="card"><EmptyState icon={FileText} title="Choose a report and run it" description="It shows here as it prints: its title, whom it is about, the period, the filters, then its figures and tables." /></div>
    : run.isPending ? <Skeleton className="h-96" />
      : invalid ? <div className="card" role="alert"><EmptyState title="Change a choice to run the report" description={invalid.message} /></div>
        : readFailed(run) || !doc ? <QueryFailure error={run.error} what="The report" onRetry={() => run.refetch()} denied={{ title: 'Not yours to run', description: api.errorText(run.error) }} /> : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {doc.files.length < 4 ? <p className="mr-auto text-xs text-ink-3">{doc.files.length ? 'A PDF only: a spreadsheet or data file of someone else’s records needs the export permission in every unit the report reads.' : 'No file: taking a unit’s report away needs the export permission in every unit the report reads. It prints from here.'}</p> : null}
            <Button onClick={print} data-tutorial="report-print"><Printer className="h-4 w-4" aria-hidden />Print</Button>
            {files.length ? <DownloadMenu choices={files} /> : null}
          </div>
          <ReportDocumentView doc={doc} />
        </div>
      );
}
