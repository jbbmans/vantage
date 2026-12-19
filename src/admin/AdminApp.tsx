import { Activity, Archive, BarChart3, Blocks, BookCheck, LayoutDashboard, Building2, CalendarClock, Database, Fingerprint, Gauge, GraduationCap, HardDrive, HeartPulse, KeyRound, Layers, Mail, Megaphone, Palette, Presentation, Scale, ScrollText, Settings2, ShieldCheck, SlidersHorizontal, Sparkles, ToggleRight, UserCog, Users, Wrench } from 'lucide-react';
import { ConsoleFrame, ConsoleLayout, inCategory, type ConsoleSection } from '@/components/ConsoleFrame';
import { lazyNamed } from '@/lib/later';
import { LINKS } from '@/lib/links';
import { PLATFORM_ROLES } from '../../shared/permissions';
import type { Identity } from '@/lib/queries';
import Overview from './home';
import { MaintenanceBanner } from './maintenanceBanner';

// The home and the maintenance banner draw with the console; every other page loads its code when it is opened.
const sections = () => import('./sections');
const people = () => import('./people');
const operations = () => import('./operations');
const Sections = {
  Overview,
  RuntimeSettings: lazyNamed(() => import('./settingsPage'), 'RuntimeSettings'), MetricsSettings: lazyNamed(sections, 'MetricsSettings'), AiSettings: lazyNamed(sections, 'AiSettings'),
  EmailConsole: lazyNamed(sections, 'EmailConsole'), UsageConsole: lazyNamed(sections, 'UsageConsole'), AuditLog: lazyNamed(sections, 'AuditLog'), DataAdmin: lazyNamed(sections, 'DataAdmin'),
  PlatformAnnouncements: lazyNamed(sections, 'PlatformAnnouncements'),
};
const Access = lazyNamed(people, 'Access'); const Accounts = lazyNamed(people, 'Accounts'); const Organizations = lazyNamed(people, 'Organizations');
const PlatformHolds = lazyNamed(people, 'PlatformHolds'); const Staff = lazyNamed(people, 'Staff');
const FeatureFlags = lazyNamed(operations, 'FeatureFlags'); const InstanceOperationsPage = lazyNamed(operations, 'InstanceOperationsPage');
const Maintenance = lazyNamed(operations, 'Maintenance'); const Operations = lazyNamed(operations, 'Operations'); const SignInHealth = lazyNamed(operations, 'SignInHealth');
const SeparationOfDuties = lazyNamed(() => import('./separation'), 'SeparationOfDuties');
const OfficialGuidance = lazyNamed(() => import('./guidance'), 'OfficialGuidance');
const CourseSources = lazyNamed(() => import('./courses'), 'CourseSources');
const Limits = lazyNamed(() => import('./limits'), 'Limits');
const Jobs = lazyNamed(() => import('./jobs'), 'Jobs');
const DatabasePage = lazyNamed(() => import('./database'), 'DatabasePage');
const Demonstration = lazyNamed(() => import('./demo'), 'Demonstration');
const Branding = lazyNamed(() => import('./branding'), 'Branding');
const Modules = lazyNamed(() => import('./modules'), 'Modules');
const TodayPage = lazyNamed(() => import('./todayLayout'), 'TodayPage');
const PrivacyConsole = lazyNamed(() => import('@/components/GovernanceConsole'), 'PrivacyConsole');
import { AnnouncementBanner } from '@/components/AnnouncementBanner';
import { DraftBanner, platformDraftSource } from '@/components/SettingDraftBanner';

/**
 * The Vantage Administrator console (ADR-0006, ADR-0010): the service, for Vantage staff. Unit Instances appear here as
 * containers; seeing inside one takes its Lead Unit Managers' approval. Each page shows only to the staff roles that can use it.
 * The operations pages (ADR-0011) describe the service itself: its health, sign-in, feature flags and maintenance; Unit
 * Instance operations and Backup and restore (ADR-0014) describe each Unit Instance's upgrades, backups and restores.
 * Jobs and Database (ADR-0054) gather each scheduled job's runs and everything about the database on one page each.
 */
