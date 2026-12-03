import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Mail, MailPlus, Paperclip, PenLine, Plug, Send, Upload, UserRound, ShieldAlert, Link2, ImageOff, Clock,
} from 'lucide-react';
import {
  Panel, Button, Input, Select, Textarea, Field, Badge, EmptyState, Skeleton, Tabs, type Tone,
} from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { DateText, PageShell, useParam } from '@/components/common';
import { AiAction, AiResult } from '@/components/AiPanel';
import {
  can, useIdentity, useContacts, useThreadPages, useThread, useConnectors, invalidateCorrespondence,
  correspondenceKeys,
} from '@/lib/queries';
import * as api from '@/lib/api';
import { cn, todayIso } from '@/lib/utils';
import { PERMISSIONS } from '../../shared/permissions';
import { formatNumber } from '../../shared/metrics';
import { THREADS_COUNTED } from '../../shared/api/correspondence';

const STATES = ['draft', 'sent', 'awaiting_reply', 'response_received', 'ksd_received', 'resolved'] as const;
type State = (typeof STATES)[number];

const STATE_LABEL: Record<State, string> = {
  draft: 'Draft',
  sent: 'Sent',
  awaiting_reply: 'Awaiting reply',
  response_received: 'Response received',
  ksd_received: 'KSD received',
  resolved: 'Resolved',
};
const STATE_TONE: Record<State, Tone> = {
  draft: 'neutral', sent: 'info', awaiting_reply: 'warn',
  response_received: 'accent', ksd_received: 'good', resolved: 'good',
};
const STATE_MEANING: Record<State, string> = {
  draft: 'Written, not sent.',
  sent: 'It went out.',
  awaiting_reply: 'Sent, and nothing has come back.',
  response_received: 'Somebody replied. It may not have answered anything.',
  ksd_received: 'The knowledge you asked for arrived.',
  resolved: 'The matter is closed.',
};

/** A thread's contact the reader may not see: it is private or removed, and the thread does not say which (ADR-0035). */
const CONTACT_HIDDEN = 'Contact not shared with you';

/** A thread row's button, which focus moves to when "Show more" brings it in. */
const threadRowId = (id: string) => `thread-row-${id}`;
/** A count the server stopped at THREADS_COUNTED says so. */
const counted = (n: number, more = false) => (more ? `${formatNumber(THREADS_COUNTED)}+` : formatNumber(n));

const emptyThread = { subject: '', unit_id: '', visibility: 'unit' as 'unit' | 'private', contact_id: '', follow_up_at: '' };
const emptyContact = { name: '', email: '', organization: '', role: '', phone: '', notes: '', visibility: 'unit' as 'unit' | 'private', unit_id: '' };

