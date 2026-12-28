import { lazy, Suspense, useId } from 'react';
import { Link } from 'react-router-dom';
import { Plus, GraduationCap, Award as AwardIcon, MessageSquare, CheckCircle2, ArrowRightLeft, Upload, Printer } from 'lucide-react';
import { PageHeader, Button, Field, Input, Select, Textarea, EmptyState, NumberInput, Segmented } from '@/components/ui/primitives';
import { Figures, type Figure } from '@/components/ui/Figures';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import RecordDialog, { missing } from '@/components/RecordDialog';
import { DraftStrip } from '@/components/FormDrafts';
import { CourseCodeText, CourseLookupPanel, CourseMark, TrainingCourse, courseMarks, useCourseLookup } from '@/components/Course';
import { AmendDialog, CounselingActions, CounselingDialog, CounselingHistory, CounselingPreview, CounselingStatus, counselingDownloads, counselingStanding, emptyCounseling, openCounselingPrint } from '@/components/Counseling';
import { Discussion } from '@/components/Comments';
import VisibilityPicker from '@/components/VisibilityPicker';
import MoveRecordDialog from '@/components/MoveRecordDialog';
import RecordLineage from '@/components/RecordLineage';
import { Attachments } from '@/components/Attachments';
import DownloadMenu, { categoryDownloads, recordDownloads } from '@/components/DownloadMenu';
import RecordImportDialog from '@/components/RecordImportDialog';
import { AiAction, AiResult } from '@/components/AiPanel';
import { DateText, StatusBadge, onText, Table, DescriptionList } from '@/components/common';
import { TimeframeFields, TimeframeText, timeframeCheck, timeframeDraft } from '@/components/Timeframe';
import { QueryFailure } from '@/components/QueryFailure';
import { EmptyList, PagedFooter, RefreshFailed } from '@/components/PagedList';
import { can } from '@/lib/queries';
import { useModulesOff } from '@/lib/useNav';
import { OnlyItsRecord } from '@/components/ModuleGate';
import * as api from '@/lib/api';
import { TRAINING_TYPES, TRAINING_STATUS, AWARD_TYPES, AWARD_STATUS, AWARD_NAMES } from '../../shared/constants';
import { formatDate, formatNumber } from '../../shared/metrics';
import { formatTimeframe } from '../../shared/timeframe';
import { PERMISSIONS } from '../../shared/permissions';
import type { Training } from '../../shared/types';
import type { CourseEntry } from '../../shared/courses';
import { counselorWritten } from '../../shared/counseling';
import { formatStamp, humanize } from '@/lib/utils';
import { Skeleton } from '@/components/ui/primitives';
import type { ModuleId } from '../../shared/modules';
import { emptyAward, emptyTraining, type AwardDraft, type TrainingDraft } from './career/drafts';
import { recordedByOther, rowFocus } from './career/common';
import { useCareerPage } from './career/useCareerPage';

const CareerPlan = lazy(() => import('./CareerPlan'));
/** The export category of each page's records (shared/recordTransfer.ts). */
const SECTION: Partial<Record<CareerSection, string>> = { training: 'trainings', awards: 'awards', counseling: 'counselings' };

/** How much evidence a training holds, as a list says it (ADR-0025). Nothing when the list did not count it. */
export const evidenceCount = (n?: number | null) => (n == null ? null : n === 0 ? <span className="text-ink-3">None</span> : <span className="fig">{n} {n === 1 ? 'file' : 'files'}</span>);

export { emptyAward, emptyTraining };

/** A training as its form edits it: what it says, never what the server worked out about it. */
export const trainingDraft = (t: Training): TrainingDraft => ({
  ...t, ...timeframeDraft(t), type: t.type || 'course', hours: t.hours ?? '', provider: t.provider || '', notes: t.notes || '', course_code: t.course_code || '', ceus: t.ceus ?? '',
  // What it held of its course when opened, and what was verified then: an edit that keeps those values keeps that (ADR-0029). The server ignores it.
  saved_course: { values: { course_code: t.course_code, title: t.title, provider: t.provider, hours: t.hours, ceus: t.ceus }, course: t.course ?? null },
});

