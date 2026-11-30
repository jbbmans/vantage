import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { History, Play } from 'lucide-react';
import { Badge, Button, Panel, Skeleton } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { Table } from '@/components/common';
import { StatusBadge, type HealthStatus } from '@/components/InstanceOperations';
import * as api from '@/lib/api';
import { formatStamp, timeAgo } from '@/lib/utils';
import { useAdmin } from './sections';
import { Failed, every } from './operations';

/**
 * The Jobs page (ADR-0054): every scheduled job of this server process, its state, each run saved with its result, and
 * Run now for the jobs that may be started by hand. Who started a run by hand is shown to the staff who read the audit
 * trail; the start itself is in it as job_run.
 */

export interface JobView {
  name: string; label: string; everyMs: number; runs: number; failures: number; consecutiveFailures: number; running: boolean; skipped: number;
  lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; lastMs: number | null; lastSummary: string | null; byHand: boolean;
  overdue: boolean; status: HealthStatus;
}
export interface JobRunView { id: string; job: string; byHand: boolean; actorId: string | null; byName: string | null; startedAt: string; finishedAt: string; ms: number; ok: boolean; summary: string | null; error: string | null }
interface JobsReport { jobs: JobView[]; canRun: boolean; kept: { newest: number; exceptions: number; days: number } }
/** What Run now answers: the run, or that it goes on past the wait. */
export type RunAnswer = { run: JobRunView } | { running: true; startedAt: string };

const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** A run's result as a line: what it did, or why it stopped. */
export function RunResult({ run }: { run: Pick<JobRunView, 'ok' | 'summary' | 'error'> }) {
  return run.ok ? <span className="text-ink-2">{run.summary ?? 'Done.'}</span> : <span className="text-bad">{run.error ?? 'Failed.'}</span>;
}

/** A job's saved runs, newest first. */
export function RunHistory({ runs, label }: { runs: JobRunView[]; label: string }) {
  if (!runs.length) return <p className="text-sm text-ink-3">No runs saved yet.</p>;
  return (
    <Table label={label} minWidth={560} head={<><th className="w-36">When</th><th className="w-36">How</th><th className="w-20 text-right">Took</th><th>Result</th></>}>
      {runs.map((r) => (
        <tr key={r.id}>
          <td className="fig text-xs">{formatStamp(r.startedAt)}<span className="block text-2xs text-ink-3">{timeAgo(r.startedAt)}</span></td>
          <td className="text-xs">{r.byHand ? <><Badge tone="neutral">By hand</Badge>{r.byName ? <span className="block text-2xs text-ink-3">{r.byName}</span> : null}</> : <span className="text-ink-3">On schedule</span>}</td>
          <td className="fig text-right text-xs text-ink-3">{took(r.ms)}</td>
          <td className="text-xs">{r.ok ? <Badge tone="good">Done</Badge> : <Badge tone="bad">Failed</Badge>} <RunResult run={r} /></td>
        </tr>
      ))}
    </Table>
  );
}

/** Starts a job by hand, as the person (a confirmation first if the console needs one), and says what came of it. */
export function useRunNow(after: (name: string) => void) {
  const toast = useToast();
  const [running, setRunning] = useState('');
  const [answers, setAnswers] = useState<Record<string, RunAnswer>>({});
  const run = async (name: string) => {
    setRunning(name);
    try {
      const answer = await withSudo(() => api.platformRunJob(name)) as RunAnswer;
      setAnswers((all) => ({ ...all, [name]: answer }));
      after(name);
    } catch (e) { toast.error(api.errorText(e)); } finally { setRunning(''); }
  };
  return { run, running, answers };
}

/** What Run now answered, where the person pressed it. */
export function RunAnswerNote({ answer }: { answer: RunAnswer | undefined }) {
  if (!answer) return null;
  if ('running' in answer) return <p role="status" className="mt-2 rounded-md border border-line px-3 py-2 text-sm text-ink-2">Still running after ten seconds. Its result goes in the history when it ends.</p>;
  const r = answer.run;
  return (
    <p role="status" className={`mt-2 rounded-md border px-3 py-2 text-sm text-ink ${r.ok ? 'border-good/40 bg-good/10' : 'border-bad/40 bg-bad/10'}`}>
      {r.ok ? 'Ran' : 'Failed'} in {took(r.ms)}: <RunResult run={r} />
    </p>
  );
}

function JobHistory({ job }: { job: JobView }) {
  const { data, isPending, error, refetch } = useAdmin<{ runs: JobRunView[] }>(`job-runs:${job.name}`, () => api.platformJobRuns(job.name));
  return (
    <Panel title={`History: ${job.label}`} subtitle="Every process’s saved runs, newest first">
      {isPending ? <Skeleton className="h-32" /> : error || !data ? <Failed error={error} retry={() => refetch()} /> : <RunHistory runs={data.runs} label={`${job.label} runs`} />}
    </Panel>
  );
}

export function Jobs() {
  const { data, isPending, error, refetch } = useAdmin<JobsReport>('jobs', api.platformJobs);
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const now = useRunNow((name) => { setOpen(name); void refetch(); void qc.invalidateQueries({ queryKey: ['admin', `job-runs:${name}`] }); });
  if (isPending) return <Skeleton className="h-64" />;
  if (error || !data) return <Failed error={error} retry={() => refetch()} />;
  const { jobs, canRun, kept } = data;
  const shown = jobs.find((j) => j.name === open) ?? null;
  return (
    <div className="space-y-4">
      <Panel title="Scheduled jobs" subtitle={`In this server process. Each job keeps its newest ${kept.newest} runs, and its failures and runs by hand from the last ${kept.days} days.`}>
        {!jobs.length ? <p className="text-sm text-warn">No scheduled jobs run in this process. Expired access, sessions and queued mail are not being swept.</p> : (
          <ul className="divide-y divide-line">
            {jobs.map((j) => (
              <li key={j.name} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">{j.label} <StatusBadge status={j.status} />{j.running && <Badge tone="neutral">Running now</Badge>}{j.overdue && <Badge tone="warn">Late</Badge>}</p>
                    <p className="text-xs text-ink-3">{every(j.everyMs)} · {j.lastRunAt ? `last ran ${timeAgo(j.lastRunAt)}${j.lastMs != null ? `, took ${took(j.lastMs)}` : ''}` : 'not run yet'} · {j.runs} {j.runs === 1 ? 'run' : 'runs'} here{j.failures ? `, ${j.failures} failed` : ''}{j.byHand ? '' : ' · only on its schedule'}</p>
                    {j.lastError ? <p className="mt-1 break-words text-xs text-bad">{j.lastError}</p> : j.lastSummary ? <p className="mt-1 text-xs text-ink-2">{j.lastSummary}</p> : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setOpen(open === j.name ? null : j.name)} aria-expanded={open === j.name} aria-label={`History of ${j.label}`}><History className="h-3.5 w-3.5" />History</Button>
                    {canRun && j.byHand && <Button size="sm" onClick={() => now.run(j.name)} loading={now.running === j.name} disabled={Boolean(now.running) || j.running} aria-label={`Run now: ${j.label}`}><Play className="h-3.5 w-3.5" />Run now</Button>}
                  </div>
                </div>
                <RunAnswerNote answer={now.answers[j.name]} />
              </li>
            ))}
          </ul>
        )}
        {!canRun && jobs.some((j) => j.byHand) && <p className="mt-3 text-xs text-ink-3">Starting a job by hand takes Controlled maintenance, which Vantage Administrators hold.</p>}
      </Panel>
      {shown && <JobHistory key={shown.name} job={shown} />}
    </div>
  );
}
