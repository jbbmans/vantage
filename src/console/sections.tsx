import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, HelpCircle, IdCard, LogOut, ScrollText, Unlock, UserMinus, UserPlus, Users } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Panel, Select, Skeleton, Switch, Textarea } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { Failed, PartFailed } from '@/components/Failed';
import { useAct, usePendingAct } from '@/lib/useAct';
import { Table } from '@/components/common';
import { PersonPicker, type PersonSearch } from '@/components/PersonPicker';
import { InstanceOperationsDetail } from '@/components/InstanceOperations';
import AccountImport from '@/components/AccountImport';
import SharedAuditTrail from '@/components/AuditTrail';
import SignInDetails from '@/components/SignInDetails';
import WhyList from '@/components/WhyList';
import { HistoryDisclosure, HistoryTable, InlineSetting, LastChanged, LATEST_KEY, useHistoryRefresh, type HistorySource } from '@/components/SettingHistory';
import { DraftNote, useDraftSetting } from '@/components/DraftBar';
import { orgDraftSource } from '@/components/SettingDraftBanner';
import { AnnouncementsConsole, type AnnouncementSource } from '@/components/Announcements';
import { keys, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { useNextPage } from '@/lib/nextPage';
import type { OrgPermission } from '../../shared/permissions';
import type { OrgOverview } from '../../shared/api/orgs';
import { WELCOME_MESSAGE_MAX } from '../../shared/messages';
import { localTomorrow } from '@/lib/calendar';
import { formatStamp, timeAgo, useMediaQuery } from '@/lib/utils';
import {
  ACCESS_LABEL, ACCESS_TONE, endOfDay, personName, remaining,
  type AccessGrant, type OrgMember, type OrgMembersPage, type OrgRoleHolder, type OrgRoleKey, type OrgSummary,
} from '@/lib/tenancy';
import { useUntilDate } from '@/lib/useUntilDate';

/** One organization's data, behind a recent password confirmation like the rest of the console. */
export function useOrg<T>(orgId: string, key: string, fn: () => Promise<T>) {
  return useQuery<T>({ queryKey: ['org', orgId, key], queryFn: () => withSudo(fn), retry: false });
}

export { Failed };

// Operations (ADR-0014)

export function Operations({ orgId }: { orgId: string }) {
  const { data, isPending, error, refetch } = useOrg(orgId, 'operations', () => api.orgOperations(orgId));
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  return <InstanceOperationsDetail instance={data} audience="manager" />;
}

// People: members, organization roles, and "why can they?"

/** A person's row in the list, by which "Show more" finds the first of those it added. */
const personRow = (id: string) => `person-${id}`;

function usePeople(org: OrgSummary) {
  const { data: identity } = useIdentity();
  const qc = useQueryClient();
  const act = useAct();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  // A page at a time, as the server cuts it: "Show more" reads the next, and the line above the list says how many are shown.
  const members = useInfiniteQuery({
    queryKey: ['org', org.id, 'members', debounced],
    queryFn: ({ pageParam }) => withSudo(() => api.orgMembers(org.id, { q: debounced, cursor: pageParam })),
    initialPageParam: null as string | null,
    getNextPageParam: (last: OrgMembersPage) => (last.more ? last.next : undefined),
    retry: false,
    placeholderData: (prev) => prev,
  });
  const people = useMemo(() => (members.data?.pages ?? []).flatMap((page) => page.members), [members.data]);
  const morePeople = useNextPage(members, (page) => page.members, personRow);
  // A phone gets a list: the table's columns and its row of buttons would not fit.
  const wide = useMediaQuery('(min-width: 640px)');
  const [grantee, setGrantee] = useState<{ id: string; name: string } | null>(null);
  // Whom a Unit Instance role may go to: an active member other than oneself, found by name rather than from a list
  // that holds only the first page.
  const granteeSearch = useMemo<PersonSearch>(() => ({
    key: ['org', org.id, 'grantees'],
    load: async (term) => {
      const page = await withSudo(() => api.orgMembers(org.id, { q: term, limit: 20 }));
      return { people: page.members.filter((m) => m.active && m.id !== identity?.user.id).map((m) => ({ id: m.id, username: m.username, name: personName(m), rank: m.rank_abbr })), more: page.more };
    },
    none: 'No active member by that name.',
  }), [org.id, identity?.user.id]);
  const roles = useOrg(org.id, 'roles', () => api.orgRoles(org.id));
  const [why, setWhy] = useState<OrgMember | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'unlock' | 'logout' | 'remove'; member: OrgMember } | null>(null);
  const [granting, setGranting] = useState(false);
  // The role goes only to the person the dialog shows (grantee), so closing the dialog cannot leave behind a hidden choice that Grant would still send.
  const [grant, setGrant] = useState<{ role: OrgRoleKey; until: string }>({ role: 'admin', until: '' });
  const [revoke, setRevoke] = useState<OrgRoleHolder | null>(null);
  // CAC sign-in finds an account by its EDIPI alone, so an account made by invitation or registration needs one linked.
  const [cac, setCac] = useState<{ member: OrgMember; edipi: string } | null>(null);
  // One for the two dialogs that save here: only one of them is open at a time.
  const [send, sending] = usePendingAct(Boolean(cac) || granting);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['org', org.id] }); };
  const saveEdipi = async () => {
    if (!cac) return;
    const edipi = cac.edipi.trim() || null;
    const r = await send(edipi ? `EDIPI linked to ${cac.member.username}.` : `EDIPI cleared from ${cac.member.username}.`, () => api.orgPersonnelLink(org.id, cac.member.id, edipi), refresh);
    if (r) setCac(null);
  };
  const rolesOf = (userId: string) => (roles.data?.holders ?? []).filter((h) => h.user_id === userId);
  const run = async () => {
    if (!confirm) return;
    const { kind, member } = confirm;
    setConfirm(null);
    if (kind === 'remove') await act(`${personName(member)} left the Unit Instance.`, () => api.orgRemoveMember(org.id, member.id), refresh);
    else await act(kind === 'unlock' ? 'Unlocked.' : 'Signed out everywhere.', () => api.orgMemberAction(org.id, member.id, kind), refresh);
  };
  return {
    identity, act, q, setQ, debounced, members, people, morePeople, wide, grantee, setGrantee, granteeSearch, roles, why, setWhy, confirm, setConfirm,
    granting, setGranting, grant, setGrant, revoke, setRevoke, cac, setCac, refresh, saveEdipi, rolesOf, run, send, sending,
  };
}

