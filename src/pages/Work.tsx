import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useToast } from '@/components/ui/toast';
import { Link } from 'react-router-dom';
import { Plus, CheckCircle2, Circle, Clock, FolderKanban, ListTodo } from 'lucide-react';
import { Button, Field, Input, Select, Textarea, EmptyState, Badge, Progress, Skeleton, NumberInput } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import RecordDialog from '@/components/RecordDialog';
import { DraftStrip } from '@/components/FormDrafts';
import VisibilityPicker from '@/components/VisibilityPicker';
import { DueText, PageShell, StatusBadge, onText } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { EmptyList, PagedFooter, RefreshFailed } from '@/components/PagedList';
import * as api from '@/lib/api';
import { WORK_STATUS, PRIORITIES } from '../../shared/constants';
import { PERMISSIONS } from '../../shared/permissions';
import { emptied } from '@/lib/useAct';
import { humanize, cn } from '@/lib/utils';
import { ASSIGNMENT_NOTE_MAX } from '../../shared/workflowMessages';
import { projectFocus, taskFocus, type ProjectDraft, type TaskDraft } from './work/common';
import { useWorkPage } from './work/useWorkPage';

/** Tasks or projects: two pages of Work, at /work/tasks and /work/projects. */
export default function Work({ section }: { section: 'tasks' | 'projects' }) {
  const {
    navigate, toast, tab, showDone, setShowDone, projectFilter, setProjectFilter, today, taskList, tasks, moreTasks, projectList, projects, moreProjects,
    deleteTask, deleteProject, restoreTask, restoreProject, taskDraft, setTaskDraft, projectDraft, setProjectDraft, confirm, setConfirm, filterChoices, formChoices,
    choicesNote, choicesCut, me, nameOf, groups, groupCounts, toggle, newTask, taskFromDraft, resume, newProject, canEditRow, canToggleRow,
    newAssignee, assignable, quickAdd,
  } = useWorkPage(section);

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
          <QuickAddTask people={assignable} onAdd={quickAdd} />
          <DraftStrip kind="task" onContinue={resume.open} />
          {taskList.isPending ? <Skeleton className="h-40" /> : taskList.isError && !taskList.data ? <QueryFailure error={taskList.error} what="Your tasks" onRetry={() => taskList.refetch()} /> : tasks.length === 0 && !taskList.hasNextPage ? <EmptyList list={taskList}><EmptyState icon={ListTodo} title="No open tasks" description="Tasks are the things you owe. When one is done, log it as an activity so it counts." action={<Button variant="primary" onClick={() => newTask()}>New task</Button>} /></EmptyList> : (
            <div className="space-y-4">
              <RefreshFailed list={taskList} className="" />
              {groups.filter(([, list]) => list.length).map(([label, list, tone, count]) => (
                <section key={label} className="card" style={{ overflow: 'hidden' }}>
                  <header className="flex items-center gap-2 border-b border-line px-4 py-2"><span className={cn('badge-dot', tone === 'bad' ? 'bg-bad' : tone === 'warn' ? 'bg-warn' : tone === 'good' ? 'bg-good' : 'bg-line-strong')} /><h2 className="text-md font-semibold text-ink">{label}</h2><span className="fig text-xs text-ink-3">{groupCounts ? groupCounts[count] : list.length}</span></header>
                  <ul>{list.map((t) => (
                    <li key={t.id} className="row flex items-start gap-3 px-4 py-2.5">
                      <button type="button" onClick={() => toggle(t)} disabled={!canToggleRow(t)} title={t.status === 'completed' ? 'Reopen' : 'Mark done'} className="-m-1 mt-0 rounded-full p-1 text-ink-3 hover:bg-good/10 hover:text-good disabled:opacity-40" aria-label={t.status === 'completed' ? 'Reopen task' : 'Complete task'}>{t.status === 'completed' ? <CheckCircle2 className="h-5 w-5 text-good" /> : <Circle className="h-5 w-5" />}</button>
                      <div className="min-w-0 flex-1">
                        <Link id={taskFocus(t.id)} to={`/records/tasks/${t.id}`} className={cn('line-clamp-2 text-left text-sm font-medium text-ink hover:underline sm:line-clamp-1', t.status === 'completed' && 'line-through text-ink-3')}>{t.title}</Link>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
                          {t.due_date && <span className={cn('flex items-center gap-1', t.status !== 'completed' && t.due_date < today && 'text-bad')}><Clock className="h-3 w-3" /><DueText value={t.due_date} done={t.status === 'completed'} prefix="" /></span>}
                          {t.project_name && <span>{t.project_name}</span>}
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
        projectList.isPending ? <Skeleton className="h-40" /> : projectList.isError && !projectList.data ? <QueryFailure error={projectList.error} what="Your projects" onRetry={() => projectList.refetch()} /> : projects.length === 0 && !projectList.hasNextPage ? <EmptyList list={projectList}><EmptyState icon={FolderKanban} title="No projects" description="A project groups tasks and activities under one effort so the roll-up writes itself." action={<Button variant="primary" onClick={newProject}>New project</Button>} /></EmptyList> : (
          <><RefreshFailed list={projectList} /><div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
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
              <Field label="Due" error={errors.due_date}><Input type="date" value={d.due_date} onChange={onText(set, 'due_date')} /></Field>
              {/* Choosing a person is the whole assignment: the task is shared in a unit you both belong to. */}
              {assignable.length > 0 && <Field label="For" error={errors.assignee_id}><Select value={d.assignee_id && d.assignee_id !== me ? d.assignee_id : '__me'}
                onValueChange={(v) => { const to = assignable.find((a) => a.id === v); set('assignee_id', to ? to.id : null); if (to) { set('visibility', 'unit'); set('unit_id', to.unit); } }}
                options={[{ value: '__me', label: 'Me' }, ...assignable.map((a) => ({ value: a.id, label: a.label })), ...(d.assignee_id && d.assignee_id !== me && !assignable.some((a) => a.id === d.assignee_id) ? [{ value: d.assignee_id, label: nameOf(d.assignee_id) }] : [])]} /></Field>}
            </div>
            <AssignmentNote to={newAssignee(d)} value={d.assignment_note} error={errors.assignment_note} onChange={(v) => set('assignment_note', v)} />
            <Field label="Notes"><Textarea rows={2} value={d.notes} onChange={onText(set, 'notes')} /></Field>
            <MoreOptions startOpen={Boolean(d.id && (d.project_id || d.priority !== 'medium' || (d.status !== 'planned' && d.status !== 'active')))}>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Status"><Select value={d.status} onValueChange={(v) => set('status', v)} options={WORK_STATUS.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
                <Field label="Priority"><Select value={d.priority} onValueChange={(v) => set('priority', v)} options={PRIORITIES.map((s) => ({ value: s, label: humanize(s) }))} /></Field>
                <Field label="Project" hint={formChoices.data?.more ? choicesCut : undefined}><Select value={d.project_id || '__none'} onValueChange={(v) => set('project_id', v === '__none' ? null : v)} options={[{ value: '__none', label: 'None' }, ...(formChoices.data?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))]} /></Field>
              </div>
              {/* Making it private takes it back from whoever it was for: only a shared task is someone else's. */}
              <VisibilityPicker permission={PERMISSIONS.CREATE_SHARED_WORK} value={d.visibility} unitId={d.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); if (v.visibility !== 'unit') set('assignee_id', null); }} />
            </MoreOptions>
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
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title={`Delete this ${confirm?.store === 'tasks' ? 'task' : 'project'}?`} body="You can undo right after. It is removed for good after 30 days." onConfirm={async () => { try { const { store, row } = confirm!; await (store === 'tasks' ? deleteTask : deleteProject).mutateAsync(row.id); toast.success(store === 'tasks' ? 'Task deleted.' : 'Project deleted.', { label: 'Undo', onClick: () => (store === 'tasks' ? restoreTask : restoreProject).mutateAsync(row.id).then(() => toast.success('Restored.')).catch((e) => toast.error(api.errorText(e))) }); } catch (e) { toast.error(api.errorText(e)); } }} />
    </PageShell>
  );
}

/** One line to add a task: what, for whom, by when. Enter adds it, and everything else takes the form's defaults. */
function QuickAddTask({ people, onAdd }: { people: Array<{ id: string; label: string }>; onAdd: (q: { title: string; assignee: string | null; due: string }) => Promise<void> }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [who, setWho] = useState('__me');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await onAdd({ title, assignee: who === '__me' ? null : who, due });
      toast.success(who === '__me' ? 'Task added.' : `Task added for ${people.find((p) => p.id === who)?.label ?? 'them'}.`);
      setTitle(emptied(title));
      setDue(emptied(due));
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} aria-label="Add a task" className="card mb-3 flex flex-wrap items-center gap-2 p-2">
      <Input aria-label="Task" placeholder="Add a task, then press Enter" value={title} onChange={(e) => setTitle(e.target.value)} className="min-w-[12rem] flex-1" />
      {people.length > 0 && <Select aria-label="For" className="w-48" value={who} onValueChange={setWho} options={[{ value: '__me', label: 'Me' }, ...people.map((p) => ({ value: p.id, label: p.label }))]} />}
      <Input type="date" aria-label="Due" className="w-40" value={due} onChange={(e) => setDue(e.target.value)} />
      <Button type="submit" variant="primary" loading={busy} disabled={!title.trim()}><Plus className="h-4 w-4" />Add</Button>
    </form>
  );
}

/** The task fields most tasks never need, one click away. */
function MoreOptions({ startOpen, children }: { startOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <div>
      <Button size="xs" variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>{open ? 'Fewer options' : 'More options'}</Button>
      {open && <div id={id} className="mt-2 space-y-3">{children}</div>}
    </div>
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
