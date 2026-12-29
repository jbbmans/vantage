import { Check } from 'lucide-react';
import { formatNumber } from '../../../shared/metrics';
import type { Rejection } from '../../../shared/api/common';
import type { ImportJobResult } from '../../../shared/api/work';
import { RowsToCheck } from './RowsToCheck';

/** The rows to check the job kept, which it stores as text: none where that text cannot be read, and the count still shows. */
function keptBy(job: ImportJobResult): Rejection[] {
  try {
    const kept: unknown = JSON.parse(job.rejections || '[]');
    return Array.isArray(kept) ? kept as Rejection[] : [];
  } catch { return []; }
}

export function DoneStep({ job }: { job: ImportJobResult }) {
  const rejections = keptBy(job);
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm text-good"><Check className="h-4 w-4" />{formatNumber(job.inserted_rows)} new, {formatNumber(job.updated_rows)} updated, {formatNumber(job.unchanged_rows)} already matched.</p>
      {(job.procedures_applied ?? 0) > 0 && <p className="text-sm text-ink-2">{formatNumber(job.procedures_applied)} new {job.procedures_applied === 1 ? 'document follows' : 'documents follow'} a procedure, with the sheet’s figures already on them.</p>}
      {job.rejected_rows > 0 && <p className="text-sm text-warn">{formatNumber(job.rejected_rows)} {job.rejected_rows === 1 ? 'issue' : 'issues'} recorded.</p>}
      {rejections.length > 0 && <RowsToCheck rejections={rejections} total={job.rejected_rows} />}
      <p className="text-xs text-ink-3">The original file is kept exactly as uploaded, so this import can be repeated or checked later.</p>
    </div>
  );
}
