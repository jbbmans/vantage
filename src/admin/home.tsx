import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Clock, Database, HeartPulse, KeyRound, Mail, Pin, PinOff, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { Badge, Button, Input, Panel, Stat, Switch, type Tone } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { ConsoleHome, HomeFailed, HomeLoading, LiveStatus, WaitingTile, useHomeLayout, useLiveHome, type HomeTile } from '@/components/ConsoleHome';
import { ActivityTile, TrendTile } from '@/components/HomeTrends';
import { useIdentity } from '@/lib/queries';
import { INSTANCE_METRICS, SERVICE_METRICS } from '../../shared/trends';
import { BACKUP_STATE, StatusBadge } from '@/components/InstanceOperations';
import { appHref } from '@/lib/links';
import { humanize, timeAgo } from '@/lib/utils';
import * as api from '@/lib/api';
import { NO_VALUE } from '../../shared/metrics';
import { instanceTileId, type FileCount, type HealthStatus, type InstanceTile, type WaitingItem } from '../../shared/consoleHome';

/**
 * The Vantage Administrator console's home (ADR-0052): the service's health and counts, what waits on the reader, each
 * Unit Instance as a live tile, the scheduled jobs, and the service, email, audit chain and deployment panels the
 * Overview always had. Counts and dates only; nothing here reads a record.
 */

interface JobView { name: string; label: string; everyMs: number; running: boolean; lastRunAt: string | null; lastOkAt: string | null; consecutiveFailures: number; overdue: boolean; status: HealthStatus }
type AuditForwardingStatus = { stdout: boolean; syslog: null | { target: string; connected: boolean; sent: number; dropped: number; queued: number; lastError: string | null } };
/** What GET /api/platform/overview answers, as far as the home shows it. */
interface PlatformOverview {
  version: string; schemaVersion: number; uptime: number; node: string; build?: string | null;
  organizations: { active: number; suspended: number; archived: number; withoutOwner: number };
  users: number; inactiveUsers: number; lockedUsers: number; staff: number; units: number; sessions: number; mfaUsers: number; passkeyUsers: number;
  access: { pending: number; active: number }; support: { open: number };
  database: { sizeBytes: number; freeBytes: number; maxBytes: number; status: HealthStatus };
  email: { provider: string; enabled: boolean; from: string; recent: Array<{ kind: string; to_address: string; status: string; error: string | null }> };
  maradmins: { enabled: boolean; count: number; lastSuccess: string | null; lastError: string | null };
  urls: { site: string; app: string; console: string; admin: string }; rpId: string; timezone: string;
  audit: { ok: boolean; count: number; reason?: string };
  auditForwarding?: AuditForwardingStatus;
  deployment?: DeploymentPosture;
  health: { status: HealthStatus; attention: Array<{ id: string; label: string; status: HealthStatus; summary: string }> };
}
interface PlatformHome { at: string; overview: PlatformOverview; instances: InstanceTile[]; jobs: JobView[]; waiting: WaitingItem[] }

