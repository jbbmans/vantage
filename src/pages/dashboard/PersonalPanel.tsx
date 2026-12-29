import { Link } from 'react-router-dom';
import { GraduationCap, Target } from 'lucide-react';
import { Panel, Progress } from '@/components/ui/primitives';
import { DateText } from '@/components/common';
import type { RecordSummary } from '../../../shared/api/record';
import type { RecordRows } from '../../../shared/types';
import { formatNumber } from '../../../shared/metrics';
import type { NeedStep } from '../../../shared/today';
import { goalPace } from '../../../shared/metricEngine';
import { useModulesOff } from '@/lib/useNav';

/** The person's own figures and where their goals stand. Reminders with a date are in Needs you, so they are not here too. */
type Goals = Array<RecordRows['goals']>;

export function PersonalPanel({ summary, goals, nextStep, stepListed }: { summary: RecordSummary | undefined; goals: Goals; nextStep: NeedStep | null; stepListed: boolean }) {
  // Goals and the career plan are modules (ADR-0079): one the Unit Instance does not offer is not shown or asked for here.
  const off = useModulesOff();
  const goalsOn = !off.has('goals');
  const planOn = !off.has('careerPlan');
  const active = goalsOn ? goals.filter((g) => g.status === 'active').slice(0, 2) : [];
  const step = planOn && !stepListed ? nextStep : null;
  const invite = goalsOn && planOn ? 'Set a goal or a career step and it shows here.' : goalsOn ? 'Set a goal and it shows here.' : planOn ? 'Set a career step and it shows here.' : null;
  return (
    // The ledger line opens the record, so the panel needs no second link to it.
    <Panel title="Your record and development">
      {summary && (
        // A ledger line across the panel's head, not a box in the box: three figures between hairline rules.
        <Link to="/record" className="-mx-5 -mt-5 mb-4 grid grid-cols-3 divide-x divide-line border-b border-line text-center transition-colors hover:bg-surface-2">
          <span className="px-2 py-3"><span className="fig block text-xl font-semibold text-ink">{summary.contributions.documents_researched}</span><span className="text-2xs text-ink-3">documents researched</span></span>
          <span className="px-2 py-3"><span className="fig block text-xl font-semibold text-ink">{summary.contributions.verified_outcomes}</span><span className="text-2xs text-ink-3">verified</span></span>
          <span className="px-2 py-3"><span className="fig block text-xl font-semibold text-ink">{summary.personal.activities}</span><span className="text-2xs text-ink-3">own entries</span></span>
        </Link>
      )}
      <ul className="space-y-3 text-sm">
        {active.map((g) => {
          const pct = g.progress?.percent ?? (g.target_value ? Math.min(100, (Number(g.current_value) / Number(g.target_value)) * 100) : 0);
          const pace = goalPace(g, { ...g.progress, percent: pct, met: g.progress?.met ?? pct >= 100 });
          return (
            <li key={g.id}>
              <Link to="/goals" className="flex items-baseline justify-between gap-2 hover:underline"><span className="flex items-center gap-1.5 truncate text-ink"><Target className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />{g.title}</span><span className="fig shrink-0 text-xs text-ink-3">{pace?.pace === 'behind' && <span className="font-medium text-warn">Behind pace · </span>}{formatNumber(Number(g.current_value))}{g.target_value ? ` / ${formatNumber(Number(g.target_value))}` : ''}</span></Link>
              <div className="relative mt-1">
                <Progress value={pct} tone={pct >= 100 ? 'good' : pace?.pace === 'behind' ? 'warn' : 'accent'} label={`${g.title} progress`} />
                {pace && <span className="absolute -top-[3px] h-3 w-0.5 -translate-x-1/2 rounded-full bg-ink-3/70" style={{ left: `${pace.expected}%` }} aria-hidden />}
              </div>
            </li>
          );
        })}
        {step && (
          <li>
            <Link to="/career" className="flex items-start gap-1.5 text-ink hover:underline"><GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden /><span>Next career step: {step.title}{step.due_date ? <span className="text-ink-3"> · by <DateText value={step.due_date} /></span> : null}</span></Link>
          </li>
        )}
        {!active.length && !(planOn && nextStep) && invite && <li className="text-ink-3">{invite}</li>}
      </ul>
    </Panel>
  );
}
