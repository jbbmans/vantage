import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Gauge, Users } from 'lucide-react';
import { ConsoleLayout } from '@/components/ConsoleFrame';
import { Button, EmptyState, Select, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { appHref } from '@/lib/links';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import type { Identity } from '@/lib/queries';
import { NO_VALUE } from '../../shared/metrics';
import { PERMISSIONS, has } from '../../shared/permissions';
import type { teamConsoleUnits } from '../../shared/teamConsole';

type Team = ReturnType<typeof teamConsoleUnits>[number];
// Each of these reads is logged, so it is kept a minute and not made again on returning to the window.
const AUDITED_READ = { staleTime: 60_000, refetchOnWindowFocus: false, retry: false } as const;
const teamName = (team: Team) => team.unit_short || team.unit_name;
const teamLink = (path: string, id: string) => appHref(`${path}?unit=${encodeURIComponent(id)}`);

function TeamHome({ team, identity }: { team: Team; identity: Identity }) {
  const id = team.unit_id;
  const query = useQuery({ queryKey: ['team-console-dashboard', id], queryFn: () => api.unitDashboard(id), ...AUDITED_READ });
  const bits = identity.permissions[id] ?? 0;
  const links = [
    { label: 'Team workload', path: '/team/workload', allowed: has(bits, PERMISSIONS.VIEW_RECORDS) },
    { label: 'Training and readiness dashboard', path: '/team/dashboard', allowed: has(bits, PERMISSIONS.VIEW_RECORDS) },
    { label: 'Manage team assignments', path: '/team/roster', allowed: has(bits, PERMISSIONS.MANAGE_MEMBERS) },
    { label: 'Unit access log', path: '/team/access-log', allowed: has(bits, PERMISSIONS.VIEW_AUDIT) },
  ];
  if (query.isPending) return <Skeleton className="h-64" />;
  if (readFailed(query) || !query.data) return <QueryFailure error={query.error} onRetry={() => query.refetch()} what="The team dashboard" />;
  const t = query.data.totals;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ['Personnel', t.members], ['Open tasks', t.open_tasks], ['Counseling due', t.counseling_due], ['Readiness reported', t.readiness_reported == null ? NO_VALUE : `${t.readiness_reported}/${t.readiness_members}`],
      ].map(([label, value]) => <div className="card p-4" key={label}><p className="text-xs text-ink-3">{label}</p><p className="mt-1 text-2xl font-semibold text-ink">{value}</p></div>)}
    </div>
    <div className="card p-4"><h2 className="font-semibold">Team operations</h2><p className="mt-1 text-sm text-ink-3">Open the existing operational pages with your team's permissions. Instance settings and other teams are not part of this console.</p>
      <div className="mt-3 flex flex-wrap gap-2">{links.filter((l) => l.allowed).map((l) => <Button key={l.path} asChild><a href={teamLink(l.path, id)}>{l.label}</a></Button>)}</div>
    </div>
  </div>;
}

function TeamRoster({ team }: { team: Team }) {
  const id = team.unit_id;
  const query = useQuery({ queryKey: ['team-console-roster', id], queryFn: () => api.personnelRoster(id), ...AUDITED_READ });
  if (query.isPending) return <Skeleton className="h-64" />;
  if (readFailed(query) || !query.data) return <QueryFailure error={query.error} onRetry={() => query.refetch()} what="The team roster" />;
  return <div className="card overflow-hidden">
    <ul className="divide-y divide-line">{query.data.rows.map((m) => <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0"><p className="font-medium">{[m.rank_abbr, m.first_name, m.last_name].filter(Boolean).join(' ')}</p><p className="text-xs text-ink-3">{m.team_label} · {m.assignment.billet || 'No billet assigned'}</p><p className="text-xs text-ink-3">{m.roles.map((r) => r.name).join(', ')}</p></div>
      {(m.canOpenRecords || m.self) && <Button asChild size="xs"><a href={appHref(`/team/${encodeURIComponent(m.id)}`)}>Open record</a></Button>}
    </li>)}</ul>
    {!query.data.rows.length && <EmptyState icon={Users} title="No team members" description="The team roster is empty." />}
  </div>;
}

export default function TeamConsole({ identity, teams, hasInstanceConsole }: { identity: Identity; teams: Team[]; hasInstanceConsole: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [, requested] = location.pathname.split('/').filter(Boolean);
  const team = teams.find((m) => m.unit_id === requested);
  if (!teams.length || (requested && !team)) return <div className="flex min-h-screen items-center justify-center p-6"><div className="card max-w-md p-4"><EmptyState icon={Users} title="Team console unavailable" description="This team is not in your authorized leadership assignments." action={<Button asChild><a href={appHref('/')}>Return to Vantage</a></Button>} /></div></div>;
  if (!team) return <Navigate replace to={`/_team/${teams[0].unit_id}`} />;
  const name = teamName(team);
  return <ConsoleLayout identity={identity} badge="Team Lead" railLabel="Team console" eyebrow="Team console" headerLabel={name} prefix={`/_team/${team.unit_id}`}
    context={<><Select aria-label="Assigned team" value={team.unit_id} onValueChange={(id) => navigate(`/_team/${id}`)} options={teams.map((m) => ({ value: m.unit_id, label: teamName(m) }))} />{hasInstanceConsole && <button type="button" className="nav-item w-full" onClick={() => navigate('/')}>Unit Manager console</button>}</>}
    sections={[
      { path: '', label: 'Overview', title: name, icon: Gauge, lede: 'Your assigned team and its shared operational figures.', render: () => <TeamHome team={team} identity={identity} /> },
      { path: 'roster', label: 'Roster', title: 'Team roster', icon: Users, lede: 'Personnel, billets and roles within your authorized team.', render: () => <TeamRoster team={team} /> },
    ]} />;
}
