import { useId, useRef, useState } from 'react';
import { CircleHelp, ClipboardCheck, CornerDownRight, Lock, Pencil, StickyNote, Trash2, Undo2 } from 'lucide-react';
import { Badge, Button, Textarea, type Tone } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { useKept } from '@/lib/useKept';
import { cn, formatStamp, timeAgo } from '@/lib/utils';
import {
  COMMENT_MAX, REQUEST_KIND_LABELS, REQUEST_STATE_LABELS, type DiscussionEntry, type RequestKind, type RequestState,
} from '../../../shared/workflowMessages';
import { Count, sendKey, toldLine, type Refresh, type Say } from './shared';
import { AnswerForm } from './AnswerForm';

const STATE_TONE: Record<RequestState, Tone> = {
  open: 'info', answered: 'good', looks_right: 'good', needs_changes: 'warn', withdrawn: 'neutral', closed: 'neutral',
};

const authorName = (e: DiscussionEntry) =>
  [e.author_rank, `${e.author_first_name} ${e.author_last_name}`.trim() || e.author_username || 'Someone'].filter(Boolean).join(' ');

/** A remark being edited. Changed from how the remark stands, the words are there again when its page is left and come back to. */
const unedited = () => ({ editing: false, draft: '', from: '' });
const edited = (f: ReturnType<typeof unedited>) => f.editing && f.draft.trim() !== f.from.trim();

function When({ at }: { at: string }) {
  return <time dateTime={at} title={formatStamp(at)} className="fig text-2xs text-ink-3">{timeAgo(at)}</time>;
}

/** The words, with each @name picked out. An @ after a letter or digit (an e-mail address) names nobody. */
function Body({ text }: { text: string }) {
  const parts = text.split(/(@[A-Za-z0-9_.-]{2,64})/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm text-ink-2">
      {parts.map((part, i) => {
        const named = i % 2 === 1 && !/[A-Za-z0-9_.-]$/.test(parts[i - 1] ?? '');
        return named ? <span key={i} className="font-medium text-accent">{part}</span> : <span key={i}>{part}</span>;
      })}
    </p>
  );
}