function sectionsFor(permissions: string[]): ConsoleSection[] {
  const can = (p: string) => permissions.includes(p);
  return [
    { path: '', label: 'Overview', icon: Gauge, title: 'The service', lede: 'Unit Instances, accounts, access, the database, email and the integrity of the audit chain at a glance.', render: () => <Sections.Overview />, hidden: !can('platform.view') },
    ...inCategory('Unit Instances', [
      { path: 'orgs', label: 'Unit Instances', icon: Building2, title: 'Unit Instances', lede: 'Every command on Vantage, its Lead Unit Managers and its state. What is inside one is its own.', render: () => <Organizations />, hidden: !can('platform.view') },
      { path: 'instances', label: 'Instance operations', icon: Layers, title: 'Unit Instance operations', lede: 'Each Unit Instance’s version, schema, last upgrade and whether it kept its rows, health, backup freshness, restores and withheld features.', render: () => <InstanceOperationsPage />, hidden: !can('platform.view') },
      { path: 'demo', label: 'Demonstration', icon: Presentation, title: 'Demonstration', lede: 'A Unit Instance of invented Marines, work and records, and the people you add to see it, each until a date. For people outside your organization, offer the synthetic demonstration site instead: it has a database of its own and no accounts.', render: () => <Demonstration />, hidden: !can('platform.orgs') },
      { path: 'access', label: 'Vantage access', icon: KeyRound, title: 'Vantage access', lede: 'Read-only, time-limited looks inside a Unit Instance, each one approved by its Lead Unit Managers.', render: () => <Access />, hidden: !can('platform.view') },
    ]),
    ...inCategory('People and sign-in', [
      { path: 'accounts', label: 'Accounts', icon: Users, title: 'Accounts', lede: 'Sign-in help for anyone on Vantage: unlocks, temporary passwords, second factors and sign-in details.', render: () => <Accounts />, hidden: !can('platform.accounts') },
      { path: 'staff', label: 'Staff', icon: UserCog, title: 'Vantage staff', lede: 'Who runs the service, and with which role.', render: () => <Staff />, hidden: !can('platform.view') },
      { path: 'sign-in', label: 'Sign-in health', icon: Fingerprint, title: 'Sign-in health', lede: 'Whether each way in still lets people in: revocation lists, trusted CAs, organization sign-in, lockouts and second factors.', render: () => <SignInHealth />, hidden: !can('platform.view') },
    ]),
    ...inCategory('Configuration', [
      { path: 'settings', label: 'Settings', icon: Settings2, title: 'Platform settings', lede: 'What everyone sees: the service’s names, the report handling line and the sign-in message, each changed in place, and every change to the service’s settings.', render: () => <Sections.RuntimeSettings />, hidden: !can('platform.settings') },
      { path: 'flags', label: 'Feature flags', icon: ToggleRight, title: 'Feature flags', lede: 'The service’s switches: the ones changed here, and the ones set when it is deployed.', render: () => <FeatureFlags />, hidden: !can('platform.view') },
      { path: 'limits', label: 'Limits', icon: SlidersHorizontal, title: 'Limits', lede: 'File sizes, AI budgets and session controls, lowered here below what the deployment allows. Session and sign-in controls take a second Vantage Administrator.', render: () => <Limits />, hidden: !can('platform.view') },
      { path: 'announcements', label: 'Announcements', icon: Megaphone, title: 'Announcements', lede: 'Messages for everyone, in the app, both consoles and on the sign-in page, each shown from its start to its end.', render: () => <Sections.PlatformAnnouncements canEdit={can('platform.settings')} />, hidden: !can('platform.view') },
      { path: 'branding', label: 'Branding', icon: Palette, title: 'Branding', lede: 'The palette, density and text size everyone sees where neither they nor their Unit Instance chose, and the mark on the sign-in page.', render: () => <Branding />, hidden: !can('platform.view') },
      { path: 'modules', label: 'Modules', icon: Blocks, title: 'Modules and menu', lede: 'The modules offered to every Unit Instance that has not chosen its own, and the order of the menu’s groups for everyone.', render: () => <Modules />, hidden: !can('platform.view') },
      { path: 'today', label: 'Dashboard layout', icon: LayoutDashboard, title: 'Dashboard layout', lede: 'The panels everyone sees on Today, and their order, where neither they nor their Unit Instance arranged them.', render: () => <TodayPage />, hidden: !can('platform.view') },
      { path: 'ai', label: 'AI', icon: Sparkles, title: 'AI assistance', lede: 'GenAI.mil models, budgets, and whether AI is offered at all.', render: () => <Sections.AiSettings />, hidden: !can('platform.ai') },
      { path: 'metrics', label: 'Metrics', icon: BarChart3, title: 'Metrics', lede: 'The value types and categories every record is counted in.', render: () => <Sections.MetricsSettings />, hidden: !can('platform.settings') },
    ]),
    ...inCategory('Guidance', [
      { path: 'guidance', label: 'Official guidance', icon: BookCheck, title: 'Official guidance', lede: 'Official policy and official system guidance the document diagnoser cites in every Unit Instance, ranked above a command’s SOP and the training reference.', render: () => <OfficialGuidance canEdit={can('platform.settings')} />, hidden: !can('platform.view') },
      { path: 'courses', label: 'Course sources', icon: GraduationCap, title: 'Approved course sources', lede: 'The authoritative sources whose published catalogs verify the course code, title, provider, hours and CEUs on a training. Vantage fetches no course list; anything a catalog does not list is kept as manual.', render: () => <CourseSources canEdit={can('platform.settings')} />, hidden: !can('platform.view') },
    ]),
    ...inCategory('Running the service', [
      { path: 'operations', label: 'Operations', icon: HeartPulse, title: 'Operations', lede: 'Whether the service is healthy: every check, the build and schema it runs, its backups and its scheduled jobs.', render: () => <Operations />, hidden: !can('platform.view') },
      { path: 'jobs', label: 'Jobs', icon: CalendarClock, title: 'Scheduled jobs', lede: 'What runs on a schedule in this server process, each run kept with its result, and Run now for the jobs that may be started by hand.', render: () => <Jobs />, hidden: !can('platform.view') },
      { path: 'database', label: 'Database', icon: HardDrive, title: 'Database', lede: 'The database in one place: its size and how it grew, backups and restore drills, upkeep, the database tasks, its schema and each upgrade. Nothing here restores it or takes SQL.', render: () => <DatabasePage />, hidden: !can('platform.view') },
      { path: 'data', label: 'Backup and restore', icon: Database, title: 'Backup and restore', lede: 'Infrastructure backups, restoring one on the host, the restores this database went through, and the data exports that are not backups.', render: () => <Sections.DataAdmin />, hidden: !can('platform.data') },
      { path: 'maintenance', label: 'Maintenance', icon: Wrench, title: 'Maintenance', lede: 'Closing the service for work, with a reason, and the database tasks that keep it sound. Every step is audited.', render: () => <Maintenance />, hidden: !can('platform.view') },
      { path: 'email', label: 'Email', icon: Mail, title: 'Email', lede: 'How Vantage sends mail, and what it has sent.', render: () => <Sections.EmailConsole />, hidden: !can('platform.email') },
      { path: 'usage', label: 'Usage', icon: Activity, title: 'Usage and reliability', lede: 'How Vantage is used and where it fails, without anyone’s content.', render: () => <Sections.UsageConsole />, hidden: !can('platform.usage') },
    ]),
    ...inCategory('Oversight', [
      { path: 'audit', label: 'Audit trail', icon: ScrollText, title: 'Platform audit trail', lede: 'What Vantage staff did, sign-ins, and every access request, in the tamper-evident chain. Each Unit Instance’s own actions are in its trail.', render: () => <Sections.AuditLog />, hidden: !can('platform.audit') },
      { path: 'separation', label: 'Separation of duties', icon: Scale, title: 'Separation of duties', lede: 'Accounts whose authority crosses a line the role model draws: staff who also run a command, managers who also read records, leaders outside their unit, and roles from the person who created the account.', render: () => <SeparationOfDuties />, hidden: !can('platform.audit') },
      { path: 'privacy', label: 'Privacy', icon: ShieldCheck, title: 'Privacy inventory', lede: 'What personal information the service holds, and why.', render: () => <PrivacyConsole />, hidden: !can('platform.audit') },
      { path: 'holds', label: 'Legal holds', icon: Archive, title: 'Platform legal holds', lede: 'Holds on the service itself, over every Unit Instance.', render: () => <PlatformHolds />, hidden: !can('platform.data') },
    ]),
  ];
}

