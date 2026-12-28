import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Mail, MailPlus, Search as SearchIcon, UserRound, ShieldAlert, Clock } from 'lucide-react';
import { Button, Input, Select, Field, EmptyState, Skeleton, Tabs } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { PageShell, useParam } from '@/components/common';
import { OnlyItsRecord } from '@/components/ModuleGate';
import { useModulesOff } from '@/lib/useNav';
import { useIdentity, useContacts, useThreadPages, invalidateCorrespondence, correspondenceKeys } from '@/lib/queries';
import * as api from '@/lib/api';
import { stillWaiting } from '@/lib/nextPage';
import { cn, todayIso } from '@/lib/utils';
import { formatNumber } from '../../shared/metrics';
import { THREADS_COUNTED } from '../../shared/api/correspondence';
import { STATES, STATE_LABEL, threadRowId } from './correspondence/states';
import { ThreadRow } from './correspondence/ThreadRow';
import { ComposeThread } from './correspondence/ComposeThread';
import { ContactDialog } from './correspondence/ContactDialog';
import { Contacts } from './correspondence/Contacts';
import { ThreadDetail } from './correspondence/ThreadDetail';
import { Mailboxes } from './correspondence/Mailboxes';

/** A count the server stopped at THREADS_COUNTED says so. */
const counted = (n: number, more = false) => (more ? `${formatNumber(THREADS_COUNTED)}+` : formatNumber(n));

