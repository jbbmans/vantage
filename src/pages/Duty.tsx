import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Upload, ShieldCheck, ArrowRightLeft, ChevronDown, ChevronUp, ClipboardCheck, SearchX } from 'lucide-react';
import { PageHeader, Button, EmptyState, Badge, Field, Select, Stat, Segmented, Skeleton } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { Table } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { OnlyItsRecord } from '@/components/ModuleGate';
import { RefreshFailed } from '@/components/PagedList';
import { useModulesOff } from '@/lib/useNav';
import { TimeframeText } from '@/components/Timeframe';
import RecordImportDialog from '@/components/RecordImportDialog';
import DownloadMenu, { categoryDownloads } from '@/components/DownloadMenu';
import DutyDialog, { DUTY_TONE } from '@/components/DutyDialog';
import { ApprovedPoints, DutyReviewActions } from '@/components/DutyReview';
import { canBinDuty, canCorrectDuty, useDutyCandidates, useKeepAsActivity, type Identity } from '@/lib/queries';
import * as api from '@/lib/api';
import { formatNumber } from '../../shared/metrics';
import { DUTY_STATUS_LABELS, formatHours, type DutyCandidate } from '../../shared/duty';
import { formatStamp, timeAgo } from '@/lib/utils';
import type { Duty as DutyRow } from '../../shared/types';
import { PANEL, rowTitleId, tabId, type Who } from './duty/common';
import { useDutyPage } from './duty/useDutyPage';
import { DutyFilters } from './duty/DutyFilters';
import { DutyViewDialog } from './duty/DutyViewDialog';

const SHOWN = 5;
/** The server counts a tab up to this many and says "more than" past it (DUTY_COUNTED in server/services/duties.ts). */
const COUNTED = 1000;

/** What each tab's table is called: its caption, and the name of its scroller on a narrow screen. */
const TAB_CAPTION: Record<api.DutyTab, string> = { mine: 'Your duty', recorded: 'Duty you recorded for your Marines', units: 'Duty in your units' };
const counted = (n: number, more = false) => (more ? `${formatNumber(COUNTED)}+` : formatNumber(n));
const rounded = (n: number) => formatNumber(Math.round(n * 100) / 100);

/**
 * Records → Duty (ADR-0023, ADR-0024): the duty a Marine stood, each with its type, times, what it ran
 * to, the points the Unit Instance's scoring gave it and the points it was approved for, where it stands with its
 * reviewers, and the activities that read like duty for their owner to move here. A leader also sees the duty they
 * recorded for their Marines and what their units hold, and a reviewer the duty waiting for their decision. Each tab is
 * read a page at a time, newest first, and the totals come from all of the reader's duty, never from the page open.
 */
