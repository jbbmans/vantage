import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, FileDown, MessageSquare, Award as AwardIcon, Pencil, ShieldCheck, Activity, Timer, Printer, BarChart3, ScrollText } from 'lucide-react';
import { PageHeader, Button, Field, Input, Select, Tabs, TabPanel, Panel, EmptyState, Badge, Skeleton, Stat, useRefusal } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import RecordDialog from '@/components/RecordDialog';
import { DraftStrip } from '@/components/FormDrafts';
import { AiAction } from '@/components/AiPanel';
import { DateText, StatusBadge, CategoryDot, DescriptionList, Table } from '@/components/common';
import { AwardFields, emptyAward, evidenceCount } from '@/pages/Career';
import { toAwardDraft } from '@/pages/career/drafts';
import { AmendDialog, CounselingActions, CounselingDialog, CounselingHistory, CounselingStatus, counselingDraft, emptyCounseling, openCounselingPrint } from '@/components/Counseling';
import { counselorWritten } from '../../shared/counseling';
import { Attachments } from '@/components/Attachments';
import { CourseCodeText, TrainingCourse } from '@/components/Course';
import { TimeframeText, timeframeCheck } from '@/components/Timeframe';
import { can, invalidateRoster, keys } from '@/lib/queries';
import { usePending } from '@/lib/useAct';
import { MetricTotalsGrid } from '@/components/MetricTotals';
import * as api from '@/lib/api';
import { isWithdrawn, readFailed } from '@/lib/loadState';
import { DEFAULT_PERIOD, formatDollars, formatNumber } from '../../shared/metrics';
import { trackMeta, mapAreaToTrack } from '../../shared/evaluationTracks';
import { awardTypeName, humanize, fullName } from '@/lib/utils';
import { PageFailure, QueryFailure } from '@/components/QueryFailure';
import { PersonnelPanel } from '@/components/PersonnelRecord';
import MarineStatisticsView from '@/components/MarineStatistics';
import { endOfDay } from '@/lib/tenancy';
import DutyDialog from '@/components/DutyDialog';
import { DutyViewBody, dutyTimes } from '@/pages/duty/DutyViewDialog';
import { entryHref } from '@/components/MoveRecordDialog';
import { PERMISSIONS } from '../../shared/permissions';
import { formatTimeframe } from '../../shared/timeframe';
import { useMemberDetail } from './memberDetail/useMemberDetail';
import { MemberOverview } from './memberDetail/MemberOverview';
import { MemberDuties } from './memberDetail/MemberDuties';
import { MemberRoles } from './memberDetail/MemberRoles';

