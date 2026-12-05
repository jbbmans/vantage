import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Panel, Skeleton } from '@/components/ui/primitives';
import { keys, useUnreadNotices } from '@/lib/queries';
import * as api from '@/lib/api';
import { NOTICE_KINDS, isNoticeKind, type NoticeRow } from '../../../shared/notifications';
import { timeAgo } from '@/lib/utils';

/** What a notice that stands for several events adds ("3 new comments"), unless its title already says so. */
function noticeCount(n: NoticeRow): string | null {
  if (!n.count || n.count < 2 || !isNoticeKind(n.kind)) return null;
  const spec = NOTICE_KINDS[n.kind];
  if (!('many' in spec)) return null;
  const text = `${n.count} ${spec.many}`;
  return n.title === text ? null : text;
}

/** Where a notice opens: its own link when it is one of ours, otherwise the notifications page, where it is listed. */
const noticeHref = (n: NoticeRow) => (n.action_url && n.action_url.startsWith('/') && !n.action_url.startsWith('//') ? n.action_url : '/notifications');

export function Changes() {
  // Its own unread ones: the bell's newest notices may all be read while older unread ones wait.
  const notices = useUnreadNotices(4);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const rows = notices.data?.rows ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: keys.notifications });
  // Following a notice marks it read first, then goes there. A click that opens a new tab leaves this page as it is.
  const follow = async (e: React.MouseEvent<HTMLAnchorElement>, n: NoticeRow, to: string) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) { api.markRead(n.id).then(refresh, () => undefined); return; }
    e.preventDefault();
    await api.markRead(n.id).catch(() => undefined);
    refresh();
    navigate(to);
  };
  return (
    <Panel title="Since you last looked" padded={false}
      action={<Link to="/notifications" className="tap inline-flex items-center text-xs text-accent hover:underline">See all<span className="sr-only"> notifications</span></Link>}>
      {notices.isPending ? <Skeleton className="m-4 h-16" />
        : !notices.data && notices.isError ? (
          <p className="flex flex-wrap items-center gap-x-2 px-4 py-3 text-sm text-ink-2">
            Your notifications could not load.
            <button type="button" onClick={() => notices.refetch()} className="tap inline-flex items-center text-sm font-medium text-accent hover:underline">Try again</button>
          </p>
        )
        : rows.length === 0 ? <p className="px-4 py-3 text-sm text-ink-3">Nothing new.</p> : (
          <ul className="divide-y divide-line">
            {rows.map((n) => {
              const to = noticeHref(n);
              const count = noticeCount(n);
              return (
                <li key={n.id}>
                  <Link to={to} onClick={(e) => follow(e, n, to)} className="block px-4 py-2.5 transition-colors hover:bg-surface-2">
                    <span className="block text-sm text-ink">{n.title}</span>
                    {n.label && <span className="block truncate text-sm text-ink-2">{n.label}</span>}
                    {n.message && <span className="block text-xs leading-snug text-ink-2">{n.message}</span>}
                    <span className="block text-xs text-ink-3">
                      {count && `${count} · `}
                      {n.org_name && <><span className="sr-only">Unit Instance: </span>{n.org_name} · </>}
                      <time dateTime={n.created_at}>{timeAgo(n.created_at)}</time>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
    </Panel>
  );
}