export function TrainingFields({ d, set, errors }: { d: TrainingDraft; set: (k: any, v: unknown) => void; errors: Record<string, string> }) {
  // The course code is looked up in the approved catalogs in use (ADR-0029); each value it can verify is marked.
  const lookup = useCourseLookup(d.course_code);
  const { verified, kept } = courseMarks(d, lookup);
  const use = (m: CourseEntry) => {
    set('course_code', m.code); set('title', m.name);
    if (m.provider) set('provider', m.provider);
    if (m.hours != null) set('hours', m.hours);
    if (m.ceus != null) set('ceus', m.ceus);
  };
  return (
    <>
      <Field label={<>Course code<CourseMark field="code" value={d.course_code} verified={verified} /></>} hint="optional" error={errors.course_code}>
        <Input autoFocus value={d.course_code} onChange={onText(set, 'course_code')} maxLength={160} placeholder="CDET 8010" autoComplete="off" />
      </Field>
      <CourseLookupPanel d={d} lookup={lookup} onUse={use} kept={kept} />
      <Field label={<>Title<CourseMark field="title" value={d.title} verified={verified} /></>} required error={errors.title}><Input value={d.title} onChange={onText(set, 'title')} placeholder="Sergeants Course (distance)" /></Field>
      <TimeframeFields table="trainings" d={d} set={set} errors={errors}
        extra={<Field label="Status"><Select value={d.status} onValueChange={(v) => set('status', v)} options={TRAINING_STATUS.map((t) => ({ value: t, label: humanize(t) }))} /></Field>} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={d.type} onValueChange={(v) => set('type', v)} options={TRAINING_TYPES.map((t) => ({ value: t, label: t === 'pme' ? 'PME' : humanize(t) }))} /></Field>
        <Field label={<>Hours<CourseMark field="hours" value={d.hours} verified={verified} /></>} error={errors.hours}><NumberInput value={d.hours} onChange={onText(set, 'hours')} /></Field>
        <Field label={<>Provider<CourseMark field="provider" value={d.provider} verified={verified} /></>}><Input value={d.provider} onChange={onText(set, 'provider')} placeholder="MarineNet, CDET, college…" /></Field>
        <Field label={<>CEUs<CourseMark field="ceus" value={d.ceus} verified={verified} /></>} hint="continuing education units" error={errors.ceus}><NumberInput value={d.ceus} onChange={onText(set, 'ceus')} /></Field>
      </div>
      <Field label="Notes"><Textarea rows={2} value={d.notes} onChange={onText(set, 'notes')} /></Field>
      <VisibilityPicker value={d.visibility} unitId={d.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); }} />
    </>
  );
}

export function AwardFields({ d, set, errors, ai }: { d: AwardDraft; set: (k: any, v: unknown) => void; errors: Record<string, string>; ai?: React.ReactNode }) {
  const citationId = useId();
  return (
    <>
      <Field label="Award" required error={errors.name}><><Input autoFocus list="award-names" value={d.name} onChange={onText(set, 'name')} /><datalist id="award-names">{AWARD_NAMES.map((n) => <option key={n} value={n} />)}</datalist></></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Select value={d.type} onValueChange={(v) => set('type', v)} options={AWARD_TYPES.map((t) => ({ value: t, label: t === 'loa' ? 'Letter of Appreciation' : humanize(t) }))} /></Field>
        <Field label="Status"><Select value={d.status} onValueChange={(v) => set('status', v)} options={AWARD_STATUS.map((t) => ({ value: t, label: humanize(t) }))} /></Field>
        {/* The period the award recognizes: from its start to the award date (ADR-0018). */}
        <Field label="Period start" hint="optional" error={errors.period_start}><Input type="date" value={d.period_start} max={d.date || undefined} onChange={onText(set, 'period_start')} /></Field>
        <Field label="Period end / award date" error={errors.date}><Input type="date" value={d.date} min={d.period_start || undefined} onChange={onText(set, 'date')} /></Field>
        <Field label="Recommending official"><Input value={d.recommending_official} onChange={onText(set, 'recommending_official')} /></Field>
        <Field label="Approving authority"><Input value={d.approving_authority} onChange={onText(set, 'approving_authority')} /></Field>
        <Field label="Submitted"><Input type="date" value={d.submitted_at} onChange={onText(set, 'submitted_at')} /></Field>
        <Field label="Approved"><Input type="date" value={d.approved_at} onChange={onText(set, 'approved_at')} /></Field>
        <Field label="Presented"><Input type="date" value={d.presented_at} onChange={onText(set, 'presented_at')} /></Field>
      </div>
      {/* The visible word names the box, not its placeholder, which goes once something is typed (WCAG 2.5.3). */}
      <div><div className="mb-1.5 flex items-center justify-between"><span id={citationId} className="text-xs font-semibold text-ink-2">Citation</span>{ai}</div><Textarea aria-labelledby={citationId} rows={5} value={d.citation} onChange={onText(set, 'citation')} placeholder="For professional achievement in the superior performance of…" /></div>
      <Field label="Notes" hint="tracking numbers, routing, who has it"><Textarea rows={2} value={d.notes} onChange={onText(set, 'notes')} /></Field>
      <VisibilityPicker value={d.visibility} unitId={d.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); }} />
    </>
  );
}

