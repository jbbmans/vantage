import { useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { useRefusal } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { keys, useFitnessReports, useOwnActivities, useReadiness, useTrack } from '@/lib/queries';
import * as api from '@/lib/api';
import { recommend, EFFORT_ORDER } from '../../../shared/jepes';
import { estimateJepes, bonusItems, JEPES_READINESS_COLUMNS } from '../../../shared/jepesEstimate';
import { fitrepEvidence, inPeriod, recommendFitrep, annualEnd, type Recommendation } from '../../../shared/evaluation';
import { isDone } from '../../../shared/constants';
import { EVAL_REFERENCES } from '../../../shared/evalRefs';
import { formatNumber } from '../../../shared/metrics';
import { hasOutcome } from '../../../shared/outcome';
import { areaBalance } from '../../../shared/narrative';
import { areaAmong, areasFor, daysUntil } from '../../../shared/evaluationTracks';
import { usePlace } from '@/lib/place';
import { dayAfter, lastPeriodEnd } from '@/components/FitrepStanding';

const SAVED = ['pft_score', 'cft_score', 'rifle_qual', 'mcmap_belt', 'ceus', 'college_credits', 'degree', 'pme_complete', 'cmd_character', 'cmd_mos', 'cmd_leadership', 'fitrep_period_end', ...JEPES_READINESS_COLUMNS];
const FLAGS = new Set(['mcmap_instructor', 'bonus_di_school', 'bonus_recruiter_school', 'bonus_msg_school', 'bonus_combat_instructor', 'bonus_security_forces', 'bonus_reserve_affiliation']);

/** The figures as the page's fields hold them: text, and empty where none is recorded. */
const asTyped = (r: object): Record<string, string> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? '' : String(v)]));
/** Whether a field holds what is recorded. A switch nobody has recorded reads as off, so off is no change to it. */
const isRecorded = (recorded: Record<string, string>, k: string, v: string) => v === (recorded[k] || (FLAGS.has(k) ? '0' : ''));
const changes = (typed: Record<string, string>, recorded: Record<string, string>) => Object.fromEntries(Object.entries(typed).filter(([k, v]) => !isRecorded(recorded, k, v)));
const nonBlank = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim() !== ''));

