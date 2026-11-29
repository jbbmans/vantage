import { useEffect, useId, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { History, Pencil } from 'lucide-react';
import { Button, Field, Input, Skeleton, Textarea } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { withSudo } from '@/components/SudoDialog';
import * as api from '@/lib/api';
import { formatStamp, timeAgo } from '@/lib/utils';
import { formatLimit, limitSpec } from '../../shared/limits';
import { PERIOD_OPTIONS } from '../../shared/metrics';
import type { SettingChange, SettingHistoryPage } from '../../shared/settings';

/**
 * Each setting's history (ADR-0053): what it held before and after every change, who made it, when, and who approved it
 * when a second person had to. One table for both consoles; each page passes how to read its own history.
 */

export const HISTORY_KEY = 'setting-history';
export const LATEST_KEY = 'setting-latest';

/** After a change: every history and "last changed" line on the page reads again. */
export function useHistoryRefresh() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: [HISTORY_KEY] }); void qc.invalidateQueries({ queryKey: [LATEST_KEY] }); };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const stamp = (iso: unknown) => (typeof iso === 'string' ? formatStamp(iso) : '');
const ACCESS: Record<string, string> = { approval: 'Ask a Lead Unit Manager first', notify: 'Look at once and tell the Lead Unit Managers' };
const PERIODS = new Map<string, string>(PERIOD_OPTIONS.map((p) => [p.value, p.label]));

interface MetricsShape { currency_label?: string; currency_symbol?: string; value_types?: Array<{ key?: string; label?: string }>; categories?: Array<{ name?: string; color?: string }>; unit_suggestions?: string[] }
const metricsOf = (v: unknown): MetricsShape | null => (isRecord(v) ? v as MetricsShape : null);

/** A value as a person reads it: "On", "10 MB", "“Drill weekend”, from 05 Dec 26 0800 until withdrawn". */
export function describeValue(setting: string, value: unknown): string {
  if (setting.startsWith('limits.')) {
    const spec = limitSpec(setting.slice('limits.'.length));
    return typeof value === 'number' && spec ? formatLimit(spec.unit, value) : 'The deployment’s value';
  }
  if (value === null || value === undefined) return setting === 'announcement' || setting === 'scheduledMaintenance' ? 'None' : 'Not set';
  if (setting === 'announcement' && isRecord(value)) {
    return `“${String(value.message ?? '')}”, from ${stamp(value.startsAt)} ${value.endsAt ? `to ${stamp(value.endsAt)}` : 'until withdrawn'}`;
  }
  if (setting === 'scheduledMaintenance' && isRecord(value)) {
    return `${stamp(value.startsAt)} to ${stamp(value.endsAt)}, telling everyone ${value.message ? `“${String(value.message)}”` : 'the standard notice'}`;
  }
  if (setting === 'metrics') {
    const m = metricsOf(value);
    if (m) return `${m.currency_label ?? ''} (${m.currency_symbol ?? ''}), ${m.value_types?.length ?? 0} value types, ${m.categories?.length ?? 0} categories`;
  }
  if (setting === 'vantageAccess' && typeof value === 'string') return ACCESS[value] ?? value;
  if (setting === 'claimExpiryHours' && typeof value === 'number') return `${value} hour${value === 1 ? '' : 's'}`;
  if (setting === 'reportPeriod' && typeof value === 'string') return PERIODS.get(value) ?? value;
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number') return value.toLocaleString('en-US');
  if (Array.isArray(value)) return value.length ? value.map(String).join(', ') : 'None';
  if (typeof value === 'string') return value.trim() ? value : 'Blank';
  return JSON.stringify(value);
}

const names = (list: Array<{ label?: string; name?: string }> | undefined, field: 'label' | 'name') => new Set((list ?? []).map((x) => String(x[field] ?? '')).filter(Boolean));
const added = (from: Set<string>, to: Set<string>) => [...to].filter((x) => !from.has(x));

/** What a metrics change touched, since the whole definition is too long to read twice. */
export function metricsChanges(before: unknown, after: unknown): string[] {
  const b = metricsOf(before); const a = metricsOf(after);
  if (!b || !a) return [];
  const out: string[] = [];
  if (b.currency_label !== a.currency_label || b.currency_symbol !== a.currency_symbol) out.push(`money ${b.currency_label ?? ''} (${b.currency_symbol ?? ''}) became ${a.currency_label ?? ''} (${a.currency_symbol ?? ''})`);
  const list = (what: string, from: Set<string>, to: Set<string>) => {
    const plus = added(from, to); const minus = added(to, from);
    if (plus.length) out.push(`${what} added: ${plus.join(', ')}`);
    if (minus.length) out.push(`${what} removed: ${minus.join(', ')}`);
  };
  list('value types', names(b.value_types, 'label'), names(a.value_types, 'label'));
  list('categories', names(b.categories, 'name'), names(a.categories, 'name'));
  list('unit suggestions', new Set(b.unit_suggestions ?? []), new Set(a.unit_suggestions ?? []));
  if (!out.length && JSON.stringify(b) !== JSON.stringify(a)) out.push('definitions, verbs or colors changed');
  return out;
}

const who = (c: SettingChange) => c.actor ?? 'Vantage';

/** The newest change of one setting, in a line. */
export function LastChanged({ change, className = 'text-xs text-ink-3' }: { change?: SettingChange | null; className?: string }) {
  if (!change) return <p className={className}>Not changed from the console.</p>;
  return <p className={className}>Last changed <time dateTime={change.at} title={formatStamp(change.at)}>{timeAgo(change.at)}</time> by {who(change)}{change.approvedBy ? `, approved by ${change.approvedBy}` : ''}.</p>;
}