export function People({ org }: { org: OrgSummary }) {
  const { untilRef, untilError, untilUnread, clearUntil } = useUntilDate();
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const {
    identity, act, q, setQ, debounced, members, people, morePeople, wide, grantee, setGrantee, granteeSearch, roles, why, setWhy, confirm, setConfirm,
    granting, setGranting, grant, setGrant, revoke, setRevoke, cac, setCac, refresh, saveEdipi, rolesOf, run, send, sending,
  } = usePeople(org);
  // Each member's parts, the same in the table and in the phone list, so the two never offer different things.
  const personCell = (m: OrgMember) => (
    <>
      <span className="block font-medium text-ink">{personName(m)}{rolesOf(m.id).map((h) => <Badge key={h.role} tone="accent" className="ml-2">{roles.data?.catalog.roles[h.role].label}</Badge>)}</span>
      <span className="block text-xs text-ink-3">@{m.username}{m.edipi ? ' · CAC linked' : ''}{m.other_orgs ? ` · also in ${m.other_orgs} other Unit Instance${m.other_orgs === 1 ? '' : 's'}` : ''}</span>
    </>
  );
  const unitsOf = (m: OrgMember) => m.units.map((u) => <span key={u.unit_id} className="block"><span className="font-medium text-ink">{u.unit}</span>{u.billet ? `, ${u.billet}` : ''}{u.roles ? <span className="text-ink-3"> · {u.roles}</span> : ''}</span>);
  const signInOf = (m: OrgMember) => <>{m.last_login_at ? timeAgo(m.last_login_at) : 'never signed in'}<span className="block">{m.totp_enabled || m.passkeys ? 'second factor on' : <span className="text-warn">no second factor</span>}</span></>;
  const statusOf = (m: OrgMember) => (!m.active ? <Badge tone="bad">Off</Badge> : m.locked_until ? <Badge tone="warn" title={`Locked until ${formatStamp(m.locked_until)}`}>Locked</Badge> : <Badge tone="good">Active</Badge>);
  const actionsOf = (m: OrgMember) => (
    <>
      <Button size="xs" variant="ghost" onClick={() => setWhy(m)} aria-label={`Why can they? ${m.username}`}><HelpCircle className="h-3 w-3" />Why can they?</Button>
      {can('org.audit') && <Button size="xs" variant="ghost" asChild><Link to={`/${org.id}/audit?person=${encodeURIComponent(m.id)}`} aria-label={`Audit trail for ${m.username}`}><ScrollText className="h-3 w-3" aria-hidden />Audit trail</Link></Button>}
      {can('org.personnel') && <Button size="xs" variant="ghost" aria-label={`EDIPI for ${m.username}`} onClick={() => setCac({ member: m, edipi: m.edipi || '' })}><IdCard className="h-3 w-3" />EDIPI</Button>}
      {can('org.members') && m.id !== identity?.user.id && <>
        {m.locked_until && <Button size="xs" variant="ghost" aria-label={`Unlock ${m.username}`} onClick={() => setConfirm({ kind: 'unlock', member: m })}><Unlock className="h-3 w-3" />Unlock</Button>}
        <Button size="xs" variant="ghost" aria-label={`Sign out ${m.username}`} onClick={() => setConfirm({ kind: 'logout', member: m })}><LogOut className="h-3 w-3" />Sign out</Button>
        <Button size="xs" variant="ghost" className="text-bad" aria-label={`Remove ${m.username}`} onClick={() => setConfirm({ kind: 'remove', member: m })}><UserMinus className="h-3 w-3" />Remove</Button>
      </>}
    </>
  );

  return (
    <div className="space-y-4">
      {can('org.owners') || roles.data || readFailed(roles) ? (
        <Panel title="Unit Instance roles" subtitle="Who runs the Unit Instance. These roles manage its structure; none of them reads Marines’ records, and each lasts only while its holder is a member." action={can('org.owners') ? <Button size="sm" variant="primary" disabled={!roles.data} onClick={() => setGranting(true)}><UserPlus className="h-4 w-4" />Grant a role</Button> : undefined}>
          {roles.isPending ? <Skeleton className="h-24" /> : readFailed(roles) || !roles.data ? <Failed error={roles.error} retry={() => roles.refetch()} /> : !roles.data.holders.length ? <p className="text-sm text-ink-3">Nobody holds a Unit Instance role.</p> : (
            <div className="-mx-4 -mt-1">
              <Table label="Unit Instance roles" minWidth={620} head={<><th scope="col">Person</th><th scope="col" className="w-36">Role</th><th scope="col" className="w-40">Until</th><th scope="col" className="w-40">Granted by</th><th scope="col" className="relative w-24"><span className="sr-only">Actions</span></th></>}>
                {roles.data.holders.map((h) => (
                  <tr key={`${h.user_id}:${h.role}`}>
                    <td><span className="block font-medium text-ink">{personName(h)}</span>{(h.username || !h.member) && <span className="block text-xs text-ink-3">{[h.username && `@${h.username}`, !h.member && `${h.username ? 'n' : 'N'}o longer a member, so it confers nothing`].filter(Boolean).join(' · ')}</span>}</td>
                    <td><Badge tone={h.role === 'owner' ? 'accent' : 'neutral'}>{roles.data!.catalog.roles[h.role].label}</Badge></td>
                    <td className="text-xs text-ink-2">{h.expires_at ? <span className="inline-flex items-center gap-1"><CalendarClock className="h-3 w-3" />{new Date(h.expires_at).toLocaleDateString()}</span> : 'No end date'}</td>
                    <td className="text-xs text-ink-3">{h.granted_by_name || 'Vantage'} · {timeAgo(h.created_at)}</td>
                    <td className="text-right">{can('org.owners') && <Button size="xs" variant="ghost" onClick={() => setRevoke(h)}>Remove</Button>}</td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Panel>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search people" placeholder="Search by name or username…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
        <p role="status" aria-live="polite" className="text-xs text-ink-3">{!members.data ? '' : `${people.length} ${people.length === 1 ? 'person' : 'people'} shown${members.hasNextPage ? '; more follow' : ''}`}</p>
        {can('org.members') && <span className="flex flex-wrap gap-2 sm:ml-auto"><SignInDetails orgId={org.id} onDone={refresh} /><AccountImport orgId={org.id} onDone={refresh} /></span>}
      </div>
      {members.isPending ? <div className="card"><Skeleton className="h-64" /></div> : members.error && !members.data ? <div className="card"><EmptyState title="Could not load people" description={api.errorText(members.error)} action={<Button onClick={() => members.refetch()}>Retry</Button>} /></div> : !people.length ? <div className="card"><EmptyState icon={Users} title={debounced ? 'Nobody matches' : 'Nobody here yet'} description={debounced ? 'Try another name or username.' : 'Bring people in with a join code or invitation from a unit, or import a roster.'} /></div> : (
        <>
          {wide ? (
            <div className="card" style={{ overflow: 'hidden' }}>
              <Table label="People" minWidth={960} head={<><th scope="col">Person</th><th scope="col">Units and unit roles</th><th scope="col" className="w-32">Sign-in</th><th scope="col" className="w-24">Status</th><th scope="col" className="relative w-72"><span className="sr-only">Actions</span></th></>}>
                {people.map((m) => (
                  <tr key={m.id} id={personRow(m.id)} tabIndex={-1}>
                    <td>{personCell(m)}</td>
                    <td className="text-xs text-ink-2">{unitsOf(m)}</td>
                    <td className="text-xs text-ink-3">{signInOf(m)}</td>
                    <td>{statusOf(m)}</td>
                    <td className="text-right"><span className="flex flex-wrap justify-end gap-1">{actionsOf(m)}</span></td>
                  </tr>
                ))}
              </Table>
            </div>
          ) : (
            <ul className="card divide-y divide-line overflow-hidden p-0" aria-label="People">
              {people.map((m) => (
                <li key={m.id} id={personRow(m.id)} tabIndex={-1} className="space-y-1.5 px-4 py-3 focus-visible:-outline-offset-2">
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0 break-words">{personCell(m)}</div><div className="shrink-0">{statusOf(m)}</div></div>
                  <div className="text-xs text-ink-2">{unitsOf(m)}</div>
                  <div className="text-xs text-ink-3">{signInOf(m)}</div>
                  <div className="flex flex-wrap gap-1">{actionsOf(m)}</div>
                </li>
              ))}
            </ul>
          )}
          {members.isFetchNextPageError && <p className="text-sm text-bad" role="alert">More people could not load. {api.errorText(members.error)}</p>}
          {members.hasNextPage && (
            <div className="flex justify-center">
              <Button onClick={morePeople} loading={members.isFetchingNextPage}>{members.isFetchNextPageError ? 'Try again' : 'Show more'}</Button>
            </div>
          )}
        </>
      )}
      <p className="text-xs text-ink-3">A forgotten password or a lost authenticator is Vantage support’s to reset, because an account can belong to more than one Unit Instance. You can unlock a member and sign them out; they reset their own password from the sign-in page.</p>

      <WhyDialog orgId={org.id} member={why} onClose={() => setWhy(null)} />
      <Dialog open={Boolean(cac)} onOpenChange={(o) => { if (!o) setCac(null); }} title={`EDIPI for ${cac?.member.username}`} description="The ten-digit DoD ID on their card. Certificate sign-in finds the account by it. Leave it empty to unlink." size="sm"
        footer={<><Button variant="ghost" onClick={() => setCac(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={Boolean(cac?.edipi.trim()) && !/^\d{10}$/.test(cac?.edipi.trim() || '')} onClick={saveEdipi}>Save</Button></>}>
        <Field label="EDIPI" hint="Ten digits"><Input autoFocus inputMode="numeric" autoComplete="off" maxLength={10} className="mono" value={cac?.edipi ?? ''} onChange={(e) => setCac((c) => (c ? { ...c, edipi: e.target.value.replace(/\D/g, '') } : c))} /></Field>
      </Dialog>
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} danger={confirm?.kind === 'remove'}
        title={confirm?.kind === 'remove' ? `Take ${confirm ? personName(confirm.member) : ''} out of the Unit Instance?` : confirm?.kind === 'unlock' ? 'Unlock this account?' : 'Sign them out everywhere?'}
        body={confirm?.kind === 'remove' ? 'They leave every unit of the Unit Instance: their unit roles and Unit Instance roles end, the work they held is released, and what they shared stays with the units. Their account and their own records stay theirs.' : confirm?.kind === 'unlock' ? 'The failed-attempt lock is lifted now.' : 'Every open session ends. Nothing else changes.'}
        confirmLabel={confirm?.kind === 'remove' ? 'Remove' : confirm?.kind === 'unlock' ? 'Unlock' : 'Sign out'} onConfirm={run} />
      <ConfirmDialog open={Boolean(revoke)} onOpenChange={(o) => { if (!o) setRevoke(null); }} title={`Remove ${revoke ? personName(revoke) : ''} as ${revoke ? roles.data?.catalog.roles[revoke.role].label : ''}?`} body="They are signed out and the role ends now. A Unit Instance always keeps at least one Lead Unit Manager." confirmLabel="Remove"
        onConfirm={async () => { if (revoke) await act('Role removed.', () => api.orgRevokeRole(org.id, revoke.user_id, revoke.role), refresh); }} />
      <Dialog open={granting} onOpenChange={(o) => { setGranting(o); if (!o) { setGrantee(null); clearUntil(); } }} title="Grant a Unit Instance role" size="sm" description="To a member of the Unit Instance. Another Lead Unit Manager grants your own."
        footer={<><Button variant="ghost" onClick={() => { setGranting(false); setGrantee(null); clearUntil(); }}>Cancel</Button><Button variant="primary" loading={sending} disabled={!grantee} onClick={async () => {
          if (!grantee || untilUnread()) return;
          const r = await send('Role granted. They are told, and pick it up at their next sign-in.', () => api.orgGrantRole(org.id, { user_id: grantee.id, role: grant.role, expires_at: endOfDay(grant.until) }), refresh);
          if (r) { setGranting(false); setGrantee(null); setGrant({ role: 'admin', until: '' }); }
        }}>Grant</Button></>}>
        <div className="space-y-3">
          {grantee ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
              <span className="font-medium text-ink">{grantee.name}</span>
              <Button size="xs" variant="ghost" aria-label={`Change from ${grantee.name} to someone else`} onClick={() => setGrantee(null)}>Change</Button>
            </div>
          ) : <PersonPicker search={granteeSearch} label="Person" hint="An active member" onChoose={(p) => setGrantee({ id: p.id, name: p.name })} />}
          <Field label="Role"><Select value={grant.role} onValueChange={(v) => setGrant({ ...grant, role: v as OrgRoleKey })} options={Object.entries(roles.data?.catalog.roles ?? {}).map(([key, r]) => ({ value: key, label: r.label }))} /></Field>
          <p className="text-xs text-ink-3">{roles.data?.catalog.roles[grant.role]?.description}</p>
          <Field label="Until" hint="optional: for an acting billet or a leave period" error={untilError}><Input ref={untilRef} type="date" value={grant.until} min={localTomorrow()} onChange={(e) => { clearUntil(); setGrant({ ...grant, until: e.target.value }); }} /></Field>
        </div>
      </Dialog>
    </div>
  );
}

/** "Why can they?": every grant behind a member's authority in the organization's units. */
export function WhyDialog({ orgId, member, onClose }: { orgId: string; member: { id: string; first_name: string; last_name: string; rank_abbr?: string | null } | null; onClose: () => void }) {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['org', orgId, 'why', member?.id], queryFn: () => withSudo(() => api.orgWhy(orgId, member!.id)), enabled: Boolean(member), retry: false,
  });
  return (
    <Dialog open={Boolean(member)} onOpenChange={(o) => { if (!o) onClose(); }} size="lg" title={member ? `Why can ${personName({ ...member, rank_abbr: member.rank_abbr ?? null })} do what they can?` : ''}
      description="Every grant behind their authority, unit by unit: the role and where it was granted, authority reaching down the chain, unit leadership, Unit Instance administration and Vantage access, each with its end date.">
      {isPending ? <Skeleton className="h-40" /> : readFailed({ data, error }) ? <PartFailed error={error} retry={() => refetch()} /> : (
        <div className="space-y-3">
          {data!.orgRoles.length > 0 && <p className="text-sm text-ink-2">Unit Instance roles: {data!.orgRoles.map((r) => `${r.label}${r.expires_at ? ` until ${new Date(r.expires_at).toLocaleDateString()}` : ''}`).join(', ')}.</p>}
          <WhyList units={data!.units} />
        </div>
      )}
    </Dialog>
  );
}

export function VantageAccess({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const { data, isPending, error, refetch } = useOrg(org.id, 'access', () => api.orgAccess(org.id));
  const act = useAct();
  const [deciding, setDeciding] = useState<{ grant: AccessGrant; approve: boolean; note: string } | null>(null);
  const [send, sending] = usePendingAct(Boolean(deciding));
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  const pending = data.grants.filter((g) => g.status === 'pending');
  const active = data.grants.filter((g) => g.status === 'active');
  const past = data.grants.filter((g) => g.status !== 'pending' && g.status !== 'active');
  const hours = (m: number) => (m >= 60 ? `${Math.round(m / 6) / 10} hours` : `${m} minutes`);
  return (
    <div className="space-y-4">
      <Panel title="Waiting on you" subtitle="Approving opens your units and the work shared with them to this person, read-only, for the time shown. Never member detail, never private entries, never changes.">
        {!pending.length ? <p className="text-sm text-ink-3">No request is waiting.</p> : <ul className="divide-y divide-line">{pending.map((g) => (
          <li key={g.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <span className="min-w-0"><span className="block font-medium text-ink">{g.staff_name}, Vantage support · for {hours(g.minutes)}</span><span className="block text-sm text-ink-2">“{g.reason}”</span><span className="block text-2xs text-ink-3">asked {timeAgo(g.requested_at)} · lapses unanswered after a day</span></span>
            {can('org.access') && <span className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => setDeciding({ grant: g, approve: false, note: '' })}>Deny</Button><Button size="sm" variant="primary" onClick={() => setDeciding({ grant: g, approve: true, note: '' })}>Approve</Button></span>}
          </li>
        ))}</ul>}
      </Panel>
      <Panel title="Open now">
        {!active.length ? <p className="text-sm text-ink-3">Nobody from Vantage can see inside your Unit Instance.</p> : <ul className="divide-y divide-line">{active.map((g) => (
          <li key={g.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <span className="min-w-0"><span className="block font-medium text-ink">{g.staff_name} · ends {remaining(g.expires_at)}</span><span className="block text-sm text-ink-2">“{g.reason}”</span><span className="block text-2xs text-ink-3">{g.decided_by_name ? `approved by ${g.decided_by_name}` : 'began at once, as your settings allow'}</span></span>
            {can('org.access') && <Button size="sm" variant="danger" onClick={() => act('Access ended.', () => api.orgRevokeAccess(org.id, g.id), () => refetch())}>End now</Button>}
          </li>
        ))}</ul>}
      </Panel>
      <Panel title="History" subtitle="Every request, decision and end is also in your audit trail.">
        {!past.length ? <p className="text-sm text-ink-3">None yet.</p> : (
          <div className="-mx-4 -mt-1"><Table label="Vantage access history" minWidth={640} head={<><th scope="col">Who and why</th><th scope="col" className="w-44">Outcome</th><th scope="col" className="w-32">When</th></>}>
            {past.map((g) => <tr key={g.id}><td><span className="block text-sm text-ink">{g.staff_name}</span><span className="block text-xs text-ink-3">{g.reason}</span></td><td><Badge tone={ACCESS_TONE[g.status]}>{ACCESS_LABEL[g.status]}</Badge>{g.decided_by_name ? <span className="mt-0.5 block text-2xs text-ink-3">by {g.decided_by_name}</span> : null}</td><td className="text-xs text-ink-3">{timeAgo(g.ended_at || g.decided_at || g.requested_at)}</td></tr>)}
          </Table></div>
        )}
      </Panel>
      <Dialog open={Boolean(deciding)} onOpenChange={(o) => { if (!o) setDeciding(null); }} size="sm" title={deciding?.approve ? `Let ${deciding.grant.staff_name} look, for ${hours(deciding.grant.minutes)}?` : 'Deny this request?'}
        description={deciding?.approve ? 'Read-only: your units and the work shared with them. You can end it at any time.' : 'Vantage support is told. They can ask again.'}
        footer={<><Button variant="ghost" onClick={() => setDeciding(null)}>Cancel</Button><Button variant={deciding?.approve ? 'primary' : 'danger'} loading={sending} onClick={async () => { if (!deciding) return; const r = await send(deciding.approve ? 'Approved.' : 'Denied.', () => api.orgDecideAccess(org.id, deciding.grant.id, deciding.approve, deciding.note || undefined), () => refetch()); if (r) setDeciding(null); }}>{deciding?.approve ? 'Approve' : 'Deny'}</Button></>}>
        {deciding && <Field label="Note" hint="optional; Vantage support reads it"><Textarea rows={2} value={deciding.note} onChange={(e) => setDeciding({ ...deciding, note: e.target.value })} maxLength={500} placeholder={deciding.approve ? 'Only look at September.' : 'Call the S-6 instead.'} /></Field>}
      </Dialog>
    </div>
  );
}

/** The Unit Instance's trail, filtered and paged on the server, with a unit filter (ADR-0012). */
export function AuditTrail({ orgId }: { orgId: string }) {
  const units = useOrg(orgId, 'units', () => api.orgUnits(orgId));
  return (
    <SharedAuditTrail
      queryKey={['org', orgId]}
      load={(f) => api.orgAudit(orgId, f)}
      exportUrl={(f, format) => api.orgAuditExportUrl(orgId, f, format)}
      fileStem={`vantage-${orgId.toLowerCase()}-audit`}
      units={(units.data?.units ?? []).map((u) => ({ id: u.id, name: u.short_name || u.name }))}
      empty="Nothing recorded yet."
    />
  );
}

// Settings

/**
 * Each of a Unit Instance's settings' history, as a history table or a "History" control reads it (ADR-0053). Given the
 * reader's permissions there, a change the reader may undo offers Put back (ADR-0074).
 */
export const orgHistory = (orgId: string, q: api.SettingHistoryFilter, permissions?: readonly string[]): HistorySource => ({
  queryKey: ['org', orgId, q.setting ?? null, q.prefix ?? null, q.item ?? null],
  load: (before) => api.orgSettingHistory(orgId, { ...q, before }),
  restore: permissions ? { scope: 'org', holds: (p) => permissions.includes(p), put: (changeId) => api.orgRestoreSetting(orgId, changeId) } : undefined,
});

export function useOrgLatest(orgId: string, settings: readonly string[]) {
  return useQuery({ queryKey: [LATEST_KEY, 'org', orgId, settings.join(',')], queryFn: () => withSudo(() => api.orgLatestChanges(orgId, settings)), retry: false });
}

const NAME_SETTINGS = ['name', 'shortName', 'vantageAccess', 'welcomeMessage'] as const;

export function Settings({ org, extra }: { org: OrgSummary; extra?: React.ReactNode }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const { data, isPending, error, refetch } = useOrg(org.id, 'overview', () => api.orgOverview(org.id));
  const latest = useOrgLatest(org.id, NAME_SETTINGS);
  const qc = useQueryClient();
  const toast = useToast();
  const refreshHistory = useHistoryRefresh();
  const drafts = orgDraftSource(org.id);
  const draft = useDraftSetting(drafts);
  const [access, setAccess] = useState<'approval' | 'notify' | null>(null);
  if (isPending) return <Skeleton className="h-64" />;
  if (!data) return <Failed error={error} retry={() => refetch()} />;
  const last = latest.data?.latest ?? {};
  const after = () => { void refetch(); refreshHistory(); void qc.invalidateQueries({ queryKey: keys.me }); };
  // What a save answered shows at once, not the value before it until the page has been read again.
  const show = (saved: Partial<OrgOverview>) => qc.setQueryData<OrgOverview>(['org', org.id, 'overview'], (was) => was && { ...was, ...saved });
  // Inline fields keep a refusal beside them, so these throw instead of toasting.
  const saveName = (patch: Record<string, unknown>, label: string) => async () => { show({ organization: await withSudo(() => api.orgUpdate(org.id, patch)) }); toast.success(`${label} saved.`); after(); };
  const vantageAccess = access ?? data.organization.settings.vantageAccess;
  const setVantageAccess = async (next: 'approval' | 'notify') => {
    setAccess(next);
    try { show({ organization: await withSudo(() => api.orgUpdate(org.id, { settings: { vantageAccess: next } })) }); setAccess((now) => (now === next ? null : now)); toast.success('Saved.'); after(); }
    catch (e) { setAccess(null); toast.error(api.errorText(e)); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Name" subtitle={can('org.settings') ? 'Save puts a change in force at once; Save as draft holds it until the drafts are published. Its history keeps what it replaced' : undefined}>
        <div className="divide-y divide-line">
          <InlineSetting label="Unit Instance name" hint="Also the name of its top unit." value={data.organization.name} maxLength={120} editable={can('org.settings')}
            onSave={(v) => saveName({ name: v }, 'Name')()} onDraft={(v) => draft('name', v, 'Name')} note={<DraftNote source={drafts} setting="name" />}
            lastChange={last.name} history={orgHistory(org.id, { setting: 'name' }, org.permissions)} />
          <InlineSetting label="Short name" value={data.organization.short_name || ''} emptyLabel="None" maxLength={40} editable={can('org.settings')}
            onSave={(v) => saveName({ short_name: v || null }, 'Short name')()} onDraft={(v) => draft('shortName', v || null, 'Short name')} note={<DraftNote source={drafts} setting="shortName" />}
            lastChange={last.shortName} history={orgHistory(org.id, { setting: 'shortName' }, org.permissions)} />
        </div>
      </Panel>
      <Panel title="Welcome message" subtitle="Shown to the Unit Instance’s members at the top of Today, until it changes. Each person may hide it; a changed one shows again">
        <InlineSetting label="Welcome message" hint={`Plain text, kept as typed with its line breaks: where to start, and who to ask. Up to ${WELCOME_MESSAGE_MAX} characters; blank shows none. Vantage staff are not shown it.`}
          value={data.welcomeMessage} multiline rows={5} maxLength={WELCOME_MESSAGE_MAX} emptyLabel="None" editable={can('org.settings')}
          onSave={async (v) => { show({ welcomeMessage: (await withSudo(() => api.orgSetWelcome(org.id, v))).message }); toast.success('Welcome message saved.'); after(); }}
          onDraft={(v) => draft('welcomeMessage', v, 'Welcome message')} note={<DraftNote source={drafts} setting="welcomeMessage" />}
          lastChange={last.welcomeMessage} history={orgHistory(org.id, { setting: 'welcomeMessage' }, org.permissions)} />
      </Panel>
      <Panel title="Vantage access" subtitle="When Vantage support needs to look inside your Unit Instance to fix something.">
        <Switch checked={vantageAccess === 'approval'} disabled={!can('org.owners')} onChange={(v) => void setVantageAccess(v ? 'approval' : 'notify')}
          label="Ask a Lead Unit Manager first" description={vantageAccess === 'approval' ? 'Support asks; nothing opens until a Lead Unit Manager approves. Recommended.' : 'Support may look at once, read-only, and your Lead Unit Managers are told and can end it.'} />
        {!can('org.owners') && <p className="mt-2 text-xs text-ink-3">Only a Lead Unit Manager changes this.</p>}
        <LastChanged change={last.vantageAccess} className="mt-2 text-xs text-ink-3" />
        <HistoryDisclosure subject="Vantage access" {...orgHistory(org.id, { setting: 'vantageAccess' }, org.permissions)} />
      </Panel>
      <Panel title="Your units on Vantage" subtitle="Members bring their own account and keep it when they move.">
        <p className="text-sm text-ink-2">Your Unit Instance’s records are kept apart from every other Unit Instance’s on this Vantage deployment. Vantage staff see your Unit Instance as a name and its counts; anything more opens only through Vantage access, above.</p>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-3"><IdCard className="h-3.5 w-3.5" />To close the Unit Instance or recover a lost Lead Unit Manager account, contact Vantage support.</p>
      </Panel>
      {extra}
      <Panel title="Every change" subtitle="The name, Vantage access, work and report settings and announcements, newest first" className="lg:col-span-2">
        <HistoryTable label="Unit Instance settings history" {...orgHistory(org.id, {}, org.permissions)} />
      </Panel>
    </div>
  );
}

/** The Unit Instance's own announcements, shown to its members in the app and in this console (ADR-0053). */
export function Announcements({ org }: { org: OrgSummary }) {
  const source: AnnouncementSource = {
    key: ['org', org.id],
    list: () => api.orgAnnouncements(org.id),
    post: (body) => api.orgPostAnnouncement(org.id, body),
    edit: (id, body) => api.orgEditAnnouncement(org.id, id, body),
    withdraw: (id) => api.orgWithdrawAnnouncement(org.id, id),
    history: orgHistory(org.id, { setting: 'announcement' }),
  };
  return <AnnouncementsConsole source={source} canEdit={org.permissions.includes('org.settings')} audience={`the members of ${org.name}, in the app and in this console`}
    readOnly="Lead Unit Managers and Unit Managers post announcements to the Unit Instance." />;
}
