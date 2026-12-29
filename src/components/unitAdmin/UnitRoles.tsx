import { useMemo, useRef, useState } from 'react';
import { CalendarClock, Save, Shield, UserPlus } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, NumberInput, Select, Skeleton, Textarea, useRefusal } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { QueryFailure } from '@/components/QueryFailure';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { localTomorrow } from '@/lib/calendar';
import { readFailed } from '@/lib/loadState';
import { endOfDay, personName } from '@/lib/tenancy';
import { usePending } from '@/lib/useAct';
import { useUntilDate } from '@/lib/useUntilDate';
import { cn } from '@/lib/utils';
import { PERMISSIONS, PERMISSION_LIST, RECORD_READING_BITS, ROLE_TEMPLATE, listPermissions, namedTooLate } from '../../../shared/permissions';
import { typedNumber } from '../../../shared/typedNumber';
import type { Role } from '../../../shared/types';
import type { UnitRoleHolder } from '../../../shared/api/orgs';

/** Someone who holds a role, and until when if it ends. */
export type RoleHolder = Pick<UnitRoleHolder, 'user_id' | 'first_name' | 'last_name'> & { rank_abbr?: string | null; expires_at?: string | null };
/** A role as its reader sees it: whether they may change it and, where they may see that, who holds it. */
export type ShownRole = Role & { editable: boolean; holders?: RoleHolder[] };
/** A member of the unit who may be granted one of its roles. */
export interface RoleCandidate { id: string; username?: string; first_name: string; last_name: string; rank_abbr?: string | null }

type RoleDraft = { id?: string; key?: string | null; is_default?: number; name: string; description: string; color: string; position: string; permissions: number; positionError?: string; folded?: boolean };
/**
 * A role's position as typed, from 0 to the `highest` the reader may give. One that cannot be read is said at the field
 * and never saved as 0, which is a position of its own: the bottom of the order, where the role stops reaching the units
 * beneath.
 */
function readPosition(typed: string, highest: number): { value: number } | { error: string } {
  const read = typedNumber(typed);
  if (!read.ok) return { error: read.error };
  if (read.value == null) return { error: 'Required.' };
  return Number.isInteger(read.value) && read.value >= 0 && read.value <= highest ? { value: read.value } : { error: `Position must be a whole number from 0 to ${highest}.` };
}
const COLOR = '#6b7a8f';
const fixed = (r: { is_default?: number; key?: string | null }) => Boolean(r.is_default) || r.key === 'unit-leader';

/**
 * One unit's roles (ADR-0081): what each allows there and, where the reader may see it, who holds it, with a new role,
 * an edit, a deletion, a grant and a removal for whoever may. The Unit Manager console shows it for any unit of the Unit
 * Instance and a unit's Roles page for the unit in view, so the two cannot drift. The server decides every change, and
 * asks for the password again where it wants it; this offers what the server says the reader may do.
 */
