import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { Badge, Button, Field, Input, Panel, Textarea, useRefusal, type Tone } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { emptied, usePending } from '@/lib/useAct';
import * as api from '@/lib/api';
import { formatStamp } from '@/lib/utils';
import { platformHistory } from '../sections';
import { HistoryTable, useHistoryRefresh } from '@/components/SettingHistory';
import { NOTICES_KEY } from '@/components/AnnouncementBanner';
import { fromLocalInput, toLocalInput } from '@/components/Announcements';
import { SCHEDULED_MAINTENANCE_MESSAGE, type ScheduledMaintenance, type ScheduledMaintenanceState } from '../../../shared/announcements';
import type { MaintenanceReport } from '../../../shared/api/platform';

const WINDOW_STATE: Record<ScheduledMaintenanceState, { label: string; tone: Tone }> = {
  scheduled: { label: 'Scheduled', tone: 'accent' }, started: { label: 'Began', tone: 'good' }, cancelled: { label: 'Cancelled', tone: 'neutral' }, missed: { label: 'Missed', tone: 'warn' },
};
type WindowDraft = { reason: string; message: string; startsAt: string; endsAt: string };
const draftOf = (w?: ScheduledMaintenance | null): WindowDraft => ({ reason: w?.reason ?? '', message: w?.message ?? '', startsAt: toLocalInput(w?.startsAt), endsAt: toLocalInput(w?.endsAt) });

