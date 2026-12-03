import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Download, Upload, Search, LayoutList, LayoutGrid, Lock, Users, AlertTriangle, RotateCcw, SlidersHorizontal, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import { Panel, Button, Input, Select, Segmented, EmptyState, Badge, Skeleton, Tooltip } from '@/components/ui/primitives';
import { AiAction, AiResult } from '@/components/AiPanel';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import RecordDialog, { missing } from '@/components/RecordDialog';
import CsvImportDialog from '@/components/CsvImportDialog';
import MoveRecordDialog from '@/components/MoveRecordDialog';
import { QueryFailure } from '@/components/QueryFailure';
import { ActivityFields, emptyActivity, toActivityDraft, type ActivityDraft } from '@/components/ActivityForm';
import { DateText, CategoryDot, useParam, Table, PageShell } from '@/components/common';
import DateRangePicker from '@/components/DateRangePicker';
import { usePeriodParam } from '@/lib/usePeriodParam';
import { periodDays, periodQuery } from '@/lib/periodParams';
import { CUSTOM_PERIOD } from '../../shared/dateRange';
import { TimeframeText, timeframeCheck } from '@/components/Timeframe';
import { can, useRecordPages, useDeleteRecord, useIdentity, usePrefs, useRestoreRecord, useSavePrefs, useTrack, unitName, useOrg, useMetrics, useMoveCandidates, useKeepAsActivity } from '@/lib/queries';
import { PERMISSIONS } from '../../shared/permissions';
import * as api from '@/lib/api';
import { categoryNames } from '../../shared/constants';
import { areaOptions, mapAreaToTrack, trackMeta } from '../../shared/evaluationTracks';
import { DEFAULT_PERIOD, formatDollars, formatNumber } from '../../shared/metrics';
import { strength, STRENGTH_MAX, STRENGTH_TOOLTIP } from '../../shared/bullets';
import { MOVABLE_LABELS, type MovableTable, type MoveCandidate } from '../../shared/recordKinds';
import { ACTIVITY_QUALITIES, RECORD_COUNTED, type ActivityListFilters, type ActivityQuality, type ActivitySort, type ListedActivity } from '../../shared/recordLists';
import type { Activity } from '../../shared/types';
import { cn } from '@/lib/utils';
import { usePlace } from '@/lib/place';

/** Each sort as the Sort choice names it, and as the line under the list says the order it is in. */
const SORTS: Record<ActivitySort, { label: string; order: string }> = {
  date: { label: 'Newest first', order: 'newest first' },
  value: { label: 'Highest value', order: 'highest value first' },
  strength: { label: 'Strongest', order: 'strongest first' },
  updated: { label: 'Recently edited', order: 'most recently edited first' },
};
const isQuality = (v: string): v is ActivityQuality => (ACTIVITY_QUALITIES as readonly string[]).includes(v);
/** The longest search the server takes. */
const SEARCH_MAX = 200;
const rowTitleId = (id: string) => `activity-row-${id}`;
const pendingValue = <><span aria-hidden>–</span><span className="sr-only">Loading</span></>;

