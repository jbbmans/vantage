import { Suspense, lazy, useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Archive, ArrowLeftRight, Blocks, BookCheck, LayoutDashboard, Building2, ClipboardList, FileWarning, Gauge, GraduationCap, HeartPulse, IdCard, KeyRound, Megaphone, Palette, ScrollText, Settings2, Shield, ShieldAlert, ShieldCheck, SlidersHorizontal, UserPlus, Users } from 'lucide-react';
import { ConsoleFrame, ConsoleLayout, inCategory, type ConsoleSection } from '@/components/ConsoleFrame';
import { lazyNamed } from '@/lib/later';
import { Select } from '@/components/ui/primitives';
import { LINKS, adminHref } from '@/lib/links';
import type { Identity } from '@/lib/queries';
import type { OrgSummary } from '@/lib/tenancy';
import { remaining } from '@/lib/tenancy';
import { ORG_ROLES, type OrgPermission } from '../../shared/permissions';

import { teamConsoleUnits } from '../../shared/teamConsole';
const TeamConsole = lazy(() => import('./TeamConsole'));
import Overview from './home';

// Each page loads its code when it is opened (ConsoleFrame shows a placeholder).
const sections = () => import('./sections');
const configuration = () => import('./configuration');
const governance = () => import('@/components/GovernanceConsole');
const Sections = {
  Overview,
  People: lazyNamed(sections, 'People'), VantageAccess: lazyNamed(sections, 'VantageAccess'), AuditTrail: lazyNamed(sections, 'AuditTrail'),
  Operations: lazyNamed(sections, 'Operations'), Settings: lazyNamed(sections, 'Settings'), Announcements: lazyNamed(sections, 'Announcements'),
};
const Config = {
  UnitsAndTeams: lazyNamed(configuration, 'UnitsAndTeams'), Invitations: lazyNamed(configuration, 'Invitations'), Billets: lazyNamed(configuration, 'Billets'), UnitRoles: lazyNamed(configuration, 'UnitRoles'),
  Duty: lazyNamed(configuration, 'Duty'), Training: lazyNamed(configuration, 'Training'), ErrorReportTypes: lazyNamed(configuration, 'ErrorReportTypes'),
  WorkAndReports: lazyNamed(configuration, 'WorkAndReports'), ImportsExports: lazyNamed(configuration, 'ImportsExports'), EnterpriseControlsPanel: lazyNamed(configuration, 'EnterpriseControlsPanel'),
};
const CaseGuidance = lazyNamed(() => import('./caseGuidance'), 'CaseGuidance');
const Branding = lazyNamed(() => import('./branding'), 'Branding');
const Modules = lazyNamed(() => import('./modules'), 'Modules');
const TodayPage = lazyNamed(() => import('./todayLayout'), 'TodayPage');
const PersonnelConsole = lazyNamed(governance, 'PersonnelConsole');
const PrivacyConsole = lazyNamed(governance, 'PrivacyConsole');
const RetentionConsole = lazyNamed(governance, 'RetentionConsole');
import { AnnouncementBanner } from '@/components/AnnouncementBanner';
import { DraftBanner, orgDraftSource } from '@/components/SettingDraftBanner';

/**
 * The Unit Manager console (ADR-0006, ADR-0010, ADR-0012): one Unit Instance at a time, for the people who hold its Unit Instance roles.
 * Each page shows only to the roles that can use it; nothing here reads a Marine's records, and nothing here changes what Vantage
 * sets for every Unit Instance.
 */
const consoleOrgs = (identity: Identity) => identity.orgs.filter((o) => o.status === 'active' && o.permissions.includes('org.view'));