export function useReadinessPage() {
  const place = usePlace();
  const toast = useToast();
  const qc = useQueryClient();
  const track = useTrack();
  const read = useReadiness();
  const readiness = read.data;
  // Only the reader's own entries, whole: nobody else's are read for this page, and the unit's never crowd them out.
  const ownList = useOwnActivities();
  const own = ownList.data;
  const fitness = useFitnessReports(track === 'fitrep');
  // What is typed here lies over the figures as last read, and only it is saved. A figure changed meanwhile in another
  // window, or by an import, shows here and stays, unless it is the one being typed.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const recorded = useMemo(() => asTyped(readiness || {}), [readiness]);
  const form = useMemo(() => ({ ...recorded, ...typed }), [recorded, typed]);
  const dirty = Object.keys(changes(typed, recorded)).length > 0;
  const [whatIf, setWhatIf] = useState<Record<string, string>>({});
  const whatIfResult = useRef<HTMLParagraphElement>(null);
  // A refused save marks its figures and focus goes to the first; a refusal no figure on this track shows is a toast.
  // Only the "Your figures" panel is searched: the FITREP page has other fields that can be marked.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const figures = useRef<HTMLDivElement>(null);
  const refuse = useRefusal(figures, toast.error);
  const save = useMutation({
    mutationFn: (figures: Record<string, string>) => api.saveReadiness(Object.fromEntries(SAVED.filter((k) => k in figures).map((k) => [k, figures[k] === '' ? null : FLAGS.has(k) ? (figures[k] === '1' ? 1 : 0) : figures[k]]))),
    onMutate: () => setErrors({}),
    onSuccess: (data, sent) => {
      qc.setQueryData(keys.readiness, data);
      qc.invalidateQueries({ queryKey: keys.readiness });
      toast.success('Readiness saved.');
      // What was sent is recorded now. A figure typed again while it was on its way is still to be saved, unless it was
      // put back to what is recorded.
      setTyped((t) => changes(Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== sent[k])), asTyped(data)));
    },
    onError: (e) => { setTyped((t) => changes(t, recorded)); setErrors((e instanceof api.ApiError && e.fieldErrors) || {}); refuse(api.errorText(e)); },
  });
  // Put back to what is recorded, a figure is no longer a change: sent with the next one, it could undo a newer value.
  // While a save is on its way, what is recorded is about to change, so what is typed then is weighed once it is answered.
  const set = (k: string) => (v: string) => setTyped((t) => {
    const { [k]: _was, ...others } = t;
    return !save.isPending && isRecorded(recorded, k, v) ? others : { ...t, [k]: v };
  });
  const submit = () => save.mutate(typed);

  // Work done, and not work planned (isDone), as the Section C draft reads it: a plan is no evidence yet.
  const mine = useMemo(() => (own?.rows ?? []).filter(isDone), [own]);
  // Own entries stop at the per-person record limit; should a lowered limit leave more, the figures say they count part.
  // Entries that could not load are said to be missing, never read as none logged.
  const cut = own && own.total > own.rows.length
    ? <p className="mb-3 text-xs text-warn">Counting {formatNumber(own.rows.length)} of your {formatNumber(own.total)} entries: the rest are past this Unit Instance’s per-person limit.</p>
    : !own && ownList.isError ? <PartFailed className="mb-3" error={ownList.error} what="Your entries" so="nothing here counts them" retry={() => void ownList.refetch()} />
      : null;
  // An entry keeps the area name of the track it was logged under; JEPES balance reads each by its JEPES name.
  const stats = useMemo(() => ({ total: mine.length, withOutcome: mine.filter((a) => hasOutcome(a.result)).length, thinAreas: areaBalance(mine.map((a) => ({ ...a, eval_area: areaAmong(a.eval_area, areasFor('jepes')) })) as never, areasFor('jepes')).filter((b) => b.count === 0).map((b) => b.area) }), [mine]);
  const profile = useMemo(() => ({ ...(readiness || {}), ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === '' ? null : v])) }), [readiness, form]);
  const est = useMemo(() => estimateJepes(profile), [profile]);
  // A what-if is never saved: it is the figures as typed with the changes laid over them, worked the same way.
  const tried = useMemo(() => ({ ...profile, ...nonBlank(whatIf) }), [profile, whatIf]);
  const triedEst = useMemo(() => estimateJepes(tried), [tried]);
  const trying = Object.keys(nonBlank(whatIf)).length > 0;
  const reports = useMemo(() => fitness.data?.reports ?? [], [fitness.data]);
  // The coming report's period: from the day after the last report entered to the period end on the page.
  const lastEnd = lastPeriodEnd(reports);
  const periodFrom = lastEnd ? dayAfter(lastEnd) : null;
  // A period end on or before the last report entered is the last one's, not the coming one's: the period runs on.
  const staleEnd = Boolean(periodFrom && form.fitrep_period_end && form.fitrep_period_end < periodFrom);
  const period = useMemo(() => ({ from: periodFrom, to: staleEnd ? null : form.fitrep_period_end || null }), [periodFrom, staleEnd, form.fitrep_period_end]);
  const evidence = useMemo(() => fitrepEvidence(mine, period), [mine, period]);
  // On the FITREP track the coaching counts the coming report's entries, as evidence strength does.
  const fitrepStats = useMemo(() => { const inIt = inPeriod(mine, period); return { total: inIt.length, withOutcome: inIt.filter((a) => hasOutcome(a.result)).length }; }, [mine, period]);
  const daysToEnd = daysUntil(form.fitrep_period_end || null);
  const annual = useMemo(() => annualEnd(String(readiness?.rank_grade || '')), [readiness?.rank_grade]);
  // Until the entries are in, the steps leave them out rather than coach from an empty list.
  const recs = useMemo(() => (track === 'fitrep' ? recommendFitrep(profile, own ? fitrepStats : {}, { evidence: own ? evidence : [], daysToEnd }) : recommend(profile, own ? stats : {})), [track, profile, own, stats, fitrepStats, evidence, daysToEnd]);
  const ref = EVAL_REFERENCES[track];
  const [effortSort, setEffortSort] = useState(false);
  const byEffort = (list: Recommendation[]) => (effortSort ? [...list].sort((a, b) => EFFORT_ORDER[a.effort] - EFFORT_ORDER[b.effort] || b.priority - a.priority) : list);
  // On the JEPES track the estimator's levers come first, in its order; the coaching no table scores follows.
  const levers = recs.filter((r) => r.upTo !== undefined);
  const coaching = recs.filter((r) => r.upTo === undefined);
  const bonuses = useMemo(() => bonusItems(est.on), [est.on]);

  const tryLever = (r: Recommendation) => {
    if (!r.change) return;
    setWhatIf((w) => ({ ...w, ...Object.fromEntries(Object.entries(r.change!).map(([k, v]) => [k, String(v)])) }));
    // To where the answer is, so it is seen and, read aloud, heard.
    requestAnimationFrame(() => whatIfResult.current?.focus());
  };

  return {
    place, track, read, readiness, ownList, own, fitness, form, errors, figures, dirty, whatIf, setWhatIf, whatIfResult, save, set, submit, cut, est, tried, triedEst, trying,
    reports, staleEnd, period, evidence, daysToEnd, annual, recs, ref, effortSort, setEffortSort, byEffort, levers, coaching, bonuses, tryLever,
  };
}