/** What a form sends: a new window whole, a change only the parts that were changed. */
type WindowBody = { reason?: string; message?: string | null; startsAt?: string; endsAt?: string };
function WindowForm({ initial, limits, submitLabel, onSubmit, onCancel }: { initial?: ScheduledMaintenance; limits: MaintenanceReport['scheduleLimits']; submitLabel: string; onSubmit: (body: WindowBody) => Promise<void>; onCancel?: () => void }) {
  const [draft, setDraft] = useState<WindowDraft>(() => draftOf(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement | null>(null);
  const summary = useRef<HTMLParagraphElement | null>(null);
  const refuse = useRefusal(form, () => summary.current?.focus());
  const ready = draft.reason.trim().length >= 10 && Boolean(draft.startsAt) && Boolean(draft.endsAt);
  const submit = async () => {
    setBusy(true); setErrors({}); setProblem(null);
    try {
      // A part left as it was is not sent again: the reason and the notice, so what someone corrected since the form
      // opened stays; a time, since in the hour a clock repeats the typed time could read as the other one.
      const kept = (typed: string, was: string | undefined) => (initial && was !== undefined && typed === toLocalInput(was) ? undefined : fromLocalInput(typed) ?? '');
      const reason = draft.reason.trim();
      const message = draft.message.trim() || null;
      await onSubmit({
        reason: initial && reason === initial.reason ? undefined : reason, message: initial && message === (initial.message ?? null) ? undefined : message,
        startsAt: kept(draft.startsAt, initial?.startsAt), endsAt: kept(draft.endsAt, initial?.endsAt),
      });
      // Ready for the next one, and what has been typed of it while this one was on its way stays.
      if (!initial) setDraft((now) => ({ reason: emptied(draft.reason)(now.reason), message: emptied(draft.message)(now.message), startsAt: emptied(draft.startsAt)(now.startsAt), endsAt: emptied(draft.endsAt)(now.endsAt) }));
    } catch (e) {
      const fieldErrors = e instanceof api.ApiError ? e.fieldErrors || {} : {};
      setErrors(fieldErrors); setProblem(Object.keys(fieldErrors).length ? null : api.errorText(e)); refuse(api.errorText(e));
    } finally { setBusy(false); }
  };
  return (
    <form ref={form} className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }}>
      <Field label="Reason for closing" required hint="for Vantage staff and the audit trail; at least ten characters" error={errors.reason}><Textarea rows={2} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} maxLength={300} placeholder="Moving the database to the new host" /></Field>
      <Field label="What everyone is told" hint="ahead of time on every page and the sign-in page, then while it is closed; blank says scheduled maintenance" error={errors.message}><Input value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} maxLength={240} placeholder="Vantage is being moved to a new host." /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Closes" required hint={`within ${limits.aheadDays} days`} error={errors.startsAt}><Input type="datetime-local" value={draft.startsAt} onChange={(e) => setDraft({ ...draft, startsAt: e.target.value })} /></Field>
        <Field label="Planned end" required hint={`within ${Math.round(limits.longestHours / 24)} days of the start`} error={errors.endsAt}><Input type="datetime-local" value={draft.endsAt} onChange={(e) => setDraft({ ...draft, endsAt: e.target.value })} /></Field>
      </div>
      <p className="text-xs text-ink-3">Times are in this browser’s time zone. At the start Vantage closes on its own, as if you had started maintenance then, and at the planned end it opens again on its own. While it runs you can move the end, or end it sooner.</p>
      {problem && <p ref={summary} tabIndex={-1} role="alert" className="text-sm text-bad">{problem}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!ready} loading={busy}><CalendarClock className="h-4 w-4" aria-hidden />{submitLabel}</Button>
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** Maintenance planned ahead (ADR-0053): scheduling, rescheduling and cancelling a window, and what became of the last month's. */
export function ScheduledWindows({ report, allowed, refresh }: { report: MaintenanceReport; allowed: boolean; refresh: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const refreshHistory = useHistoryRefresh();
  const [editing, setEditing] = useState<ScheduledMaintenance | null>(null);
  const [cancelling, setCancelling] = useState<ScheduledMaintenance | null>(null);
  const [note, setNote] = useState(''); const [cancelError, setCancelError] = useState<string | null>(null);
  const [during, busy] = usePending(Boolean(cancelling));
  const [moving] = usePending(Boolean(editing));
  const list = useRef<HTMLDivElement>(null);
  const after = () => { refresh(); refreshHistory(); void qc.invalidateQueries({ queryKey: [NOTICES_KEY] }); };
  const upcoming = report.scheduled.filter((w) => w.status === 'scheduled');
  const past = report.scheduled.filter((w) => w.status !== 'scheduled');
  const cancel = async () => {
    if (!cancelling) return;
    setCancelError(null);
    await during(async (here) => {
      try {
        await withSudo(() => api.platformCancelMaintenance(cancelling.id, note.trim() || undefined));
        toast.success('Cancelled. Nobody is told of it any more.'); after();
        if (here()) setCancelling(null);
        // Its row is gone with its buttons: focus goes to the list it was in.
        window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) list.current?.focus(); }, 300);
      } catch (e) { if (here()) setCancelError(api.fieldText(e, 'note')); else toast.error(api.errorText(e)); }
    });
  };
  const reschedule = async (body: WindowBody) => {
    if (!editing) return;
    await moving(async (here) => {
      // Refused, the form says where; once it has been left, a message does.
      try { await withSudo(() => api.platformRescheduleMaintenance(editing.id, body)); } catch (e) { if (here()) throw e; toast.error(api.errorText(e)); return; }
      toast.success('Changed. Everyone is told the new times.'); after();
      if (here()) setEditing(null);
    });
  };
  const row = (w: ScheduledMaintenance) => (
    <li key={w.id} className="py-3 first:pt-0 last:pb-0" data-window={w.status}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink"><Badge tone={WINDOW_STATE[w.status].tone} className="mr-2">{WINDOW_STATE[w.status].label}</Badge>{formatStamp(w.startsAt)} to {formatStamp(w.endsAt)}</p>
          <p className="mt-1 break-words text-xs text-ink-2">Everyone is told: {w.message ?? SCHEDULED_MAINTENANCE_MESSAGE}</p>
          <p className="break-words text-xs text-ink-3">Why: {w.reason}. Scheduled by {w.createdBy ?? 'Vantage'} {formatStamp(w.createdAt)}{w.updatedAt ? `; changed by ${w.updatedBy ?? 'Vantage'} ${formatStamp(w.updatedAt)}` : ''}{w.cancelledAt ? `; cancelled by ${w.cancelledBy ?? 'Vantage'} ${formatStamp(w.cancelledAt)}` : ''}{w.startedAt ? `; began ${formatStamp(w.startedAt)}` : ''}.</p>
        </div>
        {allowed && w.status === 'scheduled' && (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setEditing(w)} aria-label={`Change the maintenance scheduled for ${formatStamp(w.startsAt)}`}>Change</Button>
            <Button size="sm" variant="ghost" className="hover:text-bad" onClick={() => { setNote(''); setCancelError(null); setCancelling(w); }} aria-label={`Cancel the maintenance scheduled for ${formatStamp(w.startsAt)}`}>Cancel</Button>
          </div>
        )}
      </div>
    </li>
  );
  return (
    <>
      <Panel title="Scheduled ahead" subtitle="Everyone is told in advance; Vantage closes on its own at the start and opens again at the planned end">
        <div ref={list} tabIndex={-1} aria-label="Maintenance scheduled ahead" role="group" className="outline-none">
          {upcoming.length ? <ul className="divide-y divide-line">{upcoming.map(row)}</ul> : <p className="text-sm text-ink-3">Nothing is scheduled.</p>}
        </div>
        {allowed ? (
          <div className="mt-4 border-t border-line pt-4">
            <h3 className="mb-2 text-sm font-semibold text-ink">Schedule maintenance</h3>
            <WindowForm limits={report.scheduleLimits} submitLabel="Schedule" onSubmit={async (body) => { await withSudo(() => api.platformScheduleMaintenance({ reason: body.reason ?? '', message: body.message, startsAt: body.startsAt ?? '', endsAt: body.endsAt ?? '' })); toast.success('Scheduled. Everyone is told from now on.'); after(); }} />
          </div>
        ) : <p className="mt-3 text-sm text-ink-2">Scheduling maintenance takes Controlled maintenance, which Vantage Administrators hold.</p>}
        {past.length > 0 && (
          <div className="mt-4 border-t border-line pt-4">
            <h3 className="mb-2 text-sm font-semibold text-ink">The last 30 days</h3>
            <ul className="divide-y divide-line">{past.map(row)}</ul>
          </div>
        )}
      </Panel>
      <Panel title="Schedule history" subtitle="Every window scheduled, changed or cancelled, with what it replaced">
        <HistoryTable label="Scheduled maintenance history" showSetting={false} {...platformHistory({ setting: 'scheduledMaintenance' })} />
      </Panel>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} title="Change scheduled maintenance" size="md">
        {editing && <WindowForm initial={editing} limits={report.scheduleLimits} submitLabel="Save" onCancel={() => setEditing(null)} onSubmit={reschedule} />}
      </Dialog>
      <Dialog open={Boolean(cancelling)} onOpenChange={(o) => { if (!o) setCancelling(null); }} title="Cancel this scheduled maintenance?" size="sm"
        footer={<><Button variant="ghost" onClick={() => setCancelling(null)}>Keep it</Button><Button variant="danger" loading={busy} onClick={cancel}>Cancel it</Button></>}>
        {cancelling && <p className="text-sm text-ink-2">{formatStamp(cancelling.startsAt)} to {formatStamp(cancelling.endsAt)}. Vantage will not close then, and the notice goes from every page.</p>}
        <Field label="Note" hint="optional; goes in the audit trail" className="mt-3" error={cancelError}><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="The move is postponed a week" /></Field>
      </Dialog>
    </>
  );
}
