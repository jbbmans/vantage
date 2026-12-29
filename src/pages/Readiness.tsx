import { Save, ExternalLink, Info, RotateCcw } from 'lucide-react';
import { Button, Field, Input, Select, Panel, Badge, NumberInput, Skeleton, Switch } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { PageShell } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { readFailed } from '@/lib/loadState';
import { ARQ_BANDS, fitnessClass } from '../../shared/jepes';
import { MARK_NAMES, type JepesEstimate } from '../../shared/jepesEstimate';
import { EVIDENCE_LEVELS, STRONG_ENTRY, type Recommendation } from '../../shared/evaluation';
import { STRENGTH_MAX } from '../../shared/writer/strength';
import { EVAL_REFERENCES, EVAL_VERIFIED, REC_KINDS } from '../../shared/evalRefs';
import { MCMAP_BELTS, DEGREES, PME_STATUS } from '../../shared/constants';
import { FITREP_SECTIONS } from '../../shared/evaluationTracks';
import { EstimateBreakdown, EstimateSources, EstimateTotal, showRange, totalText } from '@/components/JepesEstimate';
import { humanize } from '@/lib/utils';
import { ComingReport, MyFitnessReports } from '@/components/FitrepStanding';
import { INSTRUCTOR_BELTS } from './readiness/common';
import { useReadinessPage } from './readiness/useReadinessPage';
import { JepesFigures } from './readiness/JepesFigures';
import { ArqFields } from './readiness/ArqFields';

/** The figures a what-if can change: the ones the levers move. */
const WHAT_IF: Array<{ key: string; label: string; kind: 'number' | 'belt' | 'degree'; hint?: string }> = [
  { key: 'rifle_destroys', label: 'ARQ destroys', kind: 'number', hint: '0 to 50' },
  { key: 'rifle_drills', label: 'ARQ drill types', kind: 'number', hint: '0 to 3' },
  { key: 'mcmap_belt', label: 'MCMAP belt', kind: 'belt' },
  { key: 'pft_score', label: 'PFT', kind: 'number', hint: '0 to 300' },
  { key: 'cft_score', label: 'CFT', kind: 'number', hint: '0 to 300' },
  { key: 'ceus', label: 'MarineNet CEUs', kind: 'number' },
  { key: 'degree', label: 'Degree', kind: 'degree' },
  { key: 'courses_in_grade', label: 'Off-duty courses in grade', kind: 'number' },
  { key: 'mos_qual_points', label: 'MOS qualification points', kind: 'number' },
  { key: 'cmd_mos', label: MARK_NAMES.cmd_mos, kind: 'number', hint: '0.0 to 5.0' },
  { key: 'cmd_leadership', label: MARK_NAMES.cmd_leadership, kind: 'number', hint: '0.0 to 5.0' },
  { key: 'cmd_character', label: MARK_NAMES.cmd_character, kind: 'number', hint: '0.0 to 5.0' },
  { key: 'recruiting_referrals', label: 'Recruiting referrals who enlisted', kind: 'number' },
];

/** How the what-if moves the estimate, in words. */
function difference(now: JepesEstimate, then: JepesEstimate): string {
  if (now.exact && then.exact) {
    const d = then.total.low - now.total.low;
    return d === 0 ? 'the same as now' : `${Math.abs(d).toLocaleString('en-US')} ${d > 0 ? 'more' : 'fewer'} than now`;
  }
  return `now ${totalText(now)}`;
}

