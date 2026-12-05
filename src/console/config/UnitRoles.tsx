import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Save, Shield, UserPlus } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, NumberInput, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { cn } from '@/lib/utils';
import { endOfDay, personName, type OrgSummary } from '@/lib/tenancy';
import { PERMISSIONS, PERMISSION_LIST, RECORD_READING_BITS, ROLE_TEMPLATE, listPermissions, namedTooLate, type OrgPermission } from '../../../shared/permissions';
import type { UnitRole } from '../../../shared/api/orgs';
import { Failed, useAct, useOrg } from '../sections';
import { localTomorrow, unitOptions, useUnitMembers, useUnits } from './common';

// Unit roles

type RoleDraft = { id?: string; is_default?: number; name: string; description: string; color: string; position: number; permissions: number };

export function UnitRoles({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const { data, isPending, error, refetch } = useOrg(org.id, 'unit-roles', () => api.orgUnitRoles(org.id));
  const units = useUnits(org.id);
  const [unitId, setUnitId] = useState('');
  const members = useUnitMembers(org, unitId || org.root_unit_id || (units.data?.units ?? []).find((u) => u.active)?.id || '');
  const [editing, setEditing] = useState<RoleDraft | null>(null);
  const [deleting, setDeleting] = useState<UnitRole | null>(null);
  const [granting, setGranting] = useState<{ role: UnitRole; userId: string; until: string } | null>(null);
  const [revoking, setRevoking] = useState<{ role: UnitRole; userId: string; name: string } | null>(null);
  const groups = useMemo(() => [...new Set(PERMISSION_LIST.map((p) => p.group))], []);
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', org.id] });
  if (isPending || units.isPending) return <Skeleton className="h-64" />;
  if (error || !data) return <Failed error={error} retry={() => refetch()} />;
  const active = (units.data?.units ?? []).filter((u) => u.active);
  const shownUnit = unitId || org.root_unit_id || active[0]?.id || '';
  const roles = data.roles.filter((r) => r.unit_id === shownUnit);
  const fixed = (r: UnitRole) => Boolean(r.is_default) || r.key === 'unit-leader';
  const save = async () => {
    if (!editing) return;
    const body = { unit_id: shownUnit, name: editing.name, description: editing.description || null, color: editing.color || null, position: Number(editing.position) || 0, permissions: editing.permissions };
    const r = await act('Role saved.', () => (editing.id ? api.updateRole(editing.id, body) : api.createRole(body)), refresh);
    if (r) { if ('sessionsRevoked' in r && r.sessionsRevoked) toast.info('Everyone who holds it was signed out so the change applies.'); setEditing(null); }
  };
  const toggle = (bit: number) => setEditing((e) => (e ? { ...e, permissions: e.permissions & bit ? e.permissions & ~bit : e.permissions | bit } : e));
  const unitPeople = (members.data?.members ?? []).filter((m) => m.active && m.units.some((u) => u.unit_id === shownUnit));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Unit" className="w-64"><Select aria-label="Unit" value={shownUnit} onValueChange={setUnitId} options={unitOptions(active)} /></Field>
        {can('org.roles') && <Button className="ml-auto" variant="primary" onClick={() => setEditing({ name: '', description: '', color: '#6b7a8f', position: 20, permissions: ROLE_TEMPLATE[1].permissions })}><Shield className="h-4 w-4" />New role</Button>}
      </div>
      <p className="text-xs text-ink-3">A unit role’s permissions apply in its unit and the units beneath it. A Unit Instance role never reads records, so granting yourself a role that reads them, or reaches further than the chain of command gave you, is refused: another Unit Manager does that.</p>
      {!roles.length ? <div className="card"><EmptyState icon={Shield} title="No roles in this unit" /></div> : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {roles.map((r) => (
            <article key={r.id} className="card p-4" aria-label={r.name}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2"><span className="badge-dot h-3 w-3" style={{ backgroundColor: r.color || '#6b7a8f' }} aria-hidden /><h3 className="text-base font-semibold text-ink">{r.name}</h3>{r.is_default ? <Badge>Everyone</Badge> : null}{r.key === 'unit-leader' ? <Badge tone="accent">Leader</Badge> : null}{r.permissions & RECORD_READING_BITS ? <Badge tone="warn">Reads records</Badge> : null}</div>
                <span className="fig text-xs text-ink-3">position {r.position}</span>
              </div>
              {r.description && <p className="mt-1 text-sm text-ink-2">{r.description}</p>}
              <ul className="mt-2 flex flex-wrap gap-1" aria-label={`${r.name} permissions`}>{listPermissions(r.permissions).map((k) => <li key={k}><Badge tone={k === 'ADMINISTRATOR' ? 'bad' : 'neutral'}>{PERMISSION_LIST.find((p) => p.key === k)?.label}</Badge></li>)}</ul>
              <p className="mt-3 text-xs font-semibold text-ink-2">Held by</p>
              {!r.holders.length ? <p className="text-xs text-ink-3">Nobody.</p> : r.is_default ? <p className="text-xs text-ink-3">Every member of the unit.</p> : (
                <ul className="mt-1 space-y-1">{r.holders.map((h) => (
                  <li key={h.user_id} className="flex items-center justify-between gap-2 text-xs"><span className="text-ink">{personName(h)}{h.expires_at ? <span className="ml-1 inline-flex items-center gap-1 text-ink-3"><CalendarClock className="h-3 w-3" />until {new Date(h.expires_at).toLocaleDateString()}</span> : null}</span>
                    {can('org.roles') && !fixed(r) && <Button size="xs" variant="ghost" aria-label={`Remove ${r.name} from ${personName(h)}`} onClick={() => setRevoking({ role: r, userId: h.user_id, name: personName(h) })}>Remove</Button>}</li>
                ))}</ul>
              )}
              {can('org.roles') && r.key !== 'unit-leader' && (
                <div className="mt-3 flex flex-wrap justify-end gap-1 border-t border-line pt-2">
                  {!r.is_default && <Button size="xs" variant="ghost" aria-label={`Grant ${r.name}`} onClick={() => setGranting({ role: r, userId: '', until: '' })}><UserPlus className="h-3 w-3" />Grant</Button>}
                  {r.editable && <Button size="xs" variant="ghost" aria-label={`Edit ${r.name}`} onClick={() => setEditing({ id: r.id, is_default: r.is_default, name: r.name, description: r.description || '', color: r.color || '#6b7a8f', position: r.position, permissions: r.permissions })}>Edit</Button>}
                  {r.editable && !r.is_default && <Button size="xs" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>Delete</Button>}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} title={editing?.id ? `Edit ${editing.name}` : 'New role'} description="Changing a role’s permissions signs out everyone who holds it, so the change applies at once."
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" disabled={!editing?.name.trim()} onClick={save}><Save className="h-4 w-4" />Save role</Button></>}>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3">
              <Field label="Name" required><Input value={editing.name} maxLength={60} disabled={Boolean(editing.is_default)} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
              <Field label="Position" hint="0 to 99"><NumberInput min={0} max={99} className="w-20" value={editing.position} onChange={(e) => setEditing({ ...editing, position: Number(e.target.value) })} /></Field>
              <Field label="Color"><input type="color" className="h-9 w-12 cursor-pointer rounded-md border border-line bg-surface" value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} aria-label="Role color" /></Field>
            </div>
            <Field label="Description"><Textarea rows={2} maxLength={300} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-1.5"><span className="text-xs text-ink-3">Start from:</span>{ROLE_TEMPLATE.filter((t) => !t.owner).map((t) => <button key={t.key} type="button" className="rounded-full border border-line px-2 py-0.5 text-2xs hover:border-line-strong" onClick={() => setEditing({ ...editing, permissions: t.permissions })}>{t.name}</button>)}</div>
            {groups.map((g) => (
              <fieldset key={g}><legend className="eyebrow mb-1.5">{g}</legend><div className="space-y-1">{PERMISSION_LIST.filter((p) => p.group === g).map((p) => {
                // What the role names now, as saved: a permission a role must name is settled when the role is made.
                const late = namedTooLate(PERMISSIONS[p.key], editing.id ? data.roles.find((r) => r.id === editing.id)?.permissions ?? null : null);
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
        onConfirm={async () => { if (deleting) await act('Role deleted.', () => api.deleteRole(deleting.id), refresh); setDeleting(null); }} />
      <ConfirmDialog open={Boolean(revoking)} onOpenChange={(o) => { if (!o) setRevoking(null); }} title={`Remove ${revoking?.role.name} from ${revoking?.name}?`} body="They are signed out and the role ends now." confirmLabel="Remove"
        onConfirm={async () => { if (revoking) await act('Role removed.', () => api.revokeRole(revoking.userId, revoking.role.id), refresh); setRevoking(null); }} />
      <Dialog open={Boolean(granting)} onOpenChange={(o) => { if (!o) setGranting(null); }} size="sm" title={`Grant ${granting?.role.name}`} description="To a member of this unit. They are signed out, and pick it up when they sign in again."
        footer={<><Button variant="ghost" onClick={() => setGranting(null)}>Cancel</Button><Button variant="primary" disabled={!granting?.userId} onClick={async () => {
          if (!granting) return;
          const r = await act('Role granted.', () => api.grantRole(granting.userId, { role_id: granting.role.id, unit_id: granting.role.unit_id, expires_at: endOfDay(granting.until) }), refresh);
          if (r) setGranting(null);
        }}>Grant</Button></>}>
        {granting && (
          <div className="space-y-3">
            <Field label="Member"><Select value={granting.userId} onValueChange={(v) => setGranting({ ...granting, userId: v })} placeholder="Choose a member" options={unitPeople.filter((m) => !granting.role.holders.some((h) => h.user_id === m.id)).map((m) => ({ value: m.id, label: `${personName(m)} (@${m.username})` }))} /></Field>
            <Field label="Until" hint="optional: an acting billet or a leave period, up to a year"><Input type="date" min={localTomorrow()} value={granting.until} onChange={(e) => setGranting({ ...granting, until: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}
