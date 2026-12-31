import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { Button, EmptyState, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { Dialog } from '@/components/ui/Dialog';
import { DateText, DescriptionList } from '@/components/common';
import { keys, useMetrics } from '@/lib/queries';
import { readFailed, isWithdrawn } from '@/lib/loadState';
import { importedWords } from '@/lib/imported';
import * as api from '@/lib/api';
import { formatDollarsExact, formatNumber } from '../../../shared/metrics';
import { valueTypeLabel } from '../../../shared/constants';
import type { SourceSnapshot } from '../../../shared/api/misc';
import type { RecordRead } from '../../../shared/api/records';
import type { Activity, Award, BaseRecord, Counseling, Training } from '../../../shared/types';

/** What the cited-entry drawer shows. Each kind of entry carries some of these fields, and the drawer lists the ones it has. */
type CitedFields = Pick<BaseRecord, 'updated_at' | 'version'> & Pick<RecordRead<'activities'>, 'imported'>
  & Partial<Pick<Activity, 'date' | 'quantity' | 'unit_label' | 'dollar_amount' | 'dollar_type' | 'result' | 'system' | 'organization' | 'category' | 'notes'>>
  & Partial<Pick<Training, 'hours' | 'provider'>> & Partial<Pick<Counseling, 'strengths' | 'improvements' | 'goals_set'>> & Partial<Pick<Award, 'citation'>>;

/** A cited entry as it stands now, opened beside the writing so checking a fact never loses a word. */
export function CitedEntry({ source, citedVersion, onClose }: { source: SourceSnapshot | null; citedVersion?: number; onClose: () => void }) {
  const cfg = useMetrics();
  const { data: r, isPending, error, refetch } = useQuery<CitedFields>({
    queryKey: source ? keys.record(source.table, source.id) : ['record', 'none'],
    queryFn: () => api.getRecord(source!.table, source!.id),
    enabled: Boolean(source),
    retry: false,
  });
  const changed = r && citedVersion != null && Number(r.version) !== citedVersion;
  return (
    <Dialog
      open={Boolean(source)} onOpenChange={(o) => { if (!o) onClose(); }} variant="drawer"
      title={source?.title || 'Cited entry'}
      description="The entry as it stands now. What you have written stays as it is."
      footer={<>
        {source?.table === 'activities' && <Button asChild variant="ghost"><a href={`/records/${source.id}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Open the full entry</a></Button>}
        <Button variant="primary" onClick={onClose}>Back to writing</Button>
      </>}
    >
      {isPending ? <Skeleton className="h-48" /> : !r && error && !isWithdrawn(error) ? <QueryFailure className="" error={error} what="This entry" onRetry={() => refetch()} /> : readFailed({ data: r, error }) || !r ? (
        <EmptyState title="That entry is not available" description={api.errorText(error) || 'It may have been deleted since you cited it.'} />
      ) : (
        <>
          {changed && (
            <p className="mb-3 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />This changed after you cited it. Saving will ask you to read the new facts first.
            </p>
          )}
          <DescriptionList items={[
            ['Date', r.date ? <DateText value={r.date} /> : null],
            ['Quantity', r.quantity != null ? `${formatNumber(r.quantity)} ${r.unit_label || ''}`.trim() : null],
            ['Value', r.dollar_amount != null ? `${formatDollarsExact(r.dollar_amount)}${r.dollar_type ? ` · ${valueTypeLabel(r.dollar_type, cfg)}` : ''}` : null],
            ['Result', r.result],
            ['System', r.system],
            ['Organization', r.organization],
            ['Category', r.category],
            ['Hours', r.hours],
            ['Provider', r.provider],
            ['Strengths', r.strengths],
            ['To improve', r.improvements],
            ['Goals set', r.goals_set],
            ['Citation', r.citation],
            ['Notes', r.notes ? <span className="whitespace-pre-wrap">{r.notes}</span> : null],
          ]} />
          <p className="mt-3 break-words text-2xs text-ink-3">Updated <DateText value={r.updated_at} /> · version {r.version}{importedWords(r.imported)}</p>
        </>
      )}
    </Dialog>
  );
}
