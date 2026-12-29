import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleHelp, ClipboardCheck, MessageSquare } from 'lucide-react';
import { Panel, Skeleton } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { discussionKey, keys, useDiscussion, useIdentity } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { isRequestKind, type Discussion as DiscussionRead, type DiscussionEntry } from '../../shared/workflowMessages';
import type { Mode, Refresh, Say } from './comments/shared';
import { EntryItem } from './comments/EntryItem';
import { Composer } from './comments/Composer';

/**
 * A record's or a work case's Discussion (ADR-0031). Everything said here hangs on what it is about and is read by those
 * who read that: comments (records only; a case keeps its own notes in its history), questions and review requests to
 * one named person, their answers, and the note an assignment carries. Nothing here is a chat.
 */

interface DiscussionProps {
  host: api.DiscussionHost;
  /** May remove others' comments: holds Manage records in the record's unit. */
  canModerate?: boolean;
  /** On a counseling: the other party's name, for what is said between the viewer and them. */
  between?: string;
  /** On a counseling not yet final: what is said now stays between its counselor and its Marine. */
  privateNow?: boolean;
  className?: string;
}

/** One panel per record: a draft, a chosen person or a status line never carries over to the next record shown in its place. */
export function Discussion(props: DiscussionProps) {
  const { host } = props;
  return <DiscussionPanel key={`${host.kind === 'record' ? host.table : 'work_items'}:${host.id}`} {...props} />;
}

function DiscussionPanel({ host, canModerate = false, between, privateNow = false, className }: DiscussionProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const me = identity?.user?.id;
  const thread = useDiscussion(host);
  const isCase = host.kind === 'work';
  const table = host.kind === 'record' ? host.table : 'work_items';
  const [status, setStatus] = useState('');
  const [removing, setRemoving] = useState<DiscussionEntry | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const composer = useRef<HTMLTextAreaElement | null>(null);

  const entries = useMemo(() => thread.data?.comments ?? [], [thread.data]);
  const { top, answers } = useMemo(() => {
    const requests = new Set(entries.filter((e) => isRequestKind(e.kind)).map((e) => e.id));
    const byRequest = new Map<string, DiscussionEntry[]>();
    const shown: DiscussionEntry[] = [];
    for (const e of entries) {
      if (e.kind === 'answer' && e.reply_to && requests.has(e.reply_to)) byRequest.set(e.reply_to, [...(byRequest.get(e.reply_to) ?? []), e]);
      else shown.push(e);
    }
    return { top: shown, answers: byRequest };
  }, [entries]);

  const refresh: Refresh = (requests = false) => {
    void qc.invalidateQueries({ queryKey: discussionKey(host) });
    if (requests) void qc.invalidateQueries({ queryKey: keys.notifications });
  };
  const say: Say = (text) => setStatus(text);

  const modes: Array<{ value: Mode; label: string; icon: typeof MessageSquare }> = [
    ...(isCase ? [] : [{ value: 'comment' as const, label: 'Comment', icon: MessageSquare }]),
    { value: 'clarification_request', label: 'Ask a question', icon: CircleHelp },
    // A counseling is reviewed by sharing it with its Marine (ADR-0027): there is no second way to ask.
    ...(table === 'counselings' ? [] : [{ value: 'review_request' as const, label: 'Ask for review', icon: ClipboardCheck }]),
  ];

  const remove = async () => {
    const entry = removing;
    if (!entry || host.kind !== 'record') return;
    setRemoveBusy(true);
    try {
      await api.deleteComment(host.table, host.id, entry.id);
      // Off the page before the dialog gives focus back, so it is not handed to a button about to vanish.
      qc.setQueryData<DiscussionRead>(discussionKey(host), (old) => (old ? { comments: old.comments.filter((c) => c.id !== entry.id) } : old));
      say('Comment removed.');
      window.setTimeout(() => { if (document.activeElement === document.body || !document.activeElement) composer.current?.focus({ preventScroll: true }); }, 120);
      refresh();
    } catch (e) { toast.error(api.errorText(e)); }
    finally { setRemoveBusy(false); }
  };

  const count = top.length;
  return (
    <Panel
      title="Discussion"
      className={className}
      subtitle={isCase
        ? 'Ask someone a question about this document, or ask them to review it. Its own notes stay in its history.'
        : count ? `${count} ${count === 1 ? 'remark' : 'remarks'}` : 'Ask a question, or leave a note for whoever picks this up'}
    >
      {thread.isPending ? <Skeleton className="h-16" />
        : readFailed(thread) ? <QueryFailure error={thread.error} onRetry={() => void thread.refetch()} what="This discussion" className="rounded-xl ring-1 ring-inset ring-line" />
          : (
            <>
              {top.length > 0 ? (
                <ol className="mb-4 space-y-3" aria-label="What has been said">
                  {top.map((e) => (
                    <EntryItem key={e.id} entry={e} answers={answers.get(e.id) ?? []} host={host} me={me} canModerate={canModerate} between={between}
                      say={say} refresh={refresh} onRemove={setRemoving} />
                  ))}
                </ol>
              ) : (
                <p className="mb-4 text-sm text-ink-3">{isCase ? 'Nobody has asked anything about this document yet.' : 'Nothing has been said here yet.'}</p>
              )}
              <Composer host={host} modes={modes} privateNow={privateNow} between={between} say={say} refresh={refresh} textarea={composer} />
            </>
          )}
      <p role="status" aria-live="polite" className={cn('text-xs leading-relaxed text-ink-2', status ? 'mt-2' : 'sr-only')}>{status}</p>
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title="Remove this comment?"
        confirmLabel="Remove"
        loading={removeBusy}
        body={removing && removing.author_id !== me
          ? 'You are removing someone else’s comment as a moderator. It comes off this discussion for everyone, and the removal is recorded.'
          : 'It comes off this discussion for everyone who can see the record. This cannot be undone.'}
        onConfirm={remove}
      />
    </Panel>
  );
}
