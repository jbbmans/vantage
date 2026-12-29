import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Users, Send, Printer } from 'lucide-react';
import { PageHeader, Button, Select, EmptyState, Skeleton } from '@/components/ui/primitives';
import { QueryFailure } from '@/components/QueryFailure';
import { useParam } from '@/components/common';
import { useIdentity, useOrg, useTeam, unitsWith, can } from '@/lib/queries';
import { PERMISSIONS } from '../../shared/permissions';
import { readWindow, windowLink } from '@/lib/periodParams';
import { DASHBOARD_WINDOW, WORKLOAD_WINDOW } from '@/lib/windows';
import { useView, subtreeOf, viewLabel } from '@/lib/view';
import { teamSections, type TeamSection } from '@/lib/teamAccess';
import { UnitOverviewPanel } from '@/components/UnitOverview';
import { markTeamSeen } from '@/components/GettingStarted';
import { groupFor } from '@/config/nav';
import type { ReportType } from '../../shared/reportCatalog';
import { Roster } from './team/Roster';
import { MessageDialog } from './team/MessageDialog';
import { Invitations } from '@/components/unitAdmin/Invitations';
import { Roles } from './team/Roles';
import { Units } from './team/Units';
import { DASHBOARD_REPORTS, UnitDashboard, isDashboardShow } from './team/UnitDashboard';
import { UnitAccessLog } from '@/components/unitAdmin/AccessLog';

const TeamWorkload = lazy(() => import('./TeamWorkload'));

// The privacy promise sits where records are opened (the overview and the roster).
const SECTION_LEDES: Partial<Record<TeamSection, string>> = {
  workload: 'Who holds what, what the section is waiting on, and how old the open work is. Counts show what was recorded, not effort.',
  roster: 'Everyone on the team, with their billet, supervisor, dates and roles. Opening a Marine’s record is logged, and their private entries, drafts and career plans never appear.',
  dashboard: 'The unit’s output, documents, duty, training and roster, from shared records only. Select any figure to see the records it counts.',
  roles: 'What each role may do in this unit, and who holds it.',
  units: 'The teams in this command and how they nest.',
  audit: 'Everything recorded in this unit, newest first: who did what and about whom, from a record opened to a role changed.',
};
// The report each page prints as, laid out for paper and filed from the report library (ADR-0020).
const SECTION_REPORTS: Partial<Record<TeamSection, ReportType>> = { dashboard: 'unit', workload: 'workload', roster: 'personnel' };

const SECTION_LABELS: Record<TeamSection, string> = {
  overview: 'Overview', workload: 'Workload', roster: 'Roster', dashboard: 'Unit dashboard', invites: 'Invitations', roles: 'Roles', units: 'Units', audit: 'Access log',
};
// Where each section lives. The sections sit in three groups of the menu (ADR-0016), and the heading names the one it is in.
const SECTION_PATHS: Record<TeamSection, string> = {
  overview: '/team', workload: '/team/workload', roster: '/team/roster', dashboard: '/team/dashboard', invites: '/team/invitations', roles: '/team/roles', units: '/team/units', audit: '/team/access-log',
};

/**
 * One of the pages under /team: Personnel's overview at /team, and /team/<section> for the rest, which the menu puts in
 * Personnel, Evaluations & Reports or Administration. Which ones a person may open is teamSections'.
 */
