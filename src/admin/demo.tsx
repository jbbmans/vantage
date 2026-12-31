import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, RotateCcw, UserPlus, X } from 'lucide-react';
import { Button, EmptyState, Field, Input, NumberInput, Panel, Select, Skeleton } from '@/components/ui/primitives';
import { Failed } from '@/components/Failed';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { Table } from '@/components/common';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { LINKS } from '@/lib/links';
import { copyToClipboard, formatStamp, timeAgo } from '@/lib/utils';
import { DEMO_ACCESS, DEMO_DEFAULT_DAYS, DEMO_MAX_DAYS, DEMO_MAX_PEOPLE, type DemoAccess, type DemoInstance, type DemoPeopleAdded } from '../../shared/demoInstances';
import { useAdmin } from './useAdmin';
import { emptied, useAct } from '@/lib/useAct';
import { isPlainEmail } from '../../shared/emailAddress';

/**
 * Demonstration instances (ADR-0076): a Unit Instance of invented people, work and records, and the people a Vantage
 * Administrator adds to see it in one step: an account made with a temporary password (or the one they have), the
 * access chosen, until a date. A fresh copy starts it again from the invented data with the same people.
 */

const KEY = 'demo-instances';
const ACCESS_LABEL = new Map(DEMO_ACCESS.map((a) => [a.value, a.label]));
const day = (iso: string | null) => (iso ? formatStamp(iso).split(' ').slice(0, 3).join(' ') : 'No end');

type Issued = Record<string, DemoPeopleAdded>;
/**
 * The details still to hand over that belong with an instance: those made for it, and those of its people that were made
 * for one no longer there. A fresh copy is another instance with the same people, whose passwords still hold, whether it
 * was asked for here, its answer was lost, or somebody else made it.
 */
const detailsOf = (issued: Issued, instance: DemoInstance, instances: DemoInstance[]) => Object.keys(issued).filter((org) => org === instance.orgId
  || (!instances.some((i) => i.orgId === org) && instance.people.some((p) => issued[org].added.some((a) => a.userId === p.userId))));

export function Demonstration() {
  const { data, isPending, error, refetch } = useAdmin(KEY, api.platformDemoInstances);
  // Sign-in details are shown once, so they are kept here until Done, by the instance they were made for.
  const [issued, setIssued] = useState<Issued>({});
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <div className="card"><EmptyState title="Could not load" description={api.errorText(error)} action={<Button onClick={() => void refetch()}>Try again</Button>} /></div>;
  const of = (all: Issued, i: DemoInstance) => detailsOf(all, i, data.instances);
  const together = (all: Issued, i: DemoInstance) => of(all, i).reduce<DemoPeopleAdded | null>((was, org) => withEarlier(was, all[org]), null);
  const without = (all: Issued, i: DemoInstance) => { const mine = of(all, i); return Object.fromEntries(Object.entries(all).filter(([org]) => !mine.includes(org))); };
  return (
    <div className="space-y-4">
      {data.instances.length ? data.instances.map((i) => (
        <Instance key={i.orgId} instance={i} issued={together(issued, i)}
          onAdded={(added) => setIssued((was) => ({ ...without(was, i), [i.orgId]: withEarlier(together(was, i), added) }))}
          onDone={() => setIssued((was) => without(was, i))} />
      )) : <MakeInstance />}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: ['admin', KEY] }); void qc.invalidateQueries({ queryKey: ['admin', 'orgs'] }); };
}

function MakeInstance() {
  const act = useAct();
  const refresh = useRefresh();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Panel title="No demonstration instance yet" subtitle="A Unit Instance of invented Marines, work and records, walled off from every other. Its invented people never sign in.">
      <Field label="Name" hint="optional; G-8 Budget Execution (demonstration) unless you choose one">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="G-8 Budget Execution (demonstration)" />
      </Field>
      <Button className="mt-3" variant="primary" loading={busy} onClick={async () => { setBusy(true); await act('Demonstration instance made.', () => api.platformCreateDemoInstance(name.trim() || null), refresh); setBusy(false); }}>
        <Plus className="h-4 w-4" aria-hidden />Make a demonstration instance
      </Button>
    </Panel>
  );
}

