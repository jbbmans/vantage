import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/ui/primitives';
import { Dialog, ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { Table } from '@/components/common';
import { keys, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { ECHELONS } from '../../../shared/constants';
import { humanize } from '@/lib/utils';
import type { TeamPerson, Unit } from '../../../shared/types';

export function Units({ units, manageUnits, orgAdmin, roster }: { units: Unit[]; manageUnits: string[]; orgAdmin: boolean; roster: TeamPerson[] }) {
  const toast = useToast(); const qc = useQueryClient(); const { data: identity } = useIdentity();
  // A unit with no parent founds an organization: Vantage staff set those up.
  const foundsOrgs = Boolean(identity?.platform?.permissions.includes('platform.orgs'));
  const [editing, setEditing] = useState<any>(null); const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState<any>(null); const [transfer, setTransfer] = useState<any>(null); const [newOwner, setNewOwner] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: keys.org }); qc.invalidateQueries({ queryKey: keys.me }); qc.invalidateQueries({ queryKey: keys.team }); };
  const save = async () => { setBusy(true); try { if (editing.id) await api.updateUnit(editing.id, { name: editing.name, short_name: editing.short_name || null, echelon: editing.echelon, location: editing.location || null, parent_id: editing.parent_id || null }); else await api.createUnit({ name: editing.name, short_name: editing.short_name || null, echelon: editing.echelon, location: editing.location || null, parent_id: editing.parent_id || null }); refresh(); toast.success('Unit saved.'); setEditing(null); } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); } };
  const tree = (parent: string | null, depth = 0): Array<Unit & { depth: number }> => units.filter((u) => (u.parent_id || null) === parent).flatMap((u) => [{ ...u, depth }, ...tree(u.id, depth + 1)]);
  const rows = tree(null);
  const orphans = units.filter((u) => u.parent_id && !units.some((p) => p.id === u.parent_id)).map((u) => ({ ...u, depth: 0 }));
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2"><p className="text-sm text-ink-2">Units you can manage. Authority flows down: leading a command reaches every team beneath it, and leading a team reaches nothing above it.</p><Button variant="primary" onClick={() => setEditing({ name: '', short_name: '', echelon: 'section', location: '', parent_id: manageUnits[0] || '' })} disabled={!manageUnits.length}><Building2 className="h-4 w-4" />New unit</Button></div>
      <div className="card" style={{ overflow: 'hidden' }}>
        <Table label="Units" head={<><th scope="col">Unit</th><th scope="col" className="w-36">Echelon</th><th scope="col" className="w-40">Leader</th><th scope="col" className="relative w-40"><span className="sr-only">Actions</span></th></>}>
          {[...rows, ...orphans].map((u) => { const owner = roster.find((p) => p.id === u.owner_user_id); const canManage = manageUnits.includes(u.id); return (
            <tr key={u.id}><td><span style={{ paddingLeft: `${u.depth * 16}px` }} className="flex items-center gap-2"><span className="font-medium text-ink">{u.name}</span>{u.short_name && <span className="text-xs text-ink-3">{u.short_name}</span>}<span className="fig text-2xs text-ink-3">{u.code}</span></span></td><td className="text-xs text-ink-2">{ECHELONS.find((e) => e.value === u.echelon)?.label || humanize(u.echelon)}</td><td className="text-xs text-ink-2">{owner ? `${owner.rank_abbr || ''} ${owner.last_name}` : u.owner_user_id === identity?.user.id ? 'You' : u.owner_user_id ? 'Set' : <span className="text-warn">Unclaimed</span>}</td>
              <td className="text-right">{canManage && <span className="flex justify-end gap-1"><Button size="xs" variant="ghost" onClick={() => setEditing({ ...u, short_name: u.short_name || '', location: u.location || '', parent_id: u.parent_id || '' })}>Edit</Button>{(u.owner_user_id === identity?.user.id || orgAdmin) && <Button size="xs" variant="ghost" onClick={() => { setTransfer(u); setNewOwner(''); }}>Transfer</Button>}<Button size="xs" variant="ghost" onClick={() => setConfirm(u)}>Archive</Button></span>}</td></tr>
          ); })}
        </Table>
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} title={editing?.id ? `Edit ${editing.name}` : 'New unit'} size="sm" footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" onClick={save} loading={busy} disabled={!editing?.name?.trim()}>Save</Button></>}>
        {editing && <div className="space-y-3"><Field label="Name" required><Input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field><div className="grid grid-cols-2 gap-3"><Field label="Short name"><Input value={editing.short_name} onChange={(e) => setEditing({ ...editing, short_name: e.target.value })} /></Field><Field label="Echelon"><Select value={editing.echelon} onValueChange={(v) => setEditing({ ...editing, echelon: v })} options={ECHELONS.map((e) => ({ value: e.value, label: e.label }))} /></Field></div><Field label="Location"><Input value={editing.location} onChange={(e) => setEditing({ ...editing, location: e.target.value })} /></Field><Field label="Parent unit" hint={foundsOrgs ? 'none founds a new organization' : 'required: units sit inside your organization'}><Select value={editing.parent_id || '__none'} onValueChange={(v) => setEditing({ ...editing, parent_id: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'None (a new organization)', disabled: !foundsOrgs }, ...units.filter((u) => u.id !== editing.id && manageUnits.includes(u.id)).map((u) => ({ value: u.id, label: u.short_name || u.name }))]} /></Field></div>}
      </Dialog>
      <Dialog open={Boolean(transfer)} onOpenChange={(o) => { if (!o) setTransfer(null); }} title={`Transfer leadership of ${transfer?.short_name || transfer?.name}`} description="The new leader receives the Unit Leader role. You keep your other roles." size="sm" footer={<><Button variant="ghost" onClick={() => setTransfer(null)}>Cancel</Button><Button variant="primary" disabled={!newOwner} onClick={async () => { try { await api.transferOwnership(transfer.id, newOwner); refresh(); toast.success('Leadership transferred.'); setTransfer(null); } catch (e) { toast.error(api.errorText(e)); } }}>Transfer</Button></>}>
        <Field label="New leader"><Select value={newOwner} onValueChange={setNewOwner} placeholder="Pick a member" options={roster.filter((p) => p.id !== identity?.user.id && p.memberships.some((m) => m.unit_id === transfer?.id)).map((p) => ({ value: p.id, label: `${p.rank_abbr || ''} ${p.last_name}, ${p.first_name}`.trim() }))} /></Field>
      </Dialog>
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title={`Archive ${confirm?.name}?`} body="Members keep their records; shared entries in this unit are frozen. Sub-units must be moved or archived first." confirmLabel="Archive" onConfirm={async () => { try { await api.archiveUnit(confirm.id); refresh(); toast.success('Unit archived.'); } catch (e) { toast.error(api.errorText(e)); } }} />
    </>
  );
}