export default function Team({ section }: { section: TeamSection }) {
  const { data: identity } = useIdentity();
  const { data: org } = useOrg();
  const { view, views, setView } = useView(identity);
  const [linked, setLinked] = useParam('unit', '');
  useEffect(() => { if (linked && views.some((v) => v.id === linked)) { setView(linked); setLinked(''); } }, [linked, views]); // eslint-disable-line react-hooks/exhaustive-deps
  const unit = view?.id || '';
  // A saved or shared link to a team the reader no longer views, or never did. Worked out as the page is drawn, not
  // after, so a link that is about to be applied never shows the notice on its way. Picking another view answers it.
  const notAView = Boolean(linked) && views.length > 0 && !views.some((v) => v.id === linked);
  const viewBefore = useRef(unit);
  useEffect(() => {
    const picked = Boolean(viewBefore.current) && viewBefore.current !== unit;
    viewBefore.current = unit;
    if (picked && notAView) setLinked('');
  }, [unit, notAView, setLinked]);
  const full = view?.level === 'full';
  const subtree = useMemo(() => (unit ? subtreeOf(views, unit) : []), [views, unit]);
  // Meet your team (Your first week) is done once there is a team to meet: not on the page that says there is none.
  useEffect(() => { if (views.length) markTeamSeen(identity?.user.id); }, [identity?.user.id, views.length]);
  const units = org?.units || [];
  // The views come with the session, so they name a unit before the list of every unit has answered.
  const unitLabel = (id: string) => { const u = views.find((x) => x.id === id) ?? units.find((x) => x.id === id); return u ? u.short_name || u.name : id; };
  // Accounts and membership are closed in the synthetic demo, so it offers none of the actions that change them.
  const demo = Boolean(identity?.demo);
  const leads = unitsWith(identity, PERMISSIONS.MANAGE_MEMBERS);
  const manageMembers = demo ? [] : leads;
  const manageUnits = unitsWith(identity, PERMISSIONS.MANAGE_UNITS);
  const viewAudit = unitsWith(identity, PERMISSIONS.VIEW_AUDIT);
  const allowed = teamSections(identity, view);
  // A section this view does not offer (a team-level view has no roster) shows the overview instead.
  const shown: TeamSection = allowed.has(section) ? section : 'overview';
  // Only the Units section reads the whole team list (for leaders' names), so every other section paints without it.
  const team = useTeam(shown === 'units');
  const [messaging, setMessaging] = useState(false);
  const [dashboardShow] = useParam('show', 'output');
  const [params] = useSearchParams();
  const report = shown === 'dashboard' ? DASHBOARD_REPORTS[isDashboardShow(dashboardShow) ? dashboardShow : 'output'] : SECTION_REPORTS[shown];
  // From the dashboard or Workload, the report covers the window on screen, so its figures are the page's (the roster
  // stands on today). Custom dates go as custom dates, so the Report library keeps them as dates (ADR-0039).
  const printWindow = shown === 'dashboard' && dashboardShow !== 'personnel' ? windowLink(readWindow(params, DASHBOARD_WINDOW))
    : shown === 'workload' ? windowLink(readWindow(params, WORKLOAD_WINDOW)) : null;
  // Somebody with no unit who follows a link here is told so, under the name of the page they asked for.
  if (!views.length) return <div className="page"><PageHeader eyebrow={groupFor(SECTION_PATHS[section])?.label} title={section === 'overview' ? 'Personnel' : SECTION_LABELS[section]} /><div className="card"><EmptyState icon={Users} title="No unit visibility yet" description="Join a unit with an invitation, or with a join code in Settings." /></div></div>;
  // The overview is headed by the unit it shows; every other section by its own name, with the group and the unit above it.
  // A section this view does not offer keeps the name it was asked for, as the menu and the address do, and says so.
  const missing = shown !== section;
  // Picking another view helps only when one includes it: Administration's pages follow a permission, not the view.
  const elsewhere = missing && views.some((v) => v.id !== unit && teamSections(identity, v).has(section));
  const group = groupFor(SECTION_PATHS[section])?.label;
  const where = viewLabel(view) || unitLabel(unit);
  // The Access log and Invitations open for whoever has the permission in any unit, so on a view without it they show the
  // first unit that has it. Each is one unit's, never a whole command's, and the line above the heading names that unit.
  // A link to one unit's log (?unit=) opens that log at once, before the view it also picks has been drawn.
  const oneUnit = missing ? undefined
    : shown === 'invites' ? (manageMembers.includes(unit) ? unit : manageMembers[0])
    : shown === 'audit' ? (viewAudit.includes(linked) ? linked : viewAudit.includes(unit) ? unit : viewAudit[0]) : undefined;
  const above = oneUnit ? unitLabel(oneUnit) : `${where}${view && subtree.length > 1 ? ', whole command' : ''}`;

  return (
    <div className="page">
      {/* The same words whether or not there is such a team: the link does not tell a reader which teams exist.
          It names the view and not what the page shows: the Access log and Invitations can be another unit's. */}
      {notAView && (
        <p role="status" className="no-print mb-5 flex items-start gap-2 rounded-md bg-warn/10 px-3 py-2 text-sm text-ink">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
          <span>The team in the link you followed is not among your views. You are in the {where} view.</span>
        </p>
      )}
      <PageHeader eyebrow={section === 'overview' ? `${group}${view && subtree.length > 1 ? ' · whole command' : ''}` : `${group} · ${above}`} title={section === 'overview' ? where || 'Personnel' : SECTION_LABELS[section]} lede={missing ? undefined : SECTION_LEDES[shown] ?? (full ? 'The work and people of this view. Private entries, drafts and career plans never appear here, and every open of a member’s record is logged.' : 'Who is in this view, how its teams are doing, and the goals it is working toward. Figures built from fewer than three people are not shown.')}>
        {leads.includes(unit) && <Button onClick={() => setMessaging(true)}><Send className="h-4 w-4" />Email the team</Button>}
        {!missing && unit && report && <Button asChild data-tutorial="dashboard-print"><Link to={`/reports/library?${new URLSearchParams({ type: report, subject: 'unit', unit_id: unit, ...(printWindow || {}) })}`}><Printer className="h-4 w-4" aria-hidden />Print or file</Link></Button>}
        {views.length > 1 && <Select aria-label="View" className="w-64" value={unit} onValueChange={setView} options={views.map((v) => ({ value: v.id, label: `${'\u2003'.repeat(v.depth)}${v.short_name || v.name}${v.teams ? ' (whole command)' : ''}` }))} />}
      </PageHeader>
      {missing ? (
        <div className="card"><EmptyState icon={Users} title={`Not part of the ${where} view`} description={elsewhere ? `Pick a view above that includes ${SECTION_LABELS[section]}, or open the overview of this one.` : views.length > 1 ? `None of your views includes ${SECTION_LABELS[section]}. The overview shows what this one does include.` : `Your role in ${where} does not include ${SECTION_LABELS[section]}. The overview shows what it does include.`} action={<Button asChild><Link to="/team">Open the overview</Link></Button>} /></div>
      ) : (
        <>
          {shown === 'overview' && unit && <UnitOverviewPanel key={unit} unitId={unit} />}
          {shown === 'workload' && unit && <Suspense fallback={<Skeleton className="h-64" />}><TeamWorkload unitId={unit} /></Suspense>}
          {shown === 'roster' && unit && <Roster key={unit} unit={unit} unitLabel={unitLabel} canManage={manageMembers.includes(unit)} subtree={subtree} moveTargets={views.filter((v) => manageMembers.includes(v.id)).map((v) => ({ id: v.id, depth: v.depth, label: v.teams ? `${v.short_name || v.name} (command element)` : v.short_name || v.name }))} />}
          {shown === 'dashboard' && unit && <UnitDashboard unitId={unit} unitLabel={unitLabel(unit)} canExport={can(identity, PERMISSIONS.EXPORT_DATA, unit)} canDetail={can(identity, PERMISSIONS.VIEW_MEMBER_DETAIL, unit)} />}
          {shown === 'invites' && oneUnit && <Invitations key={oneUnit} unitId={oneUnit} unitLabel={unitLabel} />}
          {shown === 'roles' && <Roles unitId={unit} unitLabel={unitLabel} />}
          {shown === 'units' && (team.isPending ? <Skeleton className="h-64" /> : team.error && !team.data ? <QueryFailure error={team.error} onRetry={() => team.refetch()} what="The units" />
            : <Units units={units} manageUnits={manageUnits} orgAdmin={Boolean(identity?.orgs?.some((o) => o.permissions.includes('org.units')))} roster={team.data?.roster || []} />)}
          {shown === 'audit' && oneUnit && <UnitAccessLog unitId={oneUnit} />}
        </>
      )}
      {unit && <MessageDialog open={messaging} onOpenChange={setMessaging} unitId={unit} unitLabel={viewLabel(view) || unitLabel(unit)} />}
    </div>
  );
}
