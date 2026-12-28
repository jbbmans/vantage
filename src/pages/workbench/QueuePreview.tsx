import { ExternalLink } from 'lucide-react';
import { Badge, Button, Skeleton } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { Dialog } from '@/components/ui/Dialog';
import { DateText } from '@/components/common';
import { StageBadge, personName } from '@/components/work';
import { useIdentity, useWorkItem } from '@/lib/queries';
import { readFailed } from '@/lib/loadState';
import { todayIso } from '@/lib/utils';
import { documentName, documentNumber } from '../../../shared/documentName';
import { formatCents } from '../../../shared/money';
import { CaseKeyFacts } from '../workItem/KeyFacts';

/** A case at a glance from the queue, in a side panel, so the list stays where it was. */
export function QueuePreview({ id, onClose, onOpen }: { id: string; onClose: () => void; onOpen: (id: string) => void }) {
  const detail = useWorkItem(id);
  const { data: identity } = useIdentity();
  const me = identity?.user.id;
  const d = detail.data;
  const item = d?.item;
  const holder = item?.claimed_by ? d?.case.people[item.claimed_by] ?? null : null;
  const open = !d || !['resolved', 'not_applicable'].includes(d.case.stage);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} variant="drawer" size="lg"
      title={item ? documentName(item) : 'Document'} description={item && documentNumber(item) ? item.title : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" onClick={() => onOpen(id)}><ExternalLink className="h-4 w-4" aria-hidden />Open the document</Button></>}>
      {detail.isPending ? <Skeleton className="h-48" /> : readFailed(detail) || !d || !item ? <PartFailed error={detail.error} retry={() => void detail.refetch()} /> : (
        <div className="space-y-4">
          <dl className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <div><dt className="sr-only">Stage</dt><dd><StageBadge stage={d.case.stage} waiting={d.case.waiting?.category} /></dd></div>
            <div className="text-ink-2"><dt className="inline text-ink-3">Held by </dt><dd className="inline font-medium text-ink">{item.claimed_by && item.claimed_by === me ? 'You' : holder ? personName(holder) : 'Nobody yet'}</dd></div>
            {item.due_date && <div className="text-ink-2"><dt className="inline text-ink-3">Due </dt><dd className="inline"><DateText value={item.due_date} />{open && item.due_date < todayIso() && <Badge tone="bad" className="ml-2">Overdue</Badge>}</dd></div>}
            {item.amount != null && <div className="text-ink-2"><dt className="inline text-ink-3">Amount </dt><dd className="fig inline font-medium text-ink">{formatCents(Math.round(Number(item.amount) * 100))}</dd></div>}
          </dl>
          <CaseKeyFacts detail={d} me={me} />
        </div>
      )}
    </Dialog>
  );
}
