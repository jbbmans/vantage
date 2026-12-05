import { Clock, Link2, Mail } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { DateText } from '@/components/common';
import type * as api from '@/lib/api';
import { cn } from '@/lib/utils';
import { CONTACT_HIDDEN, STATE_LABEL, STATE_TONE, threadRowId, type State } from './states';

export function ThreadRow({ thread, today, onOpen }: { thread: api.ThreadSummary; today: string; onOpen: () => void }) {
  const state = thread.state as State;
  const overdue = Boolean(thread.follow_up_at && thread.follow_up_at <= today && state !== 'resolved' && state !== 'ksd_received');
  return (
    <li>
      <button type="button" id={threadRowId(thread.id)} onClick={onOpen} className="card card-hover flex w-full items-start gap-3 p-3 text-left">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-ink-3"><Mail className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate text-md font-semibold text-ink">{thread.subject}</span>
            <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state] || state}</Badge>
            {thread.visibility === 'private' && <Badge>Private</Badge>}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
            {thread.contact_name && <span>{thread.contact_name}{thread.contact_organization ? ` · ${thread.contact_organization}` : ''}</span>}
            {thread.contact_hidden && <span>{CONTACT_HIDDEN}</span>}
            <span>{thread.message_count} message{thread.message_count === 1 ? '' : 's'}</span>
            {thread.linked_items > 0 && <span className="flex items-center gap-1"><Link2 className="h-3 w-3" />{thread.linked_items} linked</span>}
            {thread.follow_up_at && (
              <span className={cn('flex items-center gap-1', overdue && 'font-semibold text-warn')}>
                <Clock className="h-3 w-3" />Follow up <DateText value={thread.follow_up_at} />
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}
