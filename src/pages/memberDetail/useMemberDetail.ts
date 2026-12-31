import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { useResumeDraft } from '@/components/FormDrafts';
import { useParam } from '@/components/common';
import { emptyAward } from '@/pages/Career';
import type { CounselingDraft } from '@/components/Counseling';
import { keys, useIdentity, useMemberFitnessReports, useOrg, useRoles, useTrack, useMetrics, useMetricsReport } from '@/lib/queries';
import * as api from '@/lib/api';
import { useForgetVisit, useRememberVisit } from '@/lib/recent';
import { DEFAULT_PERIOD, aggregateMetrics, rangeForPeriod, dayKey } from '../../../shared/metrics';
import { isDone } from '../../../shared/constants';
import { trackForGrade } from '../../../shared/evaluationTracks';
import { estimateJepes } from '../../../shared/jepesEstimate';
import { useMediaQuery } from '@/lib/utils';
import { calendarNow } from '@/lib/calendar';
import type { DutyMode } from '@/components/DutyDialog';
import type { Counseling, Duty, Training } from '../../../shared/types';

export function useMemberDetail() {
  const cfg = useMetrics();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const { data: org } = useOrg();
  // The personnel record first (ADR-0017): anyone who sees the Marine on a roster may open it. Their records only for
  // those who may read them (ADR-0015), so a Unit Manager never asks for what they would be refused. Each read of either
  // is logged, so neither is read again on returning to the window within a minute. Once a read is a minute old, or a
  // change made it stale, coming back reads it again, so a training the Marine took back is not still shown.
  const personnel = useQuery({ queryKey: keys.personnel(id), queryFn: () => api.personnelRecord(id), staleTime: 60_000, retry: false });
  const record = personnel.data;
  const { data, isPending, error, refetch } = useQuery({ queryKey: keys.member(id), queryFn: () => api.member(id), staleTime: 60_000, retry: false, enabled: Boolean(record?.canOpenRecords) });
  const { data: readiness } = useQuery({ queryKey: ['readiness', id], queryFn: () => api.memberReadiness(id), enabled: Boolean(data) });
  const { data: rolesData } = useRoles(Boolean(data?.canManageMembers?.length));
  const [tab, setTab] = useParam('tab', 'personnel');
  // One layout at a time: on a phone the duty is a list, not a table to scroll sideways.
  const wide = useMediaQuery('(min-width: 640px)');
  const [counseling, setCounseling] = useState<{ draft: CounselingDraft; row?: Counseling } | null>(null);
  const [amending, setAmending] = useState<Counseling | null>(null);
  const [award, setAward] = useState<any>(null);
  const [duty, setDuty] = useState<DutyMode | null>(null);
  const [dutyView, setDutyView] = useState<Duty | null>(null);
  // A duty moves on with its files (ADR-0024 §3), so the open one is read again after one is added, described or removed,
  // and a decision made from here is on the duty as it stands. One closed meanwhile does not open again.
  const refreshDutyView = useCallback((duty: string) => {
    void api.getRecord('duties', duty).then((fresh) => setDutyView((v) => (v && v.id === duty ? fresh : v))).catch(() => undefined);
  }, []);
  const [trainingView, setTrainingView] = useState<Training | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [prep, setPrep] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  const myTrack = useTrack();
  const person = record?.person;
  // Remembered, then forgotten: opened again once it may not be, the page still holds what it read before.
  useRememberVisit(identity?.user.id, person && id !== identity?.user.id ? { to: `/team/${id}`, title: `${person.rank_abbr ? `${person.rank_abbr} ` : ''}${person.last_name}, ${person.first_name}`, kind: 'marine' } : null);
  useForgetVisit(identity?.user.id, `/team/${id}`, personnel.error);
  const track = person ? trackForGrade(person.rank_grade) : myTrack;
  const metrics = useMemo(() => aggregateMetrics((data?.activities || []).filter(isDone), cfg), [data, cfg]);
  // The Marine's own figures worked on the published tables, as they see it (ADR-0046); opening them is audited.
  const est = useMemo(() => (readiness && Object.keys(readiness).length ? estimateJepes(readiness) : null), [readiness]);
  // A Marine's fitness reports are read only when the overview shows them: each read by someone else is logged (ADR-0047).
  const fitrep = useMemberFitnessReports(data && track === 'fitrep' && tab === 'overview' ? id : '');
  const isSelf = id === identity?.user.id;
  const unitId = data?.detailUnits?.[0] ?? null;
  // Another Marine's figures count what their Analysis counts: what they shared with the units of the first Unit Instance
  // the page lists, read through its first unit. One's own count every record one keeps.
  const figureUnit = isSelf ? null : unitId;
  const memberParams = useMemo(() => { const r = rangeForPeriod(DEFAULT_PERIOD, calendarNow()); return { from: dayKey(r.start), to: dayKey(r.end), user_id: id, ...(figureUnit ? { unit_id: figureUnit } : {}) }; }, [id, figureUnit]);
  const memberMetrics = useMetricsReport(memberParams, Boolean(data));
  const figurePeriod = rangeForPeriod(DEFAULT_PERIOD).label;
  const canCounsel = Boolean(data?.canCounsel?.length) && !isSelf;
  // An award recommendation for this Marine saved as a draft (ADR-0030) opens here from ?draft=, in the unit it names.
  const restoreAward = (p: Record<string, unknown>) => ({ ...emptyAward('unit', unitId), ...p, user_id: id });
  const resumeAward = useResumeDraft('award', (d) => setAward(restoreAward(d.payload)), { subjectId: id, enabled: !isSelf });
  const canManage = Boolean(data?.canManageMembers?.length);
  const [until, setUntil] = useState('');
  const why = useQuery({ queryKey: ['why', id], queryFn: () => api.whyCan(id!), enabled: Boolean(id) && Boolean(data) && tab === 'roles', retry: false });
  const unitLabel = (u: string) => { const x = data?.detailInstances?.flatMap((i) => i.units).find((y) => y.id === u) || (org?.units || []).find((y) => y.id === u); return x ? x.short_name || x.name : u; };
  // A training open here closes once the page has been read again and no longer lists it: un-shared, moved or removed.
  // A read that failed closes nothing, and nothing reopens by itself.
  useEffect(() => { if (trainingView && data && !error && !data.trainings.some((t) => t.id === trainingView.id)) setTrainingView(null); }, [data, error, trainingView]);

  return {
    id, navigate, toast, qc, identity, org, personnel, record, data, isPending, error, refetch, readiness, rolesData, tab, setTab, wide, counseling, setCounseling,
    amending, setAmending, award, setAward, duty, setDuty, dutyView, setDutyView, refreshDutyView, trainingView, setTrainingView, profile, setProfile, prep, setPrep, person, track,
    metrics, est, fitrep, isSelf, unitId, memberParams, memberMetrics, figurePeriod, canCounsel, restoreAward, resumeAward, canManage, until, setUntil, why, unitLabel,
  };
}
