import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Bookmark, BookmarkCheck, Search, RefreshCw, ScrollText } from 'lucide-react';
import { Button, Input, Select, Badge, EmptyState, Skeleton, Segmented } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { AiAction, AiResult } from '@/components/AiPanel';
import { DateText, PageShell, useParam } from '@/components/common';
import { QueryFailure } from '@/components/QueryFailure';
import { keys, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { cn, todayIso } from '@/lib/utils';
import { usePlace } from '@/lib/place';
import { formatDate } from '../../shared/metrics';
import type { Maradmin, MaradminList } from '../../shared/api/misc';
import MessageView, { forYouText } from './maradmins/MessageView';

type Filter = 'all' | 'you' | 'unread' | 'saved';

/** The next day a message sets a deadline for, today or later; null when it sets none, or they have passed. */
const nextDeadline = (r: Maradmin, today: string) => r.facts?.dates.find((d) => d.kind === 'deadline' && d.date >= today)?.date ?? null;

function Row({ r, today, reader, onOpen, onSave }: { r: Maradmin; today: string; reader: { grade: string | null; mos: string | null }; onOpen: () => void; onSave: () => void }) {
  const due = r.cancelled_by ? null : nextDeadline(r, today);
  return (
    <li className={cn('row flex items-start gap-3 px-4 py-3', !r.read_at && 'bg-accent-soft/30')}>
      <span className={cn('mt-2 badge-dot', r.read_at ? 'bg-line-strong' : 'bg-accent')} />
      <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <span className="flex flex-wrap items-center gap-2">
          <span className="fig text-xs font-semibold text-accent">MARADMIN {r.number}</span>
          <span className="text-xs text-ink-3"><DateText value={r.published_at?.slice(0, 10)} /></span>
          {r.cancelled_by && <Badge tone="bad">Cancelled</Badge>}
          {r.for_you.length > 0 && <Badge tone="accent" title={forYouText(r, reader)}>For you</Badge>}
          {due && <Badge tone="warn">Due {formatDate(due)}</Badge>}
          {(r.tags || []).slice(0, 2).map((t: string) => <Badge key={t}>{t}</Badge>)}
        </span>
        <span className={cn('mt-0.5 block text-sm', r.cancelled_by ? 'text-ink-3 line-through' : r.read_at ? 'text-ink-2' : 'font-medium text-ink')}>{r.title}</span>
        {/* The message's own first words, where Vantage holds its text; a title alone gets no line made up for it. */}
        {r.has_text && !r.cancelled_by && <span className="mt-0.5 line-clamp-2 block text-xs text-ink-3">{r.summary}</span>}
      </button>
      <button type="button" onClick={onSave} className="text-ink-3 hover:text-accent" aria-label={r.saved_at ? `Unsave MARADMIN ${r.number}` : `Save MARADMIN ${r.number}`}>{r.saved_at ? <BookmarkCheck className="h-4 w-4 text-accent" /> : <Bookmark className="h-4 w-4" />}</button>
    </li>
  );
}

/** The summary drafted of one message. Keyed by it, so one that comes late is never shown under the message opened since. */
function PlainSummary({ id }: { id: string }) {
  const [out, setOut] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  return (
    <div>
      <AiAction workflow="maradmin_summary" input={{ id }} label="Plain-language summary" onResult={(output, meta) => setOut({ output, meta })} />
      {out && <div className="mt-3"><AiResult output={out.output} meta={out.meta} primaryKey="plain_language" /></div>}
    </div>
  );
}

export default function Maradmins({ embedded }: { embedded?: boolean } = {}) {
  const place = usePlace();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const { data, isPending, error, refetch, isFetching } = useQuery({ queryKey: keys.maradmins, queryFn: () => api.maradmins(false), staleTime: 10 * 60_000 });
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useParam('open');
  const today = todayIso();
  const reader = useMemo(() => ({ grade: identity?.user.rank?.grade ?? null, mos: identity?.user.mos ?? null }), [identity]);
  const rows = useMemo(() => data?.rows || [], [data]);
  const known = useMemo(() => new Set(rows.map((r) => r.number)), [rows]);
  const tags = useMemo(() => [...new Set(rows.flatMap((r) => r.tags || []))].sort(), [rows]);
  const shows = (r: Maradmin) => filter === 'all' || (filter === 'you' ? r.for_you.length > 0 : filter === 'unread' ? !r.read_at : Boolean(r.saved_at));
  const list = useMemo(() => rows.filter((r) => (tag === 'all' || (r.tags || []).includes(tag)) && shows(r) && (!q.trim() || `${r.number} ${r.title} ${r.summary}`.toLowerCase().includes(q.trim().toLowerCase()))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, tag, filter, q]);
  const current = rows.find((r) => r.number === open);
  const mark = async (r: Maradmin, patch: { read?: boolean; saved?: boolean }) => {
    try { const res = await api.maradminState(r.id, patch); qc.setQueryData<MaradminList>(keys.maradmins, (d) => d ? { ...d, rows: d.rows.map((x) => (x.id === r.id ? { ...x, read_at: res.read_at, saved_at: res.saved_at } : x)) } : d); }
    catch (e) { toast.error(api.errorText(e)); }
  };
  useEffect(() => { if (current && !current.read_at) mark(current, { read: true }); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const unread = rows.filter((r) => !r.read_at).length;
  const yours = rows.filter((r) => r.for_you.length > 0).length;

  if (!identity?.instance.maradminsEnabled) return (
    <PageShell embedded={embedded} eyebrow={place.group} title="MARADMINs">
      <div className="card"><EmptyState icon={ScrollText} title="The MARADMIN feed is off" description="Vantage staff turn it on for the service. It reads only public messages from marines.mil." /></div>
    </PageShell>
  );

  return (
    <PageShell
      embedded={embedded}
      eyebrow={place.group}
      title="MARADMINs"
      lede="Public Marine administrative messages, read for their deadlines and whom they name. The message on marines.mil is the one that counts."
      actions={<Button onClick={() => refetch()} loading={isFetching}><RefreshCw className="h-4 w-4" />Refresh</Button>}
    >
      <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-3" /><Input aria-label="Search messages" className="pl-8" placeholder="Number or title…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select aria-label="Topic" className="w-44" value={tag} onValueChange={setTag} options={[{ value: 'all', label: 'All topics' }, ...tags.map((t) => ({ value: t, label: t }))]} />
        <Segmented label="Filter" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'you', label: `For you${yours ? ` (${yours})` : ''}` }, { value: 'unread', label: `Unread${unread ? ` (${unread})` : ''}` }, { value: 'saved', label: 'Saved' }]} />
      </div>
      {data?.sync?.error && <p className="mb-3 text-xs text-warn">Last sync failed: {data.sync.error}. Showing the cached list.</p>}
      {/* The list holds the newest messages only; a notice about a saved one, or a search result, can name one older. */}
      {open && !current && rows.length > 0 && <p role="status" className="mb-3 rounded-md bg-warn/10 px-3 py-2 text-sm text-ink">MARADMIN {open} is not in the list below, which holds the newest messages. Look for it on marines.mil.</p>}
      {isPending ? <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div> : error && !data ? <QueryFailure error={error} what="The MARADMIN list" onRetry={() => refetch()} /> : list.length === 0 ? (
        <div className="card">
          <EmptyState icon={ScrollText} title={rows.length ? 'No messages match' : 'No messages cached yet'}
            description={!rows.length ? 'The first sync runs shortly after the feed is enabled.' : filter === 'you' ? (reader.grade || reader.mos ? 'None of the cached messages names your pay grade or your MOS.' : 'Add your rank and MOS in Settings, Profile, and messages that name them are marked for you.') : 'Try a different topic or clear the search.'} />
        </div>
      ) : (
        <ul className="card divide-y divide-line" style={{ overflow: 'hidden' }}>
          {list.map((r) => <Row key={r.id} r={r} today={today} reader={reader} onOpen={() => setOpen(r.number)} onSave={() => mark(r, { saved: !r.saved_at })} />)}
        </ul>
      )}
      <Dialog open={Boolean(current)} onOpenChange={(o) => { if (!o) setOpen(''); }} title={current ? `MARADMIN ${current.number}` : ''} description={current?.title} size="lg"
        footer={current ? <><Button variant="ghost" onClick={() => mark(current, { saved: !current.saved_at })}>{current.saved_at ? 'Unsave' : 'Save for later'}</Button><Button variant="primary" asChild><a href={current.url} target="_blank" rel="noopener noreferrer">Read on marines.mil<ExternalLink className="h-4 w-4" /></a></Button></> : undefined}>
        {current && (
          <div className="space-y-4">
            <MessageView key={current.id} message={current} reader={reader} known={known} onOpen={setOpen} />
            {identity?.instance.aiEnabled && <PlainSummary key={`summary-${current.id}`} id={current.id} />}
          </div>
        )}
      </Dialog>
    </PageShell>
  );
}
