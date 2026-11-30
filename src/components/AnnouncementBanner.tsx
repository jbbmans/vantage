import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Megaphone, Wrench } from 'lucide-react';
import * as api from '@/lib/api';
import { cn, formatStamp } from '@/lib/utils';
import type { LiveNotice, LiveNotices } from '../../shared/announcements';

/**
 * The banner every page shows (ADR-0053): the service's announcements, the reader's Unit Instances', and maintenance
 * planned ahead, each shown and gone on time without a reload. Light on purpose: the sign-in page loads it.
 */

export interface NoticeWhere { org?: string; platform?: boolean }
export const NOTICES_KEY = 'live-notices';
/** The quiet read while a page is visible, besides the one at each start and end. */
const POLL_MS = 60_000;
const LONGEST_TIMER = 2 ** 31 - 1;

/** What shows at `nowMs` (the server's clock): an announcement until its end, maintenance planned ahead until it ends. */
export function noticesAt(data: LiveNotices | null | undefined, nowMs: number): LiveNotice[] {
  if (!data) return [];
  return data.notices.filter((n) => (n.endsAt ? Date.parse(n.endsAt) > nowMs : n.kind === 'announcement'));
}

/**
 * Keeps notices on time: hides each one at its end, and reads again when the next one starts. The server's clock rules,
 * so a device whose clock is off still hides an announcement on the minute it was set to end.
 */
export function useOnTime(data: LiveNotices | null | undefined, receivedAt: number, reload: () => void): { notices: LiveNotice[]; nowMs: number } {
  // This device's clock, moved on by the timer below; an answer just read is at least as new as its arrival.
  const [clock, setClock] = useState(() => Date.now());
  const offset = data && receivedAt ? Date.parse(data.serverTime) - receivedAt : 0;
  const nowMs = Math.max(clock, receivedAt) + offset;
  const notices = noticesAt(data, nowMs);
  const ends = notices.flatMap((n) => (n.kind === 'announcement' && n.endsAt ? [Date.parse(n.endsAt)] : []));
  const nextChange = data?.nextChangeAt ? Date.parse(data.nextChangeAt) : Number.POSITIVE_INFINITY;
  // A start already passed is read by the quiet poll; waiting on it again would read in a loop.
  const next = nextChange > nowMs ? nextChange : Number.POSITIVE_INFINITY;
  const target = Math.min(next, ...ends);
  useEffect(() => {
    if (!Number.isFinite(target)) return undefined;
    const wait = Math.min(Math.max(target - (Date.now() + offset), 0) + 250, LONGEST_TIMER);
    const timer = window.setTimeout(() => { setClock(Date.now()); if (target >= next) reload(); }, wait);
    return () => window.clearTimeout(timer);
  }, [target, next, offset, reload]);
  return { notices, nowMs };
}

/** The notices for a signed-in page: a background read, so a page left open never keeps an idle session alive. */
export function useLiveNotices(where: NoticeWhere = {}) {
  return useQuery({
    queryKey: [NOTICES_KEY, where.org ?? null, Boolean(where.platform)],
    queryFn: ({ signal }) => api.liveNotices(where, signal),
    refetchInterval: POLL_MS, refetchIntervalInBackground: false, staleTime: 30_000, retry: false,
  });
}

const until = (n: LiveNotice) => (n.endsAt ? `until ${formatStamp(n.endsAt)}` : 'until withdrawn');

function maintenanceText(n: LiveNotice, nowMs: number): string {
  const end = n.endsAt ? formatStamp(n.endsAt) : '';
  // A message written without a full stop still reads as its own sentence.
  const said = /[.!?]$/.test(n.message) ? n.message : `${n.message}.`;
  if (Date.parse(n.startsAt) > nowMs) return `Scheduled maintenance from ${formatStamp(n.startsAt)} ${end && `to ${end}`}: ${said} Only Vantage staff can sign in then.`.replace(/\s+/g, ' ');
  // Begun: it stays until the service opens again, with the planned end as it stands.
  return `Scheduled maintenance now${end && `, until ${end}`}: ${said} Only Vantage staff can use Vantage until it opens again.`.replace(/\s+/g, ' ');
}

/** The notices themselves, in the app's cards, a console's strip or the sign-in page's notices. */
export function NoticeList({ notices, nowMs, variant }: { notices: LiveNotice[]; nowMs: number; variant: 'app' | 'console' | 'auth' }) {
  // The live region is there before anything shows, so a screen reader hears an announcement that appears later. It is
  // not a status role, which the page's own messages use.
  return (
    <div aria-live="polite" className={cn(variant === 'app' && notices.length > 0 && 'no-print mb-5 space-y-2')}>
      {notices.map((n) => {
        const maintenance = n.kind === 'maintenance';
        const text = maintenance ? maintenanceText(n, nowMs) : n.message;
        const meta = maintenance ? null : `${n.orgName ?? 'Vantage'} · ${until(n)}`;
        if (variant === 'auth') return <div key={n.id} className={cn('auth-notice', maintenance ? 'warn' : 'accent')} data-notice={n.kind}>{text}</div>;
        if (variant === 'console') {
          return (
            <p key={n.id} data-notice={n.kind} className={cn('border-b px-4 py-2 text-sm text-ink lg:px-8', maintenance ? 'border-warn/30 bg-warn/10' : 'border-accent/30 bg-accent/10')}>
              {maintenance ? <Wrench className="mr-1.5 inline h-4 w-4 text-warn" aria-hidden /> : <Megaphone className="mr-1.5 inline h-4 w-4 text-accent" aria-hidden />}
              <span className="break-words">{text}</span>{meta && <span className="ml-2 text-xs text-ink-3">{meta}</span>}
            </p>
          );
        }
        return (
          <div key={n.id} data-notice={n.kind} className="page card flex items-start gap-3 px-4 py-3 text-base text-ink">
            <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-sm', maintenance ? 'bg-warn/10 text-warn' : 'bg-accent/10 text-accent')}>
              {maintenance ? <Wrench className="h-4 w-4" aria-hidden /> : <Megaphone className="h-4 w-4" aria-hidden />}
            </span>
            <span className="min-w-0 pt-0.5"><span className="block break-words">{text}</span>{meta && <span className="block text-xs text-ink-3">{meta}</span>}</span>
          </div>
        );
      })}
    </div>
  );
}

/** The banner on a signed-in page: the app, the Unit Manager console (one Unit Instance's) or the Vantage Administrator console. */
export function AnnouncementBanner({ where = {}, variant }: { where?: NoticeWhere; variant: 'app' | 'console' }) {
  const { data, dataUpdatedAt, refetch } = useLiveNotices(where);
  const reload = useCallback(() => { void refetch(); }, [refetch]);
  const { notices, nowMs } = useOnTime(data, dataUpdatedAt, reload);
  return <NoticeList notices={notices} nowMs={nowMs} variant={variant} />;
}
