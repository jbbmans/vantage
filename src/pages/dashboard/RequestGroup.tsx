import { useId } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/primitives';
import { REQUEST_KIND_LABELS } from '../../../shared/requestKinds';
import type { RequestSummary } from '../../../shared/workflowMessages';
import { timeAgo } from '@/lib/utils';

/** The server lists at most this many requests each way, so a list this long may have more than it shows. */
export const REQUESTS_LISTED = 100;
/** How many requests Today shows in a list; the rest are on the notifications page. */
const REQUESTS_SHOWN = 5;
const howMany = (n: number) => (n >= REQUESTS_LISTED ? `${REQUESTS_LISTED} or more` : String(n));

export function SubHead({ id, children }: { id?: string; children: React.ReactNode }) {
  return <h3 id={id} className="px-4 pb-1 pt-3 text-2xs font-semibold uppercase tracking-[0.12em] text-ink-3">{children}</h3>;
}

/** The questions and review requests the person asked that can still be answered: they wait on someone else. */
export function RequestGroup({ title, rows }: { title: string; rows: RequestSummary[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-line [&:not(:last-child)]:border-b">
      <div className="flex items-baseline gap-2 pr-4">
        <SubHead id={id}>{title}</SubHead>
        <span className="fig text-2xs text-ink-3">{howMany(rows.length)} open</span>
        {rows.length > REQUESTS_SHOWN && (
          <Link to="/notifications?tab=asked" className="tap ml-auto inline-flex items-center text-xs text-accent hover:underline">All {howMany(rows.length)} you asked</Link>
        )}
      </div>
      <ul className="divide-y divide-line">
        {rows.slice(0, REQUESTS_SHOWN).map((r) => (
          <li key={r.id}>
            <Link to={r.url} className="flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-surface-2 sm:flex-row sm:items-start sm:gap-3">
              <span className="min-w-0 flex-1">
                <span className="flex items-start gap-2">
                  <Badge tone={r.kind === 'review_request' ? 'info' : 'neutral'} className="shrink-0">{REQUEST_KIND_LABELS[r.kind]}</Badge>
                  <span className="line-clamp-2 text-sm font-medium text-ink sm:line-clamp-1" title={r.label}>{r.label}</span>
                </span>
                <span className="mt-0.5 block text-xs text-ink-3">You asked {r.addressee_name}</span>
              </span>
              <span className="shrink-0 text-xs text-ink-3">{timeAgo(r.created_at)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
