import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { invalidateDomains, useIdentity, useMetrics, useReportDraft } from '@/lib/queries';
import { editorClock, track } from '@/lib/telemetry';
import * as api from '@/lib/api';
import { emptied } from '@/lib/useAct';
import { formatDollarsExact, formatNumber } from '../../../shared/metrics';
import { valueTypeLabel } from '../../../shared/constants';
import type { SavedSection as Section, SourceSnapshot, StaleSource } from '../../../shared/api/misc';
import { BLANK_SECTIONS, edited, sectionTooLong, type EditedSection } from './sections';

/** What the author can change, as one string, so a report nobody has edited is told from one somebody has. */
const written = (title: string, sections: Section[], cited: Iterable<string>, versions: Record<string, number>) =>
  JSON.stringify([title, sections.map((s) => [s.heading, s.body, s.source_ids]), [...cited].sort().map((id) => [id, versions[id]])]);

export function useEditor(id: string) {
  const { data: identity } = useIdentity();
  const cfg = useMetrics();
  const clock = useRef(editorClock());
  const toast = useToast();
  const qc = useQueryClient();
  const query = useReportDraft(id);
  const [sections, setSections] = useState<EditedSection[]>(() => edited(BLANK_SECTIONS));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [picker, setPicker] = useState(false);
  const [history, setHistory] = useState(false);
  const [stale, setStale] = useState<StaleSource[] | null>(null);
  const [peek, setPeek] = useState<SourceSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  // The revision the text on screen was read from or saved as, and that text. A save names this revision and never the
  // newest one the page has heard of, or the server could not tell that the text was written from an older one.
  const [base, setBase] = useState<{ revision: number; text: string } | null>(null);

  const draft = query.data?.draft;
  const sources = useMemo(() => query.data?.sources || [], [query.data]);
  const drift = query.data?.drift || [];
  const revisions = query.data?.revisions || [];

  const [versions, setVersions] = useState<Record<string, number>>({});
  // Each cited record as it was when it was cited. The lists below stand over it, and it stands for one neither reaches,
  // so a record moved outside the period, deleted or closed to the author keeps its kind, its line and its Remove button.
  const [kept, setKept] = useState<Record<string, SourceSnapshot>>({});

  // What was drafted for a section, by its key, until it is used or dismissed, or a newer revision takes the section's place.
  const [sectionAi, setSectionAi] = useState<Record<string, { output: Record<string, unknown>; meta: { model: string; tokens: number } }>>({});

  useEffect(() => {
    if (!query.data) return;
    const { draft: read, latest } = query.data;
    // Read again, the report replaces what is on screen only when it is newer and nothing here has been edited.
    if (base && (read.latest_revision <= base.revision || note || written(title, sections, selected, versions) !== base.text)) return;
    const nextSections = latest?.sections.length ? latest.sections : BLANK_SECTIONS;
    const snapshots = latest?.source_snapshots ?? [];
    const nextVersions = Object.fromEntries(snapshots.map((s) => [s.id, s.version]));
    setTitle(read.title);
    setSections(edited(nextSections));
    setSectionAi({});
    setSelected(new Set(snapshots.map((s) => s.id)));
    setVersions(nextVersions);
    setKept(Object.fromEntries(snapshots.map((s) => [s.id, s])));
    setBase({ revision: read.latest_revision, text: written(read.title, nextSections, snapshots.map((s) => s.id), nextVersions) });
  }, [query.data, base, note, title, sections, selected, versions]);

  const cited = useMemo(() => query.data?.cited || [], [query.data]);
  const sourceById = useMemo(() => new Map([...Object.values(kept), ...cited, ...sources].map((s) => [s.id, s])), [kept, cited, sources]);
  const chosen = [...selected].map((sid) => sourceById.get(sid)).filter((s) => s !== undefined);
  const citedFacts = useMemo(() => chosen.map((s) => [
    s.title,
    s.date,
    s.quantity != null ? `${formatNumber(s.quantity)} ${s.unit_label || ''}`.trim() : '',
    s.dollar_amount != null ? `${formatDollarsExact(s.dollar_amount)} ${valueTypeLabel(s.dollar_type, cfg)}`.trim() : '',
    s.result || '',
  ].filter(Boolean).join(' · ')).join('\n'), [chosen, cfg]);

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
    const tooLong = sections.map(sectionTooLong).find(Boolean);
    if (tooLong) { toast.error(tooLong); return; }
    setBusy(true);
    setStale(null);
    try {
      const payload = {
        title,
        note: note || null,
        base_revision: base?.revision ?? null,
        sections: sections.map((s) => ({ heading: s.heading, body: s.body, source_ids: s.source_ids })),
        sources: [...selected].map((sid) => ({ table: sourceById.get(sid)?.table || 'activities', id: sid, version: versions[sid] ?? sourceById.get(sid)?.version ?? 1 })),
      };
      const saved = await api.saveReportRevision(id, payload);
      setBase({ revision: saved.draft.latest_revision, text: written(title, sections, selected, versions) });
      setNote(emptied(note));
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