export default function Correspondence({ embedded }: { embedded?: boolean } = {}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const [tab, setTab] = useParam('mail', 'threads');
  const [stateFilter, setStateFilter] = useParam('state', '');
  const [dueOnly, setDueOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useParam('thread', '');
  const [composing, setComposing] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<api.ContactRow | null>(null);

  const filters = useMemo<api.ThreadListFilters>(() => ({
    ...(stateFilter ? { state: stateFilter } : {}),
    ...(dueOnly ? { due: '1' as const } : {}),
    ...(mineOnly ? { mine: '1' as const } : {}),
    ...(search.trim() ? { q: search.trim() } : {}),
  }), [stateFilter, dueOnly, mineOnly, search]);

  // A page at a time, earliest follow-up first; a thread that moved between pages is shown once.
  const threads = useThreadPages(filters);
  const contacts = useContacts();
  const rows = useMemo(() => {
    const seen = new Set<string>();
    return (threads.data?.pages ?? []).flatMap((p) => p.threads).filter((t) => !seen.has(t.id) && (seen.add(t.id), true));
  }, [threads.data]);
  const first = threads.data?.pages[0];
  // A follow-up falls due by the Unit Instance's day, as the server counts it, not the browser's.
  const today = first?.today ?? todayIso();
  const primaryUnit = identity?.homeUnitId || '';

  // "Show more" adds the next page under the last row; focus goes to the first of the new rows, so the reader carries on
  // from where they were. It is marked once the page is in, so the move waits for the rows it goes to.
  const [moreFrom, setMoreFrom] = useState<number | null>(null);
  useEffect(() => {
    if (moreFrom == null || threads.isFetchingNextPage) return;
    if (rows.length > moreFrom) document.getElementById(threadRowId(rows[moreFrom].id))?.focus();
    setMoreFrom(null);
  }, [moreFrom, rows, threads.isFetchingNextPage]);
  const showMore = () => {
    const from = rows.length;
    threads.fetchNextPage().then((r) => { if (!r.isFetchNextPageError) setMoreFrom(from); });
  };

  return (
    <PageShell
      embedded={embedded}
      eyebrow="Work"
      title="Correspondence"
      lede="The emails behind the work, linked to the work they are about. A reply is not an answer, and an answer is not a closed matter, so each is recorded on its own."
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

          {threads.isPending ? (
            <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : threads.isError && !threads.data ? (
            <div className="card">
              <EmptyState icon={ShieldAlert} title="Correspondence could not load" description={api.errorText(threads.error)} action={<Button size="sm" onClick={() => threads.refetch()}>Try again</Button>} />
            </div>
          ) : rows.length === 0 && !threads.hasNextPage ? (
            <div className="card">
              <EmptyState
                icon={Mail}
                title="No correspondence yet"
                description="Start a thread for a request you are sending, or import an .eml file you already have."
                action={<Button variant="primary" onClick={() => setComposing(true)}><MailPlus className="h-4 w-4" />New thread</Button>}
              />
            </div>
          ) : (
            <>
              {threads.isRefetchError && <p className="mb-2 text-xs text-warn" role="alert">The last refresh failed, so this list may be out of date. {api.errorText(threads.error)}</p>}
              <ul className="space-y-2">
                {rows.map((t) => <ThreadRow key={t.id} thread={t} today={today} onOpen={() => setOpenId(t.id)} />)}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="text-xs text-ink-3">{first?.total != null
                  ? `Showing ${formatNumber(rows.length)} of ${first.total_more ? `more than ${formatNumber(THREADS_COUNTED)}` : formatNumber(Math.max(first.total, rows.length))}, earliest follow-up first.`
                  : `Showing ${formatNumber(rows.length)}, earliest follow-up first.`}</p>
                {threads.hasNextPage && <Button size="sm" onClick={showMore} loading={threads.isFetchingNextPage}>{threads.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>}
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
        contacts={contacts.data || []}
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
      <ThreadDetail id={openId || null} onClose={() => setOpenId('')} />
    </PageShell>
  );
}

function ThreadRow({ thread, today, onOpen }: { thread: api.ThreadSummary; today: string; onOpen: () => void }) {
  const state = thread.state as State;
  const overdue = Boolean(thread.follow_up_at && thread.follow_up_at <= today && state !== 'resolved' && state !== 'ksd_received');
  return (
    <li>
      <button type="button" id={threadRowId(thread.id)} onClick={onOpen} className="card card-hover flex w-full items-start gap-3 p-3 text-left">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-ink-3"><Mail className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate text-md font-semibold text-ink">{thread.subject}</span>
            <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state] || state}</Badge>
            {thread.visibility === 'private' && <Badge>Private</Badge>}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
            {thread.contact_name && <span>{thread.contact_name}{thread.contact_organization ? ` · ${thread.contact_organization}` : ''}</span>}
            {thread.contact_hidden && <span>{CONTACT_HIDDEN}</span>}
            <span>{thread.message_count} message{thread.message_count === 1 ? '' : 's'}</span>
            {thread.linked_items > 0 && <span className="flex items-center gap-1"><Link2 className="h-3 w-3" />{thread.linked_items} linked</span>}
            {thread.follow_up_at && (
              <span className={cn('flex items-center gap-1', overdue && 'font-semibold text-warn')}>
                <Clock className="h-3 w-3" />Follow up <DateText value={thread.follow_up_at} />
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function ComposeThread({ open, onOpenChange, contacts, units, defaultUnit, onCreated }: {
  open: boolean; onOpenChange: (o: boolean) => void; contacts: api.ContactRow[];
  units: string[]; defaultUnit: string; onCreated: (id: string) => void;
}) {
  const toast = useToast();
  const [d, setD] = useState({ ...emptyThread, unit_id: defaultUnit });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof emptyThread, v: string) => setD((prev) => ({ ...prev, [k]: v }));

  const save = async () => {
    if (!d.subject.trim()) { toast.error('Give the thread a subject.'); return; }
    setBusy(true);
    try {
      const created = await api.createThread({
        subject: d.subject,
        unit_id: d.visibility === 'unit' ? (d.unit_id || defaultUnit) : null,
        visibility: d.visibility,
        contact_id: d.contact_id || null,
        follow_up_at: d.follow_up_at || null,
      });
      setD({ ...emptyThread, unit_id: defaultUnit });
      onCreated(created.id);
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New thread"
      description="A thread is one conversation about one thing. Link it to the work once it exists."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Start thread</Button></>}
    >
      <div className="space-y-3">
        <Field label="Subject" required><Input autoFocus value={d.subject} onChange={(e) => set('subject', e.target.value)} placeholder="Aged obligation review, 1st Bn" /></Field>
        <Field label="Who it is with">
          <Select
            value={d.contact_id}
            onValueChange={(v) => set('contact_id', v === '__none' ? '' : v)}
            options={[{ value: '__none', label: 'Nobody yet' }, ...contacts.map((c) => ({ value: String(c.id), label: `${c.name}${c.organization ? ` · ${c.organization}` : ''}` }))]}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Who can see it" hint="private means only you">
            <Select value={d.visibility} onValueChange={(v) => set('visibility', v)} options={[{ value: 'unit', label: 'My unit' }, { value: 'private', label: 'Only me' }]} />
          </Field>
          {d.visibility === 'unit' && (
            <Field label="Unit"><Select value={d.unit_id} onValueChange={(v) => set('unit_id', v)} options={units.map((u) => ({ value: u, label: u }))} /></Field>
          )}
        </div>
        <Field label="Follow up on" hint="leave blank if nothing is owed back"><Input type="date" value={d.follow_up_at} onChange={(e) => set('follow_up_at', e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

/** A new contact, or, given one, a correction to it: people change jobs, numbers and addresses. */
function ContactDialog({ open, onOpenChange, contact, units, defaultUnit, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; contact?: api.ContactRow | null; units: string[]; defaultUnit: string; onSaved: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const [d, setD] = useState(() => (contact
    ? Object.fromEntries((Object.keys(emptyContact) as Array<keyof typeof emptyContact>).map((k) => [k, contact[k] ?? ''])) as typeof emptyContact
    : { ...emptyContact, unit_id: defaultUnit }));
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof emptyContact, v: string) => setD((prev) => ({ ...prev, [k]: v }));
  // Someone else's shared contact stays shared, and moves only to a unit where this leader manages records too (ADR-0035).
  const delegated = Boolean(contact) && contact!.owner_id !== identity?.user.id;
  const unitChoices = delegated ? units.filter((u) => u === contact!.unit_id || can(identity, PERMISSIONS.MANAGE_RECORDS, u)) : units;

  const save = async () => {
    if (!d.name.trim()) { toast.error('A contact needs a name.'); return; }
    setBusy(true);
    try {
      const body = { ...d, unit_id: d.visibility === 'unit' ? (d.unit_id || defaultUnit) : null };
      if (contact) await api.updateContact(String(contact.id), { ...body, version: contact.version }); else await api.createContact(body);
      setD({ ...emptyContact, unit_id: defaultUnit });
      onSaved();
    } catch (err) {
      toast.error(api.errorText(err));
      // Changed or withdrawn meanwhile: the dialog closes and the list reloads, so opening it again starts from the
      // contact as it now stands, as the message says, rather than refusing the same stale version again.
      if (err instanceof api.ApiError && (err.status === 409 || err.status === 404)) {
        qc.invalidateQueries({ queryKey: correspondenceKeys.contacts });
        onOpenChange(false);
      }
    } finally { setBusy(false); }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={contact ? 'Edit contact' : 'New contact'}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save contact</Button></>}
    >
      <div className="space-y-3">
        <Field label="Name" required><Input autoFocus value={d.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Email"><Input value={d.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Phone"><Input value={d.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Organization"><Input value={d.organization} onChange={(e) => set('organization', e.target.value)} placeholder="DFAS" /></Field>
          <Field label="Role"><Input value={d.role} onChange={(e) => set('role', e.target.value)} placeholder="Budget analyst" /></Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Who can see it" hint={delegated ? 'only the person who added it can make it private' : undefined}>
            <Select value={d.visibility} onValueChange={(v) => set('visibility', v)} disabled={delegated} options={[{ value: 'unit', label: 'My unit' }, { value: 'private', label: 'Only me' }]} />
          </Field>
          {d.visibility === 'unit' && <Field label="Unit"><Select value={d.unit_id} onValueChange={(v) => set('unit_id', v)} options={unitChoices.map((u) => ({ value: u, label: u }))} /></Field>}
        </div>
        <Field label="Notes"><Textarea rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function Contacts({ onNew, onEdit }: { onNew: () => void; onEdit: (contact: api.ContactRow) => void }) {
  const contacts = useContacts();
  const { data: identity } = useIdentity();
  // The same rule the server applies: the person who added it, or, for a shared contact, whoever manages records in its unit.
  const editable = (c: api.ContactRow) => c.owner_id === identity?.user.id || (c.visibility === 'unit' && Boolean(c.unit_id) && can(identity, PERMISSIONS.MANAGE_RECORDS, c.unit_id));
  if (contacts.isPending) return <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-14" />)}</div>;
  if (!contacts.data?.length) {
    return <div className="card"><EmptyState icon={UserRound} title="No contacts yet" description="The people you correspond with, so a thread has somebody on the other end." action={<Button variant="primary" onClick={onNew}><UserRound className="h-4 w-4" />New contact</Button>} /></div>;
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {contacts.data.map((c) => (
        <div key={String(c.id)} className="card p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-md font-semibold text-ink">{String(c.name)}</p>
            {editable(c) && <Button size="xs" variant="ghost" onClick={() => onEdit(c)} aria-label={`Edit ${String(c.name)}`}><PenLine className="h-3.5 w-3.5" /></Button>}
          </div>
          {c.role || c.organization ? <p className="mt-0.5 text-xs text-ink-3">{[c.role, c.organization].filter(Boolean).join(' · ')}</p> : null}
          <div className="mt-2 space-y-0.5 text-xs text-ink-2">
            {c.email ? <p className="truncate">{String(c.email)}</p> : null}
            {c.phone ? <p>{String(c.phone)}</p> : null}
          </div>
          {c.visibility === 'private' && <Badge className="mt-2">Private</Badge>}
        </div>
      ))}
    </div>
  );
}

function ThreadDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const detail = useThread(id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [aiOut, setAiOut] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);

  const thread = detail.data?.thread;
  const state = (thread?.state || 'draft') as State;

  const move = async (next: State) => {
    if (!thread) return;
    setBusy(true);
    try {
      await api.setThreadState(thread.id, { state: next, version: thread.version });
      invalidateCorrespondence(qc, thread.id);
      toast.success(STATE_MEANING[next]);
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };

  const importFile = async (file: File) => {
    if (!thread) return;
    setBusy(true);
    try {
      const res = await api.importEmail(file, { threadId: thread.id, unitId: thread.unit_id, visibility: thread.visibility, direction: 'inbound' });
      invalidateCorrespondence(qc, thread.id);
      toast.success(res.replayed ? 'That email is already on this thread. Nothing was duplicated.' : 'Email imported.');
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const send = async () => {
    if (!thread || !reply.trim()) return;
    setBusy(true);
    try {
      await api.addThreadMessage(thread.id, { direction: 'outbound', subject: thread.subject, body_text: reply });
      setReply('');
      setAiOut(null);
      invalidateCorrespondence(qc, thread.id);
      toast.success('Message recorded. Vantage records what you sent; it does not send it for you.');
    } catch (err) { toast.error(api.errorText(err)); }
    finally { setBusy(false); }
  };

  return (
    <Dialog
      open={Boolean(id)}
      onOpenChange={(o) => { if (!o) onClose(); }}
      variant="drawer"
      title={thread?.subject || 'Thread'}
      description={thread ? STATE_MEANING[state] : undefined}
    >
      {detail.isPending || !thread ? (
        <div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-32" /></div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state]}</Badge>
            {thread.visibility === 'private' && <Badge>Private</Badge>}
            {detail.data?.contact && <Badge>{String(detail.data.contact.name)}</Badge>}
            {detail.data?.contact_hidden && <Badge>{CONTACT_HIDDEN}</Badge>}
          </div>

          <Panel title="Where it stands" subtitle="A reply, the knowledge you asked for, and a closed matter are three separate facts">
            <div className="space-y-3">
              <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                <Fact label="Response received" value={thread.response_at} />
                <Fact label="KSD received" value={thread.ksd_at} />
                <Fact label="Resolved" value={thread.resolved_at} />
              </dl>
              <div className="flex flex-wrap gap-2">
                {STATES.filter((s) => s !== state).map((s) => (
                  <Button key={s} size="xs" variant="soft" disabled={busy} onClick={() => move(s)}>{STATE_LABEL[s]}</Button>
                ))}
              </div>
            </div>
          </Panel>

          <Panel
            title={`Messages (${detail.data?.messages.length || 0})`}
            action={
              <>
                <input ref={fileRef} type="file" aria-label="Choose saved email files" tabIndex={-1} aria-hidden="true" accept=".eml,message/rfc822" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); }} />
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" />Import .eml</Button>
              </>
            }
          >
            {detail.data?.messages.length ? (
              <ul className="space-y-3">{detail.data.messages.map((m) => <Message key={String(m.id)} message={m} />)}</ul>
            ) : (
              <p className="text-sm text-ink-3">Nothing on this thread yet. Import the email you received, or record what you sent.</p>
            )}
          </Panel>

          <Panel title="Record what you sent" subtitle="Vantage keeps the record; it does not send mail on your behalf">
            <div className="space-y-3">
              <Textarea rows={4} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="What you wrote, or the facts you want drafted into a request." />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" loading={busy} disabled={!reply.trim()} onClick={send}><Send className="h-3.5 w-3.5" />Record message</Button>
                <AiAction
                  workflow="writing"
                  surface="correspondence"
                  input={{ kind: 'email', source: `Subject: ${thread.subject}\n${reply}`, audience: detail.data?.contact ? `${detail.data.contact.name}${detail.data.contact.organization ? `, ${detail.data.contact.organization}` : ''}` : undefined, limit: 1200 }}
                  label="Draft this email"
                  disabled={!reply.trim()}
                  onResult={(output, meta) => setAiOut({ output, meta })}
                />
              </div>
              {aiOut && (
                <div className="space-y-2">
                  <AiResult output={aiOut.output} meta={aiOut.meta} primaryKey="draft" />
                  {typeof aiOut.output.draft === 'string' && (
                    <Button size="xs" variant="soft" onClick={() => setReply(String(aiOut.output.draft))}>Use this draft</Button>
                  )}
                </div>
              )}
            </div>
          </Panel>

          <Panel title={`Linked work (${detail.data?.links.length || 0})`} subtitle="One email can be about a hundred rows and is still one email">
            {detail.data?.links.length ? (
              <ul className="space-y-1.5">
                {detail.data.links.map((l) => (
                  <li key={String(l.id)} className="flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-sm">
                    <span className="min-w-0"><span className="font-mono text-xs text-ink-3">{String(l.natural_key)}</span> <span className="truncate text-ink-2">{String(l.title || '')}</span></span>
                    <Button size="xs" variant="ghost" disabled={busy} onClick={async () => {
                      setBusy(true);
                      try { await api.unlinkThreadWork(thread.id, String(l.work_item_id)); invalidateCorrespondence(qc, thread.id); }
                      catch (err) { toast.error(api.errorText(err)); }
                      finally { setBusy(false); }
                    }}>Unlink</Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-3">Link this thread from a row in the Queue to tie it to the work it is about.</p>
            )}
          </Panel>
        </div>
      )}
    </Dialog>
  );
}

const Fact = ({ label, value }: { label: string; value: string | null }) => (
  <div className="rounded-md border border-line px-3 py-2">
    <dt className="eyebrow">{label}</dt>
    <dd className="mt-0.5 text-sm text-ink">{value ? <DateText value={value} /> : <span className="text-ink-3">Not yet</span>}</dd>
  </div>
);

function Message({ message }: { message: api.ThreadMessage }) {
  const inbound = message.direction === 'inbound';
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  return (
    <li className={cn('rounded-lg border p-3', inbound ? 'border-line bg-surface-2/50' : 'border-accent/25 bg-accent-soft/25')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-ink">{inbound ? 'Received' : 'Sent'}{message.from_name || message.from_email ? ` · ${message.from_name || message.from_email}` : ''}</p>
        {message.sent_at ? <p className="text-2xs text-ink-3"><DateText value={String(message.sent_at)} /></p> : null}
      </div>
      {message.subject ? <p className="mt-1 text-sm font-medium text-ink-2">{String(message.subject)}</p> : null}
      {message.body_html
        ? <div className="prose-email mt-2 text-sm leading-relaxed text-ink-2" dangerouslySetInnerHTML={{ __html: String(message.body_html) }} />
        : <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{String(message.body_text || '')}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-2xs text-ink-3">
        {message.blocked_remote_images ? <span className="flex items-center gap-1"><ImageOff className="h-3 w-3" />Images from elsewhere were not loaded.</span> : null}
        {message.blocked_active_content ? <span className="flex items-center gap-1 text-warn"><ShieldAlert className="h-3 w-3" />Something that could run was removed.</span> : null}
        {attachments.map((a, i) => (
          <span key={i} className="flex items-center gap-1"><Paperclip className="h-3 w-3" />{a.filename || 'Attachment'}</span>
        ))}
      </div>
    </li>
  );
}

const MAILBOX_RETURN: Record<string, string> = {
  signed_out: 'Your Vantage session ended during the Microsoft sign-in. Sign in again and authorize the mailbox again.',
  authorization_state_invalid: 'That Microsoft sign-in was not one you started, or it expired. Start it again from here.',
  authorization_wrong_account: 'You signed in to Microsoft as a different account than this mailbox. Nothing was connected.',
  authorization_too_broad: 'Microsoft granted more than read access, so Vantage refused it. Nothing was stored.',
  authorization_declined: 'The sign-in was declined at Microsoft. Nothing was connected.',
};

const CONNECTOR_STATE: Record<string, { label: string; tone: Tone }> = {
  connected: { label: 'Connected', tone: 'good' },
  needs_authorization: { label: 'Needs authorization', tone: 'warn' },
  error: { label: 'Sync failed', tone: 'bad' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
};

function Mailboxes() {
  const toast = useToast();
  const qc = useQueryClient();
  const connectors = useConnectors();
  const [params, setParams] = useSearchParams();
  const [cloud, setCloud] = useState('usgov');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ id: string; plan: api.AuthorizationPlan } | null>(null);
  const available = connectors.data?.availability?.available !== false;
  const refresh = () => qc.invalidateQueries({ queryKey: correspondenceKeys.connectors });

  useEffect(() => {
    const outcome = params.get('mailbox');
    if (!outcome) return;
    const reason = params.get('reason') || '';
    if (outcome === 'connected') toast.success('Mailbox connected, read-only. Sync it to bring its mail in.');
    else toast.error(MAILBOX_RETURN[outcome] || MAILBOX_RETURN[reason] || 'The mailbox was not connected. The reason is shown on it below.');
    const next = new URLSearchParams(params);
    for (const k of ['mailbox', 'reason', 'connector']) next.delete(k);
    setParams(next, { replace: true });
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per return from Microsoft
  }, [params.get('mailbox')]);

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try { await fn(); if (done) toast.success(done); refresh(); }
    catch (err) { toast.error(api.errorText(err)); refresh(); }
    finally { setBusy(null); }
  };

  const add = async () => {
    if (!label.trim()) { toast.error('Name the mailbox by its address, so the sign-in can be checked against it.'); return; }
    await act('add', async () => { await api.createConnector({ provider: 'microsoft365', cloud, account_label: label }); setLabel(''); }, 'Mailbox added. Nothing is read until it is authorized.');
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Connect a mailbox" subtitle="Read-only, and only after you authorize it">
        <div className="space-y-3">
          {!available && (
            <p className="flex items-start gap-2 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />{connectors.data?.availability?.reason}
            </p>
          )}
          <Field label="Which Microsoft cloud" hint="never guessed from your address">
            <Select
              value={cloud}
              onValueChange={setCloud}
              options={(connectors.data?.clouds || []).map((c) => ({ value: c.value, label: c.label }))}
            />
          </Field>
          <Field label="Mailbox address" required hint="the sign-in must match it"><Input type="email" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="g8.budget@usmc.mil" /></Field>
          <Button variant="primary" size="sm" loading={busy === 'add'} onClick={add}><Plug className="h-3.5 w-3.5" />Add mailbox</Button>
          <p className="text-xs leading-relaxed text-ink-3">
            Vantage asks for {(connectors.data?.scopes || []).join(', ') || 'read-only'} and nothing else, and refuses a grant that is broader. It never
            sends mail, never deletes mail, and a message deleted in the mailbox does not delete the record of the work.
          </p>
        </div>
      </Panel>

      <Panel title="Mailboxes">
        {connectors.isPending ? <Skeleton className="h-20" /> : connectors.isError ? (
          <EmptyState icon={ShieldAlert} title="Mailboxes could not load" description={api.errorText(connectors.error)} action={<Button size="sm" onClick={() => connectors.refetch()}>Try again</Button>} />
        ) : connectors.data?.connectors.length ? (
          <ul className="space-y-2">
            {connectors.data.connectors.map((c) => {
              const id = String(c.id);
              const state = CONNECTOR_STATE[String(c.status)] || CONNECTOR_STATE.needs_authorization;
              return (
                <li key={id} className="rounded-xl p-3.5 ring-1 ring-inset ring-line">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-md font-semibold text-ink">{String(c.account_label)}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        <Badge tone={state.tone}>{state.label}</Badge>
                        <span>{String(c.cloud_label || c.cloud)}</span>
                        {c.account_address && <span>· signed in as {String(c.account_address)}</span>}
                        {c.last_sync_at && <span>· last synced <DateText value={String(c.last_sync_at)} /></span>}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {c.status === 'connected' ? (
                        <>
                          <Button size="xs" loading={busy === `sync:${id}`} onClick={() => act(`sync:${id}`, async () => {
                            const r = await api.syncConnector(id, { visibility: 'private' });
                            toast.success(`Synced: ${r.stored} new, ${r.skipped} already here.`);
                          })}>Sync now</Button>
                          <Button size="xs" variant="ghost" loading={busy === `off:${id}`} onClick={() => act(`off:${id}`, async () => {
                            const r = await api.disconnectConnector(id);
                            toast.success(`Disconnected; Vantage holds no sign-in for it now. To withdraw consent at Microsoft too, remove Vantage at ${r.revoke_consent_at}.`);
                          })}>Disconnect</Button>
                        </>
                      ) : available ? (
                        <Button size="xs" variant="primary" loading={busy === `auth:${id}`} onClick={() => act(`auth:${id}`, async () => {
                          const r = await api.authorizeConnector(id);
                          const target = new URL(String(r.url));
                          if (target.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(target.hostname)) throw new Error('The sign-in address was not secure, so Vantage did not follow it.');
                          window.location.assign(target.toString());
                        })}>Authorize at Microsoft</Button>
                      ) : null}
                      <Button size="xs" variant="ghost" onClick={async () => {
                        try { const res = await api.connectorAuthorization(id); setPlan(plan?.id === id ? null : { id, plan: res.plan }); }
                        catch (err) { toast.error(api.errorText(err)); }
                      }}>What it would ask for</Button>
                      <Button size="xs" variant="ghost" onClick={() => act(`rm:${id}`, () => api.deleteConnector(id), 'Mailbox removed. The correspondence it brought in stays.')}>Remove</Button>
                    </div>
                  </div>
                  {c.last_error && <p className="mt-2 rounded-lg bg-bad/[.06] px-3 py-2 text-xs text-ink-2 ring-1 ring-inset ring-bad/20">{String(c.last_error)}</p>}
                  {plan?.id === id && (
                    <dl className="mt-3 space-y-1 rounded-lg bg-surface-2/60 p-3 text-2xs ring-1 ring-inset ring-line">
                      <div><dt className="eyebrow">Sign in at</dt><dd className="break-all text-ink-2">{plan.plan.authorize_url}</dd></div>
                      <div><dt className="eyebrow">Reads from</dt><dd className="break-all text-ink-2">{plan.plan.delta_url || plan.plan.graph_base}</dd></div>
                      <div><dt className="eyebrow">Permissions</dt><dd className="text-ink-2">{(plan.plan.scopes || []).join(', ')}</dd></div>
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState icon={Plug} title="No mailbox connected" description="Until one is, import .eml files by hand. Both end up in the same place." />
        )}
      </Panel>
    </div>
  );
}