export default function Duty() {
  const {
    place, toast, identity, me, setOpenId, setWho, range, custom, unit, setUnit, status, setStatus, queueUnit, setQueueUnit, summary, tabs, queue, reviewer,
    waiting, whoShown, listWho, filtered, list, rows, first, del, restore, form, setForm, setView, confirm, setConfirm, importing, setImporting, queueRows,
    queueRegion, setDecided, showMore, opened, openFailed, opening, viewed, goTo, refreshView, openSaved, editViewed, onView, onEdit, onDelete, clearFilters, own, queueTotal, showTabs,
    panel, unitChoices, showFilters, queueChoices, queueUnitGone, queueUnitName,
  } = useDutyPage();
  // Reached while Duty is off only by a link to one duty: that duty, and none of the page's own (ADR-0079).
  const offered = !useModulesOff().has('duty');
  const pendingValue = <><span aria-hidden>–</span><span className="sr-only">Loading</span></>;

  return (
    <div className="page">
      {offered && <>
      <PageHeader eyebrow={place.group} title="Duty" lede="Duty you stood, scored by your unit and counted once a reviewer approves it.">
        <Button variant="primary" onClick={() => setForm({ kind: 'new' })} data-tutorial="duty-record"><Plus className="h-4 w-4" />Record duty</Button>
        <Button onClick={() => setImporting(true)}><Upload className="h-4 w-4" />Import</Button>
        <DownloadMenu label="Export" choices={categoryDownloads('duty')} data-tutorial="export-category" />
      </PageHeader>

      {summary.isError && !summary.data ? <QueryFailure className="card mb-4" error={summary.error} what="Your duty totals" onRetry={() => summary.refetch()} /> : own && !own.duties && !own.pending && !own.returned ? null : (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-tutorial="duty-totals">
          <Stat label="Duty stood" value={own ? formatNumber(own.duties) : pendingValue} hint={own ? (own.duties === 1 ? 'one entry' : `${formatNumber(own.duties)} entries`) : undefined} />
          <Stat label="Hours" value={own ? rounded(own.hours) : pendingValue} />
          <Stat label="Approved points" value={own ? rounded(own.approved_points) : pendingValue} hint={own ? `${rounded(own.calculated_points)} calculated` : undefined} />
          <Stat label="Awaiting review" value={own ? formatNumber(own.pending) : pendingValue} hint={own?.returned ? `${formatNumber(own.returned)} returned to you` : undefined} tone={own?.returned ? 'warn' : undefined} />
        </div>
      )}

      <DutySuggestions onRecord={(activity) => setForm({ kind: 'move', activity })} />
      </>}

      {openFailed && (
        <section aria-label="The duty this link opens" className="card mb-3">
          <QueryFailure className="" error={opened.error} what="This duty" onRetry={() => opened.refetch()} />
          <p className="flex justify-center border-t border-line px-5 py-2"><Button size="sm" variant="ghost" onClick={() => setOpenId('')}>Dismiss</Button></p>
        </section>
      )}

      {!offered ? <OnlyItsRecord id="duty" opening={opening} /> : <>
      {whoShown !== 'review' && queue.isError && !queue.data && (
        <QueryFailure className="card mb-3" error={queue.error} what="Duty waiting for your review" onRetry={() => queue.refetch()} />
      )}
      {reviewer && whoShown !== 'review' && queueTotal > 0 && (
        <section aria-label="Duty waiting for your review" className="card mb-3 flex flex-wrap items-center justify-between gap-3 px-5 py-3">
          <p className="min-w-0 text-sm text-ink"><ClipboardCheck className="mr-1.5 inline h-4 w-4 text-accent" aria-hidden /><span className="font-medium">{queueTotal === 1 ? 'One duty is waiting for your review' : `${formatNumber(queueTotal)} duties are waiting for your review`}</span>{waiting[0]?.submitted_at ? <span className="text-ink-3"> · the longest since {timeAgo(waiting[0].submitted_at)}</span> : null}</p>
          <Button size="sm" variant="soft" onClick={() => setWho('review')}>Review {queueTotal === 1 ? 'it' : 'them'}</Button>
        </section>
      )}

      {showTabs && (
        <div className="mb-3">
          <Segmented<Who> label="Whose duty" value={whoShown} onChange={(v) => setWho(v === 'mine' ? '' : v)}
            options={[
              { value: 'mine' as Who, label: `Yours (${counted(tabs?.mine ?? 0)})`, id: tabId('mine'), controls: PANEL },
              ...(tabs && tabs.recorded > 0 ? [{ value: 'recorded' as Who, label: `Recorded by you (${counted(tabs.recorded)})`, id: tabId('recorded'), controls: PANEL }] : []),
              ...(tabs && tabs.units > 0 ? [{ value: 'units' as Who, label: `Your units (${counted(tabs.units, tabs.units_more)})`, id: tabId('units'), controls: PANEL }] : []),
              ...(reviewer || whoShown === 'review' ? [{ value: 'review' as Who, label: `To review (${formatNumber(queueTotal)})`, id: tabId('review'), controls: PANEL, 'data-tutorial': 'duty-review-tab' }] : []),
            ]} />
        </div>
      )}

      {showFilters && <DutyFilters range={range} custom={custom} unitChoices={unitChoices} unit={unit} setUnit={setUnit} status={status} setStatus={setStatus} />}

      {/* Each view's card is what focus falls back to after a decision. It stays a direct child of the page, as every
          section is: a wrapper here would let the table's screen-reader-only header widen the page on a phone. */}
      {whoShown === 'review' ? (queue.isPending ? <div {...panel}><Skeleton className="h-48" /></div> : queue.isError && !queue.data ? (
        <div {...panel}><QueryFailure error={queue.error} what="Duty waiting for your review" onRetry={() => queue.refetch()} /></div>
      ) : (
        <div ref={queueRegion} tabIndex={-1} {...panel} className="card outline-none" style={{ overflow: 'hidden' }}>
          <RefreshFailed list={queue} className="border-b border-line px-5 py-2" />
          {(queueChoices.length > 1 || queueUnit) && (
            <div className="border-b border-line px-5 py-3">
              <Field label="Unit" className="sm:max-w-xs">
                <Select className="w-full" value={queueUnit || 'all'} onValueChange={(v) => setQueueUnit(v === 'all' ? '' : v)}
                  options={[{ value: 'all', label: 'All units' }, ...queueChoices.map((u) => ({ value: u.id, label: `${u.name} (${formatNumber(u.count)})` })),
                    ...(queueUnitGone ? [{ value: queueUnit, label: `${queueUnitName} (0)` }] : [])]} />
              </Field>
            </div>
          )}
          {waiting.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title="Nothing is waiting for your review"
              description="Duty submitted in the units where you review it shows here, the longest-waiting first. Your own duty is another reviewer’s to decide." />
          ) : (
            <>
              {/* The duty leads, so a phone shows what it is and whose before the table scrolls; it opens with every decision. */}
              <Table label="Duty waiting for your review" minWidth={900} head={<><th scope="col">Duty</th><th scope="col" className="w-32">Waiting since</th><th scope="col" className="w-44">When</th><th scope="col" className="w-20 text-right">Hours</th><th scope="col" className="w-24 text-right">Calculated</th><th scope="col" className="w-[17rem]"><span className="sr-only">Decide</span></th></>}>
                {waiting.map((r, i) => (
                  <tr key={r.id}>
                    <td className="min-w-[11rem]">
                      <button type="button" ref={(el) => { if (el) queueRows.current.set(r.id, el); else queueRows.current.delete(r.id); }} className="text-left font-medium text-ink hover:underline" onClick={() => setView(r)}>{r.title || r.duty_type_name || 'Duty'}</button>
                      <span className="block text-xs text-ink-3">{[r.subject_name, r.title ? r.duty_type_name : null, r.recorder_name && r.recorded_by !== r.user_id ? `recorded by ${r.recorded_by === me ? 'you' : r.recorder_name}` : null, r.frozen_at ? 'its Marine has left the unit' : null].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="text-xs"><span className="block text-ink">{timeAgo(r.submitted_at)}</span><time dateTime={r.submitted_at} className="fig block text-2xs text-ink-3">{formatStamp(r.submitted_at)}</time></td>
                    <td className="text-xs"><TimeframeText table="duties" row={r} /></td>
                    <td className="fig text-right text-xs">{formatHours(r.hours)}</td>
                    <td className="fig text-right text-xs">{r.calculated_points == null ? <span className="text-ink-3">None</span> : formatNumber(r.calculated_points)}{r.scoring_version != null && <span className="block text-2xs text-ink-3">version {r.scoring_version}</span>}</td>
                    <td><DutyReviewActions row={r} me={me} brief className="flex items-center justify-end gap-1 whitespace-nowrap"
                      onDone={(saved) => { if (saved.approval_status !== 'pending') setDecided({ id: r.id, next: (waiting[i + 1] ?? waiting[i - 1])?.id ?? null }); }} /></td>
                  </tr>
                ))}
              </Table>
              {(queue.data?.total ?? 0) > waiting.length && <p className="border-t border-line px-5 py-2 text-2xs text-ink-3">Showing the {formatNumber(waiting.length)} longest-waiting of {formatNumber(queue.data!.total)}. The rest show as these are decided, or narrow the queue to a unit.</p>}
              {!queueUnit && queueChoices.length > 1 && <p className="border-t border-line px-5 py-2 text-2xs text-ink-3">Waiting in {queueChoices.map((u) => `${u.name} (${formatNumber(u.count)})`).join(', ')}.</p>}
            </>
          )}
        </div>
      )) : list.isPending ? <div {...panel}><Skeleton className="h-48" /></div> : list.isError && !list.data ? (
        <div {...panel}><QueryFailure error={list.error} what={TAB_CAPTION[listWho]} onRetry={() => list.refetch()} /></div>
      ) : rows.length === 0 && !list.hasNextPage ? (
        <div {...panel} className="card"><RefreshFailed list={list} className="border-b border-line px-5 py-2" />{filtered ? (
          <EmptyState icon={SearchX} title="No duty matches" description="Nothing in this list is in that period, unit or status. Widen what it shows."
            action={<Button onClick={clearFilters}>Show all</Button>} />
        ) : (
          <EmptyState icon={ShieldCheck} title="No duty recorded"
            description="Record a duty once you have stood it. A reviewer approves its points."
            action={<Button variant="primary" onClick={() => setForm({ kind: 'new' })}>Record duty</Button>} />
        )}</div>
      ) : (
        <div {...panel} className="card" style={{ overflow: 'hidden' }}>
          <RefreshFailed list={list} className="border-b border-line px-5 py-2" />
          <Table label={TAB_CAPTION[listWho]} minWidth={760} head={<><th scope="col" className="w-44">When</th><th scope="col">Duty</th><th scope="col" className="w-20 text-right">Hours</th><th scope="col" className="w-24 text-right">Calculated</th><th scope="col" className="w-24 text-right">Approved</th><th scope="col" className="w-28">Status</th><th scope="col" className="w-44"><span className="sr-only">Actions</span></th></>}>
            {rows.map((r) => <DutyTableRow key={r.id} row={r} me={me} identity={identity} onView={onView} onEdit={onEdit} onDelete={onDelete} />)}
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2">
            <p role="status" className="text-xs text-ink-3">{first?.total != null ? `Showing ${formatNumber(rows.length)} of ${first.total_more ? `more than ${formatNumber(COUNTED)}` : formatNumber(Math.max(first.total, rows.length))}, newest first.` : `Showing ${formatNumber(rows.length)}, newest first.`}</p>
            {list.hasNextPage && <Button size="sm" onClick={showMore} loading={list.isFetchingNextPage}>{list.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>}
          </div>
          {list.isFetchNextPageError && <p className="border-t border-line px-5 py-2 text-xs text-bad" role="alert">More duty could not load. {api.errorText(list.error)}</p>}
        </div>
      )}
      </>}

      <DutyViewDialog viewed={viewed} identity={identity} setView={setView} setOpenId={setOpenId} editViewed={editViewed} goTo={goTo} refreshView={refreshView} />

      <DutyDialog mode={form} open={Boolean(form)} onOpenChange={(o) => { if (!o) setForm(null); }} onSaved={openSaved} />
      <RecordImportDialog open={importing} onOpenChange={setImporting} />
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title="Delete this duty?" body="You can undo right after. It is removed for good after 30 days."
        onConfirm={async () => { const r = confirm!; try { await del.mutateAsync(r.id); setView((v) => (v?.id === r.id ? null : v)); toast.success('Deleted.', { label: 'Undo', onClick: () => restore.mutateAsync(r.id).then(() => toast.success('Restored.')).catch((e) => toast.error(api.errorText(e))) }); } catch (e) { toast.error(api.errorText(e)); } }} />
    </div>
  );
}

/**
 * One duty in a tab's table. Kept apart, with its handlers fixed for the page's life, so opening a duty or loading the
 * next page draws only the rows that changed. Its title names the duty for the buttons beside it, which would otherwise
 * be a column of identical "View" and "Delete" to a screen reader.
 */
const DutyTableRow = memo(function DutyTableRow({ row: r, me, identity, onView, onEdit, onDelete }: {
  row: DutyRow; me?: string; identity?: Identity; onView: (r: DutyRow) => void; onEdit: (r: DutyRow) => void; onDelete: (r: DutyRow) => void;
}) {
  // As the server decides (canEdit in server/authz/records.ts): decided duty stays as decided; duty a leader recorded is
  // theirs to correct, never its Marine's; a records manager corrects what is in their unit. Only whoever recorded a
  // duty bins it: a reviewer rejects it, with a reason.
  const editable = canCorrectDuty(identity, r);
  const binnable = canBinDuty(identity, r);
  const titled = rowTitleId(r.id);
  return (
    <tr>
      <td className="text-xs"><TimeframeText table="duties" row={r} /></td>
      <td>
        <button type="button" id={titled} className="text-left font-medium text-ink hover:underline" onClick={() => onView(r)}>{r.title || r.duty_type_name || 'Duty'}</button>
        <span className="block text-xs text-ink-3">{[r.title ? r.duty_type_name : null, r.user_id !== me ? r.subject_name : null, r.recorder_name && r.recorded_by !== r.user_id ? `recorded by ${r.recorded_by === me ? 'you' : r.recorder_name}` : null].filter(Boolean).join(' · ')}</span>
      </td>
      <td className="fig text-right text-xs">{formatHours(r.hours)}</td>
      <td className="fig text-right text-xs">{r.calculated_points == null ? <span className="text-ink-3">None</span> : formatNumber(r.calculated_points)}{r.scoring_version != null && <span className="block text-2xs text-ink-3">version {r.scoring_version}</span>}</td>
      <td className="fig text-right text-xs"><ApprovedPoints row={r} /></td>
      <td><Badge tone={DUTY_TONE[r.approval_status]}>{DUTY_STATUS_LABELS[r.approval_status]}</Badge></td>
      <td className="whitespace-nowrap text-right">
        <Button size="xs" variant="ghost" onClick={() => onView(r)} aria-describedby={titled} data-tutorial="duty-view">View</Button>
        {editable && <Button size="xs" variant="ghost" onClick={() => onEdit(r)} aria-describedby={titled}>{r.approval_status === 'returned' ? 'Correct' : 'Edit'}</Button>}
        {binnable && <Button size="xs" variant="ghost" onClick={() => onDelete(r)} aria-describedby={titled}>Delete</Button>}
      </td>
    </tr>
  );
});


/** The person's activities that read like duty they stood, each theirs to record as duty or keep as an activity. */
function DutySuggestions({ onRecord }: { onRecord: (a: DutyCandidate) => void }) {
  const toast = useToast();
  const { data } = useDutyCandidates();
  const keep = useKeepAsActivity();
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const candidates = data?.candidates ?? [];
  if (!candidates.length) return null;
  const total = data?.total ?? candidates.length;
  const list = all ? candidates : candidates.slice(0, SHOWN);
  const keepIt = async (c: DutyCandidate) => {
    try { await keep.mutateAsync(c.id); toast.success('Kept as an activity. It will not be suggested again.'); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  return (
    <section aria-labelledby="duty-suggestions" className="card mb-3">
      <div className="flex items-start justify-between gap-3 px-5 py-3.5">
        <div className="min-w-0">
          <h2 id="duty-suggestions" className="text-md font-semibold text-ink">{total === 1 ? 'One of your activities reads like duty you stood' : `${total} of your activities read like duty you stood`}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">Duty has a record of its own now. Record the ones that really were duty, with their type and times, and keep the rest as activities. Nothing moves unless you choose it, and a move can be undone.</p>
        </div>
        <Button size="xs" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="duty-suggestions-list">{open ? <><ChevronUp className="h-3.5 w-3.5" />Hide</> : <><ChevronDown className="h-3.5 w-3.5" />Show</>}</Button>
      </div>
      <div id="duty-suggestions-list" hidden={!open}>
        <ul className="divide-y divide-line border-t border-line">
          {list.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2.5">
              <span className="min-w-0 flex-1 basis-60">
                <Link id={`duty-suggestion-${c.id}`} to={`/records/${c.id}`} className="block truncate text-sm font-medium text-ink hover:underline">{c.title}</Link>
                <span className="block text-xs text-ink-3"><TimeframeText table="activities" row={c} /></span>
              </span>
              <span className="flex shrink-0 gap-1">
                <Button size="xs" variant="soft" onClick={() => onRecord(c)} aria-describedby={`duty-suggestion-${c.id}`} data-tutorial="duty-suggestion-record"><ArrowRightLeft className="h-3.5 w-3.5" />Record as duty</Button>
                <Button size="xs" variant="ghost" onClick={() => keepIt(c)} loading={keep.isPending && keep.variables === c.id} aria-describedby={`duty-suggestion-${c.id}`}>Keep as activity</Button>
              </span>
            </li>
          ))}
        </ul>
        {candidates.length > SHOWN && !all && <p className="border-t border-line px-5 py-2"><Button size="xs" variant="ghost" onClick={() => setAll(true)}>Show all {candidates.length}</Button></p>}
        {total > candidates.length && <p className="border-t border-line px-5 py-2 text-2xs text-ink-3">Showing the newest {candidates.length} of {total}.</p>}
      </div>
    </section>
  );
}
