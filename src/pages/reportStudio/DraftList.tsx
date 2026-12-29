import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, FileText, Plus } from 'lucide-react';
import { Button, Field, Input, Badge, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import { DateText, PageShell } from '@/components/common';
import { invalidateDomains, useIdentity, useReportDrafts } from '@/lib/queries';
import * as api from '@/lib/api';
import { stillWaiting } from '@/lib/nextPage';
import { usePending } from '@/lib/useAct';
import { rangeForPeriod, dayKey } from '../../../shared/metrics';
import { CUSTOM_PERIOD, rangeLabel, rangeProblems } from '../../../shared/dateRange';
import { REPORT_LIMITS } from '../../../shared/api/misc';
import DateRangePicker from '@/components/DateRangePicker';
import { timeAgo } from '@/lib/utils';
import { calendarNow } from '@/lib/calendar';
import { usePlace } from '@/lib/place';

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
const presetSpan = (period: string) => { const r = rangeForPeriod(period, calendarNow()); return { from: dayKey(r.start), to: dayKey(r.end) }; };
/** Custom dates start from the days the preset before them covered. */
const studioSeed = (previous: string) => presetSpan(STUDIO_PERIODS.some((p) => p.value === previous) ? previous : 'fiscalQuarter');

export function DraftList({ onOpen, embedded }: { onOpen: (id: string) => void; embedded?: boolean }) {
  const place = usePlace();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const drafts = useReportDrafts();
  const list = useMemo(() => (drafts.data?.pages ?? []).flatMap((p) => p.drafts), [drafts.data]);
  // The last page takes its button away, so the keyboard is left on the count that says the list is whole.
  const count = useRef<HTMLParagraphElement>(null);
  const more = async () => {
    const waiting = stillWaiting();
    const next = await drafts.fetchNextPage();
    if (waiting() && !next.hasNextPage && !next.isError) count.current?.focus();
  };
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [choice, setChoice] = useState<{ period: string; from?: string; to?: string }>({ period: 'fiscalQuarter' });
  const [during, busy] = usePending(creating);
  // What the server said about the days, by the picker's field, until they change.
  const [dayErrors, setDayErrors] = useState<{ from?: string; to?: string }>({});

  // The days Start sends are the ones on screen: a preset's, or the custom days exactly as typed, checked by the same
  // rule the server applies, so Start waits while they are wrong.
  const custom = choice.period === CUSTOM_PERIOD;
  const days = useMemo(() => (custom ? { from: choice.from ?? '', to: choice.to ?? '' } : presetSpan(choice.period)), [custom, choice]);
  const problem = custom ? rangeProblems(days.from, days.to, { required: true }) : null;
  const named = custom ? (problem ? 'Custom dates' : rangeLabel(days.from, days.to)) : rangeForPeriod(choice.period).label;
  const choose = (next: { period: string; from?: string; to?: string }) => { setChoice(next); setDayErrors({}); };

  const create = () => during(async (here) => {
    if (problem) return;
    const called = title.trim() || `${named} input`;
    try {
      const draft = await api.createReportDraft({ title: called, period_start: days.from, period_end: days.to });
      // A new package is a draft waiting on its author: Drafts, the menu count and Today list it (ADR-0030).
      invalidateDomains(qc, 'report');
      setTitle((now) => (now === title ? '' : now));
      // Closed before the answer, it is in the list and opens from there or from here, not over what is on screen since.
      if (here()) { setCreating(false); onOpen(draft.id); }
      else toast.success(`Started ${called}.`, { label: 'Open', onClick: () => navigate(`/reports?open=${encodeURIComponent(draft.id)}`) });
    } catch (e) {
      const fields = e instanceof api.ApiError ? e.fieldErrors : null;
      if (here() && (fields?.period_start || fields?.period_end)) setDayErrors({ from: fields.period_start, to: fields.period_end });
      else toast.error(api.errorText(e));
    }
  });

  return (
    <PageShell
      embedded={embedded}
      eyebrow={place.group}
      title="Write a JEPES or FITREP report"
      lede="Each saved version records which facts it was built from. Exporting hands over exactly what was reviewed."
      actions={<Button variant="primary" onClick={() => setCreating(true)} data-tutorial="package-new"><Plus className="h-4 w-4" />New report</Button>}
    >

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {drafts.isPending ? <Skeleton className="h-40" /> : drafts.isError && !list.length ? <QueryFailure error={drafts.error} what="Your reports" onRetry={() => drafts.refetch()} /> : list.length === 0 ? (
            <div className="card"><EmptyState icon={FileText} title="No reports yet" description="Start one for the period you are reporting on, then pull in the records it should cite." action={<Button variant="primary" onClick={() => setCreating(true)}>New report</Button>} /></div>
          ) : (
            <>
            <ul className="space-y-2" aria-label="Reports">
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
              <p ref={count} tabIndex={-1} role="status" className="text-xs text-ink-3">{drafts.hasNextPage ? `Showing the ${list.length} most recently changed.` : `${list.length} report${list.length === 1 ? '' : 's'}.`}</p>
              {drafts.hasNextPage ? <Button size="sm" onClick={more} loading={drafts.isFetchingNextPage}>{drafts.isFetchNextPageError ? 'Try again' : 'Show more'}</Button> : null}
            </div>
            </>
          )}
        </div>
        {/* What a report is for, beside the list, so a first visit is not a blank page with one button. */}
        <aside className="card self-start p-5" aria-labelledby="package-how">
          <h2 id="package-how" className="text-md font-semibold text-ink">How a report works</h2>
          <ol className="mt-3 space-y-3 text-sm text-ink-2">
            {[
              ['Choose the period', 'and the records the report should cite.'],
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
        description="Name it and pick the period it covers. The title can change later; the period stays as you set it here, and only records with at least one day inside it can be cited."
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={Boolean(problem)} onClick={create}>Start</Button></>}
      >
        <Field label="Title"><Input autoFocus value={title} maxLength={REPORT_LIMITS.title} onChange={(e) => setTitle(e.target.value)} placeholder={`${named} input`} /></Field>
        <Field label="Period" hint={custom ? undefined : `${days.from} to ${days.to}`}>
          <DateRangePicker stacked everyEdit presets={STUDIO_PERIODS} seed={studioSeed} value={choice} errors={dayErrors} onChange={choose} className="w-full" />
        </Field>
      </Dialog>
    </PageShell>
  );
}
