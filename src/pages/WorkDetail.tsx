import { useNavigate, useParams, Link, Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Lock, Users } from 'lucide-react';
import { Button, Badge, Panel, EmptyState, Skeleton } from '@/components/ui/primitives';
import { PageFailure } from '@/components/QueryFailure';
import { DescriptionList, DateText, StatusBadge } from '@/components/common';
import { Discussion } from '@/components/Comments';
import { Attachments } from '@/components/Attachments';
import { ProjectWork } from '@/components/ProjectWork';
import { can, keys, useIdentity, unitName, useOrg } from '@/lib/queries';
import { PERMISSIONS } from '../../shared/permissions';
import * as api from '@/lib/api';
import { isWithdrawn, readFailed } from '@/lib/loadState';
import { usePageTitle } from '@/lib/title';
import { useModulesOff } from '@/lib/useNav';
import { importedWords } from '@/lib/imported';
import type { BaseRecord, Goal, Project, Task } from '../../shared/types';
import type { RecordRead } from '../../shared/api/records';

/** A task, a project or a goal, by the fields this page reads: each kind has some of them. */
type WorkRow = BaseRecord & Pick<RecordRead<'tasks'>, 'imported'> & Partial<Pick<Task & Project & Goal, 'title' | 'name' | 'description' | 'notes' | 'status' | 'priority' | 'due_date' | 'target_date' | 'start_date' | 'project_id'>>;

/** Back goes to the kind's own page, or to `elsewhere` where the Unit Instance does not offer that page (ADR-0079). */
const KINDS = {
  tasks: { label: 'Task', back: '/work/tasks', title: (r: WorkRow) => r.title },
  projects: { label: 'Project', back: '/work/projects', module: 'projects', elsewhere: '/work/tasks', title: (r: WorkRow) => r.name },
  goals: { label: 'Goal', back: '/goals', module: 'goals', elsewhere: '/record/timeline', title: (r: WorkRow) => r.title },
} as const;

type Kind = keyof typeof KINDS;
const isKind = (t: string): t is Kind => Object.prototype.hasOwnProperty.call(KINDS, t);

export default function WorkDetail() {
  const { table = '', id = '' } = useParams();
  const navigate = useNavigate();
  const { data: identity } = useIdentity();
  const { data: org } = useOrg();
  const valid = isKind(table);

  const { data: row, isPending, error, refetch } = useQuery({
    queryKey: keys.record(table as api.Store, id),
    queryFn: (): Promise<WorkRow> => api.getRecord(table as Kind, id),
    enabled: valid && Boolean(id),
    retry: false,
  });

  const kind = valid ? KINDS[table] : null;
  const off = useModulesOff();
  const back = !kind ? '/work' : 'module' in kind && off.has(kind.module) ? kind.elsewhere : kind.back;
  const heading = row && kind ? kind.title(row) : '';
  // Each outcome names the page, in the tab and in its one h1: the work itself, or why there is none to show.
  const what = kind ? `That ${kind.label.toLowerCase()}` : '', missing = `${what} is not available`;
  const named = !valid ? 'Nothing to open here' : heading || (isPending ? '' : error && !isWithdrawn(error) ? `${what} could not load` : missing);
  usePageTitle(named && table !== 'activities' ? `${named} · Vantage` : null);

  if (table === 'activities') return <Navigate to={`/records/${id}`} replace />;

  if (!valid) {
    return (
      <div className="page">
        <h1 className="sr-only">Nothing to open here</h1>
        <div className="card">
          <EmptyState title="Nothing to open here" description="That is not a kind of work this page can show."
            action={<Button onClick={() => navigate('/work')}>Back to work</Button>} />
        </div>
      </div>
    );
  }
  if (isPending) return <div className="page space-y-3"><Skeleton className="h-8 w-40" /><Skeleton className="h-40" /><Skeleton className="h-48" /></div>;
  if (readFailed({ data: row, error }) || !row) {
    return <PageFailure error={error} onRetry={() => refetch()} what={what} missing={missing} why="It may have been deleted, or it belongs to somebody whose work you cannot see." back={<Button onClick={() => navigate(back)}>Back</Button>} />;
  }

  const steward = can(identity, PERMISSIONS.MANAGE_RECORDS, row.unit_id);
  const mine = row.user_id === identity?.user.id;
  const canEdit = mine ? !row.frozen_at : steward;

  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => navigate(back)}><ArrowLeft className="h-4 w-4" />Back</Button>
        <Badge>{kind!.label}</Badge>
        {row.visibility === 'private'
          ? <Badge tone="neutral"><Lock className="h-3 w-3" />Private</Badge>
          : <Badge tone="neutral"><Users className="h-3 w-3" />{unitName(identity, row.unit_id, org) || 'Unit'}</Badge>}
        {row.deleted_at && <Badge tone="bad">Deleted</Badge>}
      </div>

      <div>
        <h1 className="text-2xl text-ink">{heading}</h1>
        {row.description && <p className="mt-1 max-w-prose text-sm text-ink-2">{row.description}</p>}
        {row.notes && <p className="mt-1 max-w-prose whitespace-pre-wrap text-sm text-ink-2">{row.notes}</p>}
      </div>

      <Panel title="Detail">
        <DescriptionList
          items={[
            ['Status', <StatusBadge key="s" value={row.status} />],
            ['Priority', row.priority || null],
            ['Due', row.due_date ? <DateText key="d" value={row.due_date} /> : null],
            ['Target', row.target_date ? <DateText key="t" value={row.target_date} /> : null],
            ['Started', row.start_date ? <DateText key="b" value={row.start_date} /> : null],
            ['Project', row.project_id ? <Link key="p" className="link" to={`/records/projects/${row.project_id}`}>Open the project</Link> : null],
            ['Created', <span key="c"><DateText value={row.created_at} />{importedWords(row.imported)}</span>],
          ] as Array<[string, React.ReactNode]>}
        />
      </Panel>

      {table === 'projects' && <ProjectWork projectId={id} unitId={row.unit_id ?? null} canAdd={canEdit} />}

      <Attachments table={table as api.Store} id={id} canEdit={canEdit} />
      <Discussion host={{ kind: 'record', table: table as api.Store, id }} canModerate={steward} />
    </div>
  );
}
