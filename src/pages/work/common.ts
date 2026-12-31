export interface TaskDraft {
  id?: string; version?: number; title: string; notes: string; status: string; priority: string; due_date: string; project_id: string | null; assignee_id: string | null; visibility: 'private' | 'unit'; unit_id: string | null;
  /** What the assignee is told with a new assignment (ADR-0031): sent only with one, and kept in a saved draft. */
  assignment_note?: string;
}
export interface ProjectDraft { id?: string; version?: number; name: string; description: string; status: string; priority: string; progress: number | string; start_date: string; target_date: string; organization: string; visibility: 'private' | 'unit'; unit_id: string | null }

/** A stored task or project as its form edits it: a column that holds nothing is an empty field. */
export const toTaskDraft = (row: object): TaskDraft => {
  const t = row as { [K in keyof TaskDraft]: TaskDraft[K] | null };
  return { ...t, notes: t.notes || '', due_date: t.due_date || '' } as TaskDraft;
};
export const toProjectDraft = (row: object): ProjectDraft => {
  const p = row as { [K in keyof ProjectDraft]: ProjectDraft[K] | null };
  return { ...p, description: p.description || '', start_date: p.start_date || '', target_date: p.target_date || '', organization: p.organization || '', progress: p.progress ?? 0 } as ProjectDraft;
};

/** What focus goes to on a task or a project: its title, which names it. */
export const taskFocus = (id: string) => `task-${id}`;
export const projectFocus = (id: string) => `project-${id}`;