export function EntryItem({ entry: e, answers, host, me, canModerate, between, say, refresh, onRemove }: {
  entry: DiscussionEntry; answers: DiscussionEntry[]; host: api.DiscussionHost; me: string | undefined; canModerate: boolean; between?: string;
  say: Say; refresh: Refresh; onRemove: (e: DiscussionEntry) => void;
}) {
  const self = useRef<HTMLLIElement | null>(null);
  const editButton = useRef<HTMLButtonElement | null>(null);
  const uid = useId();
  const [{ editing, draft: editDraft }, setEdit] = useKept('remark-edit', e.id, unedited, edited);
  // The cursor goes into a remark opened here, and not into one found open on coming back to the page.
  const [opened, setOpened] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = e.author_id === me;
  const author = mine ? 'You' : authorName(e);
  const focusSelf = () => requestAnimationFrame(() => self.current?.focus({ preventScroll: true }));
  const other = between ?? (!mine ? authorName(e) : e.addressee_name ?? 'the other party');
  const privately = e.private && (
    <Badge tone="neutral" className="gap-1"><Lock className="h-3 w-3" aria-hidden />Between you and {other}</Badge>
  );

  // A comment, or an answer whose question is not here to hang it under.
  if (e.kind === 'comment' || e.kind === 'answer') {
    const plain = e.kind === 'comment' && host.kind === 'record';
    const canEdit = plain && mine;
    const canRemove = plain && (mine || canModerate);
    const editLength = editDraft.trim().length;
    const closeEdit = () => { setEdit(unedited()); setEditError(null); requestAnimationFrame(() => editButton.current?.focus()); };
    const saveEdit = async () => {
      const body = editDraft.trim();
      if (!body || host.kind !== 'record') return;
      if (body.length > COMMENT_MAX) { setEditError(`Keep it under ${COMMENT_MAX.toLocaleString()} characters.`); return; }
      setBusy(true); setEditError(null);
      try {
        const res = await api.editComment(host.table, host.id, e.id, body);
        say(toldLine('Saved.', res));
        closeEdit();
        refresh();
      } catch (err) { setEditError(api.errorText(err)); }
      finally { setBusy(false); }
    };
    return (
      <li ref={self} tabIndex={-1} className="rounded-lg border border-line bg-surface-2 p-3">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          {e.kind === 'answer' && <span className="text-xs font-semibold text-ink-2">Answer</span>}
          <span className="text-sm font-medium text-ink">{author}</span>
          <When at={e.created_at} />
          {e.edited_at && <span className="text-2xs text-ink-3">edited</span>}
          {privately}
          {(canEdit || canRemove) && !editing && (
            <span className="ml-auto flex gap-1">
              {canEdit && (
                <Button ref={editButton} size="xs" variant="ghost" className="[@media(pointer:coarse)]:min-w-11" aria-label="Edit your comment"
                  onClick={() => { setEdit({ editing: true, draft: e.body, from: e.body }); setOpened(true); setEditError(null); }}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden />Edit
                </Button>
              )}
              {canRemove && (
                <Button size="xs" variant="ghost" className="hover:text-bad [@media(pointer:coarse)]:min-w-11" aria-label={mine ? 'Remove your comment' : `Remove ${authorName(e)}’s comment`}
                  onClick={() => onRemove(e)}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />Remove
                </Button>
              )}
            </span>
          )}
        </div>
        {editing ? (
          <div className="space-y-2">
            <Textarea rows={3} value={editDraft} onChange={(ev) => setEdit({ draft: ev.target.value })} aria-label="Edit your remark" aria-describedby={`${uid}-count`}
              aria-invalid={editLength > COMMENT_MAX || undefined} onKeyDown={(ev) => sendKey(ev, () => void saveEdit())} autoFocus={opened} />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" loading={busy} disabled={!editLength || editLength > COMMENT_MAX} onClick={() => void saveEdit()}>Save</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={closeEdit}>Cancel</Button>
              <span className="ml-auto"><Count id={`${uid}-count`} length={editLength} max={COMMENT_MAX} /></span>
            </div>
            {editError && <p role="alert" className="text-xs text-bad">{editError}</p>}
          </div>
        ) : <Body text={e.body} />}
      </li>
    );
  }

  if (e.kind === 'assignment_note') {
    return (
      <li ref={self} tabIndex={-1} className="rounded-lg border border-line bg-surface-2 p-3">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <StickyNote className="h-3.5 w-3.5 text-ink-3" aria-hidden />
          <span className="text-sm font-semibold text-ink">Note with the assignment</span>
          {e.addressee_name && <span className="text-xs text-ink-3">for {e.addressee_id === me ? 'you' : e.addressee_name}</span>}
        </div>
        <p className="mb-1 flex flex-wrap items-center gap-x-2 text-2xs text-ink-3"><span>From {mine ? 'you' : authorName(e)}</span><When at={e.created_at} />{privately}</p>
        <Body text={e.body} />
      </li>
    );
  }

  const kind = e.kind as RequestKind;
  const state = (e.state ?? 'open') as RequestState;
  const open = state === 'open';
  const toMe = e.addressee_id === me;
  const addressee = toMe ? 'you' : e.addressee_name ?? 'someone';
  const lost = open && e.can_answer === false;
  const Icon = kind === 'review_request' ? ClipboardCheck : CircleHelp;
  const answerLabel = kind === 'clarification_request' ? 'Answer' : state === 'needs_changes' ? 'Needs changes' : state === 'looks_right' ? 'Looks right' : 'Answer';
  const withdraw = async () => {
    setBusy(true);
    try {
      await api.withdrawRequest(host, e.id);
      say(`Withdrawn. ${e.addressee_name ?? 'They'} ${e.addressee_name ? 'is' : 'are'} no longer asked.`);
      focusSelf();
      refresh(true);
    } catch (err) { say(api.errorText(err)); refresh(true); }
    finally { setBusy(false); }
  };
  return (
    <li ref={self} tabIndex={-1} className={cn('rounded-lg border p-3', open ? 'border-info/30 bg-info/[.04]' : 'border-line bg-surface')}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Icon className="h-3.5 w-3.5 text-ink-3" aria-hidden />
        <span className="text-sm font-semibold text-ink">{REQUEST_KIND_LABELS[kind]} to {addressee}</span>
        <Badge tone={STATE_TONE[state]}>{REQUEST_STATE_LABELS[state]}</Badge>
        {open && mine && (
          <span className="ml-auto">
            <Button size="xs" variant="ghost" loading={busy} className="[@media(pointer:coarse)]:min-w-11" aria-label={`Withdraw your ${REQUEST_KIND_LABELS[kind].toLowerCase()} to ${e.addressee_name ?? 'them'}`} onClick={() => void withdraw()}>
              <Undo2 className="h-3.5 w-3.5" aria-hidden />Withdraw
            </Button>
          </span>
        )}
      </div>
      <p className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-ink-3"><span>Asked by {mine ? 'you' : authorName(e)}</span><When at={e.created_at} />{privately}</p>
      <Body text={e.body} />
      {lost && <p className="mt-2 text-xs text-warn">{toMe ? 'You can no longer answer this here.' : `${e.addressee_name ?? 'They'} can no longer answer this here.`}{mine ? ' You can withdraw it.' : ''}</p>}
      {answers.length > 0 && (
        <ol className="mt-2 space-y-2 border-l-2 border-line pl-3" aria-label={`Answers to this ${REQUEST_KIND_LABELS[kind].toLowerCase()}`}>
          {answers.map((a) => (
            <li key={a.id}>
              <p className="mb-0.5 flex flex-wrap items-center gap-x-2 text-2xs text-ink-3">
                <CornerDownRight className="h-3 w-3" aria-hidden />
                <span className="font-semibold text-ink-2">{answerLabel}</span>
                <span>{a.author_id === me ? 'You' : authorName(a)}</span>
                <When at={a.created_at} />
              </p>
              <Body text={a.body} />
            </li>
          ))}
        </ol>
      )}
      {open && toMe && !lost && <AnswerForm host={host} request={e} asker={mine ? 'You' : authorName(e)} say={say} refresh={refresh} onAnswered={focusSelf} />}
    </li>
  );
}
