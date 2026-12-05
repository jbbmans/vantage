import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Download, ExternalLink, FileText, History, Plus, ShieldCheck, X } from 'lucide-react';
import { PageHeader, Button, Field, Input, Textarea, Badge, EmptyState, Skeleton, Panel } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import { DateText, DescriptionList, PageShell, useParam } from '@/components/common';
import { invalidateDomains, keys, useIdentity, useReportDrafts, useReportDraft } from '@/lib/queries';
import { AiAction, AiResult } from '@/components/AiPanel';
import { editorClock, track } from '@/lib/telemetry';
import * as api from '@/lib/api';
import { formatDollars, formatNumber, rangeForPeriod, dayKey } from '../../shared/metrics';
import { CUSTOM_PERIOD, rangeLabel, rangeProblems } from '../../shared/dateRange';
import DateRangePicker from '@/components/DateRangePicker';
import { cn, formatRange, timeAgo } from '@/lib/utils';
import { usePlace } from '@/lib/place';
import type { SavedSection as Section, SourceSnapshot, StaleSource } from '../../shared/api/misc';
import type { Activity, Award, BaseRecord, Counseling, Training } from '../../shared/types';

/** The periods a package is usually written for, in Studio's own words, with Custom dates after them (ADR-0039). */
const STUDIO_PERIODS = [
  { value: 'fiscalQuarter', label: 'This fiscal quarter' },
  { value: 'lastFiscalQuarter', label: 'Last fiscal quarter' },
  { value: 'fiscalYear', label: 'This fiscal year' },
  { value: 'lastFiscalYear', label: 'Last fiscal year' },
  { value: 'last90', label: 'Last 90 days' },
  { value: 'last12', label: 'Last 12 months' },
  { value: 'year', label: 'This calendar year' },
] as const;
const presetSpan = (period: string) => { const r = rangeForPeriod(period); return { from: dayKey(r.start), to: dayKey(r.end) }; };
/** Custom dates start from the days the preset before them covered. */
const studioSeed = (previous: string) => presetSpan(STUDIO_PERIODS.some((p) => p.value === previous) ? previous : 'fiscalQuarter');

const BLANK_SECTIONS: Section[] = [
  { heading: 'Mission accomplishment', body: '', source_ids: [] },
  { heading: 'Leadership', body: '', source_ids: [] },
  { heading: 'Individual character', body: '', source_ids: [] },
];

/** What each JEPES or FITREP section asks for, as the empty section's prompt. A section someone named themselves gets the general one. */
const SECTION_PROMPTS: Array<[RegExp, string]> = [
  [/mission|\bmos\b/i, 'What changed because of the work, in the units it was measured in: how many, how much, by when.'],
  [/leader/i, 'Who you led, trained or mentored, and what they could do afterward that they could not before.'],
  [/character|conduct|integrity/i, 'A specific act of integrity, initiative or bearing and what came of it: an instance, not an adjective.'],
  [/intellect|wisdom|education|pme/i, 'What you studied or taught, and where you put it to use.'],
  [/evaluation|fulfillment/i, 'Reports you wrote or reviewed: on time, accurate, and what they said about your Marines.'],
];
const sectionPrompt = (heading: string) => SECTION_PROMPTS.find(([re]) => re.test(heading))?.[1] ?? 'Write what changed because of the work, in the units it was measured in.';

export default function ReportStudio({ embedded }: { embedded?: boolean } = {}) {
  // The open report is in the address (?open=), so Drafts, a reload or a shared link reaches it (ADR-0030).
  const [openId, setOpenId] = useParam('open');
  return openId ? <Editor id={openId} onBack={() => setOpenId('')} /> : <DraftList embedded={embedded} onOpen={setOpenId} />;
}