function sectionsFor(org: OrgSummary): ConsoleSection[] {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const id = org.id;
  return [
    { path: '', label: 'Overview', icon: Gauge, title: org.name, lede: 'Your Unit Instance at a glance: its people, units, roster feed, holds and anything waiting on you.', render: () => <Sections.Overview orgId={id} /> },
    ...inCategory('People and units', [
      { path: 'people', label: 'People', icon: Users, title: 'People', lede: 'Everyone in the Unit Instance, the Unit Instance roles they hold, and why each person can do what they can.', render: () => <Sections.People org={org} />, hidden: !(can('org.members') || can('org.owners') || can('org.roles')) },
      { path: 'invitations', label: 'Invitations', icon: UserPlus, title: 'Invitations', lede: 'Invite someone to a unit by a link that works for seven days, or enroll a formation with one join code.', render: () => <Config.Invitations org={org} />, hidden: !can('org.members') },
      { path: 'units', label: 'Units and teams', icon: Building2, title: 'Units and teams', lede: 'Every unit and team in the Unit Instance, where it sits and who leads it.', render: () => <Config.UnitsAndTeams org={org} /> },
      { path: 'billets', label: 'Billets', icon: ClipboardList, title: 'Billets', lede: 'The billets your units staff, who holds each one, and which are vacant.', render: () => <Config.Billets org={org} /> },
      { path: 'unit-roles', label: 'Unit roles', icon: Shield, title: 'Unit roles', lede: 'The roles in each unit, what they allow there, and who holds them.', render: () => <Config.UnitRoles org={org} />, hidden: !(can('org.roles') || can('org.members') || can('org.owners')) },
    ]),
    ...inCategory('Work', [
      { path: 'work', label: 'Work and reports', icon: SlidersHorizontal, title: 'Work and reports', lede: 'How long a claim on queued work holds, and where reports open.', render: () => <Config.WorkAndReports org={org} /> },
      { path: 'duty', label: 'Duty', icon: ShieldAlert, title: 'Duty', lede: 'The kinds of duty your Unit Instance stands, and the points each earns.', render: () => <Config.Duty org={org} /> },
      { path: 'training', label: 'Training', icon: GraduationCap, title: 'Training', lede: 'The training your Unit Instance requires of its Marines.', render: () => <Config.Training org={org} /> },
      { path: 'error-reports', label: 'Error reports', icon: FileWarning, title: 'Error reports', lede: 'The kinds of financial error report your units file and compare report to report.', render: () => <Config.ErrorReportTypes org={org} /> },
      { path: 'case-guidance', label: 'Document guidance', icon: BookCheck, title: 'Document guidance', lede: 'Your command’s approved SOPs and validated SME workflows, which the document diagnoser ranks above the training reference, and the past documents your unit leaders validated as examples.', render: () => <CaseGuidance org={org} /> },
    ]),
    ...inCategory('Configuration', [
      { path: 'settings', label: 'Settings', icon: Settings2, title: 'Settings', lede: 'The Unit Instance’s name, what it says to its members on Today, whether Vantage support must ask before looking, what Vantage sets for every Unit Instance, and every change to these.', render: () => <Sections.Settings org={org} extra={<Config.EnterpriseControlsPanel orgId={id} />} /> },
      { path: 'announcements', label: 'Announcements', icon: Megaphone, title: 'Announcements', lede: 'Messages for your Unit Instance’s members, in the app and in this console, each shown from its start to its end.', render: () => <Sections.Announcements org={org} /> },
      { path: 'branding', label: 'Branding', icon: Palette, title: 'Branding', lede: 'The palette, density and text size your members see where they have not chosen their own, and the mark beside the Unit Instance’s name.', render: () => <Branding org={org} /> },
      { path: 'modules', label: 'Modules', icon: Blocks, title: 'Modules', lede: 'The modules your members are offered: each on, off, or following what the service chose.', render: () => <Modules org={org} /> },
      { path: 'today', label: 'Dashboard layout', icon: LayoutDashboard, title: 'Dashboard layout', lede: 'The panels your members see on Today, and their order, where they have not arranged their own.', render: () => <TodayPage org={org} /> },
    ]),
    ...inCategory('Data', [
      { path: 'data', label: 'Imports and exports', icon: ArrowLeftRight, title: 'Imports and exports', lede: 'Bring accounts and configuration in, and take structure, rosters, configuration and the audit trail out.', render: () => <Config.ImportsExports org={org} />, hidden: !(['org.export', 'org.audit', 'org.members', 'org.personnel', 'org.config'] as const).some(can) },
      { path: 'personnel', label: 'Personnel feed', icon: IdCard, title: 'Personnel feed', lede: 'The roster extract that keeps names, ranks and EAS dates current, and separates people who left.', render: () => <PersonnelConsole orgId={id} />, hidden: !can('org.personnel') },
      { path: 'retention', label: 'Retention', icon: Archive, title: 'Retention and holds', lede: 'How long the work shared with your units is kept, and the legal holds that stop anything being destroyed.', render: () => <RetentionConsole orgId={id} />, hidden: !(can('org.retention') || can('org.holds')) },
    ]),
    ...inCategory('Oversight', [
      { path: 'audit', label: 'Audit trail', icon: ScrollText, title: 'Audit trail', lede: 'Who did what in your Unit Instance, in a tamper-evident chain.', render: () => <Sections.AuditTrail orgId={id} />, hidden: !can('org.audit') },
      { path: 'access', label: 'Vantage access', icon: KeyRound, title: 'Vantage access', lede: 'Vantage support sees inside your Unit Instance only when you say so, read-only, for a set time.', render: () => <Sections.VantageAccess org={org} />, hidden: !(can('org.access') || can('org.audit')) },
      { path: 'privacy', label: 'Privacy', icon: ShieldCheck, title: 'Privacy inventory', lede: 'What personal information your Unit Instance holds on Vantage, and why.', render: () => <PrivacyConsole orgId={id} />, hidden: !can('org.privacy') },
      { path: 'operations', label: 'Operations', icon: HeartPulse, title: 'Operations', lede: 'The version of Vantage your Unit Instance runs, its last upgrade, its health, the backup that holds it, its last restore, and anything Vantage turned off for it.', render: () => <Sections.Operations orgId={id} /> },
    ]),
  ];
}

