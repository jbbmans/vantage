// One goal in the list: its progress, pace, period and what can be done with it.
import { Info } from 'lucide-react';
import { Button, Badge, Progress } from '@/components/ui/primitives';
import { DateText, StatusBadge } from '@/components/common';
import { formatNumber, formatDollars } from '../../../shared/metrics';
import { daysUntil } from '../../../shared/evaluationTracks';
import { canonicalMetricId, goalPace, type Pace } from '../../../shared/metricEngine';
import { humanize, cn } from '@/lib/utils';
import { DIRECTION_OPTIONS, goalFocus, type GoalDraft } from './common';
import type { useGoalsPage } from './useGoalsPage';

const PACE: Record<Pace, { label: string; tone: string }> = {
  ahead: { label: 'Ahead of pace', tone: 'text-good' },
  on: { label: 'On pace', tone: 'text-ink-2' },
  behind: { label: 'Behind pace', tone: 'text-warn' },
};

// "21 of 30 UMTs", "60 of 100% complete": the unit once, on the target, and a percent sign against its number.
const bare = (g: { metric_id?: string | null }, n: number) => (String(g.metric_id || '').startsWith('money:') ? formatDollars(n) : formatNumber(n));
const format = (g: { metric_id?: string | null; unit_label?: string | null }, n: number) => (String(g.metric_id || '').startsWith('money:') || !g.unit_label ? bare(g, n) : `${formatNumber(n)}${String(g.unit_label).startsWith('%') ? '' : ' '}${g.unit_label}`);

type GoalsPage = ReturnType<typeof useGoalsPage>;
type Props = Pick<GoalsPage, 'canEditRow' | 'setCounted' | 'setDraft' | 'setConfirm'> & { g: GoalsPage['list'][number] };

export function GoalCard({ g, canEditRow, setCounted, setDraft, setConfirm }: Props) {
  const p = g.progress || { current: Number(g.current_value) || 0, percent: 0, met: false, auto: false, basis: '', measuresEntries: false, outcomes: 0 };
  const days = daysUntil(g.period_end);
  const pace = goalPace(g, p);
  return (
    <article className="card card-hover p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={goalFocus(g.id)} tabIndex={-1} className="text-base font-semibold text-ink outline-none focus-visible:underline">{g.title}</h3>
          <p className="mt-0.5 text-xs text-ink-3">
            {humanize(g.type)}
            {p.auto ? ` · ${DIRECTION_OPTIONS.find((d) => d.value === g.direction)?.label || 'Tracked automatically'}` : ' · Tracked by hand'}
            {g.category ? ` · ${g.category}` : ''}
          </p>
        </div>
        <StatusBadge value={g.status} />
      </div>
      {g.description && <p className="mt-2 text-sm text-ink-2">{g.description}</p>}

      {p.measuresEntries && (
        <p className="mt-2 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/5 px-2.5 py-2 text-xs text-ink">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
          This goal counts entries, not outcomes. Its recorded value is kept. Set a new one on what the work produced.
        </p>
      )}

      <div className="mt-3">
        <div className="flex items-baseline justify-between text-sm">
          <span className="fig font-semibold text-ink">
            {g.target_value != null && g.direction !== 'completion'
              ? <>{bare(g, p.current)}<span className="font-normal text-ink-3"> of {format(g, Number(g.target_value))}</span></>
              : format(g, p.current)}
          </span>
          <span className="fig text-xs text-ink-3">
            {pace && <span className={cn('font-medium', PACE[pace.pace].tone)} title={`${Math.round(p.percent)}% done with ${pace.expected}% of the period gone`}>{PACE[pace.pace].label} · </span>}
            {p.met ? <span className="text-good">Met</span> : `${Math.round(p.percent)}%`}
          </span>
        </div>
        {/* The tick is where an even pace would have it by now. */}
        <div className="relative mt-1.5">
          <Progress value={p.percent} label={`${g.title}: ${Math.round(p.percent)}%`} tone={p.met ? 'good' : pace ? (pace.pace === 'behind' ? 'warn' : 'accent') : days != null && days < 14 && p.percent < 70 ? 'warn' : 'accent'} />
          {pace && <span className="absolute -top-[3px] h-3 w-0.5 -translate-x-1/2 rounded-full bg-ink-3/70" style={{ left: `${pace.expected}%` }} aria-hidden />}
        </div>
      </div>

      {p.basis && <p className="mt-2 text-2xs leading-relaxed text-ink-3">{p.basis}</p>}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
        <span>
          {g.period_end ? (
            <>Ends <DateText value={g.period_end} />{days != null && g.status === 'active' && <span className={cn('ml-1', days < 0 ? 'text-bad' : days < 14 ? 'text-warn' : '')}>· {days < 0 ? `ended ${-days === 1 ? 'yesterday' : `${-days} days ago`}` : days === 0 ? 'last day' : days === 1 ? '1 day left' : `${days} days left`}</span>}</>
          ) : 'No end date'}
          {g.visibility === 'unit' && <Badge tone="info" className="ml-2">Shared</Badge>}
        </span>
        <span className="flex gap-1">
          {p.auto && !p.measuresEntries && <Button size="xs" variant="ghost" onClick={() => setCounted(g)}>What counted?</Button>}
          {canEditRow(g) && <Button size="xs" variant="ghost" onClick={() => setDraft(toDraft(g))}>Edit</Button>}
          {canEditRow(g) && <Button size="xs" variant="ghost" onClick={() => setConfirm(g)}>Delete</Button>}
        </span>
      </div>
    </article>
  );
}

function toDraft(g: any): GoalDraft {
  return {
    ...g,
    description: g.description || '',
    unit_label: g.unit_label || '',
    period_start: g.period_start || '',
    period_end: g.period_end || '',
    target_value: g.target_value ?? '',
    baseline_value: g.baseline_value ?? 0,
    current_value: g.current_value ?? 0,
    // An id saved under an older unit key ("quantity:discrepancie") selects the metric it now goes by.
    metric_id: g.metric_id ? canonicalMetricId(g.metric_id) : null,
    direction: g.direction || 'increase',
    aggregation: g.aggregation || 'sum',
    measure_scope: g.measure_scope || 'subject',
  };
}
