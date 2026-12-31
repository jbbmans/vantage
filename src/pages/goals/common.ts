import { canonicalMetricId } from '../../../shared/metricEngine';

export interface GoalDraft {
  id?: string; version?: number; title: string; description: string; type: string; category: string | null;
  metric: string; metric_id: string | null; direction: string; aggregation: string; measure_scope: string;
  baseline_value: number | string; current_value: number | string; target_value: number | string;
  unit_label: string; status: string; period_start: string; period_end: string;
  visibility: 'private' | 'unit'; unit_id: string | null; assignee_id?: string | null;
  /** What the assignee is told with a new assignment (ADR-0031): sent only with one, and kept in a saved draft. */
  assignment_note?: string;
}

/** A stored goal as its form edits it: a column that holds nothing is an empty field. */
export function toGoalDraft(g: any): GoalDraft {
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

export const DIRECTION_OPTIONS = [
  { value: 'increase', label: 'Increase toward the target' },
  { value: 'decrease', label: 'Reduce toward the target' },
  { value: 'threshold', label: 'Reach at least the target' },
  { value: 'completion', label: 'Done or not done' },
];

/** What focus goes to on a goal: its title, which names it. */
export const goalFocus = (id: string) => `goal-${id}`;