export default function Records({ embedded }: { embedded?: boolean } = {}) {
  const place = usePlace();
  const cfg = useMetrics();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const { data: org } = useOrg();
  const prefs = usePrefs();
  const savePrefs = useSavePrefs();
  const track = useTrack();
  const remove = useDeleteRecord('activities');
  const restore = useRestoreRecord('activities');
  const [q, setQ] = useState('');
  // The search is the server's, asked once typing pauses; the list shown stays until the new one is in.
  const [searched, setSearched] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearched(q.trim().slice(0, SEARCH_MAX)), 250); return () => clearTimeout(t); }, [q]);
  // The period and its days in the address, written as one (ADR-0038); a preset is also kept as the saved choice.
  const range = usePeriodParam(prefs.reportPeriod || identity?.unitDefaults?.reportPeriod || DEFAULT_PERIOD);
  const days = useMemo(() => periodDays({ period: range.period, from: range.from, to: range.to, custom: range.custom }), [range.period, range.from, range.to, range.custom]);
  const [category, setCategory] = useParam('category', 'all');
  const [area, setArea] = useParam('area', 'all');
  const [quality, setQuality] = useParam('quality', 'all');
  const bin = quality === 'deleted';
  const [owner, setOwner] = useParam('owner', 'all');
  const [sort, setSort] = useState<ActivitySort>('date');
  const activeFilters = [category, area, quality, owner].filter((v) => v !== 'all').length;
  // In one update: each useParam setter starts from this render's query, so four in a row would keep only the last.
  const [, setSearchParams] = useSearchParams();
  const clearFilters = (widenPeriod = false) => setSearchParams((p) => {
    const n = new URLSearchParams(p);
    for (const k of ['category', 'area', 'quality', 'owner']) n.delete(k);
    if (widenPeriod) { n.set('period', 'all'); n.delete('from'); n.delete('to'); }
    return n;
  }, { replace: true });
  // The filters past search and period fold behind one button, on a desk as on a phone; a link that sets one opens them.
  const [showFilters, setShowFilters] = useState(activeFilters > 0);
  useEffect(() => { if (activeFilters) setShowFilters(true); }, [activeFilters]);
  const [view, setView] = useState<'list' | 'cards'>(() => (window.innerWidth < 640 ? 'cards' : 'list'));
  const [editing, setEditing] = useState<ActivityDraft | null>(null);
  const [coaching, setCoaching] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  const [confirm, setConfirm] = useState<ListedActivity | null>(null);
  const [importOpen, setImportOpen] = useParam('import');
  const [moving, setMoving] = useState<{ row: Activity; to: MovableTable } | null>(null);

  // Every filter, the search, the sort and the recycle bin are the server's (ADR-0032 §1): it reads only what the reader
  // may read, a page at a time, and adds up the whole filtered list, so nothing here is counted from the rows loaded.
  const filters = useMemo<ActivityListFilters>(() => ({
    ...(days ?? {}),
    ...(bin ? { deleted: true } : isQuality(quality) ? { quality } : {}),
    ...(owner === 'mine' ? { owner: 'mine' as const } : owner === 'unit' ? { owner: 'others' as const } : {}),
    ...(category && category !== 'all' ? { category } : {}),
    ...(area && area !== 'all' ? { area } : {}),
    ...(searched ? { q: searched } : {}),
    ...(sort !== 'date' ? { sort } : {}),
  }), [days, bin, quality, owner, category, area, searched, sort]);
  const list = useRecordPages('activities', filters, true, true);
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (list.data?.pages ?? []).flatMap((p) => p.rows).filter((r) => !seen.has(r.id) && (seen.add(r.id), true));
  }, [list.data]);
  const first = list.data?.pages[0];
  const summary = first?.summary;
  // While other filters are read, the last list and its figures stay on screen, dimmed and marked as being read again.
  const busy = list.isPlaceholderData;
  const failed = list.isError && !list.data;
  // A list the server will not read as asked (a strength sort past the per-person limit) is not a fault to try again:
  // its reason is said as the server gives it, with the way back.
  const refusal = failed && list.error instanceof api.ApiError && list.error.status === 400 ? list.error.message : null;

  // The dialog shows what the entry becomes and checks it has not changed since, so it needs the whole entry, not the
  // suggestion's summary of it: one not on the pages loaded is fetched.
  const openMove = async (c: MoveCandidate) => {
    const loaded = rows.find((a) => a.id === c.id && !a.deleted_at);
    if (loaded) { setMoving({ row: loaded, to: c.to }); return; }
    try { setMoving({ row: await api.getRecord('activities', c.id), to: c.to }); }
    catch (err) { toast.error(api.errorText(err)); }
  };

  // Each shown entry's strength, read once per list: the writer reads every row, so a render reads it once.
  const strengths = useMemo(() => new Map(rows.map((a) => [a.id, strength(a, track === 'fitrep' ? 'fitrep' : 'jepes', cfg)])), [rows, track, cfg]);
  const strengthOf = (a: { id: string }) => strengths.get(a.id) ?? 0;
  const hasShared = Boolean(summary?.has_shared);
  const duplicates = summary?.duplicates ?? 0;

  // "Show more" adds the next page under the last row; focus goes to the first of the new rows, so the reader carries on
  // from where they were. It is marked once the page is in, so the move waits for the rows it goes to.
  const [moreFrom, setMoreFrom] = useState<number | null>(null);
  useEffect(() => {
    if (moreFrom == null || list.isFetchingNextPage) return;
    if (rows.length > moreFrom) document.getElementById(rowTitleId(rows[moreFrom].id))?.focus();
    setMoreFrom(null);
  }, [moreFrom, rows, list.isFetchingNextPage]);
  const showMore = () => {
    const from = rows.length;
    list.fetchNextPage().then((r) => { if (!r.isFetchNextPageError) setMoreFrom(from); });
  };

  const del = async (a: ListedActivity) => {
    try {
      await remove.mutateAsync(a.id);
      toast.success('Entry deleted.', { label: 'Undo', onClick: () => restore.mutateAsync(a.id).then(() => toast.success('Entry restored.')).catch((e) => toast.error(api.errorText(e))) });
    } catch (e) { toast.error(api.errorText(e)); }
  };
  const exportCsv = async () => {
    try { const name = await api.downloadFile(api.reportCsvUrl(periodQuery(range)), 'vantage-activities.csv'); toast.success(`Downloaded ${name}.`); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const canEditRow = (a: ListedActivity) => !a.deleted_at && (a.user_id === identity?.user.id ? !a.frozen_at : can(identity, PERMISSIONS.MANAGE_RECORDS, a.unit_id));
  const restoreRow = async (a: ListedActivity) => { try { await restore.mutateAsync(a.id); toast.success('Entry restored.'); } catch (e) { toast.error(api.errorText(e)); } };

  const qualityOptions = [
    { value: 'all', label: 'All entries' }, { value: 'needs-detail', label: 'Missing an outcome' }, { value: 'untagged', label: `No ${trackMeta(track).areaLabel}` },
    { value: 'no-numbers', label: 'No quantity or value' }, { value: 'duplicates', label: `Possible duplicates${duplicates ? ` (${formatNumber(duplicates)}${summary?.duplicates_more ? '+' : ''})` : ''}` },
    { value: 'deleted', label: 'Recycle bin (30 days)' },
  ];

  // How many the list holds with its filters: the summary's count, or the first page's when there is none.
  const total = summary ? summary.count : first?.total;
  const shownText = `Showing ${formatNumber(rows.length)}${total == null ? '' : ` of ${!summary && first?.total_more ? `more than ${formatNumber(RECORD_COUNTED)}` : formatNumber(Math.max(total, rows.length))}`}, ${SORTS[sort].order}.`;
  const pager = (className: string) => (
    <>
      <div className={cn('flex flex-wrap items-center justify-between gap-2', className)}>
        <p role="status" className="text-xs text-ink-3">{shownText}</p>
        {list.hasNextPage && <Button size="sm" onClick={showMore} loading={list.isFetchingNextPage}>{list.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>}
      </div>
      {list.isFetchNextPageError && <p className="border-t border-line px-5 py-2 text-xs text-bad" role="alert">More activities could not load. {api.errorText(list.error)}</p>}
    </>
  );
  const stale = list.isRefetchError && <p className="border-b border-line px-5 py-2 text-xs text-warn" role="alert">The last refresh failed, so this list may be out of date. {api.errorText(list.error)}</p>;
  const anyEntries = Boolean(summary?.has_entries);

  return (
    <PageShell
      embedded={embedded}
      eyebrow={place.group}
      title={embedded ? 'Activities you recorded' : 'Activities'}
      lede="Everything you logged yourself, in one place. Filter, fix, and export."
      actions={<>
        <Button onClick={() => setImportOpen('1')}><Upload className="h-4 w-4" />Import activities</Button>
        <Button onClick={exportCsv} data-tutorial="export-activities"><Download className="h-4 w-4" />Export activities</Button>
        <Button variant="primary" onClick={() => setEditing(emptyActivity({ visibility: prefs.defaultVisibility || 'private', unit_id: identity?.homeUnitId || null }))} data-tutorial="new-activity"><Plus className="h-4 w-4" />New activity</Button>
      </>}
    >
      {identity && <MoveSuggestions userId={identity.user.id} onMove={openMove} />}

      <div className="card mb-3 p-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-3" /><Input aria-label="Search records" className="pl-8" placeholder="Title, result, or system…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <DateRangePicker value={range} ignored={range.ignored} className="w-40" onChange={(next) => { range.set(next); if (next.period !== CUSTOM_PERIOD) savePrefs.mutate({ reportPeriod: next.period }); }} />
          <Button onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-controls="record-filters" data-tutorial="activity-filters">
            <SlidersHorizontal className="h-4 w-4" />Filters{activeFilters ? <span className="fig ml-0.5 rounded-full bg-accent px-1.5 text-2xs text-accent-ink">{activeFilters}</span> : null}
          </Button>
          <Segmented size="sm" label="Layout" value={view} onChange={setView} options={[{ value: 'list', label: <LayoutList className="h-4 w-4" />, ariaLabel: 'List' }, { value: 'cards', label: <LayoutGrid className="h-4 w-4" />, ariaLabel: 'Cards' }]} />
        </div>
        <div id="record-filters" className={cn('mt-2 grid-cols-2 gap-2 sm:flex-wrap sm:items-center', showFilters ? 'grid sm:flex' : 'hidden')}>
          <Select aria-label="Category" className="max-sm:w-full sm:w-44" value={category} onValueChange={setCategory} options={[{ value: 'all', label: 'All categories' }, ...categoryNames(cfg).map((c) => ({ value: c, label: c }))]} />
          <Select aria-label={trackMeta(track).areaLabel} className="max-sm:w-full sm:w-48" value={area} onValueChange={setArea} options={[{ value: 'all', label: `All ${trackMeta(track).areaLabel}s` }, ...areaOptions(track)]} />
          <Select aria-label="Quality filter" className="max-sm:w-full sm:w-52" value={quality} onValueChange={setQuality} options={qualityOptions} />
          {hasShared && <Select aria-label="Owner" className="max-sm:w-full sm:w-36" value={owner} onValueChange={setOwner} options={[{ value: 'all', label: 'Everyone' }, { value: 'mine', label: 'Mine' }, { value: 'unit', label: 'Shared with me' }]} />}
          <Select aria-label="Sort" className="max-sm:w-full sm:w-36" value={sort} onValueChange={(v) => setSort(v as ActivitySort)} options={(Object.keys(SORTS) as ActivitySort[]).map((s) => ({ value: s, label: SORTS[s].label }))} />
          {activeFilters > 0 && <Button size="sm" variant="ghost" onClick={() => clearFilters()}>Clear filters</Button>}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className={cn('text-xs text-ink-3 transition-opacity', busy && 'opacity-60')} aria-busy={busy || undefined}>{failed ? null : <><span className="fig text-ink">{summary ? formatNumber(summary.count) : pendingValue}</span> entries · <span className="fig text-ink">{summary ? formatDollars(summary.summable_dollars) : pendingValue}</span> summable · <span className="fig text-ink">{summary ? formatNumber(summary.with_outcome) : pendingValue}</span> with an outcome</>}</p>
          {identity?.instance.aiEnabled && (
            <AiAction workflow="record_quality" surface="records" input={{ days: 180 }} label="Coach my entries" onResult={(output, meta) => setCoaching({ output, meta })} />
          )}
        </div>
      </div>

      {coaching && (
        <Panel
          className="mb-4"
          title="Which entries are weak"
          subtitle="The last six months, with suggested rewrites; a coach, not a grader"
          action={<Button size="xs" variant="ghost" onClick={() => setCoaching(null)}>Dismiss</Button>}
        >
          <AiResult output={coaching.output} meta={coaching.meta} />
        </Panel>
      )}

      {list.isPending ? <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}</div> : refusal ? (
        <div className="card" role="alert"><EmptyState icon={SlidersHorizontal} title="Activities cannot be listed this way" description={refusal} action={sort !== 'date' ? <Button onClick={() => setSort('date')}>Sort newest first</Button> : <Button onClick={() => { setQ(''); clearFilters(true); }}>Clear filters</Button>} /></div>
      ) : failed ? (
        <QueryFailure className="card" error={list.error} what="Activities" onRetry={() => list.refetch()} />
      ) : rows.length === 0 && !list.hasNextPage ? (
        <div className="card"><EmptyState icon={Search} title={bin ? 'The recycle bin is empty' : anyEntries ? 'Nothing matches those filters' : 'No activities yet'} description={anyEntries ? 'Loosen a filter, or widen the period.' : 'Press N to log your first one, or import a spreadsheet.'} action={anyEntries ? <Button onClick={() => { setQ(''); clearFilters(true); }}>Clear filters</Button> : <Button variant="primary" onClick={() => window.dispatchEvent(new CustomEvent('vantage:open-quick-log', { detail: '' }))}>Log activity</Button>} /></div>
      ) : view === 'list' ? (
        <div className={cn('card transition-opacity', busy && 'opacity-60')} aria-busy={busy || undefined}>
          {stale}
          <Table label="Activities" minWidth={880} head={<><th className="w-24">Date</th><th className="min-w-[18rem]">Entry</th><th className="w-40">{trackMeta(track).areaLabel}</th><th className="w-28 text-right">Qty</th><th className="w-28 text-right">Value</th><th className="w-20">Share</th><th className="w-24"></th></>}>
            {rows.map((a) => {
              const s = strengthOf(a);
              return (
                <tr key={a.id} className={cn(a.duplicate && quality === 'duplicates' && 'bg-bad/5')}>
                  <td className="whitespace-nowrap text-xs text-ink-2"><TimeframeText table="activities" row={a} /></td>
                  <td className="min-w-0">
                    <Link id={rowTitleId(a.id)} to={`/records/${a.id}`} className="flex items-start gap-2"><CategoryDot category={a.category} /><span className="min-w-0"><span className="block font-medium text-ink hover:underline">{a.title}</span>{a.result ? <span className="block truncate text-xs text-ink-3">{a.result}</span> : <span className="block text-xs text-warn">No outcome recorded</span>}</span></Link>
                  </td>
                  <td className="text-xs text-ink-2">{mapAreaToTrack(a.eval_area, track) === 'Unassigned' ? <span className="text-warn">Untagged</span> : mapAreaToTrack(a.eval_area, track)}</td>
                  <td className="fig text-right text-xs">{a.quantity != null ? `${formatNumber(a.quantity)} ${a.unit_label || ''}` : ''}</td>
                  <td className="fig text-right text-xs">{a.dollar_amount != null ? formatDollars(a.dollar_amount) : ''}</td>
                  <td><Tooltip content={a.visibility === 'unit' ? `Shared with ${unitName(identity, a.unit_id, org)}` : 'Only you'}><span className="inline-flex text-ink-3">{a.visibility === 'unit' ? <Users className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}</span></Tooltip></td>
                  <td className="text-right"><span className="inline-flex items-center gap-1"><Tooltip content={`Strength ${s} of ${STRENGTH_MAX}. ${STRENGTH_TOOLTIP}`}><span className={cn('fig text-2xs', s >= STRENGTH_MAX ? 'text-good' : s >= 3 ? 'text-ink-3' : 'text-warn')}>{s}/{STRENGTH_MAX}</span></Tooltip>{a.deleted_at ? <Button size="xs" variant="soft" onClick={() => restoreRow(a)}><RotateCcw className="h-3 w-3" />Restore</Button> : canEditRow(a) && <><Button size="xs" variant="ghost" onClick={() => setEditing(toActivityDraft(a))} data-tutorial="activity-edit">Edit</Button><Button size="xs" variant="ghost" className="text-ink-3 hover:text-bad" onClick={() => setConfirm(a)} aria-label={`Delete ${a.title}`}><Trash2 className="h-3.5 w-3.5" /></Button></>}</span></td>
                </tr>
              );
            })}
          </Table>
          {pager('border-t border-line px-5 py-2')}
        </div>
      ) : (
        <>
          {stale && <div className="card mb-3">{stale}</div>}
          <div className={cn('grid grid-cols-1 gap-3 transition-opacity sm:grid-cols-2 xl:grid-cols-3', busy && 'opacity-60')} aria-busy={busy || undefined}>
            {rows.map((a) => (
              <article key={a.id} className="card card-hover flex flex-col p-4">
                <div className="flex items-start justify-between gap-2"><span className="flex items-center gap-1.5 text-xs text-ink-3"><CategoryDot category={a.category} />{a.category || 'Uncategorized'}</span><span className="text-right text-xs text-ink-3"><TimeframeText table="activities" row={a} /></span></div>
                <Link id={rowTitleId(a.id)} to={`/records/${a.id}`} className="mt-2 block text-base font-medium leading-snug text-ink hover:underline">{a.title}</Link>
                <p className={cn('mt-1 line-clamp-2 text-sm', a.result ? 'text-ink-2' : 'text-warn')}>{a.result || 'No outcome recorded'}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {a.quantity != null && <Badge>{formatNumber(a.quantity)} {a.unit_label || ''}</Badge>}
                  {a.dollar_amount != null && <Badge tone="accent">{formatDollars(a.dollar_amount)}</Badge>}
                  {mapAreaToTrack(a.eval_area, track) !== 'Unassigned' && <Badge tone="info">{mapAreaToTrack(a.eval_area, track)}</Badge>}
                  {a.duplicate && <Badge tone="bad"><AlertTriangle className="h-3 w-3" />Dup?</Badge>}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-line pt-2 text-xs text-ink-3"><span className="flex items-center gap-1">{a.visibility === 'unit' ? <Users className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{a.visibility === 'unit' ? unitName(identity, a.unit_id, org) : 'Only you'}</span>{a.deleted_at ? <Button size="xs" variant="soft" onClick={() => restoreRow(a)}>Restore</Button> : canEditRow(a) && <span><Button size="xs" variant="ghost" onClick={() => setEditing(toActivityDraft(a))} data-tutorial="activity-edit">Edit</Button><Button size="xs" variant="ghost" onClick={() => setConfirm(a)}>Delete</Button></span>}</div>
              </article>
            ))}
          </div>
          <div className={cn('card mt-3 transition-opacity', busy && 'opacity-60')} aria-busy={busy || undefined}>{pager('px-5 py-2')}</div>
        </>
      )}

      <RecordDialog<ActivityDraft> store="activities" open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} initial={editing ? { ...editing } : null} title={editing?.id ? 'Edit activity' : 'New activity'} noun="Activity" size="lg"
        fields={(draft, set, errors) => <ActivityFields draft={draft} set={set} errors={errors} onSavedAs={() => setEditing(null)} />} validate={(d) => (!d.title.trim() ? missing('title', 'A title is required.') : timeframeCheck('activities', d))} onSaved={() => undefined} />
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title="Delete this entry?" body={<>“{confirm?.title}” moves to the recycle bin for 30 days. You can undo right away.</>} onConfirm={() => (confirm ? del(confirm) : undefined)} />
      <CsvImportDialog open={importOpen === '1'} onOpenChange={(o) => setImportOpen(o ? '1' : '')} />
      <MoveRecordDialog store="activities" row={moving?.row ?? null} suggested={moving?.to} open={Boolean(moving)} onOpenChange={(o) => { if (!o) setMoving(null); }} />
      <RestoreHint />
    </PageShell>
  );
}

