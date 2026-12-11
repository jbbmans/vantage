import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '@/components/ui/toast';
import { shownOf, usePagedRows } from '@/components/PagedList';
import type { ActivityDraft } from '@/components/ActivityForm';
import { useParam } from '@/components/common';
import { usePeriodParam } from '@/lib/usePeriodParam';
import { periodDays, periodQuery } from '@/lib/periodParams';
import { can, useRecordPages, useDeleteRecord, useIdentity, usePrefs, useRestoreRecord, useSavePrefs, useTrack, useOrg, useMetrics, useUpdateRecord } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import * as api from '@/lib/api';
import { mapAreaToTrack, trackMeta } from '../../../shared/evaluationTracks';
import { suggestEvalArea } from '../../../shared/constants';
import { DEFAULT_PERIOD, formatNumber } from '../../../shared/metrics';
import { strength } from '../../../shared/bullets';
import type { MovableTable, MoveCandidate } from '../../../shared/recordKinds';
import { ACTIVITY_QUALITIES, type ActivityListFilters, type ActivityQuality, type ActivitySort, type ListedActivity } from '../../../shared/recordLists';
import type { Activity } from '../../../shared/types';
import { usePlace } from '@/lib/place';
import { SORTS, rowTitleId } from './common';

const isQuality = (v: string): v is ActivityQuality => (ACTIVITY_QUALITIES as readonly string[]).includes(v);
/** The longest search the server takes. */
const SEARCH_MAX = 200;

export function useRecordsPage() {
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
  const update = useUpdateRecord('activities');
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
  // "Show more" adds the next page under the last row; focus goes to the first of the new rows, so the reader carries on
  // from where they were.
  const { rows, first, showMore } = usePagedRows(list, rowTitleId);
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
  // The owner filter shows while the list holds someone else's entries, while it is set, and when the server asked the
  // reader to narrow a list too long to rank, which it is one way to do.
  const hasShared = Boolean(summary?.has_shared) || Boolean(refusal) || owner !== 'all';
  const duplicates = summary?.duplicates ?? 0;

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
  // An untagged entry offers the area its words read like, in the reader's track, to take with one press; none when they say nothing.
  const areaFor = (a: ListedActivity) => {
    const area = mapAreaToTrack(suggestEvalArea(`${a.title} ${a.result || ''}`, a.category || ''), track);
    return area === 'Unassigned' ? null : area;
  };
  const tagArea = async (a: ListedActivity, area: string) => {
    try { await update.mutateAsync({ id: a.id, patch: { eval_area: area, version: a.version } }); toast.success(`Tagged ${area}.`); } catch (e) { toast.error(api.errorText(e)); }
  };

  const qualityOptions = [
    { value: 'all', label: 'All entries' }, { value: 'needs-detail', label: 'Missing an outcome' }, { value: 'untagged', label: `No ${trackMeta(track).areaLabel}` },
    { value: 'no-numbers', label: 'No quantity or value' }, { value: 'duplicates', label: `Possible duplicates${duplicates ? ` (${formatNumber(duplicates)}${summary?.duplicates_more ? '+' : ''})` : ''}` },
    { value: 'deleted', label: 'Recycle bin (30 days)' },
  ];

  // How many the list holds with its filters: the summary's count, or the first page's when there is none.
  const total = summary ? summary.count : first?.total;
  const shownText = shownOf(rows.length, total == null ? undefined : { total, total_more: !summary && first?.total_more }, SORTS[sort].order);
  const anyEntries = Boolean(summary?.has_entries);

  return {
    place, cfg, identity, org, prefs, savePrefs, track, q, setQ, range, category, setCategory, area, setArea, quality, setQuality, bin, owner, setOwner,
    sort, setSort, activeFilters, clearFilters, showFilters, setShowFilters, view, setView, editing, setEditing, coaching, setCoaching, confirm, setConfirm,
    importOpen, setImportOpen, moving, setMoving, list, rows, showMore, summary, busy, failed, refusal, openMove, strengthOf, hasShared, del, exportCsv,
    canEditRow, restoreRow, qualityOptions, shownText, anyEntries, areaFor, tagArea, tagging: update.isPending ? update.variables?.id : undefined,
  };
}