export function UnitRolesManager({ roles, unitId, refresh, canCreate, canGrant = false, candidates = [], candidatesRead, position, picker, note }: {
  /** Every role the reader was given; those of `unitId` are shown. */
  roles: ShownRole[];
  unitId: string;
  /** Reads the roles again after a change. */
  refresh: () => void;
  canCreate: boolean;
  /** Whether the reader may grant the unit's roles and take them away. */
  canGrant?: boolean;
  /** The unit's members, to grant a role to. */
  candidates?: RoleCandidate[];
  /** The read `candidates` came from, where it is not the page's own: until it is answered, nobody is offered. */
  candidatesRead?: { data: unknown; error: unknown; isPending: boolean; refetch: () => unknown };
  /** The reader's own position in the unit: they manage the roles beneath it, and a new role starts below it. */
  position?: number;
  /** Controls above the roles, such as the choice of unit. */
  picker?: React.ReactNode;
  /** What the explanation adds where it is shown. */
  note?: React.ReactNode;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<RoleDraft | null>(null);
  const form = useRef<HTMLDivElement | null>(null);
  const refuse = useRefusal(form, toast.error);
  const [saveDuring, saving] = usePending(Boolean(editing));
  const [deleting, setDeleting] = useState<ShownRole | null>(null);
  const [granting, setGranting] = useState<{ role: ShownRole; userId: string; until: string } | null>(null);
  const [grantDuring, adding] = usePending(Boolean(granting));
  const { untilRef, untilError, untilUnread, clearUntil } = useUntilDate();
  const [revoking, setRevoking] = useState<{ role: ShownRole; userId: string; name: string } | null>(null);
  const groups = useMemo(() => [...new Set(PERMISSION_LIST.map((p) => p.group))], []);
  const shown = roles.filter((r) => r.unit_id === unitId);
  // Whose roles the reader may give and take back: never the default role or the leader's, and, where the reader's own
  // position is known (a unit's Roles page), only the roles beneath it, as the server holds.
  const mayGrant = (r: ShownRole) => canGrant && !fixed(r) && (position == null || r.position < position);
  const highest = position == null ? 99 : Math.max(0, position - 1);
  const act = async <T,>(done: string, fn: () => Promise<T>): Promise<T | null> => {
    try { const r = await fn(); toast.success(done); refresh(); return r; } catch (e) { toast.error(api.errorText(e)); return null; }
  };
  const save = () => saveDuring(async (here) => {
    if (!editing) return;
    const at = readPosition(editing.position, highest);
    // The fold opens on a position that is refused, so the field and what is wrong with it are seen.
    if ('error' in at) { setEditing({ ...editing, positionError: at.error, folded: false }); refuse(at.error); return; }
    const body = { unit_id: unitId, name: editing.name, description: editing.description || null, color: editing.color || null, position: at.value, permissions: editing.permissions };
    const r = await act('Role saved.', () => (editing.id ? api.updateRole(editing.id, body) : api.createRole(body)));
    if (!r) return;
    if ('sessionsRevoked' in r && r.sessionsRevoked) toast.info(`${r.sessionsRevoked} session${r.sessionsRevoked === 1 ? '' : 's'} signed out so the change applies.`);
    if (here()) setEditing(null);
  });
  const toggle = (bit: number) => setEditing((e) => (e ? { ...e, permissions: e.permissions & bit ? e.permissions & ~bit : e.permissions | bit } : e));
  const fresh = (): RoleDraft => ({ name: '', description: '', color: COLOR, position: String(position == null ? 20 : Math.max(0, position - 10)), permissions: ROLE_TEMPLATE[1].permissions });
  const draftOf = (r: ShownRole): RoleDraft => ({ id: r.id, key: r.key, is_default: r.is_default, name: r.name, description: r.description || '', color: r.color || COLOR, position: String(r.position), permissions: r.permissions });
  // What the role being edited names now, as saved: a permission a role must name is settled when the role is made.
  const saved = editing?.id ? shown.find((r) => r.id === editing.id)?.permissions ?? null : null;

  return (
    <div className="space-y-3">
      {(picker || canCreate) && (
        <div className="flex flex-wrap items-end gap-2">
          {picker}
          {canCreate && <Button className="ml-auto" variant="primary" onClick={() => setEditing(fresh())}><Shield className="h-4 w-4" />New role</Button>}
        </div>
      )}
      <p className="text-xs text-ink-3">A unit role’s permissions apply in its unit and the units beneath it, never above it.{note ? <> {note}</> : null}</p>
      {!shown.length ? <div className="card"><EmptyState icon={Shield} title="No roles in this unit" /></div> : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {shown.map((r) => (
            <article key={r.id} className="card p-4" aria-label={r.name}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2"><span className="badge-dot h-3 w-3" style={{ backgroundColor: r.color || COLOR }} aria-hidden /><h3 className="text-base font-semibold text-ink">{r.name}</h3>{r.is_default ? <Badge>Default</Badge> : null}{r.key === 'unit-leader' ? <Badge tone="accent">Leader</Badge> : null}</div>
                <span className="fig text-xs text-ink-3">position {r.position}</span>
              </div>
              {r.description && <p className="mt-1 text-sm text-ink-2">{r.description}</p>}
              <ul className="mt-2 flex flex-wrap gap-1" aria-label={`${r.name} permissions`}>{listPermissions(r.permissions).map((k) => <li key={k}><Badge tone={k === 'ADMINISTRATOR' ? 'bad' : 'neutral'}>{PERMISSION_LIST.find((p) => p.key === k)?.label}</Badge></li>)}</ul>
              {r.holders && <>
                <p className="mt-3 text-xs font-semibold text-ink-2">Held by</p>
                {!r.holders.length ? <p className="text-xs text-ink-3">Nobody.</p> : r.is_default ? <p className="text-xs text-ink-3">Every member of the unit.</p> : (
                  <ul className="mt-1 space-y-1">{r.holders.map((h) => (
                    <li key={h.user_id} className="flex items-center justify-between gap-2 text-xs"><span className="text-ink">{personName(h)}{h.expires_at ? <span className="ml-1 inline-flex items-center gap-1 text-ink-3"><CalendarClock className="h-3 w-3" aria-hidden />until {new Date(h.expires_at).toLocaleDateString()}</span> : null}</span>
                      {mayGrant(r) && <Button size="xs" variant="ghost" aria-label={`Remove ${r.name} from ${personName(h)}`} onClick={() => setRevoking({ role: r, userId: h.user_id, name: personName(h) })}>Remove</Button>}</li>
                  ))}</ul>
                )}
              </>}
              {(r.editable || mayGrant(r)) && (
                <div className="mt-3 flex flex-wrap items-center justify-end gap-1 border-t border-line pt-2">
                  {/* The one thing most people come here to do, so it is a button with its name on it, set apart from Edit and Delete. */}
                  {mayGrant(r) && <Button size="xs" className="mr-auto" aria-label={`Add person to ${r.name}`} onClick={() => setGranting({ role: r, userId: '', until: '' })}><UserPlus className="h-3 w-3" />Add person</Button>}
                  {r.editable && <Button size="xs" variant="ghost" aria-label={`Edit ${r.name}`} onClick={() => setEditing(draftOf(r))}>Edit</Button>}
                  {r.editable && !fixed(r) && <Button size="xs" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>Delete</Button>}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} title={editing?.id ? `Edit ${editing.name}` : 'New role'} description="Changing a role’s permissions signs out everyone who holds it, so the change applies at once."
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={saving} disabled={!editing?.name.trim()} onClick={save}><Save className="h-4 w-4" />Save role</Button></>}>
        {editing && (
          <div ref={form} className="space-y-3">
            <Field label="Name" required><Input value={editing.name} maxLength={60} disabled={fixed(editing)} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            {/* Position and colour are rarely changed, so they wait under a fold: a new role takes the next position down. */}
            <details className="rounded-md border border-line px-3 py-2" open={editing.folded === false} onToggle={(e) => { const folded = !e.currentTarget.open; setEditing((x) => (x ? { ...x, folded } : x)); }}>
              <summary className="cursor-pointer text-sm font-medium text-ink">Position and colour</summary>
              <p className="mt-1 text-xs text-ink-3">A role manages the roles below its position. Leave it as it is unless the order is wrong.</p>
              <div className="mt-2 flex flex-wrap gap-3">
              <Field label="Position" hint={`0 to ${highest}`} error={editing.positionError}><NumberInput min={0} max={99} className="w-20" value={editing.position} onChange={(e) => setEditing({ ...editing, position: e.target.value, positionError: undefined })} /></Field>
              <Field label="Color"><input type="color" className="h-9 w-12 cursor-pointer rounded-md border border-line bg-surface" value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} aria-label="Role color" /></Field>
              </div>
            </details>
            <Field label="Description"><Textarea rows={2} maxLength={300} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-1.5"><span className="text-xs text-ink-3">Start from:</span>{ROLE_TEMPLATE.filter((t) => !t.owner).map((t) => <button key={t.key} type="button" className="rounded-full border border-line px-2 py-0.5 text-2xs hover:border-line-strong" onClick={() => setEditing({ ...editing, permissions: t.permissions })}>{t.name}</button>)}</div>
            {groups.map((g) => (
              <fieldset key={g}><legend className="eyebrow mb-1.5">{g}</legend><div className="space-y-1">{PERMISSION_LIST.filter((p) => p.group === g).map((p) => {
                const late = namedTooLate(PERMISSIONS[p.key], saved);
                return (
                  <label key={p.key} className={cn('flex items-start gap-2 rounded-md px-2 py-1.5', late ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-surface-2', p.dangerous && 'border border-bad/30')}>
                    <input type="checkbox" className="mt-1" checked={Boolean(editing.permissions & PERMISSIONS[p.key])} disabled={late} onChange={() => toggle(PERMISSIONS[p.key])} />
                    <span><span className="block text-sm font-medium text-ink">{p.label}{PERMISSIONS[p.key] & RECORD_READING_BITS ? <span className="ml-1 text-2xs font-normal text-warn">reads records</span> : null}</span><span className="block text-xs text-ink-3">{p.hint}</span>{late && <span className="block text-xs text-ink-2">Not for a role that exists. Make a new role that names it.</span>}</span>
                  </label>
                );
              })}</div></fieldset>
            ))}
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => { if (!o) setDeleting(null); }} title={`Delete the ${deleting?.name} role?`} body="Everyone who holds it loses those permissions and is signed out."
        onConfirm={async () => { if (deleting) await act('Role deleted.', () => api.deleteRole(deleting.id)); }} />
      <ConfirmDialog open={Boolean(revoking)} onOpenChange={(o) => { if (!o) setRevoking(null); }} title={`Remove ${revoking?.role.name} from ${revoking?.name}?`} body="They are signed out and the role ends now." confirmLabel="Remove"
        onConfirm={async () => { if (revoking) await act('Role removed.', () => api.revokeRole(revoking.userId, revoking.role.id)); }} />
      <Dialog open={Boolean(granting)} onOpenChange={(o) => { if (!o) { setGranting(null); clearUntil(); } }} size="sm" title={`Add a person to ${granting?.role.name}`} description="To a member of this unit. It applies at once, and they stay signed in."
        footer={<><Button variant="ghost" onClick={() => { setGranting(null); clearUntil(); }}>Cancel</Button><Button variant="primary" loading={adding} disabled={!granting?.userId} onClick={() => grantDuring(async (here) => {
          if (!granting || untilUnread()) return;
          if (await act('Role granted.', () => api.grantRole(granting.userId, { role_id: granting.role.id, unit_id: granting.role.unit_id, expires_at: endOfDay(granting.until) })) && here()) setGranting(null);
        })}>Add</Button></>}>
        {granting && (
          <div className="space-y-3">
            {candidatesRead?.isPending ? <Skeleton className="h-16" /> : candidatesRead && readFailed(candidatesRead) ? <QueryFailure error={candidatesRead.error} onRetry={() => { candidatesRead.refetch(); }} what="The members" className="" />
              : <Field label="Member"><Select value={granting.userId} onValueChange={(v) => setGranting({ ...granting, userId: v })} placeholder="Choose a member" options={candidates.filter((m) => !(granting.role.holders ?? []).some((h) => h.user_id === m.id)).map((m) => ({ value: m.id, label: m.username ? `${personName(m)} (@${m.username})` : personName(m) }))} /></Field>}
            <Field label="Until" hint="optional: an acting billet or a leave period, up to a year" error={untilError}><Input ref={untilRef} type="date" min={localTomorrow()} value={granting.until} onChange={(e) => { clearUntil(); setGranting({ ...granting, until: e.target.value }); }} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}