const mb = (n: number | null | undefined) => (n == null ? NO_VALUE : n < 1_048_576 ? `${Math.max(n ? 1 : 0, Math.round(n / 1024))} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
const files = (c: FileCount) => `${c.files} ${c.files === 1 ? 'file' : 'files'}, ${mb(c.bytes)}`;
const SECTION_LABEL: Record<string, string> = { accounts: 'Accounts', instances: 'Instance operations', orgs: 'Unit Instances', access: 'Vantage access' };

const SERVICE_SCOPE = 'service';

export default function AdminHome() {
  const home = useLiveHome<PlatformHome>(['admin', 'home'], (background, signal) => api.platformHome(background, signal));
  const may = new Set(useIdentity().data?.platform?.permissions ?? []);
  if (home.isPending) return <HomeLoading />;
  if (!home.data) return <HomeFailed error={home.error} retry={() => { void home.retry(); }} />;
  const { overview: data, instances, jobs, waiting } = home.data;
  const refresh = () => { void home.refetch(); };
  const tiles: HomeTile[] = [
    { id: 'health', title: 'Health', wide: true, render: () => <HealthStrip health={data.health} /> },
    { id: 'counts', title: 'Counts', wide: true, render: () => <Counts data={data} /> },
    { id: 'waiting', title: 'Waiting on you', render: () => <WaitingTile items={waiting} link={waitingLink} /> },
    { id: 'jobs', title: 'Scheduled jobs', render: () => <Jobs jobs={jobs} /> },
    { id: 'audit', title: 'Audit chain', render: () => <AuditChain data={data} refresh={refresh} /> },
    { id: 'instances', title: 'Unit Instances', wide: true, render: () => <Instances instances={instances} /> },
    { id: 'service', title: 'Service', render: () => <Service data={data} /> },
    { id: 'email', title: 'Email', render: () => <Email email={data.email} /> },
    ...(data.deployment ? [{ id: 'deployment', title: 'Deployment', wide: true, render: () => <Deployment posture={data.deployment!} /> }] : []),
    // The service's counts day by day, or one Unit Instance's (ADR-0054). Last, so a layout arranged before keeps its order.
    {
      id: 'trends', title: 'Trends', wide: true, render: () => (
        <TrendTile scopes={[{ id: SERVICE_SCOPE, label: 'The service' }, ...instances.map((i) => ({ id: i.id, label: i.name }))]}
          metricsFor={(scope) => (scope === SERVICE_SCOPE ? SERVICE_METRICS : INSTANCE_METRICS)}
          queryKey={(scope, days) => ['admin', 'trends', scope, days]}
          read={(scope, days, background, signal) => (scope === SERVICE_SCOPE ? api.platformTrends(days, background, signal) : api.platformInstanceTrends(scope, days, background, signal))} />
      ),
    },
    // The platform trail's newest entries, for those who read it: nobody else is offered a tile that would be refused.
    ...(may.has('platform.audit') ? [{ id: 'activity', title: 'Recent activity', render: () => <ActivityTile queryKey={['admin', 'activity']} read={api.platformActivity} link="/audit" /> }] : []),
    // A Unit Instance pinned to the top: its own tile, out of the Unit Instances tile.
    ...instances.map((i) => ({ id: instanceTileId(i.id), title: i.name, pinOnly: true, render: () => <InstanceCard instance={i} standalone /> })),
  ];
  return (
    <ConsoleHome homeKey="adminHome" columns={3} tiles={tiles} focusOnMount={home.retried}
      status={<LiveStatus updatedAt={home.dataUpdatedAt} failedAt={home.errorUpdatedAt || null} paused={home.paused} fetching={home.isFetching} onResume={() => home.resume()} />} />
  );
}

const waitingLink = (item: WaitingItem) => item.app
  ? <a className="link shrink-0 text-sm" href={appHref(item.app)}>Open the support queue</a>
  : item.section ? <Link className="link shrink-0 text-sm" to={`/${item.section}`}>Open {SECTION_LABEL[item.section] ?? humanize(item.section)}</Link> : null;

const HEALTH: Record<HealthStatus, [string, Tone]> = { ok: ['Healthy', 'good'], warn: ['Needs attention', 'warn'], fail: ['Failing', 'bad'], info: ['Healthy', 'good'] };

/** The service's health in one line, with what needs attention; the Operations page has every check (ADR-0011). */
function HealthStrip({ health }: { health: { status: HealthStatus; attention: Array<{ id: string; label: string; status: HealthStatus; summary: string }> } }) {
  const [label, tone] = HEALTH[health.status];
  return (
    <Panel title={<span className="flex items-center gap-2"><HeartPulse className="h-4 w-4 text-ink-3" aria-hidden />Health <Badge tone={tone}>{label}</Badge></span>} action={<Link className="link text-sm" to="/operations">Operations</Link>}>
      {!health.attention.length ? <p className="text-sm text-ink-2">Every check passes.</p> : (
        <ul className="space-y-1 text-sm">{health.attention.map((c) => <li key={c.id}><Badge tone={c.status === 'fail' ? 'bad' : 'warn'}>{c.label}</Badge> <span className="text-ink-2">{c.summary}</span></li>)}</ul>
      )}
    </Panel>
  );
}

function Counts({ data }: { data: PlatformOverview }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Unit Instances" value={data.organizations.active} hint={`${data.organizations.suspended} suspended · ${data.organizations.archived} archived${data.organizations.withoutOwner ? ` · ${data.organizations.withoutOwner} without an owner` : ''}`} icon={Building2} tone={data.organizations.withoutOwner ? 'warn' : undefined} />
      <Stat label="Active accounts" value={data.users} hint={`${data.inactiveUsers} inactive${data.lockedUsers ? ` · ${data.lockedUsers} locked` : ''} · ${data.staff} Vantage staff`} icon={Users} />
      <Stat label="Vantage access" value={data.access.active} hint={`${data.access.pending} waiting on a Unit Instance · support queue ${data.support.open}`} icon={KeyRound} />
      <Stat label="Database" value={mb(data.database.sizeBytes)} hint={`of ${mb(data.database.maxBytes)} safety threshold${data.database.freeBytes >= 1_048_576 ? ` · ${mb(data.database.freeBytes)} free inside, which compacting gives back` : ''}`} icon={Database} tone={data.database.status === 'fail' ? 'bad' : data.database.status === 'warn' ? 'warn' : undefined} />
    </div>
  );
}

/** The service's scheduled jobs as they stand; the Jobs page has each one's runs and last error. */
function Jobs({ jobs }: { jobs: JobView[] }) {
  const every = (ms: number) => (ms >= 3_600_000 ? `every ${Math.round(ms / 3_600_000)} h` : `every ${Math.max(1, Math.round(ms / 60_000))} min`);
  const late = jobs.filter((j) => j.status !== 'ok').length;
  return (
    <Panel title={<span className="flex items-center gap-2"><Clock className="h-4 w-4 text-ink-3" aria-hidden />Scheduled jobs</span>} subtitle={jobs.length ? `${jobs.length} in this process${late ? ` · ${late} need attention` : ''}` : undefined} action={<Link className="link text-sm" to="/jobs">Jobs</Link>}>
      {!jobs.length ? <p className="text-sm text-ink-3">No scheduled jobs run in this process.</p> : (
        <ul className="divide-y divide-line">
          {jobs.map((j) => (
            <li key={j.name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 first:pt-0 last:pb-0 text-sm">
              <span className="min-w-0 flex-1 basis-40 text-ink">{j.label} <span className="text-xs text-ink-3">{every(j.everyMs)}</span></span>
              <span className="flex items-center gap-2 text-xs text-ink-2">
                {j.running ? 'running now' : j.lastRunAt ? `ran ${timeAgo(j.lastRunAt)}` : 'not yet run'}
                {j.consecutiveFailures > 0 ? <Badge tone="warn">{j.consecutiveFailures} failed</Badge> : j.overdue ? <Badge tone="warn">Late</Badge> : <Badge tone="good">OK</Badge>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Every Unit Instance as a tile, with a find box and the ones needing attention first on request. */
function Instances({ instances }: { instances: InstanceTile[] }) {
  const { pinned } = useHomeLayout();
  const [query, setQuery] = useState(''); const [attention, setAttention] = useState(false);
  const q = query.trim().toLowerCase();
  const listed = instances.filter((i) => !pinned.includes(instanceTileId(i.id)));
  const shown = listed.filter((i) => (!attention || i.health.alerts.length > 0) && (!q || [i.name, i.short_name ?? ''].some((v) => v.toLowerCase().includes(q))));
  const needing = instances.filter((i) => i.health.alerts.length > 0).length;
  return (
    <Panel title="Unit Instances" subtitle={`${instances.length} on this service${needing ? ` · ${needing} need attention` : ''}. Counts and dates only.`} action={<Link className="link text-sm" to="/instances">Instance operations</Link>}>
      {instances.length > 3 && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Input className="max-w-xs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a Unit Instance" aria-label="Find a Unit Instance" />
          <Switch checked={attention} onChange={setAttention} label="Only those needing attention" />
        </div>
      )}
      {!instances.length ? <p className="text-sm text-ink-3">No Unit Instances yet. Create one under Unit Instances.</p>
        : !shown.length ? <p className="text-sm text-ink-3">{listed.length ? 'None match.' : 'Every Unit Instance is pinned to the top of this home.'}</p>
          : <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{shown.map((i) => <InstanceCard key={i.id} instance={i} />)}</ul>}
    </Panel>
  );
}

/** What the storage is, by kind, for those that hold any. */
function StorageParts({ storage }: { storage: InstanceTile['storage'] }) {
  const parts = ([['Evidence', storage.evidence], ['Uploaded sheets', storage.sources], ['Team message files', storage.messages]] as const).filter(([, c]) => c.files > 0);
  if (!parts.length) return null;
  return <span className="block text-xs text-ink-3">{parts.map(([label, c]) => `${label}: ${files(c)}`).join('. ')}.</span>;
}

/** One Unit Instance: who is on it, what it stores, its jobs and its alerts. As its own tile when pinned. */
function InstanceCard({ instance: i, standalone = false }: { instance: InstanceTile; standalone?: boolean }) {
  const { pinned, arranging, togglePin } = useHomeLayout();
  const id = instanceTileId(i.id);
  const isPinned = pinned.includes(id);
  const backup = BACKUP_STATE[i.jobs.backup.state];
  const head = (
    <>
      <StatusBadge status={i.health.status} />
      {i.status !== 'active' && <Badge>{i.status === 'suspended' ? 'Suspended' : 'Archived'}</Badge>}
    </>
  );
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Link className="link text-sm" to={`/instances?open=${encodeURIComponent(i.id)}`} aria-label={`Operations for ${i.name}`}>Operations</Link>
      {/* Pinned and being arranged, the tile's own controls hold Unpin. */}
      {!(standalone && arranging) && (
        <Button id={`adminHome-${id}-pin`} size="xs" variant="ghost" onClick={() => togglePin(id, i.name)} aria-label={isPinned ? `Unpin ${i.name}` : `Pin ${i.name} to the top`}>
          {isPinned ? <PinOff className="h-3 w-3" aria-hidden /> : <Pin className="h-3 w-3" aria-hidden />}{isPinned ? 'Unpin' : 'Pin'}
        </Button>
      )}
    </div>
  );
  const body = (
    <>
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-ink-3">People</dt><dd className="fig text-right text-ink">{i.users.members} members · {i.users.activeNow} active now</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Signed in this week</dt><dd className="fig text-right text-ink">{i.users.signedIn7d}{i.users.locked ? ` · ${i.users.locked} locked` : ''}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Lead Unit Managers</dt><dd className={`fig text-right ${i.leads < 2 && i.status === 'active' ? 'text-warn' : 'text-ink'}`}>{i.leads}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Storage</dt><dd className="text-right"><span className="fig text-ink">{files(i.storage)}</span><StorageParts storage={i.storage} /></dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Personnel feed</dt><dd className="text-right text-ink">{i.jobs.feed ? timeAgo(i.jobs.feed.at) : 'never loaded'}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Disposition</dt><dd className="text-right text-ink">{i.jobs.disposition ? timeAgo(i.jobs.disposition.at) : 'never run'}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-ink-3">Backup</dt><dd className="text-right"><Badge tone={backup.tone}>{backup.label}</Badge>{i.jobs.backup.ageHours !== null && <span className="fig ml-1.5 text-xs text-ink-3">{i.jobs.backup.ageHours} h old</span>}</dd></div>
      </dl>
      {i.health.alerts.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs" aria-label={`Alerts for ${i.name}`}>
          {i.health.alerts.map((a) => <li key={a.id}><Badge tone={a.status === 'fail' ? 'bad' : 'warn'}>{a.label}</Badge> <span className="text-ink-2">{a.summary}</span></li>)}
        </ul>
      )}
    </>
  );
  if (standalone) {
    return <Panel title={<span className="flex flex-wrap items-center gap-2">{i.name} {head}</span>} subtitle={i.short_name ?? undefined} action={actions}>{body}</Panel>;
  }
  return (
    <li className="min-w-0 rounded-lg border border-line p-3">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-ink">{i.name}</h3>
          <div className="mt-1 flex flex-wrap gap-1.5">{head}</div>
        </div>
        {actions}
      </div>
      {body}
    </li>
  );
}

function Service({ data }: { data: PlatformOverview }) {
  const rows: Array<[string, unknown]> = [
    ['Version', `${data.version} · schema ${data.schemaVersion}`],
    ...(data.build && data.build !== data.version ? [['Build', String(data.build).slice(0, 12)] as [string, unknown]] : []),
    ['Node', data.node], ['Uptime', `${Math.round(data.uptime / 3600)} h`],
    ...(data.deployment?.publicSite === false ? [] : [['Public site', data.urls.site] as [string, unknown]]),
    ['App', data.urls.app], ['Unit Manager console', data.urls.console], ['Vantage Administrator console', data.urls.admin], ['Passkey domain', data.rpId],
    ['Units', data.units], ['Time zone', data.timezone], ['Sessions open', data.sessions], ['MFA users', `${data.mfaUsers} authenticator · ${data.passkeyUsers} passkey`],
  ];
  return <Panel title="Service"><dl className="space-y-1.5 text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-ink-3">{k}</dt><dd className="fig truncate text-right text-ink">{String(v)}</dd></div>)}</dl></Panel>;
}

function Email({ email }: { email: { enabled: boolean; provider: string; from: string; recent: Array<{ kind: string; to_address: string; status: string; error: string | null }> } }) {
  const toast = useToast();
  return (
    <Panel title="Email" subtitle={email.enabled ? `${email.provider} · from ${email.from}` : 'not configured'} action={email.enabled ? <Button size="sm" onClick={async () => { try { await withSudo(() => api.platformEmailTest()); toast.success('Test email sent to you.'); } catch (e) { toast.error(api.errorText(e)); } }}><Mail className="h-3.5 w-3.5" />Send test</Button> : undefined}>
      {!email.enabled ? <p className="text-sm text-ink-2">Turn email on to send reset links, invitations and digests. The Email tab shows how to send from your own domain with no email service.</p> : !email.recent.length ? <p className="text-sm text-ink-3">No email sent yet.</p> : <ul className="space-y-1 text-xs">{email.recent.map((m, i) => <li key={i} className="flex justify-between gap-2"><span className="truncate text-ink">{m.kind} → {m.to_address}</span><span className={m.status === 'sent' ? 'text-good' : m.status === 'queued' ? 'text-warn' : 'text-bad'}>{m.status}{m.error ? `: ${m.error}` : ''}</span></li>)}</ul>}
    </Panel>
  );
}

function AuditChain({ data, refresh }: { data: PlatformOverview; refresh: () => void }) {
  const toast = useToast();
  return (
    <Panel title="Audit chain" subtitle="Tamper-evident log">
      <p className="text-sm"><Badge tone={data.audit.ok ? 'good' : 'bad'}>{data.audit.ok ? 'Intact' : 'Broken'}</Badge> <span className="fig text-ink-2">{data.audit.count} entries</span></p>
      {!data.audit.ok && <p className="mt-2 text-xs text-bad">{data.audit.reason}. Restore from a backup taken before that point and investigate.</p>}
      <AuditForwarding status={data.auditForwarding} />
      <CaseHistories />
      <p className="mt-3 text-sm text-ink-2">MARADMIN feed: {data.maradmins.enabled ? `${data.maradmins.count} cached · last sync ${data.maradmins.lastSuccess ? timeAgo(data.maradmins.lastSuccess) : 'never'}` : 'off'}{data.maradmins.lastError ? <span className="block text-xs text-warn">{data.maradmins.lastError}</span> : null}</p>
      {data.maradmins.enabled && <Button size="sm" className="mt-2" onClick={async () => { try { const r = await withSudo(() => api.platformSyncMaradmins()); toast.success(`Synced: ${r.inserted ?? 0} new, ${r.updated ?? 0} updated.`); refresh(); } catch (e) { toast.error(api.errorText(e)); } }}><RefreshCw className="h-3.5 w-3.5" />Sync now</Button>}
    </Panel>
  );
}

interface DeploymentPosture {
  profile: 'mcen' | 'legacy-public' | 'development'; inferred: boolean; topology: 'shared' | 'dedicated'; publicSite: boolean; unitInstances: number;
  locked: string[]; notes: string[];
  outbound: Array<{ id: string; purpose: string; destination: string; enabled: boolean; settings: string[]; mcen: 'refused' | 'approval' | 'enterprise' }>;
}
const PROFILE_LABEL: Record<DeploymentPosture['profile'], string> = { mcen: 'MCEN', 'legacy-public': 'Legacy public site', development: 'Development' };
const MCEN_LABEL: Record<DeploymentPosture['outbound'][number]['mcen'], [string, 'good' | 'warn' | 'bad']> = { enterprise: ['Enterprise service', 'good'], approval: ['Needs an approved connection', 'warn'], refused: ['Refused on MCEN', 'bad'] };

/** Where this deployment runs, how many Unit Instances it may hold, and every connection it can open beyond itself (ADR-0007). */
function Deployment({ posture }: { posture: DeploymentPosture }) {
  return (
    <Panel title="Deployment" subtitle={`${PROFILE_LABEL[posture.profile]}${posture.inferred ? ' (not set, inferred)' : ''} · ${posture.topology === 'dedicated' ? 'dedicated to one Unit Instance' : `shared by ${posture.unitInstances} Unit ${posture.unitInstances === 1 ? 'Instance' : 'Instances'}`}`}>
      {posture.notes.length > 0 && <ul className="mb-3 space-y-0.5 text-xs text-warn">{posture.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      {posture.locked.length > 0 && <p className="mb-3 text-xs text-ink-2">Held off by this profile: {posture.locked.map(humanize).join(', ')}.</p>}
      <p className="text-sm text-ink-2">Outbound connections</p>
      <ul className="mt-1 space-y-1 text-xs">
        {posture.outbound.map((c) => (
          <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-ink">{c.purpose} <span className="fig text-ink-3">{c.enabled ? c.destination : 'off'}</span></span>
            <span className="flex items-center gap-2"><Badge tone={c.enabled ? 'good' : undefined}>{c.enabled ? 'On' : 'Off'}</Badge><Badge tone={MCEN_LABEL[c.mcen][1]}>{MCEN_LABEL[c.mcen][0]}</Badge></span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Where the audit records go besides this database. Without a copy off the host, the chain proves nothing against whoever holds the host. */
function AuditForwarding({ status }: { status?: AuditForwardingStatus }) {
  if (!status) return null;
  const off = !status.stdout && !status.syslog;
  return (
    <div className="mt-3 border-t border-line pt-3 text-sm">
      <p className="text-ink-2">Copies off this host</p>
      {off
        ? <p className="mt-1 text-xs text-warn">None. Somebody holding this server and its secret could rewrite the chain unseen. Set VANTAGE_AUDIT_SYSLOG to your SIEM, or VANTAGE_AUDIT_STDOUT=true where the platform keeps container logs.</p>
        : <ul className="mt-1 space-y-0.5 text-xs text-ink-2">
            {status.stdout && <li>Standard output, one JSON line per record</li>}
            {status.syslog && <li><Badge tone={status.syslog.lastError ? 'warn' : 'good'}>{status.syslog.lastError ? 'Retrying' : 'Sending'}</Badge> <span className="fig">{status.syslog.target} · {status.syslog.sent} sent{status.syslog.queued ? ` · ${status.syslog.queued} waiting` : ''}{status.syslog.dropped ? ` · ${status.syslog.dropped} dropped` : ''}</span>{status.syslog.lastError && <span className="block text-warn">{status.syslog.lastError}</span>}</li>}
          </ul>}
    </div>
  );
}

/** Every case's history is sealed entry by entry, and the heads are written into the audit chain each day. */
function CaseHistories() {
  const toast = useToast();
  const [result, setResult] = useState<any>(null); const [busy, setBusy] = useState(false);
  const check = async () => { setBusy(true); try { setResult((await withSudo(() => api.platformIntegrity())).cases); } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); } };
  const anchor = async () => { try { const r = await withSudo(() => api.platformAnchorCases()); toast.success(`${r.cases} case ${r.cases === 1 ? 'history' : 'histories'} and the audit chain’s head written into the audit chain.`); } catch (e) { toast.error(api.errorText(e)); } };
  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-sm text-ink-2">Case histories</p>
      {result && <p className="mt-1 text-sm"><Badge tone={result.ok ? 'good' : 'bad'}>{result.ok ? 'Intact' : 'Broken'}</Badge> <span className="fig text-ink-2">{result.checked} checked{result.unsealed ? ` · ${result.unsealed} from before sealing` : ''}</span></p>}
      {result && !result.ok && <ul className="mt-1 space-y-0.5 text-xs text-bad">{result.broken.map((b: { work_item_id: string; reason?: string }) => <li key={b.work_item_id}><a className="link" href={`/work/items/${b.work_item_id}`}>Case {b.work_item_id.slice(0, 8)}</a>: {b.reason}</li>)}</ul>}
      <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={check} loading={busy}><ShieldCheck className="h-3.5 w-3.5" />Check them</Button><Button size="sm" variant="ghost" onClick={anchor}>Anchor now</Button></div>
    </div>
  );
}