function DraftList({ onOpen, embedded }: { onOpen: (id: string) => void; embedded?: boolean }) {
  const place = usePlace();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const drafts = useReportDrafts();
  const list = useMemo(() => (drafts.data?.pages ?? []).flatMap((p) => p.drafts), [drafts.data]);
  // The last page takes its button away, so the keyboard is left on the count that says the list is whole.
  const count = useRef<HTMLParagraphElement>(null);
  const more = async () => { const next = await drafts.fetchNextPage(); if (!next.hasNextPage && !next.isError) count.current?.focus(); };
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [choice, setChoice] = useState<{ period: string; from?: string; to?: string }>({ period: 'fiscalQuarter' });
  const [busy, setBusy] = useState(false);
  // What the server said about the days, by the picker's field, until they change.
  const [dayErrors, setDayErrors] = useState<{ from?: string; to?: string }>({});

  // The days Start sends are the ones on screen: a preset's, or the custom days exactly as typed, checked by the same
  // rule the server applies, so Start waits while they are wrong.
  const custom = choice.period === CUSTOM_PERIOD;
  const days = useMemo(() => (custom ? { from: choice.from ?? '', to: choice.to ?? '' } : presetSpan(choice.period)), [custom, choice]);
  const problem = custom ? rangeProblems(days.from, days.to, { required: true }) : null;
  const named = custom ? (problem ? 'Custom dates' : rangeLabel(days.from, days.to)) : rangeForPeriod(choice.period).label;
  const choose = (next: { period: string; from?: string; to?: string }) => { setChoice(next); setDayErrors({}); };

  const create = async () => {
    if (problem) return;
    setBusy(true);
    try {
      const draft = await api.createReportDraft({
        title: title.trim() || `${named} input`,
        period_start: days.from, period_end: days.to,
      });
      // A new package is a draft waiting on its author: Drafts, the menu count and Today list it (ADR-0030).
      invalidateDomains(qc, 'report');
      setCreating(false); setTitle('');
      onOpen(draft.id);
    } catch (e) {
      const fields = e instanceof api.ApiError ? e.fieldErrors : null;
      if (fields?.period_start || fields?.period_end) setDayErrors({ from: fields.period_start, to: fields.period_end });
      else toast.error(api.errorText(e));
    } finally { setBusy(false); }
  };

  return (
    <PageShell
      embedded={embedded}
      eyebrow={place.group}
      title="Packages"
      lede="Each saved version records which facts it was built from. Exporting hands over exactly what was reviewed."
      actions={<Button variant="primary" onClick={() => setCreating(true)} data-tutorial="package-new"><Plus className="h-4 w-4" />New report</Button>}
    >

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {drafts.isPending ? <Skeleton className="h-40" /> : drafts.isError && !list.length ? <QueryFailure error={drafts.error} what="Your packages" onRetry={() => drafts.refetch()} /> : list.length === 0 ? (
            <div className="card"><EmptyState icon={FileText} title="No reports yet" description="Start one for the period you are reporting on, then pull in the records it should cite." action={<Button variant="primary" onClick={() => setCreating(true)}>New report</Button>} /></div>
          ) : (
            <>
            <ul className="space-y-2" aria-label="Packages">
              {list.map((d) => (
                <li key={d.id}>
                  <button type="button" onClick={() => onOpen(d.id)} className="lift flex w-full items-center gap-3 rounded-xl bg-surface px-4 py-3.5 text-left shadow-card transition-colors hover:bg-surface-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"><FileText className="h-4 w-4" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{d.title}</span>
                      <span className="block text-xs text-ink-3">
                        <DateText value={d.period_start} /> to <DateText value={d.period_end} />
                        {d.subject_id !== identity?.user.id ? ' · for another Marine' : ''}
                        {d.updated_at ? ` · changed ${timeAgo(d.updated_at)}` : ''}
                      </span>
                    </span>
                    <Badge tone={d.latest_revision ? 'accent' : 'neutral'}>{d.latest_revision ? `Revision ${d.latest_revision}` : 'Not saved yet'}</Badge>
                  </button>
                </li>
              ))}
            </ul>
            {/* How many are shown is said as it changes; the button stays where it was pressed while more remain. */}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p ref={count} tabIndex={-1} role="status" className="text-xs text-ink-3">{drafts.hasNextPage ? `Showing the ${list.length} most recently changed.` : `${list.length} package${list.length === 1 ? '' : 's'}.`}</p>
              {drafts.hasNextPage ? <Button size="sm" onClick={more} loading={drafts.isFetchingNextPage}>{drafts.isFetchNextPageError ? 'Try again' : 'Show more'}</Button> : null}
            </div>
            </>
          )}
        </div>
        {/* What a package is for, beside the list, so a first visit is not a blank page with one button. */}
        <aside className="card self-start p-5" aria-labelledby="package-how">
          <h2 id="package-how" className="text-md font-semibold text-ink">How a package works</h2>
          <ol className="mt-3 space-y-3 text-sm text-ink-2">
            {[
              ['Choose the period', 'and the records the package should cite.'],
              ['Write against them', 'with each line beside the entries it came from.'],
              ['Save a revision', 'Vantage re-reads every cited record as it saves, and asks you to read any that changed first.'],
              ['Export it', 'as a text file: exactly the revision that was reviewed, with the records it cites.'],
            ].map(([lead, rest], i) => (
              <li key={lead} className="flex gap-3">
                <span className="fig flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-ink-2 ring-1 ring-line">{i + 1}</span>
                <span><span className="font-medium text-ink">{lead}</span> {rest}</span>
              </li>
            ))}
          </ol>
          <Link to="/reports/analysis" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">See what your record shows first<ArrowRight className="h-3.5 w-3.5" aria-hidden /></Link>
        </aside>
      </div>

      <Dialog
        open={creating} onOpenChange={setCreating} title="New report" size="sm"
        description="Name it and pick the period it covers. The title can change later; the period stays as you set it here, and only records dated inside it can be cited."
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={Boolean(problem)} onClick={create}>Start</Button></>}
      >
        <Field label="Title"><Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${named} input`} /></Field>
        <Field label="Period" hint={custom ? undefined : `${days.from} to ${days.to}`}>
          <DateRangePicker stacked everyEdit presets={STUDIO_PERIODS} seed={studioSeed} value={choice} errors={dayErrors} onChange={choose} className="w-full" />
        </Field>
      </Dialog>
    </PageShell>
  );
}

function Editor({ id, onBack }: { id: string; onBack: () => void }) {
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

  useEffect(() => {
    if (!query.data || loaded) return;
    const latest = query.data.latest;
    setTitle(query.data.draft.title);
    if (latest) {
      setSections(latest.sections.length ? latest.sections : BLANK_SECTIONS);
      setSelected(new Set(latest.source_snapshots.map((s) => s.id)));
      setVersions(Object.fromEntries(latest.source_snapshots.map((s) => [s.id, s.version])));
    }
    setLoaded(true);
  }, [query.data, loaded]);

  const sourceById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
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
      if (row) setVersions((v) => ({ ...v, [sourceId]: row.version }));
    }
    return next;
  });

  const acceptNewFacts = async () => {
    const fresh = await query.refetch();
    // The new facts did not arrive: nothing is read, so the refusal and its button stay.
    if (fresh.isError) { toast.error(api.errorText(fresh.error)); return; }
    const current = fresh.data?.sources || sources;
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
      // The refusal's version first, then the list just fetched, which is newer where it holds the record (it may have
      // changed again since the refusal); the refusal's stands for a record the list does not reach.
      for (const s of listed) if (s.actual_version != null) next[s.id] = s.actual_version;
      for (const s of current) if (next[s.id] != null) next[s.id] = s.version;
      for (const sid of gone) delete next[sid];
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
        setStale((err.extra?.stale as StaleSource[] | undefined) || []);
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

  if (query.isPending) return <div className="page space-y-3"><Skeleton className="h-10 w-64" /><Skeleton className="h-64" /></div>;
  if (!draft) return <div className="page"><div className="card"><EmptyState title="Cannot open this report" action={<Button onClick={onBack}>Back</Button>} /></div></div>;

  const mine = draft.user_id === identity?.user.id;

  return (
    <div className="page">
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />All reports</button>
      <PageHeader
        eyebrow={formatRange(draft.period_start, draft.period_end)}
        title={<input aria-label="Report title" value={title} onChange={(e) => setTitle(e.target.value)} className="doc-title w-full bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-accent" />}
        lede={draft.latest_revision ? `Saved through revision ${draft.latest_revision}.` : 'Not saved yet. Pick the records this report is built from, then save a revision.'}
      >
        <Button onClick={() => setHistory(true)}><History className="h-4 w-4" />History</Button>
        {draft.latest_revision > 0 && <Button onClick={() => exportRevision(draft.latest_revision)}><Download className="h-4 w-4" />Export revision {draft.latest_revision}</Button>}
        <Button variant="primary" loading={busy} disabled={!mine || selected.size === 0} onClick={save} data-tutorial="package-save"><Check className="h-4 w-4" />Save revision</Button>
      </PageHeader>

      {stale && stale.length > 0 && (
        <div className="card mb-4 border-warn/50 bg-warn/5 p-4" role="alert">
          <h2 className="flex items-center gap-2 text-md font-semibold text-ink"><AlertTriangle className="h-4 w-4 text-warn" />This was not saved</h2>
          <p className="mt-1 text-sm text-ink-2">The wording was written against facts that have since changed. Read the new facts, then save again.</p>
          <ul className="mt-2 space-y-1 text-xs">
            {stale.map((s) => (
              <li key={`${s.table}-${s.id}`} className="text-ink-2">
                <span className="font-medium text-ink">{s.title || s.id}</span>: {s.reason}
              </li>
            ))}
          </ul>
          <Button className="mt-3" onClick={acceptNewFacts}>I have read the updated facts</Button>
        </div>
      )}

      {drift.length > 0 && !stale && (
        <p className="mb-4 flex items-start gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
          {drift.length} {drift.length === 1 ? 'record has' : 'records have'} changed since revision {draft.latest_revision} was saved. That revision still reads as it did; a new one would pick up the new facts.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {sections.map((section, index) => (
            <Panel
              key={index}
              title={
                <span className="flex items-baseline gap-3">
                  <span className="fig shrink-0 text-md font-semibold text-ink-3">{String(index + 1).padStart(2, '0')}</span>
                  <input
                    aria-label={`Section ${index + 1} heading`}
                    value={section.heading}
                    onChange={(e) => setSections((prev) => prev.map((s, i) => (i === index ? { ...s, heading: e.target.value } : s)))}
                    className="w-full bg-transparent font-serif text-xl text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                </span>
              }
              action={
                <>
                  {identity?.instance.aiEnabled && (
                    <AiAction
                      workflow="writing"
                      surface="studio"
                      input={{ kind: 'executive_summary', source: `Section: ${section.heading}\n${citedFacts}`, limit: 1600 }}
                      label="Draft from the cited records"
                      disabled={chosen.length === 0}
                      onResult={(output, meta) => setSectionAi((prev) => ({ ...prev, [index]: { output, meta } }))}
                    />
                  )}
                  {sections.length > 1 && <Button size="xs" variant="ghost" onClick={() => setSections((prev) => prev.filter((_, i) => i !== index))} aria-label={`Remove ${section.heading}`}><X className="h-3.5 w-3.5" /></Button>}
                </>
              }
            >
              <Textarea
                aria-label={`${section.heading} text`} data-tutorial="package-section"
                className="doc-body border-0 bg-transparent px-0 py-0 focus:shadow-none"
                rows={Math.max(4, Math.ceil(section.body.length / 90))}
                value={section.body}
                onChange={(e) => { clock.current.beat(); setSections((prev) => prev.map((s, i) => (i === index ? { ...s, body: e.target.value } : s))); }}
                placeholder={sectionPrompt(section.heading)}
              />
              <p className="mt-1 text-2xs text-ink-3">{section.body.length.toLocaleString()} characters</p>
              {sectionAi[index] && (
                <div className="mt-3 space-y-2">
                  <AiResult output={sectionAi[index].output} meta={sectionAi[index].meta} primaryKey="draft" />
                  <div className="flex flex-wrap gap-2">
                    {typeof sectionAi[index].output.draft === 'string' && (
                      <Button size="xs" variant="soft" onClick={() => { const text = String(sectionAi[index].output.draft); setSections((prev) => prev.map((sec, i) => (i === index ? { ...sec, body: text } : sec))); }}>Use this text</Button>
                    )}
                    <Button size="xs" variant="ghost" onClick={() => setSectionAi((prev) => { const next = { ...prev }; delete next[index]; return next; })}>Dismiss</Button>
                  </div>
                </div>
              )}
            </Panel>
          ))}
          <Button onClick={() => setSections((prev) => [...prev, { heading: 'New section', body: '', source_ids: [] }])}><Plus className="h-4 w-4" />Add a section</Button>
        </div>

        <Panel title={`${chosen.length} cited ${chosen.length === 1 ? 'record' : 'records'}`} subtitle="Every claim traces to one of these. Click one to check it." action={<Button size="xs" variant="ghost" onClick={() => setPicker(true)} data-tutorial="package-cite">Choose</Button>}>
          {chosen.length === 0 ? (
            <EmptyState title="Nothing cited yet" description="Pick the records this report is built from. A report cannot be saved without them." action={<Button onClick={() => setPicker(true)}>Choose records</Button>} />
          ) : (
            <ul className="space-y-2">
              {chosen.map((s) => {
                const moved = versions[s.id] != null && versions[s.id] !== s.version;
                return (
                  <li key={s.id} className={cn('rounded-md border px-3 py-2 text-sm', moved ? 'border-warn/50 bg-warn/5' : 'border-line')}>
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <button type="button" onClick={() => setPeek(s)} title="Check this entry" className="block w-full truncate rounded-sm text-left font-medium text-ink underline-offset-2 hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{s.title}</button>
                        <span className="block text-xs text-ink-3">
                          <DateText value={s.date} />
                          {s.quantity != null ? ` · ${formatNumber(s.quantity)} ${s.unit_label || ''}` : ''}
                          {s.dollar_amount != null ? ` · ${formatDollars(s.dollar_amount)} ${s.dollar_type || ''}` : ''}
                        </span>
                      </span>
                      <Button size="xs" variant="ghost" onClick={() => toggle(s.id)} aria-label={`Remove ${s.title}`}><X className="h-3.5 w-3.5" /></Button>
                    </span>
                    {moved && <span className="mt-1 block text-2xs text-warn">This changed after you cited it.</span>}
                  </li>
                );
              })}
            </ul>
          )}
          <Field label="What changed in this revision" className="mt-4">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tightened the mission section" />
          </Field>
        </Panel>
      </div>

      <Dialog
        open={picker} onOpenChange={setPicker} title="Choose the records this report cites" size="lg"
        description="Only records belonging to the person this report is about, inside its period."
        footer={<Button variant="primary" onClick={() => setPicker(false)}>Use {selected.size} selected</Button>}
      >
        {sources.length === 0 ? (
          <EmptyState title="Nothing in this period" description="Nothing you logged is dated inside this report’s period. Log the work first, or start a new report for a wider period." />
        ) : (
          <ul className="divide-y divide-line">
            {sources.map((s) => (
              <li key={s.id}>
                <label className="flex cursor-pointer items-start gap-3 px-1 py-2.5 hover:bg-surface-2">
                  <input type="checkbox" className="mt-1" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{s.title}</span>
                    <span className="block text-xs text-ink-3">
                      {s.table} · <DateText value={s.date} />
                      {s.quantity != null ? ` · ${formatNumber(s.quantity)} ${s.unit_label || ''}` : ''}
                      {s.dollar_amount != null ? ` · ${formatDollars(s.dollar_amount)} ${s.dollar_type || ''}` : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </Dialog>

      <CitedEntry source={peek} citedVersion={peek ? versions[peek.id] : undefined} onClose={() => setPeek(null)} />

      <Dialog
        open={history} onOpenChange={setHistory} title="Revision history" size="md"
        description="Each revision is kept as it was saved, with the facts it was built from."
        footer={<Button variant="ghost" onClick={() => setHistory(false)}>Close</Button>}
      >
        {revisions.length === 0 ? (
          <EmptyState title="No revisions yet" description="Save one to start the history." />
        ) : (
          <ul className="space-y-2">
            {revisions.map((r) => (
              <li key={r.revision} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">Revision {r.revision}</span>
                  <span className="block text-xs text-ink-3">
                    {r.first_name} {r.last_name} · <DateText value={r.created_at} />
                    {r.note ? ` · ${r.note}` : ''}
                  </span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => exportRevision(r.revision)}><Download className="h-3.5 w-3.5" />Export</Button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );
}

/** What the cited-entry drawer shows. Each kind of entry carries some of these fields, and the drawer lists the ones it has. */
type CitedFields = Pick<BaseRecord, 'updated_at' | 'version'>
  & Partial<Pick<Activity, 'date' | 'quantity' | 'unit_label' | 'dollar_amount' | 'dollar_type' | 'result' | 'system' | 'organization' | 'category' | 'notes'>>
  & Partial<Pick<Training, 'hours' | 'provider'>> & Partial<Pick<Counseling, 'strengths' | 'improvements' | 'goals_set'>> & Partial<Pick<Award, 'citation'>>;

/** A cited entry as it stands now, opened beside the writing so checking a fact never loses a word. */
function CitedEntry({ source, citedVersion, onClose }: { source: SourceSnapshot | null; citedVersion?: number; onClose: () => void }) {
  const { data: r, isPending, error } = useQuery<CitedFields>({
    queryKey: source ? keys.record(source.table, source.id) : ['record', 'none'],
    queryFn: () => api.getRecord(source!.table, source!.id),
    enabled: Boolean(source),
    retry: false,
  });
  const changed = r && citedVersion != null && Number(r.version) !== citedVersion;
  return (
    <Dialog
      open={Boolean(source)} onOpenChange={(o) => { if (!o) onClose(); }} variant="drawer"
      title={source?.title || 'Cited entry'}
      description="The entry as it stands now. What you have written stays as it is."
      footer={<>
        {source?.table === 'activities' && <Button asChild variant="ghost"><a href={`/records/${source.id}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" />Open the full entry</a></Button>}
        <Button variant="primary" onClick={onClose}>Back to writing</Button>
      </>}
    >
      {isPending ? <Skeleton className="h-48" /> : error || !r ? (
        <EmptyState title="That entry is not available" description={api.errorText(error) || 'It may have been deleted since you cited it.'} />
      ) : (
        <>
          {changed && (
            <p className="mb-3 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />This changed after you cited it. Saving will ask you to read the new facts first.
            </p>
          )}
          <DescriptionList items={[
            ['Date', r.date ? <DateText value={r.date} /> : null],
            ['Quantity', r.quantity != null ? `${formatNumber(r.quantity)} ${r.unit_label || ''}`.trim() : null],
            ['Value', r.dollar_amount != null ? `${formatDollars(r.dollar_amount)}${r.dollar_type ? ` · ${r.dollar_type}` : ''}` : null],
            ['Result', r.result],
            ['System', r.system],
            ['Organization', r.organization],
            ['Category', r.category],
            ['Hours', r.hours],
            ['Provider', r.provider],
            ['Strengths', r.strengths],
            ['To improve', r.improvements],
            ['Goals set', r.goals_set],
            ['Citation', r.citation],
            ['Notes', r.notes ? <span className="whitespace-pre-wrap">{r.notes}</span> : null],
          ]} />
          <p className="mt-3 text-2xs text-ink-3">Updated <DateText value={r.updated_at} /> · version {r.version}</p>
        </>
      )}
    </Dialog>
  );
}
