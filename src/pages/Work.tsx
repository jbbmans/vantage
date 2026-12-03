import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, CheckCircle2, Circle, Clock, FolderKanban, ListTodo } from 'lucide-react';
import { Button, Field, Input, Select, Textarea, EmptyState, Badge, Progress, Skeleton, NumberInput } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import RecordDialog from '@/components/RecordDialog';
import { DraftStrip, useResumeDraft } from '@/components/FormDrafts';
import VisibilityPicker from '@/components/VisibilityPicker';
import { DueText, PageShell, StatusBadge, useParam, onText } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { PagedFooter, usePagedRows } from '@/components/PagedList';
import { can, unitsWith, useDeleteRecord, useRestoreRecord, useIdentity, useProjectChoices, useRecordPages, useTeam, useUpdateRecord, usePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { WORK_STATUS, PRIORITIES } from '../../shared/constants';
import { PERMISSIONS } from '../../shared/permissions';
import { humanize, cn, shortName, todayIso } from '@/lib/utils';
import { ASSIGNMENT_NOTE_MAX } from '../../shared/workflowMessages';
import { shiftDay } from '../../shared/dateRange';
import { RECORD_COUNTED, type ListedTask, type ProjectListFilters, type TaskListFilters, type TaskListSummary } from '../../shared/recordLists';
import { formatNumber } from '../../shared/metrics';

interface TaskDraft {
  id?: string; version?: number; title: string; notes: string; status: string; priority: string; due_date: string; project_id: string | null; assignee_id: string | null; visibility: 'private' | 'unit'; unit_id: string | null;
  /** What the assignee is told with a new assignment (ADR-0031): sent only with one, and kept in a saved draft. */
  assignment_note?: string;
}
interface ProjectDraft { id?: string; version?: number; name: string; description: string; status: string; priority: string; progress: number | string; start_date: string; target_date: string; organization: string; visibility: 'private' | 'unit'; unit_id: string | null }

/** What focus goes to on a task or a project: its title, which names it. */
const taskFocus = (id: string) => `task-${id}`;
const projectFocus = (id: string) => `project-${id}`;
/** Every project the reader may read. */
const ALL_PROJECTS: ProjectListFilters = {};
type GroupCount = keyof Omit<TaskListSummary, 'open'>;
type Group = [label: string, rows: ListedTask[], tone: string, count: GroupCount];
/** The groups Tasks shows, in this order, each with the summary's count of it. */
const GROUPS: Array<[label: string, tone: string, count: GroupCount]> = [['Overdue', 'bad', 'overdue'], ['Due this week', 'warn', 'this_week'], ['Later', 'neutral', 'later'], ['Completed', 'good', 'done']];
/** Which of GROUPS a task shows in, by the reader's today. */
const groupOf = (t: ListedTask, today: string) => (t.status === 'completed' ? 3 : !t.due_date ? 2 : t.due_date < today ? 0 : t.due_date <= shiftDay(today, 7) ? 1 : 2);

/** Tasks or projects: two pages of Work, at /work/tasks and /work/projects. */
export default function Work({ section }: { section: 'tasks' | 'projects' }) {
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
  // even past the first thousand. A task's project is named from them.
  const filterChoices = useProjectChoices(projectFilter !== 'all' ? projectFilter : null, tab === 'tasks');
  const formChoices = useProjectChoices(taskDraft?.project_id ?? null, Boolean(taskDraft));
  // Past the first thousand the choices are the latest changed, and the person is told so beside the select.
  const choicesNote = useId();
  const choicesCut = `the ${formatNumber(RECORD_COUNTED)} projects changed most recently`;
  const projectNames = useMemo(() => new Map([...(filterChoices.data?.projects ?? []), ...(formChoices.data?.projects ?? [])].map((p) => [p.id, p.name])), [filterChoices.data, formChoices.data]);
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

  return (
    <PageShell
      eyebrow="Work"
      title={tab === 'projects' ? 'Projects' : 'Tasks'}
      lede={tab === 'projects' ? 'Taskers and projects, with the tasks that roll up to each and how far along they are.' : 'What is in flight and what is due. Completed work becomes a logged activity in one click.'}
      actions={tab === 'projects' ? <Button variant="primary" onClick={newProject}><Plus className="h-4 w-4" />New project</Button> : <Button variant="primary" onClick={() => newTask()}><Plus className="h-4 w-4" />New task</Button>}
    >

      {tab === 'tasks' && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Select aria-label="Project filter" aria-describedby={filterChoices.data?.more ? choicesNote : undefined} className="w-52" value={projectFilter} onValueChange={setProjectFilter} options={[{ value: 'all', label: 'All projects' }, ...(filterChoices.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
            <label className="flex items-center gap-2 text-sm text-ink-2"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />Show completed</label>
            {filterChoices.data?.more && <p id={choicesNote} className="text-xs text-ink-3">The project filter lists {choicesCut}.</p>}
          </div>
          <DraftStrip kind="task" onContinue={resume.open} />
          {taskList.isPending ? <Skeleton className="h-40" /> : taskList.isError && !taskList.data ? <QueryFailure error={taskList.error} what="Your tasks" onRetry={() => taskList.refetch()} /> : tasks.length === 0 && !taskList.hasNextPage ? <div className="card"><EmptyState icon={ListTodo} title="No open tasks" description="Tasks are the things you owe. When one is done, log it as an activity so it counts." action={<Button variant="primary" onClick={() => newTask()}>New task</Button>} /></div> : (
            <div className="space-y-4">
              {groups.filter(([, list]) => list.length).map(([label, list, tone, count]) => (
                <section key={label} className="card" style={{ overflow: 'hidden' }}>
                  <header className="flex items-center gap-2 border-b border-line px-4 py-2"><span className={cn('badge-dot', tone === 'bad' ? 'bg-bad' : tone === 'warn' ? 'bg-warn' : tone === 'good' ? 'bg-good' : 'bg-line-strong')} /><h2 className="text-md font-semibold text-ink">{label}</h2><span className="fig text-xs text-ink-3">{groupCounts ? groupCounts[count] : list.length}</span></header>
                  <ul>{list.map((t) => (
                    <li key={t.id} className="row flex items-start gap-3 px-4 py-2.5">
                      <button type="button" onClick={() => toggle(t)} disabled={!canToggleRow(t)} className="mt-0.5 text-ink-3 hover:text-good disabled:opacity-40" aria-label={t.status === 'completed' ? 'Reopen task' : 'Complete task'}>{t.status === 'completed' ? <CheckCircle2 className="h-5 w-5 text-good" /> : <Circle className="h-5 w-5" />}</button>
                      <div className="min-w-0 flex-1">
                        <Link id={taskFocus(t.id)} to={`/records/tasks/${t.id}`} className={cn('line-clamp-2 text-left text-sm font-medium text-ink hover:underline sm:line-clamp-1', t.status === 'completed' && 'line-through text-ink-3')}>{t.title}</Link>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
                          {t.due_date && <span className={cn('flex items-center gap-1', t.status !== 'completed' && t.due_date < today && 'text-bad')}><Clock className="h-3 w-3" /><DueText value={t.due_date} done={t.status === 'completed'} prefix="" /></span>}
                          {t.project_id && <span>{projectNames.get(t.project_id)}</span>}
                          {t.assignee_id && t.assignee_id !== me && <span>→ {nameOf(t.assignee_id, t.assignee_name)}</span>}
                          {t.user_id !== me && t.user_id !== t.assignee_id && <span>from {nameOf(t.user_id, t.owner_name)}</span>}
                          {t.notes && <span className="truncate">{t.notes}</span>}
                        </p>
                      </div>
                      {t.priority !== 'medium' && <StatusBadge value={t.priority} />}
                      {canEditRow(t) && <Button size="xs" variant="ghost" aria-label={`Edit ${t.title}`} onClick={() => setTaskDraft({ ...t, notes: t.notes || '', due_date: t.due_date || '' })}>Edit</Button>}
                      {t.status === 'completed' && <Button size="xs" variant="soft" onClick={() => window.dispatchEvent(new CustomEvent('vantage:open-quick-log', { detail: t.title }))}>Log it</Button>}
                    </li>
                  ))}</ul>
                </section>
              ))}
              <PagedFooter list={taskList} shown={tasks.length} order="soonest due first" more="More tasks" onMore={moreTasks} className="card" />
            </div>
          )}
        </>
      )}

      {tab === 'projects' && (
        projectList.isPending ? <Skeleton className="h-40" /> : projectList.isError && !projectList.data ? <QueryFailure error={projectList.error} what="Your projects" onRetry={() => projectList.refetch()} /> : projects.length === 0 && !projectList.hasNextPage ? <div className="card"><EmptyState icon={FolderKanban} title="No projects" description="A project groups tasks and activities under one effort so the roll-up writes itself." action={<Button variant="primary" onClick={newProject}>New project</Button>} /></div> : (
          <><div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((p) => {
              // What is filed under it that the reader may read, counted on the server.
              const { task_count: taskCount, tasks_done: done, activity_count: acts } = p;
              const pct = p.progress != null ? Number(p.progress) : taskCount ? Math.round((done / taskCount) * 100) : 0;
              return (
                <article key={p.id} className="card card-hover flex flex-col p-4">
                  <div className="flex items-start justify-between gap-2"><h3 className="text-base font-semibold text-ink"><Link id={projectFocus(p.id)} to={`/records/projects/${p.id}`} className="hover:underline">{p.name}</Link></h3><StatusBadge value={p.status} /></div>
                  {p.description && <p className="mt-1 line-clamp-3 text-sm text-ink-2">{p.description}</p>}
                  <div className="mt-3"><div className="flex justify-between text-xs text-ink-3"><span>{taskCount ? `${done} of ${taskCount} task${taskCount === 1 ? '' : 's'} done` : 'No tasks yet'} · {acts} activit{acts === 1 ? 'y' : 'ies'}</span><span className="fig">{pct}%</span></div><Progress value={pct} className="mt-1" tone={pct >= 100 ? 'good' : 'accent'} /></div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-3">{p.target_date && <Badge tone={p.status !== 'completed' && p.target_date < today ? 'bad' : 'neutral'}><DueText value={p.target_date} done={p.status === 'completed'} /></Badge>}{p.priority !== 'medium' && <StatusBadge value={p.priority} />}{p.visibility === 'unit' && <Badge tone="info">Shared</Badge>}</div>
                  <div className="mt-auto flex justify-between gap-2 border-t border-line pt-3"><Button size="xs" variant="ghost" onClick={() => { navigate(`/work/tasks?project=${encodeURIComponent(p.id)}`); }}>View tasks</Button><span className="flex gap-1"><Button size="xs" variant="ghost" onClick={() => newTask({ project_id: p.id })}>+ Task</Button>{canEditRow(p) && <><Button size="xs" variant="ghost" onClick={() => setProjectDraft({ ...p, description: p.description || '', start_date: p.start_date || '', target_date: p.target_date || '', organization: p.organization || '', progress: p.progress ?? 0 })}>Edit</Button><Button size="xs" variant="ghost" onClick={() => setConfirm({ store: 'projects', row: p })}>Delete</Button></>}</span></div>
                </article>
              );
            })}
          </div>
          <PagedFooter list={projectList} shown={projects.length} order="latest changed first" more="More projects" onMore={moreProjects} className="card mt-3" /></>
        )
      )}

      <RecordDialog<TaskDraft> store="tasks" open={Boolean(taskDraft)} onOpenChange={(o) => { if (!o) { setTaskDraft(null); resume.done(); } }} initial={taskDraft} title={taskDraft?.id ? 'Edit task' : 'New task'} noun="Task"
        formDraft={{ kind: 'task', saved: resume.saved, restore: taskFromDraft, told: (d) => (d.assignee_id && d.assignee_id !== me ? nameOf(d.assignee_id) : null), onChange: resume.done }} validate={(d) => (!d.title.trim() ? 'A title is required.' : null)}
        fields={(d, set, errors) => (
          <>
            <Field label="Title" required error={errors.title}><Input autoFocus value={d.title} onChange={onText(set, 'title')} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Status"><Select value={d.status} onValueChange={(v) => set('status', v)} options={WORK_STATUS.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
              <Field label="Priority"><Select value={d.priority} onValueChange={(v) => set('priority', v)} options={PRIORITIES.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
              <Field label="Due" error={errors.due_date}><Input type="date" value={d.due_date} onChange={onText(set, 'due_date')} /></Field>
              <Field label="Project" hint={formChoices.data?.more ? choicesCut : undefined}><Select value={d.project_id || '__none'} onValueChange={(v) => set('project_id', v === '__none' ? null : v)} options={[{ value: '__none', label: 'None' }, ...(formChoices.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))]} /></Field>
            </div>
            {canAssign && d.visibility === 'unit' && <Field label="Assign to" hint="members of the shared unit"><Select value={d.assignee_id || '__me'} onValueChange={(v) => set('assignee_id', v === '__me' ? null : v)} options={[{ value: '__me', label: 'Myself' }, ...roster.filter((r) => r.id !== me && r.memberships.some((m: any) => m.unit_id === d.unit_id)).map((r) => ({ value: r.id, label: `${r.rank_abbr || ''} ${r.last_name}, ${r.first_name}`.trim() }))]} /></Field>}
            <AssignmentNote to={newAssignee(d)} value={d.assignment_note} error={errors.assignment_note} onChange={(v) => set('assignment_note', v)} />
            <Field label="Notes"><Textarea rows={3} value={d.notes} onChange={onText(set, 'notes')} /></Field>
            <VisibilityPicker permission={PERMISSIONS.CREATE_SHARED_WORK} value={d.visibility} unitId={d.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); }} />
            {d.id && <div className="flex justify-end"><Button size="xs" variant="danger" onClick={() => { setConfirm({ store: 'tasks', row: d }); setTaskDraft(null); }}>Delete task</Button></div>}
          </>
        )} />
      <RecordDialog<ProjectDraft> store="projects" open={Boolean(projectDraft)} onOpenChange={(o) => { if (!o) setProjectDraft(null); }} initial={projectDraft} title={projectDraft?.id ? 'Edit project' : 'New project'} noun="Project" validate={(d) => (!d.name.trim() ? 'A name is required.' : null)}
        fields={(d, set, errors) => (
          <>
            <Field label="Name" required error={errors.name}><Input autoFocus value={d.name} onChange={onText(set, 'name')} /></Field>
            <Field label="Description"><Textarea rows={3} value={d.description} onChange={onText(set, 'description')} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Status"><Select value={d.status} onValueChange={(v) => set('status', v)} options={WORK_STATUS.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
              <Field label="Priority"><Select value={d.priority} onValueChange={(v) => set('priority', v)} options={PRIORITIES.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
              <Field label="Start"><Input type="date" value={d.start_date} onChange={onText(set, 'start_date')} /></Field>
              <Field label="Target"><Input type="date" value={d.target_date} onChange={onText(set, 'target_date')} /></Field>
              <Field label="Progress %" error={errors.progress}><NumberInput value={d.progress} onChange={onText(set, 'progress')} /></Field>
              <Field label="Organization"><Input value={d.organization} onChange={onText(set, 'organization')} /></Field>
            </div>
            <VisibilityPicker permission={PERMISSIONS.CREATE_SHARED_WORK} value={d.visibility} unitId={d.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); }} />
          </>
        )} />
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title={`Delete this ${confirm?.store === 'tasks' ? 'task' : 'project'}?`} body="It moves to the recycle bin for 30 days." onConfirm={async () => { try { const { store, row } = confirm!; await (store === 'tasks' ? deleteTask : deleteProject).mutateAsync(row.id); toast.success(store === 'tasks' ? 'Task deleted.' : 'Project deleted.', { label: 'Undo', onClick: () => (store === 'tasks' ? restoreTask : restoreProject).mutateAsync(row.id).then(() => toast.success('Restored.')).catch((e) => toast.error(api.errorText(e))) }); } catch (e) { toast.error(api.errorText(e)); } }} />
    </PageShell>
  );
}

/**
 * The note a new assignment carries (ADR-0031), kept on the task where its assignee reads it; the notice they get names
 * the task, never the note. The server takes one only with an assignment to someone else, so it is offered only then,
 * and let go of when the form stops assigning it (back to Myself, or made private).
 */
function AssignmentNote({ to, value, error, onChange }: { to: string | null; value: string | undefined; error?: string; onChange: (v: string | undefined) => void }) {
  const uid = useId();
  const orphaned = !to && value !== undefined;
  useEffect(() => { if (orphaned) onChange(undefined); }, [orphaned, onChange]);
  if (!to) return null;
  const text = value ?? '';
  return (
    <div>
      <Field label={`Note for ${to}`} hint={`optional · ${text.length} of ${ASSIGNMENT_NOTE_MAX}`} error={error}>
        <Textarea rows={2} value={text} maxLength={ASSIGNMENT_NOTE_MAX} aria-describedby={`${uid}-kept`} placeholder="What they should know to start" onChange={(e) => onChange(e.target.value)} />
      </Field>
      <p id={`${uid}-kept`} className="mt-1 text-xs text-ink-3">It stays on the task, where they read it. The notice they get does not quote it.</p>
    </div>
  );
}