export default function AdminApp() {
  return (
    <ConsoleFrame
      // A host of its own puts the console at the root; one shared with the application puts it under /admin.
      basename={LINKS.split && !LINKS.admin.endsWith('/admin') ? '/' : '/admin'}
      documentTitle="Vantage Administrator console"
      loaderLabel="Opening the Vantage Administrator console…"
      variant="admin"
      admits={(identity: Identity) => identity.platform.roles.length > 0}
      denied={{ title: 'This is the Vantage Administrator console', description: 'It is for Vantage staff, the people who run Vantage itself. If you are a Unit Manager of a Unit Instance on Vantage, the Unit Manager console is where you manage it.' }}
    >
      {(identity) => (
        <ConsoleLayout
          identity={identity}
          badge="Vantage"
          railLabel="Vantage Administrator console"
          eyebrow="Vantage Administrator"
          headerLabel={<>Vantage staff · {identity.platform.roles.map((r) => PLATFORM_ROLES[r]?.label ?? r).join(', ')}</>}
          sections={sectionsFor(identity.platform.permissions)}
          banner={<><MaintenanceBanner /><AnnouncementBanner where={{ platform: true }} variant="console" /><DraftBanner source={platformDraftSource} /></>}
        />
      )}
    </ConsoleFrame>
  );
}