const SECTION_PATHS = new Set(['people', 'invitations', 'units', 'billets', 'unit-roles', 'duty', 'training', 'error-reports', 'case-guidance', 'announcements', 'branding', 'modules', 'today', 'work', 'data', 'personnel', 'retention', 'access', 'privacy', 'audit', 'operations', 'settings']);
const STORE = 'vantage.console.org';

function OrgConsole({ identity }: { identity: Identity }) {
  const location = useLocation();
  const navigate = useNavigate();
  const orgs = consoleOrgs(identity);
  const [first, ...rest] = location.pathname.split('/').filter(Boolean);
  const named = orgs.find((o) => o.id === first);
  useEffect(() => { if (named) { try { localStorage.setItem(STORE, named.id); } catch { /* per-browser convenience only */ } } }, [named]);
  let current = named;
  if (!current) {
    // "/", or a link written without an organization (/console/access, as older notifications have it): the last one used, or the first.
    let remembered: string | null = null;
    try { remembered = localStorage.getItem(STORE); } catch { /* none */ }
    const target = orgs.find((o) => o.id === remembered) ?? orgs[0];
    if (!first || SECTION_PATHS.has(first)) return <Navigate to={`/${target.id}${first ? location.pathname : ''}${location.search}`} replace />;
    // A link that names a Unit Instance this person does not hold a role in must not open another's figures in its
    // place. It is refused in the same words whether or not there is such a Unit Instance.
    current = target;
  }
  const switcher = orgs.length > 1
    ? <Select aria-label="Unit Instance" value={current.id} onValueChange={(id) => navigate(`/${id}${rest.length ? `/${rest.join('/')}` : ''}`)} options={orgs.map((o) => ({ value: o.id, label: o.short_name || o.name }))} />
    : <p className="truncate px-2.5 text-xs text-ink-3">{current.name}</p>;
  const roleLabel = current.roles.map((r) => ORG_ROLES[r]?.label ?? r).join(', ');
  const access = identity.vantageAccess.length > 0;
  return (
    <ConsoleLayout
      identity={identity}
      badge="Unit Manager"
      railLabel="Unit Manager console"
      eyebrow="Unit Manager console"
      headerLabel={<>{current.name} · {roleLabel}{current.expiresAt ? ` until ${new Date(current.expiresAt).toLocaleDateString()}` : ''}</>}
      sections={sectionsFor(current)}
      prefix={`/${current.id}`}
      missing={named ? undefined : { description: 'That address is not in a Unit Instance you can open.', action: `Open ${current.name}` }}
      context={<>{switcher}{teamConsoleUnits(identity).length > 0 && <button type="button" onClick={() => navigate('/_team')} className="nav-item w-full">Open Team console</button>}</>}
      banner={<>
        {access && <p className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-xs text-ink lg:px-8">You hold Vantage access into a Unit Instance, ending {remaining(identity.vantageAccess[0].expiresAt)}. <a className="link" href={adminHref('/access')}>Manage it</a></p>}
        {/* The service's announcements and this Unit Instance's own (ADR-0053). */}
        <AnnouncementBanner where={{ org: current.id }} variant="console" />
        {/* Its settings drafted and not yet published (ADR-0075). */}
        <DraftBanner source={orgDraftSource(current.id)} />
      </>}
    />
  );
}

function ConsoleChoice({ identity }: { identity: Identity }) {
  const location = useLocation();
  const teams = teamConsoleUnits(identity);
  const isTeam = location.pathname === '/_team' || location.pathname.startsWith('/_team/');
  if (isTeam || !consoleOrgs(identity).length) return <Suspense fallback={<p className="p-6 text-ink-3">Opening Team console…</p>}><TeamConsole identity={identity} teams={identity.demo ? [] : teams} hasInstanceConsole={consoleOrgs(identity).length > 0} /></Suspense>;
  return <OrgConsole identity={identity} />;
}

export default function ConsoleApp() {
  return (
    <ConsoleFrame
      // One address for everything puts the console under /console; a host of its own puts it at the root.
      basename={LINKS.split && !LINKS.console.endsWith('/console') ? '/' : '/console'}
      documentTitle="Unit Manager console · Vantage"
      loaderLabel="Opening the Unit Manager console…"
      variant="console"
      admits={(identity) => consoleOrgs(identity).length > 0 || (!identity.demo && teamConsoleUnits(identity).length > 0)}
      denied={{ title: 'This is the Unit Manager console', description: 'It is for authorized Unit Instance roles and Fire Team Leaders. Your work is in the app; your leader can tell you who your Unit Managers are.' }}
    >
      {(identity) => <ConsoleChoice identity={identity} />}
    </ConsoleFrame>
  );
}