/**
 * The details still to hand over, with those of the people just added: a second add leaves the first one's on the page.
 * One line a person; adding someone again makes no new password, so the one already shown stays.
 */
const withEarlier = (was: DemoPeopleAdded | null, now: DemoPeopleAdded): DemoPeopleAdded => {
  const people = new Map((was?.added ?? []).map((a) => [a.userId, a]));
  for (const a of now.added) people.set(a.userId, { ...a, password: a.password ?? people.get(a.userId)?.password ?? null });
  return { ...now, added: [...people.values()] };
};

function Instance({ instance, issued, onAdded, onDone }: { instance: DemoInstance; issued: DemoPeopleAdded | null; onAdded: (added: DemoPeopleAdded) => void; onDone: () => void }) {
  const act = useAct();
  const refresh = useRefresh();
  const [ending, setEnding] = useState<{ userId: string; name: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activity, setActivity] = useState(false);
  return (
    <>
      <Panel title={instance.name} subtitle={`Invented people, work and records, walled off from every other Unit Instance. ${instance.invented} invented people; made ${day(instance.createdAt)}${instance.createdBy ? ` by ${instance.createdBy}` : ''}.`}>
        <AddPeople orgId={instance.orgId} onAdded={(r) => { onAdded(r); refresh(); }} />
      </Panel>
      {issued && <SignInDetails issued={issued} onDone={onDone} />}
      <Panel title="People" subtitle="Each sees this demonstration and nothing else through it, until the date shown. Their account stays theirs when access ends.">
        {!instance.people.length ? <p className="text-sm text-ink-3">Nobody yet. Add people above.</p> : (
          <div className="-mx-4 -mt-1">
            <Table label="People in the demonstration" minWidth={680} head={<><th scope="col">Person</th><th scope="col" className="w-48">Access</th><th scope="col" className="w-28">Until</th><th scope="col" className="w-28">Last signed in</th><th scope="col" className="relative w-28"><span className="sr-only">End access</span></th></>}>
              {instance.people.map((p) => (
                <tr key={p.userId}>
                  <td><span className="block text-sm text-ink">{p.name}</span><span className="block text-xs text-ink-3">{p.username}{p.email ? ` · ${p.email}` : ''}</span></td>
                  <td className="text-xs text-ink-2">{ACCESS_LABEL.get(p.access) ?? p.access}</td>
                  <td className="fig text-xs text-ink-2">{day(p.until)}</td>
                  <td className="text-xs text-ink-2">{p.lastSignIn ? timeAgo(p.lastSignIn) : 'Not yet'}</td>
                  <td className="text-right"><Button size="xs" variant="ghost" aria-label={`End access for ${p.name}`} onClick={() => setEnding({ userId: p.userId, name: p.name })}>End access</Button></td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Panel>
      <Panel title="Activity and a fresh start">
        <div className="flex flex-wrap gap-2">
          <Button variant="default" aria-expanded={activity} onClick={() => setActivity((a) => !a)}>{activity ? 'Hide activity' : 'Show activity'}</Button>
          <Button variant="default" onClick={() => setRefreshing(true)}><RotateCcw className="h-4 w-4" aria-hidden />Fresh copy</Button>
        </div>
        <p className="mt-2 text-xs text-ink-3">A fresh copy starts the demonstration again from its invented data, with the same people and the same dates, and archives this one with everything done in it.</p>
        {activity && <Activity orgId={instance.orgId} />}
      </Panel>
      <ConfirmDialog open={Boolean(ending)} onOpenChange={(o) => { if (!o) setEnding(null); }} title={`End ${ending ? `${ending.name}’s` : 'their'} access?`} confirmLabel="End access"
        body="They leave the demonstration now and are told when they next sign in. Their account stays theirs."
        onConfirm={async () => { if (ending) await act('Access ended.', () => api.platformEndDemoAccess(instance.orgId, ending.userId), refresh); }} />
      <ConfirmDialog open={refreshing} onOpenChange={setRefreshing} title="Start a fresh copy?" confirmLabel="Fresh copy" danger={false}
        body={`A new demonstration from the invented data takes this one’s place, with ${instance.people.length === 1 ? 'the one person' : `the ${instance.people.length} people`} in it. This one is archived with everything done in it; nothing is deleted.`}
        onConfirm={async () => { await act('A fresh copy is ready.', () => api.platformFreshDemoCopy(instance.orgId), refresh); }} />
    </>
  );
}

/** Known by its id, so what is being typed in one keeps the keyboard when a row before it goes. */
interface Row { id: number; first: string; last: string; email: string; rank: string }
let lastRow = 0;
const emptyRow = (id = ++lastRow): Row => ({ id, first: '', last: '', email: '', rank: '' });
/**
 * What is left to add once the people in `sent` have been. A row that names somebody else by now stays as it is; one
 * still under the email that was sent keeps only what was typed since, so the person added is not sent again.
 */
function leftToAdd(now: Row[], sent: Row[]): Row[] {
  const left = now.flatMap((r) => {
    const was = sent.find((s) => s.id === r.id);
    if (!was || r.email.trim().toLowerCase() !== was.email.trim().toLowerCase()) return [r];
    const kept = { id: r.id, first: emptied(was.first)(r.first), last: emptied(was.last)(r.last), email: '', rank: emptied(was.rank)(r.rank) };
    return kept.first || kept.last || kept.rank ? [kept] : [];
  });
  return left.length ? left : [emptyRow(now[0]?.id)];
}
/** An address typed to its end, by its shape: only then is one mail cannot be sent to called out beside the field. */
const WHOLE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The rule the server and the mailer read (shared/emailAddress.ts), so the form offers nothing they then refuse. */
const sendable = (typed: string) => isPlainEmail(typed.trim().toLowerCase());

function AddPeople({ orgId, onAdded }: { orgId: string; onAdded: (r: DemoPeopleAdded) => void }) {
  const act = useAct();
  const [rows, setRows] = useState<Row[]>(() => [emptyRow()]);
  const [access, setAccess] = useState<DemoAccess>('manager_and_leader');
  const [days, setDays] = useState(String(DEMO_DEFAULT_DAYS));
  const [busy, setBusy] = useState(false);
  const n = Number(days);
  const daysOk = Number.isInteger(n) && n >= 1 && n <= DEMO_MAX_DAYS;
  const ready = daysOk && rows.every((r) => r.first.trim() && r.last.trim() && sendable(r.email));
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const submit = async () => {
    setBusy(true);
    const people = rows.map((r) => ({ first_name: r.first.trim(), last_name: r.last.trim(), email: r.email.trim(), rank: r.rank.trim() || null }));
    const result = await act(`Added ${people.length === 1 ? 'one person' : `${people.length} people`}.`, () => api.platformAddDemoPeople(orgId, { people, access, days: n }));
    setBusy(false);
    if (result) { onAdded(result); setRows((now) => leftToAdd(now, rows)); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready) void submit(); }} aria-label="Add people to the demonstration">
      <h3 className="text-sm font-semibold text-ink">Add people</h3>
      <p className="mt-0.5 text-xs text-ink-3">Each gets an account with a temporary password, shown once below, unless the email already has one. They set their own password at first sign-in.</p>
      <div className="mt-3 space-y-3">
        {rows.map((r, i) => (
          <fieldset key={r.id} className="grid grid-cols-1 gap-2 rounded-md border border-line p-3 sm:grid-cols-[6rem_1fr_1fr] lg:grid-cols-[6rem_1fr_1fr_1.4fr_auto]">
            <legend className="sr-only">Person {i + 1}</legend>
            <Field label="Rank" hint="optional"><Input value={r.rank} onChange={(e) => set(i, { rank: e.target.value })} maxLength={20} placeholder="Capt" /></Field>
            <Field label="First name"><Input value={r.first} onChange={(e) => set(i, { first: e.target.value })} maxLength={60} autoComplete="off" /></Field>
            <Field label="Last name"><Input value={r.last} onChange={(e) => set(i, { last: e.target.value })} maxLength={60} autoComplete="off" /></Field>
            <Field label="Email" error={WHOLE.test(r.email.trim()) && !sendable(r.email) ? 'Not an email address. Check it for a stray character.' : null}><Input type="email" value={r.email} onChange={(e) => set(i, { email: e.target.value })} maxLength={254} autoComplete="off" /></Field>
            {rows.length > 1 && <Button type="button" variant="ghost" size="sm" className="self-end" aria-label={`Remove person ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><X className="h-4 w-4" aria-hidden /></Button>}
          </fieldset>
        ))}
      </div>
      {rows.length < DEMO_MAX_PEOPLE && <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setRows((rs) => [...rs, emptyRow()])}><UserPlus className="h-4 w-4" aria-hidden />Add another person</Button>}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_10rem]">
        <Field label="Access" hint={DEMO_ACCESS.find((a) => a.value === access)?.hint}>
          <Select value={access} onValueChange={(v) => setAccess(v as DemoAccess)} options={DEMO_ACCESS.map((a) => ({ value: a.value, label: a.label }))} />
        </Field>
        <Field label="For how many days" hint={`1 to ${DEMO_MAX_DAYS}`} error={daysOk ? null : `Between 1 and ${DEMO_MAX_DAYS} days.`}>
          <NumberInput min={1} max={DEMO_MAX_DAYS} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
      </div>
      <Button type="submit" className="mt-3" variant="primary" loading={busy} disabled={!ready}><UserPlus className="h-4 w-4" aria-hidden />{rows.length === 1 ? 'Add this person' : `Add ${rows.length} people`}</Button>
    </form>
  );
}

function SignInDetails({ issued, onDone }: { issued: DemoPeopleAdded; onDone: () => void }) {
  const toast = useToast();
  const text = (a: DemoPeopleAdded['added'][number]) => [`Vantage: ${LINKS.app}`, `Username: ${a.username}`, a.password ? `Temporary password: ${a.password}` : 'Password: your own'].join('\n');
  return (
    <Panel title="Sign-in details" subtitle="Shown this once. Hand each person theirs privately; a temporary password is changed at first sign-in.">
      <ul className="divide-y divide-line" aria-label="Sign-in details">
        {issued.added.map((a) => (
          <li key={a.userId} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <span className="min-w-0 text-sm">
              <span className="block font-medium text-ink">{a.name}</span>
              <span className="block text-ink-2">Username <span className="font-mono">{a.username}</span></span>
              <span className="block text-ink-2">{a.password ? <>Temporary password <span className="font-mono">{a.password}</span></> : 'Signs in with their own password; they were told they were added.'}</span>
            </span>
            <Button size="sm" variant="default" aria-label={`Copy the sign-in details for ${a.name}`} onClick={async () => { if (await copyToClipboard(text(a))) toast.success('Copied.'); else toast.error('Could not copy.'); }}><Copy className="h-4 w-4" aria-hidden />Copy</Button>
          </li>
        ))}
      </ul>
      <Button className="mt-3" variant="ghost" onClick={onDone}>Done</Button>
    </Panel>
  );
}

function Activity({ orgId }: { orgId: string }) {
  const { data, isPending, error, refetch } = useAdmin(`${KEY}:${orgId}:activity`, () => api.platformDemoActivity(orgId));
  if (isPending) return <Skeleton className="mt-3 h-32" />;
  if (!data) return <Failed error={error} retry={() => refetch()} />;
  return (
    <div className="-mx-4 mt-3">
      <Table label="Activity in the last 14 days" showCaption minWidth={360} head={<><th scope="col">Day</th><th scope="col" className="w-28 text-right">Actions</th><th scope="col" className="w-28 text-right">Sign-ins</th></>}>
        {data.days.map((d) => (
          <tr key={d.day}><td className="fig text-xs text-ink-2">{d.day}</td><td className="fig text-right text-xs text-ink">{d.actions}</td><td className="fig text-right text-xs text-ink">{d.signIns}</td></tr>
        ))}
      </Table>
    </div>
  );
}
