import { Link } from 'react-router-dom';
import { Building2, KeyRound, ShieldAlert, Users } from 'lucide-react';
import { Badge, Panel, Stat } from '@/components/ui/primitives';
import { ConsoleHome, HomeFailed, HomeLoading, LiveStatus, WaitingTile, useLiveHome, type HomeTile } from '@/components/ConsoleHome';
import { ActivityTile, TrendTile } from '@/components/HomeTrends';
import { INSTANCE_METRICS } from '../../shared/trends';
import { BACKUP_STATE, StatusBadge } from '@/components/InstanceOperations';
import { timeAgo } from '@/lib/utils';
import * as api from '@/lib/api';
import type { FileCount, InstanceTile, WaitingItem } from '../../shared/consoleHome';
import type { OverviewData } from './sections';

/**
 * The Unit Manager console's home (ADR-0052): the Unit Instance as a live tile, what waits on the reader from the
 * Unit Instance roles they hold, its counts, their role, and its records and feed. Counts and dates only: a Unit Instance
 * role runs the Unit Instance and reads no Marine's record.
 */

interface InstanceHome { at: string; overview: OverviewData; tile: InstanceTile; waiting: WaitingItem[] }

const mb = (n: number) => (n < 1_048_576 ? `${Math.max(n ? 1 : 0, Math.round(n / 1024))} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
const files = (c: FileCount) => `${c.files} ${c.files === 1 ? 'file' : 'files'}, ${mb(c.bytes)}`;
const SECTION_LABEL: Record<string, string> = { people: 'People', units: 'Units and teams', personnel: 'Personnel feed', access: 'Vantage access' };

/** A home per Unit Instance: moving to another one starts its own, read first as the person, never paused by the last. */
export default function UnitManagerHome({ orgId }: { orgId: string }) {
  return <Home key={orgId} orgId={orgId} />;
}

function Home({ orgId }: { orgId: string }) {
  const home = useLiveHome<InstanceHome>(['org', orgId, 'home'], (background, signal) => api.orgHome(orgId, background, signal));
  if (home.isPending) return <HomeLoading />;
  if (!home.data) return <HomeFailed error={home.error} retry={() => { void home.retry(); }} />;
  const { overview: data, tile, waiting } = home.data;
  // Requests this reader may answer, as Waiting on you counts them: never their own, never one that has lapsed.
  const asked = waiting.find((w) => w.id === 'access_asked')?.count ?? 0;
  const may = new Set(data.mine.permissions);
  // Each count opens the section that answers it, where the reader's roles show that section.
  const people = ['org.members', 'org.owners', 'org.roles'].some((p) => may.has(p)) ? `/${orgId}/people` : undefined;
  const access = may.has('org.access') || may.has('org.audit') ? `/${orgId}/access` : undefined;
  const link = (item: WaitingItem) => (item.section ? <Link className="link shrink-0 text-sm" to={`/${orgId}/${item.section}`}>Open {SECTION_LABEL[item.section] ?? item.section}</Link> : null);
  const tiles: HomeTile[] = [
    { id: 'instance', title: 'This Unit Instance', render: () => <Instance tile={tile} orgId={orgId} /> },
    { id: 'waiting', title: 'Waiting on you', render: () => <WaitingTile items={waiting} link={link} /> },
    {
      id: 'counts', title: 'Counts', wide: true, render: () => (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Linked to={people}><Stat label="Members" value={data.counts.members} hint={data.counts.lastActive ? `last active ${timeAgo(data.counts.lastActive)}` : 'nobody has signed in yet'} icon={Users} /></Linked>
          <Linked to={`/${orgId}/units`}><Stat label="Units" value={data.counts.units} icon={Building2} /></Linked>
          <Linked to={people}><Stat label="Lead Unit Managers" value={data.counts.owners} hint={data.counts.owners < 2 ? 'a second one covers leave and moves' : undefined} tone={data.counts.owners < 2 ? 'warn' : undefined} icon={ShieldAlert} /></Linked>
          <Linked to={access}><Stat label="Vantage access" value={data.counts.pendingAccess} hint={asked ? 'waiting on your answer' : data.counts.pendingAccess ? 'waiting on a Lead Unit Manager' : 'nothing waiting'} tone={asked ? 'warn' : undefined} icon={KeyRound} /></Linked>
        </div>
      ),
    },
    {
      id: 'role', title: 'Your role here', render: () => (
        <Panel title="Your role here" subtitle={data.mine.expiresAt ? `Until ${new Date(data.mine.expiresAt).toLocaleDateString()}` : undefined}>
          <ul className="space-y-2">{data.mine.roles.map((r) => <li key={r}><p className="text-sm font-semibold text-ink">{data.catalog.roles[r].label}</p><p className="text-xs text-ink-2">{data.catalog.roles[r].description}</p></li>)}</ul>
          <p className="mt-3 text-xs font-semibold text-ink-2">You can</p>
          <ul className="mt-1 space-y-1">{data.catalog.permissions.filter((p) => may.has(p.key)).map((p) => <li key={p.key} className="text-xs text-ink-2"><span className="font-medium text-ink">{p.label}.</span> {p.hint}</li>)}</ul>
          <p className="mt-3 text-2xs text-ink-3">A Unit Instance role runs the Unit Instance. It does not read Marines’ records: that comes only from a unit role, in the units it is granted in.</p>
        </Panel>
      ),
    },
    {
      id: 'records', title: 'Records and the feed', render: () => (
        <Panel title="Records and the feed">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-ink-3">Personnel feed</dt><dd className="text-right text-ink">{data.lastSync ? `${data.lastSync.source} · ${timeAgo(data.lastSync.at)}` : 'never loaded'}</dd></div>
            {data.lastSync && <div className="flex justify-between gap-3"><dt className="text-ink-3">Last load</dt><dd className="fig text-right text-ink">{data.lastSync.created} new · {data.lastSync.updated} changed · {data.lastSync.separated} separated</dd></div>}
            <div className="flex justify-between gap-3"><dt className="text-ink-3">Open legal holds</dt><dd className="fig text-right text-ink">{data.holds}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-3">Vantage access</dt><dd className="text-right text-ink">{data.organization.settings.vantageAccess === 'approval' ? 'Asks a Lead Unit Manager first' : 'Tells the Lead Unit Managers'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-ink-3">On Vantage since</dt><dd className="text-right text-ink">{new Date(data.organization.created_at).toLocaleDateString()}</dd></div>
          </dl>
        </Panel>
      ),
    },
    // The Unit Instance's counts day by day (ADR-0054).
    {
      id: 'trends', title: 'Trends', wide: true, render: () => (
        <TrendTile metricsFor={() => INSTANCE_METRICS} queryKey={(_scope, days) => ['org', orgId, 'trends', days]}
          read={(_scope, days, background, signal) => api.orgTrends(orgId, days, background, signal)} />
      ),
    },
    // Its trail's newest entries, for the roles that read it.
    ...(may.has('org.audit') ? [{ id: 'activity', title: 'Recent activity', render: () => <ActivityTile queryKey={['org', orgId, 'activity']} read={(background: boolean, signal: AbortSignal) => api.orgActivity(orgId, background, signal)} link={`/${orgId}/audit`} /> }] : []),
  ];
  return (
    <ConsoleHome homeKey="consoleHome" tiles={tiles} focusOnMount={home.retried}
      status={<LiveStatus updatedAt={home.dataUpdatedAt} failedAt={home.errorUpdatedAt || null} paused={home.paused} fetching={home.isFetching} onResume={() => home.resume()} />} />
  );
}

/** A count that opens its section, or stays a count where the reader's roles do not show that section. */
const Linked = ({ to, children }: { to?: string; children: React.ReactNode }) => (to ? <Link to={to} className="block h-full rounded-lg">{children}</Link> : <>{children}</>);

/** The Unit Instance as one tile: its health and alerts, who is on it, what it stores and its jobs. */
function Instance({ tile: t, orgId }: { tile: InstanceTile; orgId: string }) {
  const backup = BACKUP_STATE[t.jobs.backup.state];
  return (
    <Panel title={<span className="flex flex-wrap items-center gap-2">This Unit Instance <StatusBadge status={t.health.status} /></span>} subtitle="Counts and dates only." action={<Link className="link text-sm" to={`/${orgId}/operations`}>Operations</Link>}>
      <dl className="space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Active now</dt><dd className="fig text-right text-ink">{t.users.activeNow} of {t.users.members} members</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Signed in this week</dt><dd className="fig text-right text-ink">{t.users.signedIn7d}{t.users.locked ? ` · ${t.users.locked} locked` : ''}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Storage</dt><dd className="fig text-right text-ink">{files(t.storage)}</dd></div>
        <div className="flex justify-between gap-3 text-xs"><dt className="text-ink-3">Evidence · uploaded sheets · team message files</dt><dd className="fig text-right text-ink-2">{t.storage.evidence.files} · {t.storage.sources.files} · {t.storage.messages.files}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Last disposition run</dt><dd className="text-right text-ink">{t.jobs.disposition ? timeAgo(t.jobs.disposition.at) : 'never run'}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Backup</dt><dd className="text-right"><Badge tone={backup.tone}>{backup.label}</Badge>{t.jobs.backup.ageHours !== null ? <span className="fig ml-1.5 text-xs text-ink-3">{t.jobs.backup.ageHours} h old</span> : null}</dd></div>
      </dl>
      {t.health.alerts.length > 0 ? (
        <ul className="mt-3 space-y-1 border-t border-line pt-3 text-xs" aria-label="Alerts">
          {t.health.alerts.map((a) => <li key={a.id}><Badge tone={a.status === 'fail' ? 'bad' : 'warn'}>{a.label}</Badge> <span className="text-ink-2">{a.summary}</span></li>)}
        </ul>
      ) : <p className="mt-3 border-t border-line pt-3 text-xs text-ink-2">No alerts{t.health.notes.length ? `; ${t.health.notes.length} ${t.health.notes.length === 1 ? 'note' : 'notes'} under Operations` : ''}.</p>}
    </Panel>
  );
}

