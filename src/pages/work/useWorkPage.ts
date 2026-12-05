// The Work pages' lists, forms and handlers.
import { useCallback, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/components/ui/toast';
import { useResumeDraft } from '@/components/FormDrafts';
import { useParam } from '@/components/common';
import { usePagedRows } from '@/components/PagedList';
import { can, unitsWith, useDeleteRecord, useRestoreRecord, useIdentity, useProjectChoices, useRecordPages, useTeam, useUpdateRecord, usePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { PERMISSIONS } from '../../../shared/permissions';
import { shortName, todayIso } from '@/lib/utils';
import { shiftDay } from '../../../shared/dateRange';
import { RECORD_COUNTED, type ListedTask, type ProjectListFilters, type TaskListFilters, type TaskListSummary } from '../../../shared/recordLists';
import { formatNumber } from '../../../shared/metrics';
import { projectFocus, taskFocus, type ProjectDraft, type TaskDraft } from './common';

/** Every project the reader may read. */
const ALL_PROJECTS: ProjectListFilters = {};
type GroupCount = keyof Omit<TaskListSummary, 'open'>;
type Group = [label: string, rows: ListedTask[], tone: string, count: GroupCount];
/** The groups Tasks shows, in this order, each with the summary's count of it. */
const GROUPS: Array<[label: string, tone: string, count: GroupCount]> = [['Overdue', 'bad', 'overdue'], ['Due this week', 'warn', 'this_week'], ['Later', 'neutral', 'later'], ['Completed', 'good', 'done']];
/** Which of GROUPS a task shows in, by the reader's today. */
const groupOf = (t: ListedTask, today: string) => (t.status === 'completed' ? 3 : !t.due_date ? 2 : t.due_date < today ? 0 : t.due_date <= shiftDay(today, 7) ? 1 : 2);

export function useWorkPage(section: 'tasks' | 'projects') {
  const navigate = useNavigate();
  const toast = useToast();
  const { data: identity } = useIdentity();
  const prefs = usePrefs();
  const tab = section;
  const [showDone, setShowDone] = useState(false);
  // A project's "tasks" link opens Tasks filtered to it, so the filter lives in the address.
  const [projectFilter, setProjectFilter] = useParam('project', 'all');
  const today = todayIso();
  // Each section reads its own list a page at a time (ADR-0032 §1). Tasks soonest due first, with the done and project
  // filters on the server; the groups' counts are of the whole list by the reader's today, whatever page is loaded.
  const taskFilters = useMemo<TaskListFilters>(() => ({ ...(showDone ? {} : { status: 'open' as const }), ...(projectFilter !== 'all' ? { project_id: projectFilter } : {}), today }), [showDone, projectFilter, today]);
  const taskList = useRecordPages('tasks', taskFilters, tab === 'tasks');
  // The rows come soonest due first, but show in their groups with the completed ones last: Show more's focus goes to the
  // first new row as the groups show it, so the reader meets every row it added from there.
  const firstShownTask = useCallback((added: ListedTask[]) => added.reduce<ListedTask | undefined>((first, t) => (!first || groupOf(t, today) < groupOf(first, today) ? t : first), undefined), [today]);
  const { rows: tasks, first: firstTasks, showMore: moreTasks } = usePagedRows(taskList, taskFocus, firstShownTask);
  // Projects the latest changed first, each with what is filed under it counted on the server.
  const projectList = useRecordPages('projects', ALL_PROJECTS, tab === 'projects');
  const { rows: projects, showMore: moreProjects } = usePagedRows(projectList, projectFocus);
  const { data: team } = useTeam(Boolean(identity?.canLead));
  const updateTask = useUpdateRecord('tasks');
  const deleteTask = useDeleteRecord('tasks');
  const deleteProject = useDeleteRecord('projects');
  const restoreTask = useRestoreRecord('tasks');
  const restoreProject = useRestoreRecord('projects');
  const [taskDraft, setTaskDraft] = useState<TaskDraft | null>(null);
  const [projectDraft, setProjectDraft] = useState<ProjectDraft | null>(null);
  const [confirm, setConfirm] = useState<{ store: 'tasks' | 'projects'; row: any } | null>(null);
  // The projects a task may be filed under, by name: the filter's and the form's choices, each with the project it holds
  // even past the first thousand. A task's row names its own project, where the reader may read it.
  const filterChoices = useProjectChoices(projectFilter !== 'all' ? projectFilter : null, tab === 'tasks');
  const formChoices = useProjectChoices(taskDraft?.project_id ?? null, Boolean(taskDraft));
  // Past the first thousand the choices are the latest changed, and the person is told so beside the select.
  const choicesNote = useId();
  const choicesCut = `the ${formatNumber(RECORD_COUNTED)} projects changed most recently`;
  const me = identity?.user.id;
  const roster: any[] = team?.roster || [];
  // A leader has the roster; anyone else has the names the row carries (who set it, who holds it).
  const nameOf = (id?: string | null, named?: string | null) => { if (!id) return ''; if (id === me) return 'Me'; const p = roster.find((r) => r.id === id); return p ? shortName(p) : named || 'a teammate'; };

  // The rows loaded so far, each in its group; the server has already left out what the filters do.
  const groups = useMemo(() => GROUPS.map(([label, tone, count], i): Group => [label, tasks.filter((t) => groupOf(t, today) === i), tone, count]), [tasks, today]);
  const groupCounts = firstTasks?.summary;

  const toggle = async (t: any) => {
    try { await updateTask.mutateAsync({ id: t.id, patch: { status: t.status === 'completed' ? 'active' : 'completed', version: t.version } }); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  const blankTask = (extra: Partial<TaskDraft> = {}): TaskDraft => ({ title: '', notes: '', status: 'planned', priority: 'medium', due_date: '', project_id: projectFilter !== 'all' ? projectFilter : null, assignee_id: null, visibility: prefs.defaultVisibility || 'private', unit_id: identity?.homeUnitId || null, ...extra });
  const newTask = (extra: Partial<TaskDraft> = {}) => setTaskDraft(blankTask(extra));
  // A task saved as a draft (ADR-0030) opens here from ?draft=, as the form it was saved from.
  const taskFromDraft = (p: Record<string, unknown>) => blankTask(p as Partial<TaskDraft>);
  const resume = useResumeDraft('task', (d) => setTaskDraft(taskFromDraft(d.payload)), { enabled: tab === 'tasks' });
  const newProject = () => setProjectDraft({ name: '', description: '', status: 'active', priority: 'medium', progress: 0, start_date: today, target_date: '', organization: '', visibility: prefs.defaultVisibility || 'private', unit_id: identity?.homeUnitId || null });
  const canAssign = unitsWith(identity, PERMISSIONS.CREATE_SHARED_WORK).length > 0;
  const canEditRow = (r: any) => r.user_id === me || can(identity, PERMISSIONS.MANAGE_RECORDS, r.unit_id);
  const canToggleRow = (r: any) => canEditRow(r) || (r.assignee_id === me && r.visibility === 'unit');
  // Whom the form assigns the task to, by name, when that is someone else and not who the task already had: the only time
  // it takes an assignment note.
  const newAssignee = (d: TaskDraft) => {
    const before = d.id ? tasks.find((t) => t.id === d.id)?.assignee_id ?? null : null;
    return canAssign && d.visibility === 'unit' && d.assignee_id && d.assignee_id !== me && d.assignee_id !== before ? nameOf(d.assignee_id) : null;
  };

  return {
    navigate, toast, tab, showDone, setShowDone, projectFilter, setProjectFilter, today, taskList, tasks, moreTasks, projectList, projects, moreProjects,
    deleteTask, deleteProject, restoreTask, restoreProject, taskDraft, setTaskDraft, projectDraft, setProjectDraft, confirm, setConfirm, filterChoices, formChoices,
    choicesNote, choicesCut, me, roster, nameOf, groups, groupCounts, toggle, newTask, taskFromDraft, resume, newProject, canAssign, canEditRow, canToggleRow,
    newAssignee,
  };
}
