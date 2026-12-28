import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { invalidateDomains, useIdentity, useReportDraft } from '@/lib/queries';
import { editorClock, track } from '@/lib/telemetry';
import * as api from '@/lib/api';
import { formatDollars, formatNumber } from '../../../shared/metrics';
import type { SavedSection as Section, SourceSnapshot, StaleSource } from '../../../shared/api/misc';
import { BLANK_SECTIONS } from './sections';

export function useEditor(id: string) {
  const { data: identity } = useIdentity();
  const clock = useRef(editorClock());
  const toast = useToast();
  const qc = useQueryClient();
  const query = useReportDraft(id);
  const [sections, setSections] = useState<Section[]>(BLANK_SECTIONS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [picker, setPicker] = useState(false);
  const [history, setHistory] = useState(false);
  const [stale, setStale] = useState<StaleSource[] | null>(null);
  const [peek, setPeek] = useState<SourceSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const draft = query.data?.draft;
  const sources = useMemo(() => query.data?.sources || [], [query.data]);
  const drift = query.data?.drift || [];
  const revisions = query.data?.revisions || [];

  const [versions, setVersions] = useState<Record<string, number>>({});
  // Each cited record as it was when it was cited. The lists below stand over it, and it stands for one neither reaches,
  // so a record moved outside the period, deleted or closed to the author keeps its kind, its line and its Remove button.
  const [kept, setKept] = useState<Record<string, SourceSnapshot>>({});

  useEffect(() => {
    if (!query.data || loaded) return;
    const latest = query.data.latest;
    setTitle(query.data.draft.title);
    if (latest) {
      setSections(latest.sections.length ? latest.sections : BLANK_SECTIONS);
      setSelected(new Set(latest.source_snapshots.map((s) => s.id)));
      setVersions(Object.fromEntries(latest.source_snapshots.map((s) => [s.id, s.version])));
      setKept(Object.fromEntries(latest.source_snapshots.map((s) => [s.id, s])));
    }
    setLoaded(true);
  }, [query.data, loaded]);

  const cited = useMemo(() => query.data?.cited || [], [query.data]);
  const sourceById = useMemo(() => new Map([...Object.values(kept), ...cited, ...sources].map((s) => [s.id, s])), [kept, cited, sources]);
  const chosen = [...selected].map((sid) => sourceById.get(sid)).filter((s) => s !== undefined);
  const [sectionAi, setSectionAi] = useState<Record<number, { output: Record<string, unknown>; meta: { model: string; tokens: number } }>>({});
  const citedFacts = useMemo(() => chosen.map((s) => [
    s.title,
    s.date,
    s.quantity != null ? `${formatNumber(s.quantity)} ${s.unit_label || ''}`.trim() : '',
    s.dollar_amount != null ? `${formatDollars(s.dollar_amount)} ${s.dollar_type || ''}`.trim() : '',
    s.result || '',
  ].filter(Boolean).join(' · ')).join('\n'), [chosen]);

  const toggle = (sourceId: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(sourceId)) next.delete(sourceId);
    else {
      next.add(sourceId);
      const row = sourceById.get(sourceId);
      if (row) {
        setVersions((v) => ({ ...v, [sourceId]: row.version }));
        setKept((k) => ({ ...k, [sourceId]: row }));
      }
    }
    return next;
  });

  const acceptNewFacts = async () => {
    const fresh = await query.refetch();
    // The new facts did not arrive: nothing is read, so the refusal and its button stay.
    if (fresh.isError) { toast.error(api.errorText(fresh.error)); return; }
    const current = fresh.data ? [...fresh.data.cited, ...fresh.data.sources] : [...cited, ...sources];
    // The refusal says what each record it names is now. One deleted (or moved to another kind) stops being cited: kept,
    // every save would be refused for it again. The rest are read at the version they are now.
    const listed = stale ?? [];
    const gone = new Set<string>(listed.filter((s) => s.actual_version == null).map((s) => String(s.id)));
    if (gone.size) {
      setSelected((prev) => new Set([...prev].filter((sid) => !gone.has(sid))));
      setSections((prev) => prev.map((s) => ({ ...s, source_ids: s.source_ids.filter((sid) => !gone.has(sid)) })));
    }
    setVersions((v) => {
      const next = { ...v };
      // The refusal's version first, then the lists just fetched, which are newer where they hold the record (it may have
      // changed again since the refusal); the refusal's stands for a record neither list reaches.
      for (const s of listed) if (s.actual_version != null) next[s.id] = s.actual_version;
      for (const s of current) if (next[s.id] != null) next[s.id] = s.version;
      for (const sid of gone) delete next[sid];
      return next;
    });
    setKept((k) => {
      const next = { ...k };
      for (const s of listed) if (s.actual_version != null && next[s.id]) next[s.id] = { ...next[s.id], version: s.actual_version };
      return next;
    });
    setStale(null);
    toast.success(gone.size
      ? `Reading against the current facts. ${gone.size === 1 ? 'One record you cited was deleted or moved, so it is' : `${gone.size} records you cited were deleted or moved, so they are`} no longer cited.`
      : 'Reading against the current facts.');
  };

  const save = async () => {
    setBusy(true);
    setStale(null);
    try {
      const payload = {
        title,
        note: note || null,
        base_revision: draft!.latest_revision,
        sections: sections.map((s) => ({ heading: s.heading, body: s.body, source_ids: s.source_ids })),
        sources: [...selected].map((sid) => ({ table: sourceById.get(sid)?.table || 'activities', id: sid, version: versions[sid] ?? sourceById.get(sid)?.version ?? 1 })),
      };
      await api.saveReportRevision(id, payload);
      setNote('');
      qc.invalidateQueries({ queryKey: ['report-draft', id] });
      invalidateDomains(qc, 'report');
      track('editor.session', {
        surface: 'studio',
        sections: sections.length,
        characters: sections.reduce((n, sec) => n + sec.body.length, 0),
        saved: true,
      }, clock.current.read());
      toast.success('Saved as a new revision.');
    } catch (e) {
      const err = e as api.ApiError;
      if (err?.code === 'stale_sources') {
        // The server no longer has a deleted record's title, so it is named as it is listed here.
        setStale(((err.extra?.stale as StaleSource[] | undefined) || []).map((s) => ({ ...s, title: s.title || sourceById.get(s.id)?.title || '' })));
        toast.error('A record this report cites has changed. Review it before saving.');
      } else toast.error(api.errorText(e));
    } finally { setBusy(false); }
  };

  const exportRevision = async (revision: number) => {
    try {
      const name = await api.downloadFile(api.reportRevisionExportUrl(id, revision), `vantage-report-r${revision}.txt`);
      toast.success(`Downloaded ${name}.`);
    } catch (e) { toast.error(api.errorText(e)); }
  };

  return {
    identity, clock, query, sections, setSections, selected, title, setTitle, note, setNote, picker, setPicker, history, setHistory, stale, peek, setPeek, busy,
    draft, sources, drift, revisions, versions, chosen, sectionAi, setSectionAi, citedFacts, toggle, acceptNewFacts, save, exportRevision,
  };
}

export type EditorState = ReturnType<typeof useEditor>;
