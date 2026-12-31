import { useEffect, useId, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { History, Pencil, RotateCcw } from 'lucide-react';
import { Button, Field, Input, Skeleton, Textarea } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { Table } from '@/components/common';
import { RefreshFailed } from '@/components/PagedList';
import { withSudo } from '@/components/SudoDialog';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { useNextPage } from '@/lib/nextPage';
import { usePending } from '@/lib/useAct';
import { formatStamp, timeAgo } from '@/lib/utils';
import { formatLimit, limitSpec } from '../../shared/limits';
import { PERIOD_OPTIONS } from '../../shared/metrics';
import { MENU_GROUPS, MODULE_IDS, moduleLabel, readMenuOrder, readModuleChoices, readModulesOff } from '../../shared/modules';
import { mayRestore } from '../../shared/settingsRegistry';
import { DEFAULT_TODAY_LAYOUT, TODAY_PANELS, readTodayLayout, sameLayout } from '../../shared/todayLayout';
import type { SettingChange, SettingHistoryPage, SettingScope } from '../../shared/settings';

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

/**
 * The modules, the menu's order, Today's layout and a mark in the words of their own pages. Each is kept as ids, or as
 * nothing at all where what is above it applies, and both are said. Undefined for any other setting.
 */
function describeArrangement(setting: string, value: unknown): string | undefined {
  if (setting === 'modules') {
    const choices = readModuleChoices(value);
    return MODULE_IDS.filter((id) => choices[id] !== undefined).map((id) => `${moduleLabel(id)}: ${choices[id] ? 'On' : 'Off'}`).join('; ') || 'Every module follows the service';
  }
  if (setting === 'modulesOff') {
    const off = readModulesOff(value);
    return off.length ? `Off: ${off.map(moduleLabel).join(', ')}` : 'Every module on';
  }
  if (setting === 'menuOrder') return readMenuOrder(value)?.map((id) => MENU_GROUPS.find((g) => g.id === id)?.label ?? id).join(', ') ?? 'Vantage’s order';
  if (setting === 'todayLayout') {
    const layout = readTodayLayout(value);
    if (!layout) return 'No layout chosen here';
    const shown = layout.hidden.length ? `Hidden: ${TODAY_PANELS.filter((p) => layout.hidden.includes(p.id)).map((p) => p.label).join(', ')}` : 'Every panel shown';
    return sameLayout({ hidden: [], order: layout.order }, DEFAULT_TODAY_LAYOUT) ? shown : `${shown}; in its own order`;
  }
  if (setting === 'mark') return value ? 'A mark' : 'No mark';
  return undefined;
}

/** A value as a person reads it: "On", "10 MB", "“Drill weekend”, from 05 Dec 26 0800 until withdrawn". */
export function describeValue(setting: string, value: unknown): string {
  if (setting.startsWith('limits.')) {
    const spec = limitSpec(setting.slice('limits.'.length));
    return typeof value === 'number' && spec ? formatLimit(spec.unit, value) : 'The deployment’s value';
  }
  const arranged = describeArrangement(setting, value);
  if (arranged !== undefined) return arranged;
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
  if (setting === 'resolveBySecondPerson' && typeof value === 'boolean') return value ? 'A second person resolves it' : 'The person who verified it may resolve it';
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

export function LastChanged({ change, className = 'text-xs text-ink-3' }: { change?: SettingChange | null; className?: string }) {
  if (!change) return <p className={className}>Not changed from the console.</p>;
  return <p className={className}>Last changed <time dateTime={change.at} title={formatStamp(change.at)}>{timeAgo(change.at)}</time> by {who(change)}{change.approvedBy ? `, approved by ${change.approvedBy}` : ''}.</p>;
}

/**
 * Putting a setting back to what it held before one change (ADR-0074): offered on a row only where the registry lets this
 * setting come back and the reader holds the permission that changes it. The server checks both again.
 */
export interface HistoryRestore {
  scope: SettingScope;
  /** Whether the reader holds this permission where the history is kept. */
  holds: (permission: string) => boolean;
  put: (changeId: number) => Promise<unknown>;
  /** A page that keeps its own copy of the value being edited takes it again from what is saved now. */
  onRestored?: () => void;
}

export interface HistorySource {
  /** Tells this history apart from the others the page holds. */
  queryKey: readonly unknown[];
  /** One page, older than the change `before` when it is given. */
  load: (before: number | null) => Promise<SettingHistoryPage>;
  restore?: HistoryRestore;
}

export function HistoryTable({ label, queryKey, load, restore, showSetting = true }: HistorySource & { label: string; showSetting?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState<SettingChange | null>(null);
  const q = useInfiniteQuery({
    queryKey: [HISTORY_KEY, ...queryKey],
    queryFn: ({ pageParam }) => withSudo(() => load(pageParam)),
    initialPageParam: null as number | null,
    getNextPageParam: (last: SettingHistoryPage) => last.next,
    retry: false,
  });
  // Two histories on one page can hold the same change, so each names its rows by itself.
  const own = useId();
  const changeRow = (id: number) => `${own}change-${id}`;
  const showOlder = useNextPage(q, (p) => p.changes, changeRow);
  if (q.isPending) return <Skeleton className="h-20" />;
  // What was read stays when a later page, or a read of it all again, cannot be had.
  if (readFailed(q) || !q.data) return <p className="text-sm text-bad">{api.errorText(q.error)} <Button size="xs" onClick={() => q.refetch()}>Retry</Button></p>;
  const changes = q.data.pages.flatMap((p) => p.changes);
  if (!changes.length) return <><RefreshFailed list={q} /><p className="text-sm text-ink-3">No changes recorded yet.</p></>;
  const restorable = (c: SettingChange) => Boolean(restore && !c.itemId && mayRestore(restore.scope, c.setting, restore.holds));
  const offers = changes.some(restorable);
  const putBack = async () => {
    if (!asking || !restore) return;
    try {
      await withSudo(() => restore.put(asking.id));
      toast.success(`${asking.label} put back. The history keeps the change.`);
      // The value it holds now may show anywhere on the page: every reading of it is read again.
      await qc.invalidateQueries();
      restore.onRestored?.();
    } catch (e) {
      toast.error(api.errorText(e));
    }
  };
  return (
    <>
      <RefreshFailed list={q} />
      <Table label={label} minWidth={showSetting ? 720 : 600} head={<><th className="w-32">When</th><th className="w-40">Who</th>{showSetting && <th className="w-40">Setting</th>}<th>Before</th><th>After</th>{offers && <th className="relative w-28"><span className="sr-only">Put back</span></th>}</>}>
        {changes.map((c) => {
          const detail = c.setting === 'metrics' ? metricsChanges(c.before, c.after) : [];
          return (
            <tr key={c.id} id={changeRow(c.id)} tabIndex={-1}>
              <td className="fig text-xs text-ink-3"><time dateTime={c.at}>{formatStamp(c.at)}</time></td>
              <td className="text-xs text-ink">{who(c)}{c.approvedBy && <span className="block text-2xs text-ink-3">approved by {c.approvedBy}</span>}</td>
              {showSetting && <td className="text-xs text-ink">{c.label}</td>}
              <td className="break-words text-xs text-ink-2">{describeValue(c.setting, c.before)}</td>
              <td className="break-words text-xs text-ink">{describeValue(c.setting, c.after)}{detail.length > 0 && <span className="mt-0.5 block text-2xs text-ink-3">Changed: {detail.join('; ')}.</span>}</td>
              {offers && (
                // Relative, so the button's screen-reader words stay inside the table's scroller on a phone.
                <td className="relative text-right">
                  {restorable(c) && (
                    // Named by its own words (WCAG 2.5.3), with what it puts back for a screen reader.
                    <Button size="xs" variant="ghost" onClick={() => setAsking(c)}>
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />Put back<span className="sr-only"> {c.label.toLowerCase()} to {describeValue(c.setting, c.before)}</span>
                    </Button>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </Table>
      {q.isFetchNextPageError && <p className="mt-2 text-sm text-bad" role="alert">Older changes could not load. {api.errorText(q.error)}</p>}
      {q.hasNextPage && <Button size="sm" className="mt-2" loading={q.isFetchingNextPage} onClick={showOlder}>{q.isFetchNextPageError ? 'Try again' : 'Show older changes'}</Button>}
      <ConfirmDialog open={Boolean(asking)} onOpenChange={(o) => { if (!o) setAsking(null); }} title="Put back an earlier value" confirmLabel="Put back" danger={false}
        onConfirm={putBack}
        body={asking && (
          <>
            <p><strong className="font-medium text-ink">{asking.label}</strong> goes back to {describeValue(asking.setting, asking.before)}, what it held before the change of {formatStamp(asking.at)}.</p>
            <p className="mt-2">It is a new change, made by you: the history keeps it beside the value it replaces, and it is checked as if you had typed it.</p>
          </>
        )} />
    </>
  );
}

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
 * One setting read and changed in place. A refusal from the server stays beside the field. With `onDraft`, the value may
 * also be held as a draft until the drafts are published (ADR-0075); `note` sits under the value, a draft waiting for it.
 */
export function InlineSetting({ label, hint, value, editable, onSave, onDraft, note, multiline = false, rows = 2, maxLength, placeholder, lastChange, history, emptyLabel = 'Blank' }: {
  label: string; hint?: string; value: string; editable: boolean; onSave: (value: string) => Promise<unknown>; onDraft?: (value: string) => Promise<unknown>; note?: React.ReactNode;
  multiline?: boolean; rows?: number; maxLength?: number; placeholder?: string; lastChange?: SettingChange | null; history: HistorySource; emptyLabel?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const editing = draft !== null;
  const [during, sending] = usePending(editing);
  const [how, setHow] = useState<'save' | 'draft'>('save');
  const busy = sending ? how : null;
  const toast = useToast();
  // Back to the Edit button once the field closes, so the keyboard does not land at the top of the page.
  useEffect(() => { if (wasEditing.current && !editing) editButton.current?.focus(); wasEditing.current = editing; }, [editing]);
  const cancel = () => { setDraft(null); setError(null); };
  const save = (as: 'save' | 'draft' = 'save') => during(async (here) => {
    if (draft === null) return;
    setHow(as); setError(null);
    // Typed in since, or cancelled and opened again, the field holds other words: they stay, and once it has been left a
    // refusal is said in a message.
    try { await (as === 'draft' && onDraft ? onDraft : onSave)(draft.trim()); if (here()) setDraft((now) => (now === draft ? null : now)); }
    catch (e) { if (here()) setError(api.fieldText(e)); else toast.error(api.errorText(e)); }
  });
  return (
    <div className="py-3 first:pt-0 last:pb-0" data-setting={label}>
      {editing ? (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}>
          <Field label={label} hint={hint} error={error}>
            {multiline
              ? <Textarea autoFocus rows={rows} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={maxLength} placeholder={placeholder} />
              : <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={maxLength} placeholder={placeholder} />}
          </Field>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="primary" loading={busy === 'save'} disabled={draft.trim() === value || busy !== null}>Save</Button>
            {onDraft && <Button type="button" size="sm" variant="default" loading={busy === 'draft'} disabled={draft.trim() === value || busy !== null} onClick={() => void save('draft')}>Save as draft</Button>}
            <Button type="button" size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{label}</p>
            <p className={`break-words text-sm text-ink-2${multiline ? ' whitespace-pre-line' : ''}`}>{value || <span className="text-ink-3">{emptyLabel}</span>}</p>
            {hint && <p className="text-xs text-ink-3">{hint}</p>}
            {note}
          </div>
          {editable && <Button ref={editButton} size="sm" variant="ghost" onClick={() => setDraft(value)} aria-label={`Edit ${label.toLowerCase()}`}><Pencil className="h-3.5 w-3.5" aria-hidden />Edit</Button>}
        </div>
      )}
      <LastChanged change={lastChange} className="mt-1 text-xs text-ink-3" />
      <HistoryDisclosure subject={label} {...history} />
    </div>
  );
}