/** The pages under /career. Readiness is its own page (Readiness.tsx) at /career/readiness. */
export type CareerSection = 'plan' | 'training' | 'awards' | 'counseling';
const MODULE_OF: Record<CareerSection, ModuleId> = { plan: 'careerPlan', training: 'training', awards: 'awards', counseling: 'counseling' };

const HEADINGS: Record<CareerSection, [string, string]> = {
  plan: ['Your career plan', 'Where you are headed, the next steps toward it, and what to finish before your next evaluation.'],
  training: ['Training', 'PME, MarineNet courses, certifications and college. Hours here feed your training-hour goals, your analysis and the JEPES and FITREP reports you write.'],
  awards: ['Awards', 'Recommendations in progress and awards presented, with the citation and who signed off.'],
  counseling: ['Counseling', 'Counselings you received and gave. Acknowledging one confirms you read it, not that you agree.'],
};

/**
 * One of the pages under /career: the career plan at /career, and the rest at /career/<section>. They keep their
 * addresses across groups (ADR-0016): training and the plan are Training & Development, awards and counseling Records.
 */
export default function Career({ section }: { section: CareerSection }) {
  const {
    place, toast, identity, tab, setOpenId, trainingList, awardList, counselingList, trainingPages, awardPages, counselingPages, trainings, counselings,
    trainingTotals, awardTotals, counselingTotals, delTraining, delAward, delCounseling, undoTraining,
    undoAward, undoCounseling, training, setTraining, award, setAward, counseling, setCounseling, amending, setAmending, counselingPane, setCounselingPane, view,
    setView, confirm, setConfirm, moving, setMoving, citationOut, setCitationOut, importing, setImporting, me, vis, unit, awardRows, restoreTraining, restoreAward,
    resumeTraining, resumeAward, settling, openFailed, opening, canEditRow, canMove, goTo, startMove, shownCounseling, edipiGate, editCounseling, awaitingMe, myDrafts, ceus,
    entries,
  } = useCareerPage(section);
  // The career plan says how it differs from goals and points to them, unless the Unit Instance turned goals off (ADR-0081).
  const modulesOff = useModulesOff();
  const goalsOn = !modulesOff.has('goals');
  // Reached while its module is off only by a link to one record: that record, and none of the page's own (ADR-0079).
  const offered = !modulesOff.has(MODULE_OF[tab]);
  // A page's own figures, from its own list, once there is something to count (ADR-0066): an empty list says it itself.
  const figures: Figure[] = tab === 'training' && trainingTotals?.count
    ? [{ label: 'Training hours', value: formatNumber(trainingTotals.hours), hint: `${entries(trainingTotals.count)}${ceus ? ` · ${formatNumber(ceus)} ${ceus === 1 ? 'CEU' : 'CEUs'}` : ''}` }]
    : tab === 'awards' && awardTotals && awardTotals.in_progress + awardTotals.presented > 0
      ? [{ label: 'Awards in progress', value: formatNumber(awardTotals.in_progress) }, { label: 'Presented', value: formatNumber(awardTotals.presented) }]
      : tab === 'counseling' && counselingTotals?.count
        ? [{
          label: 'Counselings', value: formatNumber(counselingTotals.count), tone: awaitingMe ? 'warn' : undefined,
          hint: awaitingMe ? `${awaitingMe === 1 ? 'one awaits' : `${awaitingMe} await`} your acknowledgement` : myDrafts ? `${myDrafts} you wrote ${myDrafts === 1 ? 'is' : 'are'} not final yet` : 'up to date',
        }]
        : [];

  return (
    <div className="page">
      {offered && <>
      <PageHeader eyebrow={place.group} title={HEADINGS[tab][0]} lede={tab === 'plan' && goalsOn ? <>{HEADINGS.plan[1]} Only you see it. A target with a figure, or one a leader assigns, goes in <Link to="/goals" className="link">Goals</Link>.</> : HEADINGS[tab][1]}>
        {tab === 'training' && <Button variant="primary" onClick={() => setTraining(emptyTraining(vis, unit))} data-tutorial="training-new"><Plus className="h-4 w-4" />New training</Button>}
        {tab === 'awards' && <Button variant="primary" onClick={() => setAward(emptyAward(vis, unit))}><Plus className="h-4 w-4" />New award</Button>}
        {tab === 'counseling' && <Button variant="primary" onClick={() => setCounseling({ draft: emptyCounseling(vis, unit) })}><Plus className="h-4 w-4" />New counseling</Button>}
        {SECTION[tab] && <><Button onClick={() => setImporting(true)}><Upload className="h-4 w-4" />Import</Button><DownloadMenu label="Export" choices={categoryDownloads(SECTION[tab]!)} data-tutorial="export-category" /></>}
      </PageHeader>
      {tab === 'plan' && <Suspense fallback={<Skeleton className="h-64" />}><CareerPlan /></Suspense>}
      {figures.length > 0 && <Figures className="mb-5" items={figures} />}

      {tab === 'training' && <DraftStrip kind="training" onContinue={resumeTraining.open} />}
      {tab === 'awards' && <DraftStrip kind="award" everyone onContinue={resumeAward.open} />}
      </>}

      {openFailed && (
        <section aria-label="The record this link opens" className="card mb-3">
          <QueryFailure className="" error={settling.error} what="This record" onRetry={() => settling.refetch()} />
          <p className="flex justify-center border-t border-line px-5 py-2"><Button size="sm" variant="ghost" onClick={() => setOpenId('')}>Dismiss</Button></p>
        </section>
      )}

      {!offered ? <OnlyItsRecord id={MODULE_OF[tab]} opening={opening} /> : <>
      {tab === 'training' && (trainingList.isPending ? <Skeleton className="h-48" /> : trainingList.isError && !trainingList.data ? <QueryFailure error={trainingList.error} what="Your training" onRetry={() => trainingList.refetch()} /> : trainings.length === 0 && !trainingList.hasNextPage ? <EmptyList list={trainingList}><EmptyState icon={GraduationCap} title="No training logged" description="PME, MarineNet courses, certifications, college. Hours here feed training-hour goals and the JEPES and FITREP reports you write." action={<Button variant="primary" onClick={() => setTraining(emptyTraining(vis, unit))}>New training</Button>} /></EmptyList> : (
        <div className="card" style={{ overflow: 'hidden' }}><RefreshFailed list={trainingList} className="border-b border-line px-5 py-2" /><Table label="Training" minWidth={720} head={<><th className="w-32">When</th><th>Training</th><th className="w-28">Type</th><th className="w-20 text-right">Hours</th><th className="w-24">Evidence</th><th className="w-28">Status</th><th className="w-44"></th></>}>
          {trainings.map((t) => <tr key={t.id}><td className="text-xs"><TimeframeText table="trainings" row={t} /></td><td><button type="button" id={rowFocus(t.id)} className="text-left font-medium text-ink hover:underline" onClick={() => setView({ kind: 'training', row: t })} data-tutorial="training-open">{t.title}</button>{(t.provider || t.course_code) && <span className="block text-xs text-ink-3"><CourseCodeText row={t} />{t.course_code && t.provider ? ' · ' : ''}{t.provider}</span>}</td><td className="text-xs">{t.type === 'pme' ? 'PME' : humanize(t.type)}</td><td className="fig text-right text-xs">{t.hours ?? ''}</td><td className="text-xs">{evidenceCount(t.evidence_count)}</td><td><StatusBadge value={t.status} /></td><td className="text-right">{canMove(t) && <Button size="xs" variant="ghost" onClick={() => startMove('trainings', t)}>Move to…</Button>}{canEditRow(t) && <><Button size="xs" variant="ghost" onClick={() => setTraining(trainingDraft(t))} data-tutorial="training-edit">Edit</Button><Button size="xs" variant="ghost" onClick={() => setConfirm({ store: 'trainings', row: t })}>Delete</Button></>}</td></tr>)}
        </Table>
        <PagedFooter list={trainingList} shown={trainings.length} order="newest first" more="More training" onMore={trainingPages.showMore} className="border-t border-line" /></div>
      ))}

      {tab === 'awards' && (awardList.isPending ? <Skeleton className="h-48" /> : awardList.isError && !awardList.data ? <QueryFailure error={awardList.error} what="Your awards" onRetry={() => awardList.refetch()} /> : awardRows.length === 0 && !awardList.hasNextPage ? <EmptyList list={awardList}><EmptyState icon={AwardIcon} title="No awards tracked" description="Track a recommendation from the day it is drafted to the day it is pinned. Citations draft from your logged activities." action={<Button variant="primary" onClick={() => setAward(emptyAward(vis, unit))}>New award</Button>} /></EmptyList> : (
        <><RefreshFailed list={awardList} /><div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {awardRows.map((a) => (
            <article key={a.id} className="card card-hover p-4">
              <div className="flex items-start justify-between gap-2"><div><h3 id={rowFocus(a.id)} tabIndex={-1} className="text-base font-semibold text-ink outline-none focus-visible:underline">{a.name}</h3><p className="text-xs text-ink-3">{a.type === 'loa' ? 'Letter of Appreciation' : humanize(a.type)} · <TimeframeText table="awards" row={a} /></p></div><StatusBadge value={a.status} /></div>
              <ol className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-ink-3">{['recommended', 'submitted', 'approved', 'presented'].map((s, i) => { const idx = (AWARD_STATUS as readonly string[]).indexOf(a.status); const reached = idx >= AWARD_STATUS.indexOf(s as never); return <li key={s} className="flex items-center gap-1"><span className={reached ? 'text-good' : ''}>{reached ? <CheckCircle2 className="inline h-3 w-3" /> : '○'} {humanize(s)}</span>{i < 3 && <span className="mx-1">›</span>}</li>; })}</ol>
              {a.citation && <p className="mt-3 line-clamp-3 text-sm text-ink-2">{a.citation}</p>}
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2 text-xs text-ink-3"><span className="min-w-0">{[a.recommending_official ? `Rec: ${a.recommending_official}` : '', recordedByOther(a) && a.recorder_name ? `Recorded by ${a.recorder_name}` : '', a.user_id !== me ? 'shared record' : ''].filter(Boolean).join(' · ')}</span><span className="flex shrink-0 gap-1"><Button size="xs" variant="ghost" onClick={() => setView({ kind: 'award', row: a })}>View</Button>{canMove(a) && <Button size="xs" variant="ghost" onClick={() => startMove('awards', a)}>Move to…</Button>}{canEditRow(a) && <><Button size="xs" variant="ghost" onClick={() => { setCitationOut(null); setAward({ ...a, period_start: a.period_start || '', date: a.date || '', recommending_official: a.recommending_official || '', approving_authority: a.approving_authority || '', citation: a.citation || '', notes: a.notes || '', submitted_at: a.submitted_at || '', approved_at: a.approved_at || '', presented_at: a.presented_at || '' }); }}>Edit</Button><Button size="xs" variant="ghost" onClick={() => setConfirm({ store: 'awards', row: a })}>Delete</Button></>}</span></div>
            </article>
          ))}
        </div>
        <PagedFooter list={awardList} shown={awardRows.length} order="newest first" more="More awards" onMore={awardPages.showMore} className="card mt-3" /></>
      ))}

      {tab === 'counseling' && (counselingList.isPending ? <Skeleton className="h-48" /> : counselingList.isError && !counselingList.data ? <QueryFailure error={counselingList.error} what="Your counselings" onRetry={() => counselingList.refetch()} /> : counselings.length === 0 && !counselingList.hasNextPage ? <EmptyList list={counselingList} data-tutorial="counseling-list"><EmptyState icon={MessageSquare} title="No counselings recorded" description="Notes of counselings you received. To counsel a Marine, open their page." action={<Button variant="primary" onClick={() => setCounseling({ draft: emptyCounseling(vis, unit) })}>New counseling</Button>} /></EmptyList> : (
        <div className="card" style={{ overflow: 'hidden' }} data-tutorial="counseling-list"><RefreshFailed list={counselingList} className="border-b border-line px-5 py-2" /><Table label="Counselings" head={<><th className="w-24">Date</th><th>Counseling</th><th className="w-28">Type</th><th className="w-32">Follow-up</th><th className="w-32">Status</th><th className="w-28"></th></>}>
          {counselings.map((c) => (
            <tr key={c.id}><td className="text-xs"><DateText value={c.date} fallback="No date" /></td><td><button type="button" id={rowFocus(c.id)} className="text-left font-medium text-ink hover:underline" onClick={() => { setCounselingPane('record'); setView({ kind: 'counseling', row: c }); }}>{c.summary.length > 90 ? `${c.summary.slice(0, 90)}…` : c.summary}</button><span className="block text-xs text-ink-3">{c.counselor_name ? `by ${c.counselor_name}` : ''}{c.user_id !== me && c.subject_name ? ` · for ${c.subject_name}` : ''}</span></td><td className="text-xs">{humanize(c.type)}</td><td className="text-xs"><DateText value={c.follow_up_date} fallback="" /></td><td><CounselingStatus row={c} me={me} /></td>
              <td className="text-right"><CounselingActions row={c} size="xs" only={['acknowledge']} />{c.workflow?.edit && <><Button size="xs" variant="ghost" onClick={() => editCounseling(c)}>Edit</Button><Button size="xs" variant="ghost" onClick={() => setConfirm({ store: 'counselings', row: c })}>Delete</Button></>}</td></tr>
          ))}
        </Table>
        <PagedFooter list={counselingList} shown={counselings.length} order="newest first" more="More counselings" onMore={counselingPages.showMore} className="border-t border-line" /></div>
      ))}
      </>}

      <RecordDialog<TrainingDraft> store="trainings" fromCurrent={trainingDraft} open={Boolean(training)} onOpenChange={(o) => { if (!o) { setTraining(null); resumeTraining.done(); } }} initial={training} title={training?.id ? 'Edit training' : 'New training'} noun="Training"
        formDraft={{ kind: 'training', saved: resumeTraining.saved, restore: restoreTraining, onChange: resumeTraining.done }} validate={(d) => (!d.title.trim() ? missing('title', 'A title is required.') : timeframeCheck('trainings', d))} fields={(d, set, errors) => <TrainingFields d={d} set={set} errors={errors} />} />
      <RecordDialog<AwardDraft> store="awards" open={Boolean(award)} onOpenChange={(o) => { if (!o) { setAward(null); setCitationOut(null); resumeAward.done(); } }} initial={award} title={award?.id ? 'Edit award' : 'New award'} noun="Award" size="lg"
        formDraft={{ kind: 'award', saved: resumeAward.saved, restore: restoreAward, onChange: resumeAward.done }} validate={(d) => (!d.name.trim() ? missing('name', 'The award name is required.') : timeframeCheck('awards', d))}
        fields={(d, set, errors) => (
          <>
            <AwardFields d={d} set={set} errors={errors} ai={<AiAction workflow="award_citation" input={{ award: d.name, facts: `${d.citation}\n${d.notes}`.trim(), to: d.date || undefined }} label="Draft citation" onResult={(output, meta) => { setCitationOut({ output, meta }); if (output.citation && !d.citation) set('citation', String(output.citation)); }} />} />
            {citationOut && <AiResult output={citationOut.output} meta={citationOut.meta} primaryKey="citation" />}
          </>
        )} />
      <CounselingDialog open={Boolean(counseling)} onOpenChange={(o) => { if (!o) setCounseling(null); }} initial={counseling?.draft ?? null} row={counseling?.row} leader={Boolean(counseling?.row && counselorWritten(counseling.row))}
        title={!counseling?.draft.id ? 'New counseling' : counseling.row?.stage === 'review' ? 'Edit counseling shared for review' : counseling.row && counselorWritten(counseling.row) ? 'Edit draft counseling' : 'Edit counseling'} />
      <AmendDialog row={amending} open={Boolean(amending)} onOpenChange={(o) => { if (!o) setAmending(null); }} />
      {edipiGate.dialog}

      <Dialog open={Boolean(view)} onOpenChange={(o) => { if (!o) { setView(null); setOpenId(''); } }} size={shownCounseling && counselingPane === 'worksheet' ? 'lg' : 'md'} title={view?.kind === 'award' ? view.row.name : view?.kind === 'training' ? view.row.title : `${humanize(view?.row?.type || '')} counseling`} description={view?.kind === 'training' || view?.kind === 'award' ? formatTimeframe(view.kind === 'award' ? 'awards' : 'trainings', view.row, { pattern: 'd MMMM yyyy' }) || undefined : view?.row?.date ? formatDate(view.row.date, 'd MMMM yyyy') : undefined}
        footer={shownCounseling ? <>{shownCounseling.workflow?.acknowledge && <span className="mr-auto basis-full text-xs text-ink-3 sm:basis-auto">Acknowledging confirms you read it, not that you agree.</span>}{shownCounseling.takes_out
          ? <><DownloadMenu size="sm" choices={counselingDownloads(shownCounseling, null, () => edipiGate.ask(shownCounseling))} /><Button size="sm" onClick={() => openCounselingPrint(shownCounseling.id)}><Printer className="h-4 w-4" aria-hidden />Print</Button></>
          : <span className="mr-auto basis-full text-xs text-ink-3 sm:basis-auto">Printing or downloading it, or opening its files, takes the right to open this Marine’s records.</span>}
          <CounselingActions row={shownCounseling} size="sm" onEdit={() => editCounseling(shownCounseling)} onAmend={() => setAmending(shownCounseling)} /></>
          : view ? <><DownloadMenu size="sm" choices={recordDownloads(view.kind === 'award' ? 'awards' : 'trainings', view.row.id, true)} />{canMove(view.row) ? <Button onClick={() => startMove(view.kind === 'award' ? 'awards' : 'trainings', view.row)}><ArrowRightLeft className="h-4 w-4" />Move to…</Button> : undefined}</> : undefined}>
        {view?.kind === 'award' && <DescriptionList items={[['Status', <StatusBadge value={view.row.status} />], ['Type', humanize(view.row.type)], ['Recorded by', view.row.recorder_name || null], ['Recommending official', view.row.recommending_official], ['Approving authority', view.row.approving_authority], ['Submitted', <DateText value={view.row.submitted_at} fallback="" />], ['Approved', <DateText value={view.row.approved_at} fallback="" />], ['Presented', <DateText value={view.row.presented_at} fallback="" />], ['Citation', view.row.citation ? <span className="whitespace-pre-wrap">{view.row.citation}</span> : null], ['Notes', view.row.notes]]} />}
        {view?.kind === 'award' && view.row.user_id === me && recordedByOther(view.row) && <p className="mt-3 text-xs text-ink-3">{view.row.recorder_name || 'A leader'} recorded this award for you, so only they can change it. Ask them if something needs correcting.</p>}
        {view?.kind === 'training' && <DescriptionList items={[['Status', <StatusBadge value={view.row.status} />], ['Type', view.row.type === 'pme' ? 'PME' : humanize(view.row.type)], ['Hours', view.row.hours != null ? formatNumber(view.row.hours) : null], ['Provider', view.row.provider], ['Notes', view.row.notes ? <span className="whitespace-pre-wrap">{view.row.notes}</span> : null]]} />}
        {view?.kind === 'training' && <TrainingCourse row={view.row} />}
        {/* Files go where an entry moves (ADR-0015), so an award or a course shows the files it holds. */}
        {(view?.kind === 'award' || view?.kind === 'training') && <div className="mt-4"><Attachments table={view.kind === 'award' ? 'awards' : 'trainings'} id={view.row.id} canEdit={canEditRow(view.row)} /></div>}
        {(view?.kind === 'award' || view?.kind === 'training') && <RecordLineage store={view.kind === 'award' ? 'awards' : 'trainings'} id={view.row.id} onUndone={goTo} className="mt-4" />}
        {shownCounseling && <div className="space-y-3">
          <p className="text-sm leading-relaxed text-ink-2" data-testid="counseling-standing">{counselingStanding(shownCounseling, me)}</p>
          <Segmented label="Show" size="sm" value={counselingPane} onChange={setCounselingPane} options={[{ value: 'record', label: 'Record' }, { value: 'worksheet', label: 'Worksheet' }]} />
          {counselingPane === 'worksheet' ? <CounselingPreview row={shownCounseling} /> : <>
            <DescriptionList items={[['Counselor', shownCounseling.counselor_name || (shownCounseling.counselor_id === me ? 'You' : null)], ['Subject', shownCounseling.subject_name || null], ['Follow-up', <DateText value={shownCounseling.follow_up_date} fallback="" />], ['Finalized', shownCounseling.finalized_at ? formatStamp(shownCounseling.finalized_at) : null], ['Acknowledged', shownCounseling.acknowledged_at ? formatStamp(shownCounseling.acknowledged_at) : null]]} />
            {[['Summary', shownCounseling.summary], ['Strengths', shownCounseling.strengths], ['Areas to improve', shownCounseling.improvements], ['Goals set', shownCounseling.goals_set]].filter(([, v]) => v).map(([k, v]) => <section key={k}><h4 className="eyebrow mb-1">{k}</h4><p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{v}</p></section>)}
          </>}
          <CounselingHistory row={shownCounseling} />
          {/* A signed copy of its worksheet is kept with it. Its files are for whoever may take that worksheet out (ADR-0027 §6a). */}
          {shownCounseling.takes_out && <Attachments table="counselings" id={shownCounseling.id} canEdit={Boolean(shownCounseling.manage_files)} />}
        </div>}
        {view && <div className="mt-4"><Discussion host={{ kind: 'record', table: view.kind === 'award' ? 'awards' : view.kind === 'training' ? 'trainings' : 'counselings', id: view.row.id }} canModerate={Boolean(view.row.unit_id) && can(identity, PERMISSIONS.MANAGE_RECORDS, view.row.unit_id)}
          between={shownCounseling ? (shownCounseling.user_id === me ? shownCounseling.counselor_display || shownCounseling.counselor_name || 'your counselor' : shownCounseling.subject_name || 'its Marine') : undefined}
          privateNow={shownCounseling ? shownCounseling.stage === 'draft' || shownCounseling.stage === 'review' : false} /></div>}
      </Dialog>
      <RecordImportDialog open={importing} onOpenChange={setImporting} />
      <MoveRecordDialog store={moving?.store ?? 'awards'} row={moving?.row ?? null} open={Boolean(moving)} onOpenChange={(o) => { if (!o) setMoving(null); }} onMoved={goTo} onUndone={goTo} />
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title="Delete this record?" body="You can undo right after. It is removed for good after 30 days." onConfirm={async () => { const { store, row } = confirm!; const m = store === 'trainings' ? delTraining : store === 'awards' ? delAward : delCounseling; const undo = store === 'trainings' ? undoTraining : store === 'awards' ? undoAward : undoCounseling; try { await m.mutateAsync(row.id); toast.success('Deleted.', { label: 'Undo', onClick: () => undo.mutateAsync(row.id).then(() => toast.success('Restored.')).catch((e) => toast.error(api.errorText(e))) }); } catch (e) { toast.error(api.errorText(e)); } }} />
    </div>
  );
}
