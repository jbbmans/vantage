// The goal form's draft, and the names the Goals page and its parts share.
export interface GoalDraft {
  id?: string; version?: number; title: string; description: string; type: string; category: string | null;
  metric: string; metric_id: string | null; direction: string; aggregation: string; measure_scope: string;
  baseline_value: number | string; current_value: number | string; target_value: number | string;
  unit_label: string; status: string; period_start: string; period_end: string;
  visibility: 'private' | 'unit'; unit_id: string | null; assignee_id?: string | null;
  /** What the assignee is told with a new assignment (ADR-0031): sent only with one, and kept in a saved draft. */
  assignment_note?: string;
}

export const DIRECTION_OPTIONS = [
  { value: 'increase', label: 'Increase toward the target' },
  { value: 'decrease', label: 'Reduce toward the target' },
  { value: 'threshold', label: 'Reach at least the target' },
  { value: 'completion', label: 'Done or not done' },
];

/** What focus goes to on a goal: its title, which names it. */
export const goalFocus = (id: string) => `goal-${id}`;