export default function MemberDetail() {
  const {
    id, navigate, toast, qc, identity, org, personnel, record, data, isPending, error, refetch, readiness, rolesData, tab, setTab, wide, counseling, setCounseling,
    amending, setAmending, award, setAward, duty, setDuty, dutyView, setDutyView, refreshDutyView, trainingView, setTrainingView, profile, setProfile, prep, setPrep, person, track,
    metrics, est, fitrep, isSelf, unitId, memberParams, memberMetrics, figurePeriod, canCounsel, restoreAward, resumeAward, canManage, until, setUntil, why, unitLabel,
  } = useMemberDetail();
  // A refused profile marks its fields and focus goes to the first; a refusal no field shows is a toast.
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const profileFields = useRef<HTMLDivElement | null>(null);
  const refuseProfile = useRefusal(profileFields, toast.error);
  const closeProfile = () => { setProfile(null); setProfileErrors({}); };
  const [profileDuring, savingProfile] = usePending(Boolean(profile));

  // The page paints once the personnel record is in; their records fill their tabs when they arrive.
  if (personnel.isPending) return <div className="page space-y-3"><Skeleton className="h-10 w-72" /><Skeleton className="h-64" /></div>;
  if (readFailed(personnel) || !record || !person) return <PageFailure error={personnel.error} onRetry={() => personnel.refetch()} what="This Marine’s page" missing="Cannot open this Marine" back={<Button onClick={() => navigate('/team')}>Back to Personnel</Button>} />;
  // Their records, when this reader may open them; otherwise the Personnel tab alone.
  const unread = readFailed({ data, error });
  const records = record.canOpenRecords && !unread ? data ?? null : null;
  const recordsLoading = record.canOpenRecords && isPending;
  // A read that failed is not a limit on what this reader may open: the page says so and offers it again. One that fails
  // behind records already on the page leaves them there.
  const recordsFailed = record.canOpenRecords && unread && !isWithdrawn(error);
  const shownTab = records || recordsLoading || tab === 'personnel' ? tab : 'personnel';
  // A list longer than the page lists is cut to its newest, and says so.
  const cut = (listed: number, total: number, what: string) => (total > listed ? <p className="mb-2 text-xs text-ink-3">Showing the newest {listed} of {total} {what}.</p> : null);
  // The open duty as the page holds it now; a decision just made is ahead of a page still being read again.
  const dutyListed = dutyView ? records?.duties.find((r) => r.id === dutyView.id) : undefined;
  const dutyViewed = dutyView ? (dutyListed && dutyListed.version >= dutyView.version ? dutyListed : dutyView) : null;
  // The open training as the page lists it now, or as it was opened while the page is being read again.
  const trainingViewed = trainingView ? records?.trainings.find((t) => t.id === trainingView.id) ?? trainingView : null;
  const canEditProfile = record.canEditProfile;
  const sourced = new Set(record.sourced);
  // Each read of their record is logged, so a change reads it once: the shared lists in queries.ts read it again after a
  // change to anything it holds, and only what they do not cover (a role) asks here.
  const reload = () => invalidateRoster(qc);

  const download = async () => { try { const name = await api.downloadFile(api.reportPdfUrl({ user_id: id, unit_id: unitId, period: DEFAULT_PERIOD, limit: 12 }), 'vantage-report.pdf'); toast.success(`Downloaded ${name}.`); } catch (e) { toast.error(api.errorText(e)); } };
  const grant = async (roleId: string, unit: string) => { try { await api.grantRole(id, { role_id: roleId, unit_id: unit, expires_at: endOfDay(until) }); refetch(); why.refetch(); qc.invalidateQueries({ queryKey: keys.team }); toast.success(until ? `Role granted until ${new Date(`${until}T12:00:00`).toLocaleDateString()}.` : 'Role granted.'); } catch (e) { toast.error(api.errorText(e)); } };
  const revoke = async (roleId: string) => { try { await api.revokeRole(id, roleId); refetch(); why.refetch(); qc.invalidateQueries({ queryKey: keys.team }); toast.success('Role removed.'); } catch (e) { toast.error(api.errorText(e)); } };
  // What the personnel feed sets is not sent, so a correction to the rest is never refused for it.
  // Saved or refused after this form was left, it closes nothing opened since and marks no field there.
  const saveProfile = () => profileDuring(async (here) => {
    setProfileErrors({});
    try {
      const body = Object.fromEntries(Object.entries({ first_name: profile.first_name, last_name: profile.last_name, middle_initial: profile.middle_initial || null, rank_id: profile.rank_id || null, mos: profile.mos || null, eas: profile.eas || null }).filter(([k]) => !sourced.has(k)));
      await api.updateMemberProfile(id, body); reload(); toast.success('Profile updated.'); if (here()) closeProfile();
    } catch (e) {
      if (!here()) { toast.error(api.errorText(e)); return; }
      setProfileErrors((e instanceof api.ApiError && e.fieldErrors) || {}); refuseProfile(api.errorText(e));
    }
  });
  const pendingAck = records ? records.counselings.filter((c) => c.stage === 'final' && !c.acknowledged_at && counselorWritten(c)).length : 0;
  const counselingsCut = Boolean(records && records.counts.counselings > records.counselings.length);
  const goalsCut = Boolean(records && records.counts.goals > records.goals.length);
  const assignments = record.instances.flatMap((i) => i.assignments);
  // Another Marine's Analysis reads one Unit Instance's units together, so there is one for each instance listed, opened
  // through its first unit. The access log opens in the first unit listed whose log this reader may read.
  const instances = records && !isSelf ? records.detailInstances : [];
  const analysisLink = (unit: string) => `/reports/analysis?${new URLSearchParams({ user: id, unit, view: 'analysis' })}`;
  const auditUnit = records && !isSelf ? records.detailUnits.find((u) => can(identity, PERMISSIONS.VIEW_AUDIT, u)) : undefined;

  return (
    <div className="page">
      <Link to="/team" className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Personnel</Link>
      <PageHeader eyebrow={assignments.map((m) => `${m.unit_short || m.unit_name}${m.billet ? ` · ${m.billet}` : ''}`).join(' · ') || 'No unit'} title={fullName(person)} lede={`${person.rank_name || 'No rank'}${person.mos ? ` · MOS ${person.mos}` : ''}${person.eas ? ` · EAS ${person.eas}` : ''} · ${trackMeta(track).name} track${isSelf ? ' · this is you' : ''}`}>
        {canEditProfile && <Button onClick={() => setProfile({ first_name: person.first_name, last_name: person.last_name, middle_initial: person.middle_initial || '', rank_id: person.rank_id || '', mos: person.mos || '', eas: person.eas || '' })}><Pencil className="h-4 w-4" />Edit profile</Button>}
        {canCounsel && <Button onClick={() => setAward({ ...emptyAward('unit', unitId), user_id: id })}><AwardIcon className="h-4 w-4" />Recommend award</Button>}
        {canCounsel && <Button onClick={() => setDuty({ kind: 'new', forUser: { id, name: fullName(person) } })}><Timer className="h-4 w-4" />Record duty</Button>}
        {canCounsel && <Button variant="primary" onClick={() => setCounseling({ draft: { ...emptyCounseling('unit', unitId), user_id: id } })} data-tutorial="counseling-new-for-marine"><MessageSquare className="h-4 w-4" />New counseling</Button>}
        {records && <Button onClick={download}><FileDown className="h-4 w-4" />{trackMeta(track).inputName} PDF</Button>}
        {instances.map((i) => (
          <Button key={i.org_id || i.units[0].id} asChild>
            <Link to={analysisLink(i.units[0].id)}><BarChart3 className="h-4 w-4" aria-hidden />{instances.length > 1 ? `Analysis in ${i.org_name || i.units.map((u) => u.short_name || u.name).join(', ')}` : 'Analysis'}</Link>
          </Button>
        ))}
        {auditUnit && <Button asChild><Link to={`/team/access-log?${new URLSearchParams({ unit: auditUnit, person: id })}`}><ScrollText className="h-4 w-4" aria-hidden />Access log</Link></Button>}
      </PageHeader>
      {recordsFailed && <QueryFailure className="card mb-4" error={error} what={isSelf ? 'Your records' : 'This Marine’s records'} onRetry={() => refetch()} />}
      {!isSelf && !recordsFailed && <p className="mb-4 flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2"><ShieldCheck className="h-4 w-4 text-ink-3" />{records ? `You are seeing only what this Marine shared with ${records.detailUnits.map(unitLabel).join(', ')}. This view was logged to the unit access log.` : recordsLoading ? 'You are seeing their personnel record. What they shared with your units is loading. Each view is logged.' : 'You are seeing their personnel record: where they serve, in what billet and under whom. Their entries stay with those who may read them. This view was logged.'}</p>}
      {records && <>
      <div className="mb-4">
        <h2 className="eyebrow mb-2">{`Shared outcomes${instances.length > 1 ? ` in ${instances[0].units.map((u) => u.short_name || u.name).join(', ')}` : ''}, ${figurePeriod.charAt(0).toLowerCase()}${figurePeriod.slice(1)}`}</h2>
        <MetricTotalsGrid
          headline={memberMetrics.data?.headline || []}
          tracked={memberMetrics.data?.tracked || []}
          prior={memberMetrics.data?.priorHeadline || []}
          params={memberParams}
          emptyTitle="No shared outcome carries a measurable result yet"
          emptyDescription="This Marine has shared no entry with a quantity, a value, or logged hours in this period."
        />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-2">
        <Stat label="Open tasks" value={records.counts.tasks} hint={`${records.goals.filter((g) => g.status === 'active').length}${goalsCut ? ' or more' : ''} active goals`} />
        <Stat label="Counselings" value={records.counts.counselings} hint={pendingAck ? `${pendingAck}${counselingsCut ? ' or more' : ''} not yet acknowledged` : counselingsCut ? `none of the newest ${records.counselings.length} awaits acknowledgment` : 'all acknowledged'} tone={pendingAck ? 'warn' : undefined} />
      </div>
      </>}
      {!isSelf && <DraftStrip kind="award" subjectId={id} onContinue={resumeAward.open} />}
      {/* Each count is of every record the reader may see, from the server, not of the list it sends. */}
      <Tabs value={shownTab} onChange={setTab} className="mb-4" label="This Marine’s records" panel="member-panel" tabs={[{ value: 'personnel', label: 'Personnel' }, ...(records || recordsLoading ? [{ value: 'overview', label: 'Overview' }, { value: 'statistics', label: 'Statistics' }, { value: 'activities', label: 'Activities', count: records?.counts.activities }, { value: 'counseling', label: 'Counseling', count: records?.counts.counselings }, { value: 'career', label: 'Awards and training', count: records ? records.counts.awards + records.counts.trainings : undefined }, { value: 'duty', label: 'Duty', count: records?.counts.duties }, { value: 'roles', label: 'Roles' }] : [])]} />

      <TabPanel id="member-panel" value={shownTab}>
      {shownTab === 'personnel' && <PersonnelPanel record={record} onTab={records || recordsLoading ? setTab : undefined} onChanged={reload} />}
      {shownTab !== 'personnel' && recordsLoading && <div className="space-y-3" aria-hidden><Skeleton className="h-24" /><Skeleton className="h-64" /></div>}

      {records && <>
      {/* Read only while the tab is open: another Marine's statistics are logged to each unit's access log. */}
      {tab === 'statistics' && <MarineStatisticsView userId={isSelf ? undefined : id} instances={instances.map((i) => ({ unitId: i.units[0].id, label: i.org_name || i.units.map((u) => u.short_name || u.name).join(', ') }))} />}
      {tab === 'overview' && (
        <MemberOverview records={records} track={track} metrics={metrics} readiness={readiness} est={est} isSelf={isSelf} fitrep={fitrep} canCounsel={canCounsel}
          identity={identity} id={id} unitId={unitId} prep={prep} setPrep={setPrep} />
      )}

      {tab === 'activities' && (records.activities.length === 0 ? <div className="card"><EmptyState icon={Activity} title="No shared activities" /></div> : (
        <>{cut(records.activities.length, records.counts.activities, 'shared activities')}
        <div className="card" style={{ overflow: 'hidden' }}><Table label="Shared activities" head={<><th scope="col" className="w-24">Date</th><th scope="col">Entry</th><th scope="col" className="w-40">{trackMeta(track).areaLabel}</th><th scope="col" className="w-24 text-right">Qty</th><th scope="col" className="w-28 text-right">Value</th></>}>
          {records.activities.map((a) => <tr key={a.id}><td className="text-xs"><TimeframeText table="activities" row={a} /></td><td><Link to={`/records/${a.id}`} className="flex items-start gap-2"><CategoryDot category={a.category} /><span><span className="block font-medium text-ink hover:underline">{a.title}</span>{a.result && <span className="block truncate text-xs text-ink-3">{a.result}</span>}</span></Link></td><td className="text-xs">{mapAreaToTrack(a.eval_area, track)}</td><td className="fig text-right text-xs">{a.quantity != null ? `${formatNumber(a.quantity)} ${a.unit_label || ''}` : ''}</td><td className="fig text-right text-xs">{a.dollar_amount != null ? formatDollars(a.dollar_amount) : ''}</td></tr>)}
        </Table></div></>
      ))}

      {tab === 'counseling' && (records.counselings.length === 0 ? <div className="card"><EmptyState icon={MessageSquare} title="No counselings on record" action={canCounsel ? <Button variant="primary" onClick={() => setCounseling({ draft: { ...emptyCounseling('unit', unitId), user_id: id } })}>New counseling</Button> : undefined} /></div> : (
        <div className="space-y-3">{cut(records.counselings.length, records.counts.counselings, 'counselings')}{records.counselings.map((c) => (
          <article key={c.id} className="card p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3"><DateText value={c.date} fallback="No date" /><Badge>{humanize(c.type)}</Badge>{c.counselor_name && <span>by {c.counselor_name}</span>}<CounselingStatus row={c} />{c.follow_up_date && <span>follow-up <DateText value={c.follow_up_date} /></span>}</div>
            <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{c.summary}</p>
            <DescriptionList items={[['Strengths', c.strengths], ['Areas to improve', c.improvements], ['Goals set', c.goals_set]]} />
            <CounselingHistory row={c} className="mt-3" />
            <div className="mt-2 flex flex-wrap justify-end gap-1">
              {c.takes_out && <Button size="xs" variant="ghost" onClick={() => openCounselingPrint(c.id)}><Printer className="h-3.5 w-3.5" aria-hidden />Print</Button>}
              <CounselingActions row={c} size="xs" onEdit={() => setCounseling({ draft: counselingDraft(c), row: c })} onAmend={() => setAmending(c)} />
            </div>
          </article>
        ))}</div>
      ))}

      {tab === 'career' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Awards" subtitle={records.counts.awards > records.awards.length ? `The newest ${records.awards.length} of ${records.counts.awards}` : undefined} padded={false}>{!records.awards.length ? <EmptyState title="No shared awards" /> : <ul>{records.awards.map((a) => <li key={a.id} className="row flex items-center justify-between gap-2 px-4 py-2.5 text-sm"><span><span className="block text-ink">{a.name}</span><span className="block text-xs text-ink-3"><TimeframeText table="awards" row={a} /> · {awardTypeName(a.type)}</span></span><StatusBadge value={a.status} /></li>)}</ul>}</Panel>
          <Panel title="Training" subtitle={records.counts.trainings > records.trainings.length ? `The newest ${records.trainings.length} of ${records.counts.trainings}` : undefined} padded={false}>{!records.trainings.length ? <EmptyState title="No shared training" /> : <ul>{records.trainings.map((t) => <li key={t.id} className="row flex items-center justify-between gap-2 px-4 py-2.5 text-sm"><span className="min-w-0">{t.evidence_count != null ? <button type="button" className="block text-left font-medium text-ink hover:underline" onClick={() => setTrainingView(t)} data-tutorial="member-training-open">{t.title}</button> : <span className="block text-ink">{t.title}</span>}<span className="block text-xs text-ink-3"><TimeframeText table="trainings" row={t} /> · {t.type === 'pme' ? 'PME' : humanize(t.type)}{t.course_code ? <> · <CourseCodeText row={t} /></> : null}{t.provider ? ` · ${t.provider}` : ''}</span></span><span className="shrink-0 text-right text-xs text-ink-3"><span className="fig block">{t.hours ? `${t.hours} h` : ''}</span>{t.evidence_count != null && <span className="block">Evidence: {evidenceCount(t.evidence_count)}</span>}</span></li>)}</ul>}</Panel>
        </div>
      )}

      {tab === 'duty' && (records.duties.length === 0 ? <div className="card"><EmptyState icon={Timer} title="No duty shared with your units" description="Duty this Marine stood for a unit you lead shows here, with its hours, its points and where it stands with its reviewers." action={canCounsel ? <Button variant="primary" onClick={() => setDuty({ kind: 'new', forUser: { id, name: fullName(person) } })}>Record duty</Button> : undefined} /></div> : (
        <>{cut(records.duties.length, records.counts.duties, 'duties')}
        <MemberDuties records={records} wide={wide} identity={identity} setDutyView={setDutyView} setDuty={setDuty} /></>
      ))}

      {tab === 'roles' && (
        <MemberRoles records={records} unitLabel={unitLabel} canManage={canManage} isSelf={isSelf} rolesData={rolesData} revoke={revoke} until={until}
          setUntil={setUntil} grant={grant} why={why} />
      )}
      </>}
      </TabPanel>

      <CounselingDialog open={Boolean(counseling)} onOpenChange={(o) => { if (!o) setCounseling(null); }} initial={counseling?.draft ?? null} row={counseling?.row} leader={!counseling?.row || counselorWritten(counseling.row)} title={counseling?.draft.id ? (counseling.row && !counselorWritten(counseling.row) ? `Edit ${person.last_name}’s own counseling notes` : `Edit counseling for ${person.last_name}`) : `New counseling for ${person.last_name}`} onSaved={() => setTab('counseling')} />
      <AmendDialog row={amending} open={Boolean(amending)} onOpenChange={(o) => { if (!o) setAmending(null); }} />
      <RecordDialog store="awards" fromCurrent={toAwardDraft} open={Boolean(award)} onOpenChange={(o) => { if (!o) { setAward(null); resumeAward.done(); } }} initial={award} title={`Recommend ${person.last_name} for an award`} noun="Award" size="lg"
        formDraft={{ kind: 'award', subjectId: id, unitId, saved: resumeAward.saved, restore: restoreAward, told: () => fullName(person), onChange: resumeAward.done }} validate={(d: any) => (!d.name.trim() ? 'The award name is required.' : timeframeCheck('awards', d))} fields={(d: any, set, errors) => <AwardFields d={d} set={set} errors={errors} ai={<AiAction workflow="award_citation" input={{ award: d.name, facts: `${d.citation}\n${d.notes}`.trim(), user_id: id, unit_id: unitId, to: d.date || undefined }} label="Draft citation" onResult={(out) => { if (out.citation) set('citation', String(out.citation)); }} />} />} />
      <DutyDialog mode={duty} open={Boolean(duty)} onOpenChange={(o) => { if (!o) setDuty(null); }} onSaved={() => setTab('duty')} />
      <Dialog open={Boolean(dutyViewed)} onOpenChange={(o) => { if (!o) setDutyView(null); }} title={dutyViewed ? dutyViewed.title || dutyViewed.duty_type_name || 'Duty' : ''} description={dutyViewed ? dutyTimes(dutyViewed) : undefined} size="lg">
        {dutyViewed && <DutyViewBody row={dutyViewed} identity={identity} onDecided={(saved) => setDutyView((v) => (v?.id === saved.id ? saved : v))} onCorrect={(r) => { setDutyView(null); setDuty({ kind: 'edit', row: r }); }} onFiles={refreshDutyView}
          onUndone={(entry) => { setDutyView(null); navigate(entryHref(entry.table, entry.id)); }} />}
      </Dialog>
      {/* A shared training, with the evidence it holds (ADR-0025): opened by whoever reads the unit's shared records. */}
      <Dialog open={Boolean(trainingViewed)} onOpenChange={(o) => { if (!o) setTrainingView(null); }} title={trainingViewed?.title ?? ''} description={trainingViewed ? formatTimeframe('trainings', trainingViewed, { pattern: 'd MMMM yyyy' }) || undefined : undefined} size="lg">
        {trainingViewed && <DescriptionList items={[['Status', <StatusBadge value={trainingViewed.status} />], ['Type', trainingViewed.type === 'pme' ? 'PME' : humanize(trainingViewed.type)], ['Hours', trainingViewed.hours != null ? formatNumber(trainingViewed.hours) : null], ['Provider', trainingViewed.provider], ['Notes', trainingViewed.notes ? <span className="whitespace-pre-wrap">{trainingViewed.notes}</span> : null]]} />}
        {trainingViewed && <TrainingCourse row={trainingViewed} />}
        {trainingViewed && <div className="mt-4"><Attachments table="trainings" id={trainingViewed.id} canEdit={!trainingViewed.frozen_at && (trainingViewed.user_id === identity?.user.id || can(identity, PERMISSIONS.MANAGE_RECORDS, trainingViewed.unit_id))} /></div>}
      </Dialog>
      <Dialog open={Boolean(profile)} onOpenChange={(o) => { if (!o) closeProfile(); }} title={`Edit ${person.last_name}'s profile`} description="Rank changes notify the Marine. Email and password stay theirs." size="sm" footer={<><Button variant="ghost" onClick={closeProfile}>Cancel</Button><Button variant="primary" loading={savingProfile} onClick={saveProfile}>Save</Button></>}>
        {profile && <div ref={profileFields} className="grid grid-cols-2 gap-3"><Field label="First name" error={profileErrors.first_name}><Input value={profile.first_name} onChange={(e) => setProfile({ ...profile, first_name: e.target.value })} /></Field><Field label="Last name" error={profileErrors.last_name}><Input value={profile.last_name} onChange={(e) => setProfile({ ...profile, last_name: e.target.value })} /></Field><Field label="Rank" error={profileErrors.rank_id}><Select value={profile.rank_id || '__none'} onValueChange={(v) => setProfile({ ...profile, rank_id: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'None' }, ...(org?.ranks || []).map((r) => ({ value: r.id, label: `${r.abbr} · ${r.name}` }))]} /></Field><Field label="MOS" error={profileErrors.mos}><Input value={profile.mos} onChange={(e) => setProfile({ ...profile, mos: e.target.value })} /></Field><Field label="EAS" error={profileErrors.eas}><Input type="date" value={profile.eas} onChange={(e) => setProfile({ ...profile, eas: e.target.value })} /></Field><Field label="Middle initial" error={profileErrors.middle_initial}><Input value={profile.middle_initial} onChange={(e) => setProfile({ ...profile, middle_initial: e.target.value })} maxLength={4} /></Field></div>}
      </Dialog>
    </div>
  );
}
