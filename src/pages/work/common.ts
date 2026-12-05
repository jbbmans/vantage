// The task and project forms' drafts, and the names the Work pages and their parts share.
export interface TaskDraft {
  id?: string; version?: number; title: string; notes: string; status: string; priority: string; due_date: string; project_id: string | null; assignee_id: string | null; visibility: 'private' | 'unit'; unit_id: string | null;
  /** What the assignee is told with a new assignment (ADR-0031): sent only with one, and kept in a saved draft. */
  assignment_note?: string;
}
export interface ProjectDraft { id?: string; version?: number; name: string; description: string; status: string; priority: string; progress: number | string; start_date: string; target_date: string; organization: string; visibility: 'private' | 'unit'; unit_id: string | null }

/** What focus goes to on a task or a project: its title, which names it. */
export const taskFocus = (id: string) => `task-${id}`;
export const projectFocus = (id: string) => `project-${id}`;