export default function Correspondence({ embedded }: { embedded?: boolean } = {}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const offered = !useModulesOff().has('correspondence');
  const [tab, setTab] = useParam('mail', 'threads');
  const [stateFilter, setStateFilter] = useParam('state', '');
  const [dueOnly, setDueOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState('');
  // The search is the server's, asked once typing pauses; the list shown stays until the new one is in.
  const [searched, setSearched] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearched(search.trim()), 250); return () => clearTimeout(t); }, [search]);
  const [openId, setOpenId] = useParam('thread', '');
  // The thread last opened keys its drawer, so nothing typed on one thread is still in the box on another. Closing the
  // drawer keeps the key: the same thread opened again holds what was being written.
  const [drawerFor, setDrawerFor] = useState(openId);
  if (openId && openId !== drawerFor) setDrawerFor(openId);
  const [composing, setComposing] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<api.ContactRow | null>(null);

  const filters = useMemo<api.ThreadListFilters>(() => ({
    ...(stateFilter ? { state: stateFilter } : {}),
    ...(dueOnly ? { due: '1' as const } : {}),
    ...(mineOnly ? { mine: '1' as const } : {}),
    ...(searched ? { q: searched } : {}),
  }), [stateFilter, dueOnly, mineOnly, searched]);
  const filtered = Object.keys(filters).length > 0;
  const clearFilters = () => { setSearch(''); setSearched(''); setStateFilter(''); setDueOnly(false); setMineOnly(false); };

  // A page at a time, earliest follow-up first; a thread that moved between pages is shown once.
  const threads = useThreadPages(filters);
  const contacts = useContacts();
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (threads.data?.pages ?? []).flatMap((p) => p.threads).filter((t) => !seen.has(t.id) && (seen.add(t.id), true));
  }, [threads.data]);
  const first = threads.data?.pages[0];
  // While other filters are read, the last list stays on screen, dimmed, and its Show more waits: there is no asking for
  // the next page of a list already left.
  const busy = threads.isPlaceholderData;
  const more = busy ? Boolean(threads.data?.pages.at(-1)?.next) : threads.hasNextPage;
  // A follow-up falls due by the Unit Instance's day, as the server counts it, not the browser's.
  const today = first?.today ?? todayIso();
  const primaryUnit = identity?.homeUnitId || '';

  // "Show more" adds the next page under the last row; focus goes to the first of the new rows, so the reader carries on
  // from where they were. It is marked once the page is in, so the move waits for the rows it goes to; if other filters
  // were chosen meanwhile, focus stays where the reader has gone.
  const [moreFrom, setMoreFrom] = useState<number | null>(null);
  useEffect(() => {
    if (moreFrom == null || threads.isFetchingNextPage) return;
    if (!busy && rows.length > moreFrom) document.getElementById(threadRowId(rows[moreFrom].id))?.focus();
    setMoreFrom(null);
  }, [moreFrom, rows, busy, threads.isFetchingNextPage]);
  const showMore = () => {
    const from = rows.length, waiting = stillWaiting();
    threads.fetchNextPage().then((r) => { if (waiting() && !r.isFetchNextPageError) setMoreFrom(from); });
  };

  const thread = <ThreadDetail key={drawerFor || 'none'} id={openId || null} onClose={() => setOpenId('')} />;
  // Reached while Correspondence is off only by a link to one thread: that thread, and none of the page's own (ADR-0079).
  if (!offered) return <div className="page"><OnlyItsRecord id="correspondence" opening={false} />{thread}</div>;

  return (
    <PageShell
      embedded={embedded}
      eyebrow="Work"
      title="Correspondence"
      lede="The emails behind the work, linked to what they are about."
      actions={<>
        <Button variant="ghost" onClick={() => setContactOpen(true)}><UserRound className="h-4 w-4" />New contact</Button>
        <Button variant="primary" onClick={() => setComposing(true)}><MailPlus className="h-4 w-4" />New thread</Button>
      </>}
    >
      <Tabs
        value={tab}
        onChange={setTab}
        label="Correspondence"
        className="mb-4"
        tabs={[
          { value: 'threads', label: 'Threads' },
          { value: 'contacts', label: `Contacts${contacts.data?.length ? ` (${contacts.data.length})` : ''}` },
          { value: 'mailboxes', label: 'Mailboxes' },
        ]}
      />

      {tab === 'threads' && (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-2">
            <Field label="Search" className="min-w-[12rem] flex-1">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Subject" />
            </Field>
            <Field label="State" className="w-48">
              <Select
                value={stateFilter}
                onValueChange={setStateFilter}
                options={[{ value: '', label: 'Any state' }, ...STATES.map((s) => ({ value: s, label: STATE_LABEL[s] }))]}
              />
            </Field>
            <Button variant={mineOnly ? 'primary' : 'ghost'} aria-pressed={mineOnly} onClick={() => setMineOnly((v) => !v)}>
              <UserRound className="h-4 w-4" />Mine
            </Button>
            <Button variant={dueOnly ? 'primary' : 'ghost'} aria-pressed={dueOnly} onClick={() => setDueOnly((v) => !v)}>
              <Clock className="h-4 w-4" />Follow-up due{first?.due ? ` (${counted(first.due, first.due_more)})` : ''}
            </Button>
          </div>

          {threads.isPending || (busy && !rows.length) ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : threads.isError && !threads.data ? (
            <div className="card">
              <EmptyState icon={ShieldAlert} title="Correspondence could not load" description={api.errorText(threads.error)} action={<Button size="sm" onClick={() => threads.refetch()}>Try again</Button>} />
            </div>
          ) : rows.length === 0 && !threads.hasNextPage ? (
            <div className="card">
              {filtered ? (
                <EmptyState icon={SearchIcon} title="Nothing matches those filters" description="Try another subject, or loosen a filter." action={<Button onClick={clearFilters}>Clear filters</Button>} />
              ) : (
                <EmptyState
                  icon={Mail}
                  title="No correspondence yet"
                  description="Start a thread for a request you are sending, or for an email you already have. Open it to import the .eml file."
                  action={<Button variant="primary" onClick={() => setComposing(true)}><MailPlus className="h-4 w-4" />New thread</Button>}
                />
              )}
            </div>
          ) : (
            <>
              {threads.isRefetchError && <p className="mb-2 text-xs text-warn" role="alert">The last refresh failed, so this list may be out of date. {api.errorText(threads.error)}</p>}
              <ul className={cn('space-y-2 transition-opacity', busy && 'opacity-60')} aria-busy={busy || undefined}>
                {rows.map((t) => <ThreadRow key={t.id} thread={t} today={today} onOpen={() => setOpenId(t.id)} />)}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="text-xs text-ink-3">{first?.total != null
                  ? `Showing ${formatNumber(rows.length)} of ${first.total_more ? `more than ${formatNumber(THREADS_COUNTED)}` : formatNumber(Math.max(first.total, rows.length))}, earliest follow-up first.`
                  : `Showing ${formatNumber(rows.length)}, earliest follow-up first.`}</p>
                {more && <Button size="sm" onClick={showMore} disabled={busy} loading={threads.isFetchingNextPage}>{threads.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>}
              </div>
              {threads.isFetchNextPageError && <p className="mt-2 text-xs text-bad" role="alert">More threads could not load. {api.errorText(threads.error)}</p>}
            </>
          )}
        </>
      )}

      {tab === 'contacts' && <Contacts onNew={() => setContactOpen(true)} onEdit={setEditingContact} />}
      {tab === 'mailboxes' && <Mailboxes />}

      <ComposeThread
        open={composing}
        onOpenChange={setComposing}
        contacts={contacts}
        units={identity?.unitIds || []}
        defaultUnit={primaryUnit}
        onCreated={(id) => { invalidateCorrespondence(qc); setComposing(false); setOpenId(id); toast.success('Thread started.'); }}
      />
      <ContactDialog
        key={editingContact ? String(editingContact.id) : 'new'}
        open={contactOpen || Boolean(editingContact)}
        onOpenChange={(o) => { if (!o) { setContactOpen(false); setEditingContact(null); } }}
        contact={editingContact}
        units={identity?.unitIds || []}
        defaultUnit={primaryUnit}
        onSaved={() => { qc.invalidateQueries({ queryKey: correspondenceKeys.contacts }); setContactOpen(false); setEditingContact(null); toast.success('Contact saved.'); }}
      />
      {thread}
    </PageShell>
  );
}