export default function Readiness({ embedded }: { embedded?: boolean } = {}) {
  const {
    place, track, read, readiness, ownList, own, fitness, form, errors, figures, dirty, whatIf, setWhatIf, whatIfResult, save, set, submit, cut, est, tried, triedEst, trying,
    reports, staleEnd, period, evidence, daysToEnd, annual, recs, ref, effortSort, setEffortSort, byEffort, levers, coaching, bonuses, tryLever,
  } = useReadinessPage();

  if (read.isPending) return <div className="page space-y-3"><Skeleton className="h-10 w-72" /><Skeleton className="h-64" /></div>;
  // An empty form would read as nothing recorded.
  if (readFailed(read)) return <QueryFailure error={read.error} what="Your readiness figures" onRetry={() => read.refetch()} />;

  const recItem = (r: Recommendation) => (
    <li key={r.id} className="rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {r.kind === 'estimate' && r.points != null && <Badge tone="good">+{r.points} {r.points === 1 ? 'point' : 'points'}</Badge>}
        <Badge tone={REC_KINDS[r.kind]?.tone || 'neutral'}>{REC_KINDS[r.kind]?.label || r.kind}</Badge>
        <Badge>{r.effort} effort</Badge>
        <span className="text-2xs text-ink-3">{r.category}</span>
      </div>
      <p className="mt-1.5 text-sm font-medium text-ink">{r.title}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{r.detail}</p>
      {r.kind === 'estimate' && r.upTo != null && <p className="mt-1 text-2xs text-ink-3">Up to {r.upTo} {r.upTo === 1 ? 'point' : 'points'} on this line from where you stand.</p>}
      {r.change && <button type="button" className="mt-1.5 text-xs text-accent hover:underline" aria-label={`Try it in the what-if: ${r.title}`} onClick={() => tryLever(r)}>Try it in the what-if</button>}
    </li>
  );

  if (track === 'fitrep') {
    return (
      <PageShell
        embedded={embedded}
        eyebrow={place.group}
        title="FITREP readiness"
        lede="Your fitness reports, worked from your Master Brief Sheet, with what the next one needs."
        actions={<Button variant="primary" onClick={submit} loading={save.isPending} disabled={!dirty}><Save className="h-4 w-4" />Save</Button>}
      >
        {cut}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <Panel title="Your figures" subtitle="Enter what MOL shows; leave unknowns blank">
              <div ref={figures} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Field label="PFT" hint={fitnessClass(form.pft_score) || undefined} error={errors.pft_score}><NumberInput value={form.pft_score || ''} onChange={(e) => set('pft_score')(e.target.value)} placeholder="0-300" /></Field>
                <Field label="CFT" hint={fitnessClass(form.cft_score) || undefined} error={errors.cft_score}><NumberInput value={form.cft_score || ''} onChange={(e) => set('cft_score')(e.target.value)} placeholder="0-300" /></Field>
                <ArqFields form={form} errors={errors} set={set} />
                <Field label="MCMAP belt" error={errors.mcmap_belt}><Select value={form.mcmap_belt || ''} onValueChange={set('mcmap_belt')} options={MCMAP_BELTS.map((r) => ({ value: r, label: r }))} placeholder="Not entered" /></Field>
                <Field label="PME for grade" error={errors.pme_complete}><Select value={form.pme_complete || ''} onValueChange={set('pme_complete')} options={PME_STATUS.map((r) => ({ value: r, label: humanize(r) }))} placeholder="Not entered" /></Field>
                <div>
                  <Field label="Reporting period ends" hint={daysToEnd == null ? undefined : daysToEnd < 0 ? `Ended ${-daysToEnd}d ago` : daysToEnd === 0 ? 'Ends today' : `${daysToEnd}d left`} error={errors.fitrep_period_end}>
                    <Input type="date" value={form.fitrep_period_end || ''} onChange={(e) => set('fitrep_period_end')(e.target.value)} />
                  </Field>
                  {!form.fitrep_period_end && annual && <button type="button" className="mt-1 text-2xs text-accent hover:underline" title={annual.text} onClick={() => set('fitrep_period_end')(annual.date)}>Use the annual date, {annual.date}</button>}
                </div>
              </div>
            </Panel>
            <Panel title="Your fitness reports" subtitle="From your Master Brief Sheet. Only you see them unless you share one.">
              {fitness.isPending ? <Skeleton className="h-24" /> : readFailed(fitness) ? <PartFailed error={fitness.error} retry={() => void fitness.refetch()} /> : <MyFitnessReports reports={reports} grade={readiness?.rank_grade ? String(readiness.rank_grade) : null} />}
            </Panel>
            <Panel title="The coming report" subtitle="Where it would sit in an RS profile, and the average each third needs">
              <ComingReport reports={reports} />
            </Panel>
            <Panel title="Evidence strength" subtitle={period.from || period.to ? `For the coming report: entries ${period.from ? `from ${period.from} ` : ''}${period.to ? `to ${period.to}` : 'on'}${staleEnd ? `. The period end above is on or before your last report: set the coming one's.` : ''}` : 'Every entry, until you add your last report or the period end'}>
              {ownList.isPending ? <Skeleton className="h-24" /> : !own ? <p className="text-sm text-ink-3">Your entries could not load, so there is no evidence to grade.</p> : <div className="space-y-3">{evidence.map((s) => (
                <section key={s.key} aria-labelledby={`evidence-${s.section}`} className="rounded-lg border border-line p-3">
                  <div className="flex items-baseline justify-between gap-2"><h3 id={`evidence-${s.section}`} className="text-md font-semibold text-ink">Section {s.section}: {s.title}</h3><span className="fig text-xs text-ink-3">{s.entries} {s.entries === 1 ? 'entry' : 'entries'}{s.tagged ? `, ${s.tagged} tagged here` : ''}</span></div>
                  {s.section === 'H' && <p className="text-2xs text-ink-3">For when you served as a reporting official in the period: the evaluations you conducted, or required others to conduct.</p>}
                  <ul className="mt-2 space-y-1.5">{s.attributes.map((a) => (
                    <li key={a.attribute} className="text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-ink">{a.attribute}</span><Badge tone={EVIDENCE_LEVELS[a.level].tone}>{EVIDENCE_LEVELS[a.level].label}</Badge></div>
                      <p className="text-xs text-ink-3">{a.reason}{a.best ? ` Strongest: \u201c${a.best.title}\u201d, ${a.best.points} of ${a.best.of}${a.level === 'thin' && a.best.missing.length ? `: ${a.best.missing.join('; ')}` : ''}.` : ''}</p>
                    </li>
                  ))}</ul>
                </section>
              ))}</div>}
              <p className="mt-3 text-2xs text-ink-3">Each entry is graded by the five strength points the Section C draft uses. Strong takes two entries at {STRONG_ENTRY} or more of {STRENGTH_MAX}, Some one, Thin has entries below {STRONG_ENTRY}, and None has none. It grades the evidence, never you. Sections and attributes per {FITREP_SECTIONS.length === 5 ? ref.citation : ref.order}.</p>
            </Panel>
          </div>
          <div className="space-y-4">
            <Panel title="Where the points are" subtitle="Ordered by impact" action={<button type="button" className="text-xs text-accent hover:underline" onClick={() => setEffortSort((v) => !v)}>{effortSort ? 'By impact' : 'By effort'}</button>}>
              <ol className="space-y-2">{byEffort(recs).map(recItem)}</ol>
            </Panel>
            <References track={track} />
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      embedded={embedded}
      eyebrow={place.group}
      title="JEPES readiness"
      lede="Your JEPES estimate from the order’s tables, part by part. Your score of record is the one on MOL."
      actions={<Button variant="primary" onClick={submit} loading={save.isPending} disabled={!dirty}><Save className="h-4 w-4" />Save</Button>}
    >
      {cut}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel title="Your JEPES estimate" subtitle={est.grade ? `${est.gradeLabel} tables` : 'Your rank is not set, so both the Lance Corporal and Corporal tables are read'}>
            <EstimateTotal est={est} />
            <p className="mt-1 flex items-start gap-1.5 text-xs text-ink-2"><Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />Your score of record is the one on MOL. This works the MCO 1616.1 worksheet on the figures you entered here, with the tables in force today.</p>
            {est.blanks.length > 0 && <p className="mt-1 text-xs text-ink-3">{est.blanks.length} {est.blanks.length === 1 ? 'figure is' : 'figures are'} blank, so {est.blanks.length === 1 ? 'its line spans' : 'their lines span'} the whole range. Enter {est.blanks.length === 1 ? 'it' : 'them'} below to narrow the estimate.</p>}
            <div className="mt-3"><EstimateBreakdown est={est} /></div>
            <div className="mt-3"><EstimateSources est={est} /></div>
          </Panel>

          <Panel title="Your figures" subtitle="Enter what MOL and MCTIMS show; leave unknowns blank">
            <div ref={figures}><JepesFigures form={form} errors={errors} set={set} bonuses={bonuses} est={est} /></div>
          </Panel>

          <Panel title="What if" subtitle="Change a figure to see what it does. Nothing here is saved." action={trying ? <button type="button" className="inline-flex items-center gap-1 text-xs text-accent hover:underline" onClick={() => { setWhatIf({}); requestAnimationFrame(() => whatIfResult.current?.focus()); }}><RotateCcw className="h-3 w-3" aria-hidden />Start over</button> : undefined}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {WHAT_IF.map((f) => {
                const onSet = (v: string) => setWhatIf((w) => ({ ...w, [f.key]: v }));
                if (f.kind === 'belt') return <Field key={f.key} label={`What if: ${f.label}`} hint={`Now ${form.mcmap_belt || 'not entered'}`}><Select value={whatIf[f.key] || ''} onValueChange={onSet} options={[{ value: '', label: 'As now' }, ...MCMAP_BELTS.map((r) => ({ value: r, label: r }))]} /></Field>;
                if (f.kind === 'degree') return <Field key={f.key} label={`What if: ${f.label}`} hint={`Now ${form.degree ? humanize(form.degree) : 'none'}`}><Select value={whatIf[f.key] || ''} onValueChange={onSet} options={[{ value: '', label: 'As now' }, ...DEGREES.map((r) => ({ value: r, label: humanize(r) }))]} /></Field>;
                return <Field key={f.key} label={`What if: ${f.label}`} hint={`Now ${form[f.key] || 'not entered'}`}><NumberInput value={whatIf[f.key] || ''} onChange={(e) => onSet(e.target.value)} placeholder={f.hint || 'As now'} /></Field>;
              })}
              {INSTRUCTOR_BELTS.has(String(tried.mcmap_belt ?? '')) && <div className="col-span-2 sm:col-span-3"><Switch checked={String(tried.mcmap_instructor ?? '') === '1'} onChange={(v) => setWhatIf((w) => ({ ...w, mcmap_instructor: v ? '1' : '0' }))} label={`What if: certified instructor at ${String(tried.mcmap_belt)} belt`} /></div>}
            </div>
            <p ref={whatIfResult} tabIndex={-1} aria-live="polite" className="mt-3 rounded-md bg-surface-2 px-3 py-2 text-sm text-ink">
              {trying ? <>With these changes: <span className="fig font-semibold">{totalText(triedEst)}</span>, {difference(est, triedEst)}.</> : 'Type a figure above, or choose “Try it” on a step, to see the estimate it gives.'}
            </p>
            {trying && <ul className="mt-2 space-y-1">{triedEst.pillars.map((p, i) => {
              const before = est.pillars[i].points;
              if (before.low === p.points.low && before.high === p.points.high) return null;
              return <li key={p.key} className="flex items-baseline justify-between gap-2 text-xs"><span className="text-ink-2">{p.label}</span><span className="fig text-ink">{showRange(before)} now, {showRange(p.points)} with the changes</span></li>;
            })}</ul>}
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Where the points are" subtitle="Blank figures first, then each step by the points it adds" action={<button type="button" className="text-xs text-accent hover:underline" onClick={() => setEffortSort((v) => !v)}>{effortSort ? 'By points' : 'By effort'}</button>}>
            {levers.length ? <ol className="space-y-2">{byEffort(levers).map(recItem)}</ol> : <p className="text-sm text-ink-3">Every line the tables score is at its most.</p>}
            {coaching.length > 0 && <>
              <h3 className="eyebrow mb-2 mt-4">Also worth doing</h3>
              <ul className="space-y-2">{coaching.map(recItem)}</ul>
            </>}
          </Panel>
          <References track={track} />
        </div>
      </div>
    </PageShell>
  );
}

function References({ track }: { track: 'jepes' | 'fitrep' }) {
  const ref = EVAL_REFERENCES[track];
  return (
    <Panel title="References" subtitle={`verified ${EVAL_VERIFIED}`}>
      <ul className="space-y-1.5 text-sm">
        <li><a className="link inline-flex items-center gap-1" href={ref.url} target="_blank" rel="noopener noreferrer">{ref.citation}<ExternalLink className="h-3 w-3" /></a></li>
        {(ref.updates || []).map((u) => <li key={u.id} className="text-xs text-ink-2"><a className="link" href={u.url} target="_blank" rel="noopener noreferrer">{u.id}</a>: {u.note}</li>)}
        {track === 'jepes' && <li className="pt-1 text-xs text-ink-3">ARQ bands ({EVAL_REFERENCES.arq.order}): {ARQ_BANDS.map((b) => `${b.qual} ${b.band}`).join('; ')}.</li>}
        <li className="text-xs text-ink-3"><a className="link" href={EVAL_REFERENCES.pftcft.url} target="_blank" rel="noopener noreferrer">{EVAL_REFERENCES.pftcft.citation}</a> governs PFT/CFT scoring.</li>
      </ul>
      {ref.authoritative && <p className="mt-2 text-2xs text-ink-3">{ref.authoritative}</p>}
    </Panel>
  );
}
