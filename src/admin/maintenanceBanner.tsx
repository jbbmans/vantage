import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Wrench } from 'lucide-react';
import type { ScheduledMaintenance } from '../../shared/announcements';
import * as api from '@/lib/api';
import { formatStamp, timeAgo } from '@/lib/utils';
import { useAdmin } from './useAdmin';

interface MaintenanceWindow { reason: string; message: string | null; until: string | null; startedAt: string; startedBy: string; startedByName: string; scheduledId?: string | null }
export interface MaintenanceReport {
  maintenance: boolean; window: MaintenanceWindow | null; notice: string | null; overrun: boolean; maxHours: number;
  /** Maintenance planned ahead (ADR-0053), and how far ahead and how long it may be. */
  scheduled: ScheduledMaintenance[]; scheduleLimits: { aheadDays: number; longestHours: number };
  tasks: Array<{ key: string; label: string; hint: string; needsMaintenance: boolean }>;
  history: Array<{ at: string; action: string; task: string | null; detail: string | null; actor: string | null }>;
}

/** Across every page of the console while maintenance is on, so nobody forgets it. */
export function MaintenanceBanner() {
  const { data, dataUpdatedAt } = useAdmin<MaintenanceReport>('maintenance', api.platformMaintenanceState);
  const qc = useQueryClient();
  // The service closes and opens on its own at a scheduled start and planned end: the console reads its state again
  // then, in the background, so it never keeps an idle session alive or asks for step-up by itself.
  const nextMoment = data ? [
    ...data.scheduled.filter((w) => w.status === 'scheduled').map((w) => w.startsAt),
    ...(data.maintenance && data.window?.scheduledId && data.window.until ? [data.window.until] : []),
  ].sort()[0] ?? null : null;
  useEffect(() => {
    if (!nextMoment) return;
    const due = Date.parse(nextMoment) - Date.now();
    // Past and still not acted on: the service acts within the minute, so look again shortly, for ten minutes at most.
    if (due < -10 * 60_000) return;
    const wait = due > 0 ? Math.min(due + 1_500, 2 ** 31 - 1) : 15_000;
    const timer = window.setTimeout(() => {
      api.platformMaintenanceStateBackground()
        .then((fresh) => qc.setQueryData(['admin', 'maintenance'], fresh))
        .catch(() => undefined);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [nextMoment, dataUpdatedAt, qc]);
  if (!data?.maintenance) return null;
  return (
    <div role="status" className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-sm text-ink lg:px-8">
      <Wrench className="mr-1.5 inline h-4 w-4 text-warn" aria-hidden />Maintenance is on{data.window ? ` since ${timeAgo(data.window.startedAt)}, started by ${data.window.startedByName}` : ''}. Only Vantage staff can sign in.{data.window?.scheduledId && data.window.until ? ` It opens again on its own ${formatStamp(data.window.until)}.` : ''} <Link className="link" to="/maintenance">Maintenance</Link>
    </div>
  );
}
