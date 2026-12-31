import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Gauge, X } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Panel, Skeleton, Textarea } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { emptied, usePending } from '@/lib/useAct';
import { Table } from '@/components/common';
import { HistoryDisclosure, HistoryTable, LastChanged, useHistoryRefresh } from '@/components/SettingHistory';
import { useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatStamp, timeAgo } from '@/lib/utils';
import { LIMIT_GROUPS, formatLimit, limitSetting, limitSpec, type LimitUnit } from '../../shared/limits';
import { platformHistory } from './sections';
import { useAdmin } from './useAdmin';
import { usePlatformCan } from './people';

/**
 * Operational limits (ADR-0053): each set when the service is deployed, whose value is its ceiling. A Vantage
 * Administrator may lower one here, never raise it past the deployment's value; the security-relevant ones change only
 * once a second Vantage Administrator approves the exact value, and the one who asked carries it out.
 */

const MIB = 1024 * 1024;
const UNIT_WORD: Record<LimitUnit, string> = { bytes: 'MB', count: '', tokens: 'tokens', requests: 'requests', minutes: 'minutes', hours: 'hours' };
/** Sizes are typed in MB; everything else as the whole number it is. */
const toInput = (unit: LimitUnit, value: number) => String(unit === 'bytes' ? Number((value / MIB).toFixed(3)) : value);
function fromInput(unit: LimitUnit, text: string): number | null {
  const n = Number(text.trim());
  if (!text.trim() || !Number.isFinite(n) || n < 0) return null;
  return unit === 'bytes' ? Math.round(n * MIB) : n;
}
const shown = (key: string, value: number | null) => {
  const spec = limitSpec(key);
  return value === null ? 'the deployment’s value' : spec ? formatLimit(spec.unit, value) : String(value);
};

type Approval = api.LimitApprovalRow;