export interface HistorySource {
  /** Tells this history apart from the others the page holds. */
  queryKey: readonly unknown[];
  /** One page, older than the change `before` when it is given. */
  load: (before: number | null) => Promise<SettingHistoryPage>;
}

/** Every change, newest first, a page at a time. */
export function HistoryTable({ label, queryKey, load, showSetting = true }: HistorySource & { label: string; showSetting?: boolean }) {
  const q = useInfiniteQuery({
    queryKey: [HISTORY_KEY, ...queryKey],
    queryFn: ({ pageParam }) => withSudo(() => load(pageParam)),
    initialPageParam: null as number | null,
    getNextPageParam: (last: SettingHistoryPage) => last.next,
    retry: false,
  });
  if (q.isPending) return <Skeleton className="h-20" />;
  if (q.error) return <p className="text-sm text-bad">{api.errorText(q.error)} <Button size="xs" onClick={() => q.refetch()}>Retry</Button></p>;
  const changes = q.data.pages.flatMap((p) => p.changes);
  if (!changes.length) return <p className="text-sm text-ink-3">No changes recorded yet.</p>;
  return (
    <>
      <Table label={label} minWidth={showSetting ? 720 : 600} head={<><th className="w-32">When</th><th className="w-40">Who</th>{showSetting && <th className="w-40">Setting</th>}<th>Before</th><th>After</th></>}>
        {changes.map((c) => {
          const detail = c.setting === 'metrics' ? metricsChanges(c.before, c.after) : [];
          return (
            <tr key={c.id}>
              <td className="fig text-xs text-ink-3"><time dateTime={c.at}>{formatStamp(c.at)}</time></td>
              <td className="text-xs text-ink">{who(c)}{c.approvedBy && <span className="block text-2xs text-ink-3">approved by {c.approvedBy}</span>}</td>
              {showSetting && <td className="text-xs text-ink">{c.label}</td>}
              <td className="break-words text-xs text-ink-2">{describeValue(c.setting, c.before)}</td>
              <td className="break-words text-xs text-ink">{describeValue(c.setting, c.after)}{detail.length > 0 && <span className="mt-0.5 block text-2xs text-ink-3">Changed: {detail.join('; ')}.</span>}</td>
            </tr>
          );
        })}
      </Table>
      {q.hasNextPage && <Button size="sm" className="mt-2" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Show older changes</Button>}
    </>
  );
}

/** A "History" control that opens one setting's table below it. */
export function HistoryDisclosure({ subject, showSetting = false, ...source }: HistorySource & { subject: string; showSetting?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-1">
      <button type="button" className="inline-flex items-center gap-1 rounded-sm text-xs font-medium text-accent hover:underline" aria-expanded={open} aria-controls={id}
        aria-label={`${open ? 'Hide history' : 'History'} of ${subject.toLowerCase()}`} onClick={() => setOpen(!open)}>
        <History className="h-3.5 w-3.5" aria-hidden />{open ? 'Hide history' : 'History'}
      </button>
      {open && <div id={id} className="mt-2"><HistoryTable label={`History of ${subject.toLowerCase()}`} showSetting={showSetting} {...source} /></div>}
    </div>
  );
}

/**
 * One setting read in place and changed in place: its value, Edit, then Save or Cancel, with its last change and history
 * beneath. A refusal from the server stays beside the field.
 */
export function InlineSetting({ label, hint, value, editable, onSave, multiline = false, maxLength, placeholder, lastChange, history, emptyLabel = 'Blank' }: {
  label: string; hint?: string; value: string; editable: boolean; onSave: (value: string) => Promise<unknown>;
  multiline?: boolean; maxLength?: number; placeholder?: string; lastChange?: SettingChange | null; history: HistorySource; emptyLabel?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const editing = draft !== null;
  // Back to the Edit button once the field closes, so the keyboard does not land at the top of the page.
  useEffect(() => { if (wasEditing.current && !editing) editButton.current?.focus(); wasEditing.current = editing; }, [editing]);
  const cancel = () => { setDraft(null); setError(null); };
  const save = async () => {
    if (draft === null) return;
    setBusy(true); setError(null);
    try { await onSave(draft.trim()); setDraft(null); }
    catch (e) { setError(api.errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <div className="py-3 first:pt-0 last:pb-0" data-setting={label}>
      {editing ? (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}>
          <Field label={label} hint={hint} error={error}>
            {multiline
              ? <Textarea autoFocus rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={maxLength} placeholder={placeholder} />
              : <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={maxLength} placeholder={placeholder} />}
          </Field>
          <div className="mt-2 flex gap-2">
            <Button type="submit" size="sm" variant="primary" loading={busy} disabled={draft.trim() === value}>Save</Button>
            <Button type="button" size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{label}</p>
            <p className="break-words text-sm text-ink-2">{value || <span className="text-ink-3">{emptyLabel}</span>}</p>
            {hint && <p className="text-xs text-ink-3">{hint}</p>}
          </div>
          {editable && <Button ref={editButton} size="sm" variant="ghost" onClick={() => setDraft(value)} aria-label={`Edit ${label.toLowerCase()}`}><Pencil className="h-3.5 w-3.5" aria-hidden />Edit</Button>}
        </div>
      )}
      <LastChanged change={lastChange} className="mt-1 text-xs text-ink-3" />
      <HistoryDisclosure subject={label} {...history} />
    </div>
  );
}
