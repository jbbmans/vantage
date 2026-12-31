import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Send } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Panel, Skeleton, Textarea, useRefusal, type Tone } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { HistoryTable, useHistoryRefresh, type HistorySource } from '@/components/SettingHistory';
import { emptied, usePending } from '@/lib/useAct';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatStamp } from '@/lib/utils';
import { NOTICES_KEY } from '@/components/AnnouncementBanner';
import { ANNOUNCEMENT_AHEAD_DAYS, ANNOUNCEMENT_MAX, type Announcement, type AnnouncementState } from '../../shared/announcements';

/**
 * Timed announcements (ADR-0053): the page in either console where they are posted, edited and withdrawn. The banner
 * that shows them is AnnouncementBanner.
 */

export interface AnnouncementSource {
  /** Tells the service's list from each Unit Instance's. */
  key: readonly unknown[];
  list: () => Promise<api.AnnouncementsResponse>;
  post: (body: api.AnnouncementBody) => Promise<unknown>;
  edit: (id: string, body: api.AnnouncementEdit) => Promise<unknown>;
  withdraw: (id: string) => Promise<unknown>;
  history: HistorySource;
}

const STATE: Record<AnnouncementState, { label: string; tone: Tone }> = {
  showing: { label: 'Showing', tone: 'good' }, scheduled: { label: 'Scheduled', tone: 'accent' }, ended: { label: 'Ended', tone: 'neutral' }, withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

const pad = (n: number) => String(n).padStart(2, '0');
/** A time as a date-and-time field holds it, in this browser's time zone. */
export const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);

/** What an announcement holds now, for someone whose edit was refused because it changed while their form was open. */
function nowHolds(fields: string[], current: Announcement): string {
  const said = [
    fields.includes('message') ? `Its words now read: “${current.message}”.` : '',
    fields.includes('startsAt') ? `It now starts ${formatStamp(current.startsAt)}.` : '',
    fields.includes('endsAt') ? (current.endsAt ? `It now ends ${formatStamp(current.endsAt)}.` : 'It now shows until withdrawn.') : '',
  ].filter(Boolean).join(' ');
  return `${said} Yours is still in the form: save again to replace it, or cancel.`;
}