const collapsedKey = (userId: string) => `vantage.move-suggestions-collapsed.${userId}`;

/**
 * The person's activities that read like an award they received or training they completed (ADR-0015). Each one is
 * theirs to move or keep: nothing moves on its own, and an entry kept as an activity is not suggested again.
 */
function MoveSuggestions({ userId, onMove }: { userId: string; onMove: (c: MoveCandidate) => void }) {
  const toast = useToast();
  const { data } = useMoveCandidates();
  const keep = useKeepAsActivity();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(collapsedKey(userId)) === '1'; } catch { return false; } });
  const candidates = data?.candidates || [];
  if (!candidates.length) return null;

  const total = data?.total ?? candidates.length;
  const awards = candidates.some((c) => c.to === 'awards'); const training = candidates.some((c) => c.to === 'trainings');
  const kinds = awards && training ? 'awards or training' : awards ? (total === 1 ? 'an award' : 'awards') : 'training';
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(collapsedKey(userId), next ? '1' : ''); } catch { /* ignore */ }
  };
  const keepIt = async (c: MoveCandidate) => {
    try { await keep.mutateAsync(c.id); toast.success('Kept as an activity. It will not be suggested again.'); }
    catch (e) { toast.error(api.errorText(e)); }
  };

  return (
    <section aria-labelledby="move-suggestions" className="card mb-3">
      <div className="flex items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <h2 id="move-suggestions" className="text-md font-semibold text-ink">{total === 1 ? `One of your activities reads like ${kinds}` : `${total} of your activities read like ${kinds}`}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">Awards and training have records of their own. Move the ones that really are, and keep the rest here. Nothing moves unless you choose it, and a move can be undone.</p>
        </div>
        <Button size="xs" variant="ghost" onClick={toggle} aria-expanded={!collapsed} aria-controls="move-suggestions-list">{collapsed ? <><ChevronDown className="h-3.5 w-3.5" />Show suggestions</> : <><ChevronUp className="h-3.5 w-3.5" />Hide suggestions</>}</Button>
      </div>
      <div id="move-suggestions-list" hidden={collapsed}>
        <ul className="divide-y divide-line border-t border-line">
          {candidates.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5">
              <span className="min-w-0 flex-1 basis-60">
                <Link id={`move-suggestion-${c.id}`} to={`/records/${c.id}`} className="block truncate text-sm font-medium text-ink hover:underline">{c.title}</Link>
                <span className="block text-xs text-ink-3"><DateText value={c.date} /> · {c.reading.why}</span>
              </span>
              <span className="flex shrink-0 gap-1">
                <Button size="xs" variant="soft" onClick={() => onMove(c)} aria-describedby={`move-suggestion-${c.id}`}>Move to {MOVABLE_LABELS[c.to].place}</Button>
                <Button size="xs" variant="ghost" onClick={() => keepIt(c)} loading={keep.isPending && keep.variables === c.id} aria-describedby={`move-suggestion-${c.id}`}>Keep as activity</Button>
              </span>
            </li>
          ))}
        </ul>
        {total > candidates.length && <p className="border-t border-line px-5 py-2 text-2xs text-ink-3">Showing the newest {candidates.length} of {total}. More appear as you move or keep these.</p>}
      </div>
    </section>
  );
}

function RestoreHint() {
  return <p className="mt-4 flex items-center gap-1.5 text-2xs text-ink-3"><RotateCcw className="h-3 w-3" />Deleted entries can be restored from their page for 30 days.</p>;
}
