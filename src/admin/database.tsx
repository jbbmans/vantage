import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { Badge, Button, Panel, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { Table } from '@/components/common';
import { ColumnChart, FigureFrame, summaryOf } from '@/components/analytics';
import { CheckList, plural, type HealthCheck } from '@/components/InstanceOperations';
import * as api from '@/lib/api';
import { formatStamp, humanize, timeAgo } from '@/lib/utils';
import { visualOf } from '../../shared/unitAnalytics';
import { useAdmin } from './useAdmin';
import { usePlatformCan } from './people';
import { BACKUP_TONE, Failed, ReviewUpgradeDialog, SCHEMA_TONE, UPGRADE_RESULT, mb, type OperationsReport, type TaskResult, type UpgradeRecordView } from './operations';
import { RunAnswerNote, RunHistory, useRunNow, type JobRunView, type JobView } from './jobs';

/**
 * The Database page (ADR-0054): the database's size and how it grew, its backups and restore drills, its upkeep with Run
 * upkeep now, the allowlisted database tasks, its schema and migrations, and each schema upgrade with Mark reviewed. It
 * brings together what Operations, Instance operations, Maintenance and Backup and restore each showed a part of. Nothing
 * here restores, imports or downloads the database, and nothing takes SQL: a restore is run on the host (ADR-0014), and
 * each task is one of a fixed list.
 */

interface UpkeepRecord { at: string; outcome: 'done' | 'damaged' | 'failed'; problems: number; messages: string[]; analyzed: string[]; checkpoint: { folded: number; emptied: boolean } | null; skipped: string[]; error: string | null; ms: number }
interface DatabaseReport {
  checks: HealthCheck[];
  size: { bytes: number; usedBytes: number; freeBytes: number; pageSize: number; maxBytes: number };
  sizeTrend: Array<{ day: string; bytes: number | null }>;
  backups: OperationsReport['backups'];
  upkeep: { last: UpkeepRecord | null; due: boolean; running: boolean; everyHours: number; job: JobView | null; runs: JobRunView[] };
  maintenance: boolean;
  tasks: Array<{ key: string; label: string; hint: string; needsMaintenance: boolean }>;
  schema: OperationsReport['schema'];
  upgrades: UpgradeRecordView[];
  instanceNames: Record<string, string>;
  canRun: boolean;
  canReview: boolean;
}

const UPKEEP_OUTCOME: Record<UpkeepRecord['outcome'], { label: string; tone: 'good' | 'bad' | 'warn' }> = { done: { label: 'No damage', tone: 'good' }, damaged: { label: 'Damage found', tone: 'bad' }, failed: { label: 'Stopped', tone: 'warn' } };
const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The database's size day by day, in MB, from the daily counts; the same figures as a table. */
function SizeGraph({ days }: { days: DatabaseReport['sizeTrend'] }) {
  const counted = days.filter((d): d is { day: string; bytes: number } => d.bytes !== null);
  const visual = visualOf({
    id: 'database-size', question: 'How large was the database each day?', kind: 'columns', format: 'number', noun: 'MB', level: true, drill: false, axis: 'Day',
    buckets: counted.map((d) => ({ key: d.day, label: dayLabel(d.day), values: [Math.round((d.bytes / 1_048_576) * 100) / 100] })),
  });
  return (
    <FigureFrame className="shadow-none" question="How large was the database each day?" summary={counted.length ? `${summaryOf(visual)} In MB.` : 'Nothing counted yet.'}
      note="The last 90 days, as the daily count measured it; today as this page read it. A day before the counting began is left out."
      empty={counted.length ? undefined : <p className="text-sm text-ink-3">Nothing counted yet. The count runs every hour.</p>}
      chart={<ColumnChart visual={visual} />}
      table={(
        <Table label="Database size, day by day" minWidth={240} head={<><th>Day</th><th className="text-right">Size</th></>}>
          {[...counted].reverse().map((d) => <tr key={d.day}><td className="text-xs">{dayLabel(d.day)}</td><td className="fig text-right text-xs">{mb(d.bytes)}</td></tr>)}
        </Table>
      )} />
  );
}

export function DatabasePage() {
  const { data, isPending, error, refetch } = useAdmin<DatabaseReport>('database', api.platformDatabase);
  // Whether maintenance is on, from the read the console's banner keeps current, so turning it on or off anywhere shows here.
  const state = useAdmin<{ maintenance: boolean }>('maintenance', api.platformMaintenanceState);
  const can = usePlatformCan();
  const toast = useToast(); const qc = useQueryClient();
  const [allMigrations, setAllMigrations] = useState(false);
  const [results, setResults] = useState<Record<string, TaskResult>>({}); const [running, setRunning] = useState('');
  const [reviewing, setReviewing] = useState<UpgradeRecordView | null>(null);
  const upkeepNow = useRunNow(() => { void refetch(); void qc.invalidateQueries({ queryKey: ['admin', 'jobs'] }); });
  if (isPending) return <Skeleton className="h-64" />;
  if (error || !data) return <Failed error={error} retry={() => refetch()} />;
  const { schema, backups, size, upkeep } = data;
  const maintenance = state.data?.maintenance ?? data.maintenance;
  const migrations = allMigrations ? [...schema.catalog].reverse() : [...schema.catalog].reverse().slice(0, 6);
  const share = Math.round((size.bytes / size.maxBytes) * 100);
  const runTask = async (key: string) => {
    setRunning(key);
    try { const r = await withSudo(() => api.platformMaintenanceTask(key)) as TaskResult; setResults((all) => ({ ...all, [key]: r })); void refetch(); }
    catch (e) { toast.error(api.errorText(e)); } finally { setRunning(''); }
  };
  const reviewButton = (u: UpgradeRecordView) => (data.canReview && u.status !== 'verified' && !u.reviewed ? <Button size="sm" onClick={() => setReviewing(u)}>Mark reviewed</Button> : null);
  const last = upkeep.last;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Size" subtitle={`${mb(size.bytes)} of the ${mb(size.maxBytes)} safety threshold (VANTAGE_MAX_DB_BYTES)`} action={<Badge tone={share >= 100 ? 'bad' : share >= 80 ? 'warn' : 'good'}>{share}%</Badge>}>
          <p className="text-sm text-ink-2">{mb(size.usedBytes)} in use and {mb(size.freeBytes)} free inside the file, which Compact gives back. At the threshold new records are paused.</p>
          <div className="mt-3"><SizeGraph days={data.sizeTrend} /></div>
        </Panel>

        <Panel title="Checks" subtitle="The health checks about the database">
          <CheckList checks={data.checks} />
          <p className="mt-3 text-xs text-ink-3"><Link className="link" to="/operations">Operations</Link> has every check of the service.</p>
        </Panel>

        <Panel title="Backups and drills" subtitle={`Expected every ${backups.maxAgeHours} hours (VANTAGE_BACKUP_MAX_AGE_HOURS)`} action={<Badge tone={BACKUP_TONE[backups.state]}>{backups.state === 'never' ? 'None recorded' : humanize(backups.state)}</Badge>}>
          {backups.last
            ? <p className="text-sm text-ink-2">Last backup {timeAgo(backups.last.at)}, {backups.last.method === 'server' ? 'taken on the server' : 'downloaded from this console'}{backups.last.bytes ? `, ${mb(backups.last.bytes)}` : ''}{backups.last.by ? `, by ${backups.last.by}` : ''}{backups.last.verified ? `; it passed its check${backups.last.trail === 'broken' ? ', but its audit trail does not verify' : ''}` : '; taken before backups were checked'}.{backups.last.sha256 && <> SHA-256 <span className="mono text-xs" title={backups.last.sha256}>{backups.last.sha256.slice(0, 12)}</span>.</>}</p>
            : <p className="text-sm text-ink-2">Vantage has no record of a backup. Run <span className="mono">node scripts/backup.ts /path/to/copy.db</span> on the server.</p>}
          <p className="mt-2 text-sm text-ink-2">{backups.drills[0] ? <>Last restore drill {timeAgo(backups.drills[0].at)}, of <span className="mono text-xs">{backups.drills[0].backup.file}</span>: {backups.drills[0].ok ? 'passed' : backups.drills[0].refused ? 'refused before the backup was rehearsed' : backups.drills[0].stopped ? <span className="text-warn">stopped before it finished; drill it again</span> : <span className="text-bad">failed</span>}.</> : <>No restore drill recorded. Run <span className="mono">node scripts/restore.ts DRILL --from &lt;backup.db&gt;</span> on the server; it runs with the service up.</>}</p>
          <p className="mt-2 text-xs text-ink-3">Vantage records backups taken on the server with the backup script and downloads from this console. Snapshots the hosting environment takes on its own do not pass through Vantage and are not listed.</p>
          {backups.history.length > 1 && (
            <Table label="Recent backups" className="scroll-x mt-3" minWidth={420} head={<><th>When</th><th>How</th><th>Check</th><th className="text-right">Size</th></>}>
              {backups.history.slice(0, 10).map((b) => <tr key={b.at}><td className="fig text-xs">{formatStamp(b.at)}</td><td className="text-xs">{b.method === 'server' ? 'Server' : 'Browser'}{b.by ? ` · ${b.by}` : ''}</td><td className="text-xs">{b.verified ? (b.trail === 'broken' ? <Badge tone="warn">Trail broken</Badge> : <span title={b.sha256 ? `SHA-256 ${b.sha256}` : undefined}><Badge tone="good">Checked</Badge></span>) : <span className="text-ink-3">Not checked</span>}</td><td className="fig text-right text-xs text-ink-3">{mb(b.bytes)}</td></tr>)}
            </Table>
          )}
          {backups.drills.length > 0 && (
            <Table label="Recent restore drills" className="scroll-x mt-3" minWidth={420} head={<><th>When</th><th>Backup</th><th>Result</th></>}>
              {backups.drills.slice(0, 5).map((d) => <tr key={d.id}><td className="fig text-xs">{formatStamp(d.at)}</td><td className="mono text-2xs">{d.backup.file}</td><td className="text-xs">{d.ok ? <Badge tone="good">Passed</Badge> : d.refused ? <Badge tone="neutral">Refused</Badge> : d.stopped ? <Badge tone="warn">Stopped</Badge> : <Badge tone="bad">Failed</Badge>}</td></tr>)}
            </Table>
          )}
          <p className="mt-3 text-xs text-ink-3">Service archive: last exported {backups.lastArchiveExport ? timeAgo(backups.lastArchiveExport) : 'never'}, last imported {backups.lastArchiveImport ? timeAgo(backups.lastArchiveImport) : 'never'}.{can('platform.data') && <> <Link className="link" to="/data">Backup and restore</Link></>}</p>
        </Panel>

        <Panel title="Upkeep" subtitle={`Every ${upkeep.everyHours} hours: a check for damage, fresh query statistics and an emptied write-ahead log`} action={last ? <Badge tone={UPKEEP_OUTCOME[last.outcome].tone}>{UPKEEP_OUTCOME[last.outcome].label}</Badge> : <Badge tone="neutral">Not run yet</Badge>}>
          {!upkeep.job ? <p className="text-sm text-ink-2">Upkeep runs on a database file. This service’s database is in memory, so it has none.</p> : (
            <>
              <p className="text-sm text-ink-2">{last ? <>Last ran {timeAgo(last.at)}, in {last.ms < 1000 ? `${last.ms} ms` : `${(last.ms / 1000).toFixed(1)} s`}{last.outcome === 'done' ? `, and found no damage; statistics refreshed for ${plural(last.analyzed.length, 'table')}` : last.outcome === 'damaged' ? `, and SQLite's integrity check found damage: ${last.messages[0] ?? 'no message'}` : `, and stopped: ${last.error ?? 'no reason recorded'}`}.</> : 'It has not run yet.'} {upkeep.running ? 'It is running now.' : upkeep.due ? 'It is due.' : ''}</p>
              {data.canRun && (
                <div className="mt-3">
                  <Button size="sm" onClick={() => upkeepNow.run('database_upkeep')} loading={upkeepNow.running === 'database_upkeep'} disabled={Boolean(upkeepNow.running) || upkeep.running || maintenance} aria-label="Run upkeep now"><Play className="h-3.5 w-3.5" />Run upkeep now</Button>
                  {maintenance && <span className="ml-2 text-xs text-ink-3">Upkeep waits for maintenance to end.</span>}
                  <RunAnswerNote answer={upkeepNow.answers.database_upkeep} />
                </div>
              )}
              <h3 className="mb-1.5 mt-4 text-xs font-semibold text-ink-2">Recent runs</h3>
              <RunHistory runs={upkeep.runs} label="Upkeep runs" />
              <p className="mt-2 text-xs text-ink-3">By hand it runs whether due or not, never during maintenance. Every scheduled job is on the <Link className="link" to="/jobs">Jobs</Link> page.</p>
            </>
          )}
        </Panel>
      </div>

      <Panel title="Database tasks" subtitle="An allowlist; each run is recorded in the platform audit trail">
        <ul className="divide-y divide-line">
          {data.tasks.map((t) => {
            const r = results[t.key];
            const blocked = t.needsMaintenance && !maintenance;
            return (
              <li key={t.key} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1"><p className="text-sm font-medium text-ink">{t.label}{t.needsMaintenance && <Badge className="ml-2" tone="warn">During maintenance</Badge>}</p><p className="text-xs text-ink-3">{t.hint}</p></div>
                  {data.canRun && <Button size="sm" onClick={() => runTask(t.key)} loading={running === t.key} disabled={Boolean(running) || blocked} aria-label={`Run: ${t.label}`}><Play className="h-3.5 w-3.5" />Run</Button>}
                </div>
                {r && (
                  <div role="status" className={`mt-2 rounded-md border px-3 py-2 text-sm text-ink ${r.ok ? 'border-good/40 bg-good/10' : 'border-warn/40 bg-warn/10'}`}>
                    <p>{r.summary} <span className="fig text-xs text-ink-3">({r.ms} ms)</span></p>
                    {r.detail.length > 0 && <ul className="mt-1 space-y-0.5 font-mono text-2xs text-ink-2">{r.detail.map((d) => <li key={d}>{d}</li>)}</ul>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title="Schema and migrations" subtitle={`This build needs schema ${schema.code}; the database is at ${schema.database}`} action={<Badge tone={SCHEMA_TONE[schema.state]}>{humanize(schema.state)}</Badge>}>
        {schema.notes.length > 0 && <ul className="mb-3 space-y-1 text-xs text-ink-2">{schema.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <Table label="Schema and migrations" minWidth={420} head={<><th className="w-10">#</th><th>Migration</th><th>Ran</th><th className="text-right">Took</th></>}>
          {migrations.map((m) => (
            <tr key={m.id}>
              <td className="fig text-xs text-ink-3">{m.id}</td>
              <td className="mono text-2xs">{m.name}</td>
              <td className="text-xs">{m.run ? <span title={`under Vantage ${m.run.version}`}>{formatStamp(m.run.at)}</span> : m.applied ? <span className="text-ink-3">before the history began</span> : <Badge tone="warn">Not run</Badge>}</td>
              <td className="fig text-right text-xs text-ink-3">{m.run ? `${m.run.ms} ms` : ''}</td>
            </tr>
          ))}
        </Table>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
          <span>{schema.historySince ? `History kept since ${formatStamp(schema.historySince.at)}, from schema ${schema.historySince.schema}.` : ''}</span>
          {schema.catalog.length > 6 && <button type="button" className="link" onClick={() => setAllMigrations(!allMigrations)}>{allMigrations ? 'Show the latest' : `Show all ${schema.catalog.length}`}</button>}
        </div>
      </Panel>

      <Panel title="Schema upgrades" subtitle="Each counted, table by table and Unit Instance by Unit Instance, before and after">
        {!data.upgrades.length ? <p className="text-sm text-ink-3">None recorded. Vantage counts rows from the first upgrade this database runs after this release.</p> : (
          <Table label="Schema upgrades" minWidth={640} head={<><th>When</th><th>Schema</th><th>Release</th><th>Result</th><th>Unit Instances with fewer rows</th><th /></>}>
            {data.upgrades.map((u) => (
              <tr key={u.id}>
                <td className="fig text-xs">{formatStamp(u.at)}<span className="block text-2xs text-ink-3">{u.ms} ms</span></td>
                <td className="fig text-xs">{u.schema.from} to {u.schema.to}<span className="block text-2xs text-ink-3">{plural(u.migrations.length, 'migration')}</span></td>
                <td className="fig text-xs">{u.version}</td>
                <td className="text-xs"><Badge tone={UPGRADE_RESULT[u.status].tone}>{UPGRADE_RESULT[u.status].label}</Badge>{u.failed && <span className="mono block text-2xs text-ink-3">{u.failed.name}</span>}{u.reviewed && <span className="block text-2xs text-ink-3">reviewed by {u.reviewed.byName}</span>}</td>
                <td className="text-xs">{u.instances.length ? u.instances.map((i) => data.instanceNames[i.org_id] ?? 'a Unit Instance since removed').join(', ') : <span className="text-ink-3">none</span>}</td>
                <td className="text-right">{reviewButton(u)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <ReviewUpgradeDialog upgrade={reviewing} names={new Map(Object.entries(data.instanceNames))} onClose={() => setReviewing(null)} onDone={() => { void refetch(); }} />
    </div>
  );
}