function AnnouncementForm({ initial, submitLabel, onSubmit, onDone, onCancel }: {
  initial?: Announcement; submitLabel: string; onSubmit: (body: api.AnnouncementBody & api.AnnouncementEdit) => Promise<void>;
  /** It was taken, and this form is still the one on screen. */
  onDone?: () => void; onCancel?: () => void;
}) {
  const toast = useToast();
  // The announcement as this person last read it: as the form opened, then as a refusal says it is now.
  const [base, setBase] = useState(initial);
  const startFixed = base?.state === 'showing';
  const [message, setMessage] = useState(initial?.message ?? '');
  const [starts, setStarts] = useState(initial ? toLocalInput(initial.startsAt) : '');
  const [ends, setEnds] = useState(toLocalInput(initial?.endsAt));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [during, busy] = usePending();
  const form = useRef<HTMLFormElement | null>(null);
  const summary = useRef<HTMLParagraphElement | null>(null);
  const refuse = useRefusal(form, () => summary.current?.focus());
  // A start typed means it waits for it; one already past starts now, as the server keeps it.
  const later = Boolean(starts);
  const submit = () => during(async (here) => {
    setErrors({}); setProblem(null);
    try {
      // A part left as it was is not sent again: the words, so a correction someone made since stays; a time, since in
      // the hour a clock repeats the typed time could read as the other one. What was read of each part sent goes with it.
      const same = (typed: string, was: string | null | undefined) => Boolean(base) && typed === toLocalInput(was);
      const sent = { message: !base || message !== base.message, startsAt: !(startFixed || same(starts, base?.startsAt)), endsAt: !same(ends, base?.endsAt) };
      await onSubmit({
        message,
        ...(sent.startsAt ? { startsAt: fromLocalInput(starts) } : {}),
        ...(sent.endsAt ? { endsAt: fromLocalInput(ends) } : {}),
        ...(base ? { message: sent.message ? message : undefined, was: { ...(sent.message ? { message: base.message } : {}), ...(sent.startsAt ? { startsAt: base.startsAt } : {}), ...(sent.endsAt ? { endsAt: base.endsAt } : {}) } } : {}),
      });
      if (!initial) { setMessage(emptied(message)); setStarts(emptied(starts)); setEnds(emptied(ends)); }
      if (here()) onDone?.();
    } catch (e) {
      if (!here()) { toast.error(api.errorText(e)); return; }
      if (base && e instanceof api.ApiError && e.code === 'announcement_changed' && e.extra.current) {
        // Someone changed a part this form changes. What they made of it is said, and the parts this person left alone
        // follow it, so saving again replaces only what this person chose to.
        const current = e.extra.current as Announcement;
        if (message === base.message) setMessage(current.message);
        if (starts === toLocalInput(base.startsAt)) setStarts(toLocalInput(current.startsAt));
        if (ends === toLocalInput(base.endsAt)) setEnds(toLocalInput(current.endsAt));
        setBase(current);
        const text = `${api.errorText(e)} ${nowHolds(Array.isArray(e.extra.fields) ? e.extra.fields as string[] : [], current)}`;
        setProblem(text); refuse(text);
        return;
      }
      const fieldErrors = e instanceof api.ApiError ? e.fieldErrors || {} : {};
      setErrors(fieldErrors); setProblem(Object.keys(fieldErrors).length ? null : api.errorText(e)); refuse(api.errorText(e));
    }
  });
  return (
    <form ref={form} className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label="Message" required hint={`${message.trim().length} of ${ANNOUNCEMENT_MAX} characters`} error={errors.message}>
        <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={ANNOUNCEMENT_MAX} placeholder="Drill weekend: the help desk closes at 1600 Friday" />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Starts" hint={startFixed ? 'already showing; the start stays' : `blank starts it now; within ${ANNOUNCEMENT_AHEAD_DAYS} days`} error={errors.startsAt}>
          <Input type="datetime-local" value={starts} disabled={startFixed} onChange={(e) => setStarts(e.target.value)} />
        </Field>
        <Field label="Ends" hint="blank shows it until it is withdrawn" error={errors.endsAt}>
          <Input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-ink-3">Times are in this browser’s time zone. It appears and goes on its own at these times, on pages already open too.</p>
      {problem && <p ref={summary} tabIndex={-1} className="text-sm text-bad" role="alert">{problem}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!message.trim()}><Send className="h-4 w-4" aria-hidden />{initial ? submitLabel : later ? 'Schedule' : submitLabel}</Button>
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

function AnnouncementRow({ a, canEdit, onEdit, onWithdraw }: { a: Announcement; canEdit: boolean; onEdit: () => void; onWithdraw: () => void }) {
  const open = a.state === 'showing' || a.state === 'scheduled';
  const s = STATE[a.state];
  return (
    <li className="py-3 first:pt-0 last:pb-0" data-announcement={a.state}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm text-ink"><Badge tone={s.tone} className="mr-2">{s.label}</Badge>{a.message}</p>
          <p className="mt-1 text-xs text-ink-3">
            From {formatStamp(a.startsAt)} {a.endsAt ? `to ${formatStamp(a.endsAt)}` : 'until withdrawn'}. Posted by {a.createdBy ?? 'Vantage'} {formatStamp(a.createdAt)}
            {a.updatedAt ? `; edited by ${a.updatedBy ?? 'Vantage'} ${formatStamp(a.updatedAt)}` : ''}{a.withdrawnAt ? `; withdrawn by ${a.withdrawnBy ?? 'Vantage'} ${formatStamp(a.withdrawnAt)}` : ''}.
          </p>
        </div>
        {canEdit && open && (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit the announcement “${a.message.slice(0, 40)}”`}><Pencil className="h-3.5 w-3.5" aria-hidden />Edit</Button>
            <Button size="sm" variant="ghost" className="hover:text-bad" onClick={onWithdraw} aria-label={`Withdraw the announcement “${a.message.slice(0, 40)}”`}>Withdraw</Button>
          </div>
        )}
      </div>
    </li>
  );
}

export function AnnouncementsConsole({ source, canEdit, audience, readOnly }: { source: AnnouncementSource; canEdit: boolean; audience: string; readOnly: string }) {
  const q = useQuery({ queryKey: ['announcements', ...source.key], queryFn: () => withSudo(source.list), retry: false });
  const toast = useToast(); const qc = useQueryClient();
  const refreshHistory = useHistoryRefresh();
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [withdrawing, setWithdrawing] = useState<Announcement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  if (q.isPending) return <Skeleton className="h-64" />;
  if (readFailed(q) || !q.data) return <div className="card"><EmptyState title="Could not load" description={api.errorText(q.error)} action={<Button onClick={() => q.refetch()}>Retry</Button>} /></div>;
  const refresh = async () => { refreshHistory(); void qc.invalidateQueries({ queryKey: [NOTICES_KEY] }); await q.refetch(); };
  const open = q.data.announcements.filter((a) => a.state === 'showing' || a.state === 'scheduled');
  const closed = q.data.announcements.filter((a) => a.state === 'ended' || a.state === 'withdrawn');
  const full = open.length >= q.data.most;
  const post = async (body: api.AnnouncementBody) => {
    await withSudo(() => source.post({ message: body.message, startsAt: body.startsAt, endsAt: body.endsAt }));
    toast.success(body.startsAt && Date.parse(body.startsAt) > Date.now() ? 'Scheduled. It appears on its own at the start.' : 'Posted. It shows now.');
    void refresh();
  };
  const edit = async (body: api.AnnouncementEdit) => {
    if (!editing) return;
    await withSudo(() => source.edit(editing.id, body));
    toast.success('Announcement changed.'); void refresh();
  };
  const withdraw = async () => {
    if (!withdrawing) return;
    try {
      await withSudo(() => source.withdraw(withdrawing.id)); toast.success('Withdrawn. It is gone from every page.');
      await refresh();
      // Its row has moved with its buttons: once the dialog has closed, focus goes to the list it was in.
      window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) list.current?.focus(); }, 300);
    } catch (e) { toast.error(api.errorText(e)); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Showing and scheduled" subtitle={`Shown to ${audience}`} className="lg:col-span-2">
        <div ref={list} tabIndex={-1} role="group" aria-label="Announcements showing and scheduled" className="outline-none">
          {open.length ? <ul className="divide-y divide-line">{open.map((a) => <AnnouncementRow key={a.id} a={a} canEdit={canEdit} onEdit={() => setEditing(a)} onWithdraw={() => setWithdrawing(a)} />)}</ul>
            : <p className="text-sm text-ink-3">Nothing shows now, and nothing is scheduled.</p>}
        </div>
      </Panel>
      {canEdit ? (
        <Panel title="New announcement" subtitle={full ? `${q.data.most} are showing or scheduled, the most at once. Withdraw one first.` : `Up to ${q.data.most} may show or wait to at once`}>
          {full ? <p className="text-sm text-ink-2">Withdraw or let one end before posting another.</p> : <AnnouncementForm submitLabel="Post now" onSubmit={post} />}
        </Panel>
      ) : <Panel title="Posting"><p className="text-sm text-ink-2">{readOnly}</p></Panel>}
      <Panel title="Ended and withdrawn" subtitle="The last 30 days">
        {closed.length ? <ul className="divide-y divide-line">{closed.map((a) => <AnnouncementRow key={a.id} a={a} canEdit={false} onEdit={() => undefined} onWithdraw={() => undefined} />)}</ul>
          : <p className="text-sm text-ink-3">None in the last 30 days.</p>}
      </Panel>
      <Panel title="History" subtitle="Every post, edit and withdrawal, with the words and times before and after" className="lg:col-span-2">
        <HistoryTable label="Announcement history" showSetting={false} {...source.history} />
      </Panel>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} title="Edit the announcement" size="md">
        {editing && <AnnouncementForm initial={editing} submitLabel="Save" onSubmit={edit} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />}
      </Dialog>
      <ConfirmDialog open={Boolean(withdrawing)} onOpenChange={(o) => { if (!o) setWithdrawing(null); }} confirmLabel="Withdraw"
        title="Withdraw this announcement?"
        body={withdrawing ? <><p className="break-words">“{withdrawing.message}”</p><p className="mt-2 text-ink-3">{withdrawing.state === 'scheduled' ? 'It will not show at all.' : 'It goes from every page within a minute.'} The history keeps it.</p></> : null}
        onConfirm={withdraw} />
    </div>
  );
}