function LimitItem({ row, approvals, editable, me, approvers, approvalHours, changed }: {
  row: api.LimitRow; approvals: Approval[]; editable: boolean; me: string | undefined; approvers: number; approvalHours: number; changed: () => Promise<unknown>;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<Approval | null>(null);
  const [denying, setDenying] = useState<Approval | null>(null);
  const [note, setNote] = useState('');
  const [denyError, setDenyError] = useState<string | null>(null);
  const [during, refusing] = usePending(Boolean(denying));
  const [duringMine, busy] = usePending();
  const item = useRef<HTMLLIElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const open = approvals.filter((a) => a.status === 'pending' || a.status === 'approved');
  const mineOpen = open.some((a) => a.requested_by === me);
  const unit = UNIT_WORD[row.unit];
  // With nobody else to approve it, a security control cannot be changed here, so it is not offered.
  const changeable = editable && !(row.security && (mineOpen || approvers === 0));
  // What is set here, or what is in force when it follows the deployment; typed unchanged, the exact value is kept.
  const current = row.set ?? row.value;
  const prefill = toInput(row.unit, current);
  const next = draft === null ? null : draft.trim() === prefill ? current : fromInput(row.unit, draft);
  const unchanged = next === current;
  const editing = draft !== null;
  const [duringSave, saving] = usePending(editing);
  // Back to Change once the form closes, or to the limit itself where Change is no longer offered.
  useEffect(() => {
    if (wasEditing.current && !editing) (changeButton.current ?? item.current)?.focus();
    wasEditing.current = editing;
  }, [editing]);
  /** Once the page has read the limit again: focus that went with the button pressed goes where it can stay. */
  const refocus = () => { if (!document.activeElement || document.activeElement === document.body) (changeButton.current ?? item.current)?.focus(); };
  /** Answers, applies or withdraws a request, and reads the limit again. A change being typed on the same limit is left alone. */
  const answer = async (fn: () => Promise<unknown>, done: string) => {
    try { await withSudo(fn); toast.success(done); await changed(); requestAnimationFrame(refocus); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  /**
   * Sends the change typed here. Its answer closes the form it was sent from, unless another value has been typed since; a
   * security control waits on its approval, so there is no next one to keep.
   */
  const run = (fn: () => Promise<unknown>, done: string) => duringSave(async (here) => {
    setError(null);
    try {
      await withSudo(fn); toast.success(done); setReason(emptied(reason));
      if (here()) setDraft((now) => (row.security || now === draft ? null : now));
      await changed();
      requestAnimationFrame(refocus);
    } catch (e) { if (here()) setError(api.fieldText(e, 'value')); else toast.error(api.errorText(e)); }
  });
  const submit = async (follow: boolean) => {
    const value = follow ? null : next;
    if (!follow && value === null) { setError(row.unit === 'bytes' ? 'A size in MB.' : 'A whole number.'); return; }
    if (row.security) {
      await run(() => api.platformAskLimit(row.key, value, reason.trim()), `Asked. Another Vantage Administrator answers within ${approvalHours} hours.`);
      return;
    }
    await run(() => api.platformSetLimit(row.key, value), follow ? `${row.label} follows the deployment again.` : `${row.label} set to ${shown(row.key, value)}.`);
  };
  const deny = async () => {
    if (!denying) return;
    setDenyError(null);
    await during(async (here) => {
      try { await withSudo(() => api.platformAnswerLimit(denying.id, false, note.trim())); toast.success('Denied.'); if (here()) setDenying(null); await changed(); requestAnimationFrame(refocus); }
      catch (e) { if (here()) setDenyError(api.fieldText(e, 'note')); else toast.error(api.errorText(e)); }
    });
  };
  const apply = (a: Approval) => duringMine(() => answer(async () => {
    const r = await api.platformSetLimit(row.key, a.value, a.id);
    if (r.sessions) toast.success(`${r.sessions} open session${r.sessions === 1 ? '' : 's'} shortened to match.`);
    return r;
  }, `${row.label} set to ${shown(row.key, a.value)}.`));
  return (
    <li ref={item} tabIndex={-1} className="py-4 outline-none first:pt-0 last:pb-0" data-limit={row.key}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">{row.label}{row.security && <Badge tone="warn" className="ml-2">Two people</Badge>}</p>
          <p className="text-xs text-ink-3">{row.hint}</p>
        </div>
        <div className="text-right">
          <p className="fig text-base font-semibold text-ink" data-limit-value>{formatLimit(row.unit, row.value)}</p>
          <p className="text-2xs text-ink-3">{row.set === null ? 'Follows the deployment' : row.held ? 'Held at the deployment’s value' : 'Set here'}</p>
        </div>
      </div>
      <p className="mt-1 text-xs text-ink-3">The deployment allows up to {formatLimit(row.unit, row.ceiling)} (<span className="mono">{row.env}</span>); the console goes no lower than {formatLimit(row.unit, row.floor)}.</p>
      {row.held && row.set !== null && <p className="mt-1 text-xs text-warn">{formatLimit(row.unit, row.set)} was set here, but the deployment now allows less, so its value is in force.</p>}
      <LastChanged change={row.lastChange} className="mt-1 text-xs text-ink-3" />

      {open.map((a) => {
        const mine = a.requested_by === me;
        return (
          <div key={a.id} className="mt-2 rounded-md border border-warn/40 bg-warn/5 px-3 py-2 text-sm text-ink" data-approval={a.status}>
            {a.status === 'pending' ? (
              <p>{mine ? 'You asked' : `${a.requested_by_name} asked`} {timeAgo(a.requested_at)} to set it to <strong>{shown(row.key, a.value)}</strong>: {a.reason}. {mine ? 'Waiting for another Vantage Administrator.' : ''} Lapses {formatStamp(a.expires_at)}.</p>
            ) : (
              <p>{a.decided_by_name ?? 'Another Vantage Administrator'} approved {mine ? 'your request' : `${a.requested_by_name}’s request`} to set it to <strong>{shown(row.key, a.value)}</strong>{a.decision_note ? `: ${a.decision_note}` : ''}. {mine ? `Apply it before ${formatStamp(a.expires_at)}.` : `${a.requested_by_name} applies it.`}</p>
            )}
            {editable && (
              <div className="mt-2 flex flex-wrap gap-2">
                {mine && a.status === 'approved' && <Button size="sm" variant="primary" loading={busy} onClick={() => void apply(a)}>Apply {shown(row.key, a.value)}</Button>}
                {mine && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void duringMine(() => answer(() => api.platformCancelLimit(a.id), 'Request withdrawn.'))}>Withdraw the request</Button>}
                {!mine && a.status === 'pending' && <>
                  <Button size="sm" variant="primary" onClick={() => setApproving(a)}><Check className="h-3.5 w-3.5" aria-hidden />Approve</Button>
                  <Button size="sm" variant="ghost" onClick={() => { setNote(''); setDenyError(null); setDenying(a); }}><X className="h-3.5 w-3.5" aria-hidden />Deny</Button>
                </>}
              </div>
            )}
          </div>
        );
      })}

      {editable && row.security && approvers === 0 && <p className="mt-2 text-xs text-ink-3">No other Vantage Administrator holds Platform settings, so nobody can approve a change to it.</p>}
      {changeable && (draft === null ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button ref={changeButton} size="sm" variant="ghost" onClick={() => { setDraft(prefill); setError(null); }} aria-label={`Change ${row.label.toLowerCase()}`}>Change</Button>
        </div>
      ) : (
        <form className="mt-2 space-y-2 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); void submit(false); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); } }}>
          <Field label={`New value${unit ? `, in ${unit}` : ''}`} hint={`at most ${formatLimit(row.unit, row.ceiling)}, at least ${formatLimit(row.unit, row.floor)}`} error={error}>
            <Input autoFocus inputMode={row.unit === 'bytes' ? 'decimal' : 'numeric'} className="w-40" value={draft} onChange={(e) => setDraft(e.target.value)} />
          </Field>
          {row.lowering && <p className="text-xs text-ink-3">Lower: {row.lowering}</p>}
          {row.security && (
            <Field label="Why" required hint="the approver reads this; at least ten characters">
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Matching the command’s new session policy" />
            </Field>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="primary" loading={saving} disabled={unchanged || (row.security && reason.trim().length < 10)}>{row.security ? 'Ask for approval' : 'Save'}</Button>
            {row.set !== null && <Button type="button" size="sm" variant="ghost" disabled={saving || (row.security && reason.trim().length < 10)} onClick={() => void submit(true)}>{row.security ? 'Ask to follow the deployment' : 'Follow the deployment'}</Button>}
            <Button type="button" size="sm" variant="ghost" onClick={() => { setDraft(null); setError(null); }}>Cancel</Button>
          </div>
        </form>
      ))}
      <HistoryDisclosure subject={row.label} {...platformHistory({ setting: limitSetting(row.key) })} />

      <ConfirmDialog open={Boolean(approving)} onOpenChange={(o) => { if (!o) setApproving(null); }} danger={false} confirmLabel="Approve"
        title={`Approve ${row.label.toLowerCase()} at ${approving ? shown(row.key, approving.value) : ''}?`}
        body={approving ? <><p>{approving.requested_by_name} asked: {approving.reason}</p><p className="mt-2 text-ink-3">They apply it themselves, once, for exactly this value, within {approvalHours} hours of asking. {row.lowering ?? ''}</p></> : null}
        onConfirm={async () => { if (approving) await answer(() => api.platformAnswerLimit(approving.id, true), 'Approved. They can apply it now.'); }} />
      <Dialog open={Boolean(denying)} onOpenChange={(o) => { if (!o) setDenying(null); }} title="Deny this request?" size="sm"
        footer={<><Button variant="ghost" onClick={() => setDenying(null)}>Cancel</Button><Button variant="danger" loading={refusing} disabled={!note.trim()} onClick={() => void deny()}>Deny</Button></>}>
        <Field label="Why" required hint="the one who asked reads this" error={denyError}><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Keep it at the command’s policy" /></Field>
      </Dialog>
    </li>
  );
}

const STATUS_LABEL: Record<Approval['status'], string> = { pending: 'Waiting', approved: 'Approved', denied: 'Denied', used: 'Applied', expired: 'Lapsed', cancelled: 'Withdrawn' };

export function Limits() {
  const { data, isPending, error, refetch } = useAdmin('limits', api.platformLimits);
  const can = usePlatformCan();
  const { data: identity } = useIdentity();
  const qc = useQueryClient();
  const refreshHistory = useHistoryRefresh();
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <div className="card"><EmptyState icon={Gauge} title="Could not load" description={api.errorText(error)} action={<Button onClick={() => refetch()}>Retry</Button>} /></div>;
  const editable = can('platform.settings');
  // The Overview's Waiting on you counts requests to answer.
  const changed = async () => { refreshHistory(); void qc.invalidateQueries({ queryKey: ['admin'], refetchType: 'none' }); await refetch(); };
  const closed = data.approvals.filter((a) => a.status !== 'pending' && a.status !== 'approved');
  return (
    <div className="space-y-4">
      {!editable && <p className="text-sm text-ink-2">Changing a limit takes Platform settings.</p>}
      {LIMIT_GROUPS.map((group) => (
        <Panel key={group.id} title={group.label} subtitle={group.hint}>
          <ul className="divide-y divide-line">
            {data.limits.filter((row) => row.group === group.id).map((row) => (
              <LimitItem key={row.key} row={row} approvals={data.approvals.filter((a) => a.setting === row.key)} editable={editable} me={identity?.user.id}
                approvers={data.approvers} approvalHours={data.approvalHours} changed={changed} />
            ))}
          </ul>
        </Panel>
      ))}
      {editable && closed.length > 0 && (
        <Panel title="Requests answered or closed" subtitle="The last 30 days">
          <Table label="Requests answered or closed" minWidth={640} head={<><th className="w-32">Asked</th><th>Limit</th><th>Value</th><th>Asked by</th><th>Answer</th></>}>
            {closed.map((a) => (
              <tr key={a.id}>
                <td className="fig text-xs text-ink-3">{formatStamp(a.requested_at)}</td>
                <td className="text-xs">{limitSpec(a.setting)?.label ?? a.setting}</td>
                <td className="text-xs">{shown(a.setting, a.value)}</td>
                <td className="text-xs">{a.requested_by_name}<span className="block text-2xs text-ink-3">{a.reason}</span></td>
                <td className="text-xs">{STATUS_LABEL[a.status]}{a.decided_by_name ? ` by ${a.decided_by_name}` : ''}{a.decision_note ? <span className="block text-2xs text-ink-3">{a.decision_note}</span> : null}</td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
      <Panel title="History" subtitle="Every limit changed here, with the value before and after, and who approved it">
        <HistoryTable label="Limits history" {...platformHistory({ prefix: 'limits.' }, can)} />
      </Panel>
    </div>
  );
}
