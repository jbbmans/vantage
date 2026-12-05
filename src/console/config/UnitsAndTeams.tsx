import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Archive, Building2, Save, Users } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Segmented, Select, Skeleton } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { Table } from '@/components/common';
import { PersonPicker, type PersonSearch } from '@/components/PersonPicker';
import * as api from '@/lib/api';
import { humanize } from '@/lib/utils';
import { personName, type OrgSummary, type OrgUnit } from '@/lib/tenancy';
import { ECHELONS } from '../../../shared/constants';
import type { OrgPermission } from '../../../shared/permissions';
import { TEAM_ECHELONS } from '../../../shared/unitConfig';
import { Failed, useAct } from '../sections';
import { treeOf, unitOptions, useUnits } from './common';

// Units and teams

type UnitDraft = { id?: string; name: string; short_name: string; echelon: string; location: string; parent_id: string };

export function UnitsAndTeams({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const { data, isPending, error, refetch } = useUnits(org.id);
  const [show, setShow] = useState<'all' | 'teams'>('all');
  const [editing, setEditing] = useState<UnitDraft | null>(null);
  const [archiving, setArchiving] = useState<OrgUnit | null>(null);
  const [leading, setLeading] = useState<OrgUnit | null>(null);
  const [leader, setLeader] = useState<{ id: string; name: string } | null>(null);
  // Any active member of the Unit Instance may be named, found by name rather than from a list of the first page. Only
  // the roles that may list members search them.
  const listsMembers = (['org.members', 'org.owners', 'org.roles'] as const).some(can);
  const leaderSearch = useMemo<PersonSearch>(() => ({
    key: ['org', org.id, 'leaders'],
    load: async (q) => {
      if (!listsMembers) return { people: [], more: false };
      const page = await withSudo(() => api.orgMembers(org.id, { q, limit: 20 }));
      return { people: page.members.filter((m) => m.active).map((m) => ({ id: m.id, username: m.username, name: personName(m), rank: m.rank_abbr })), more: page.more };
    },
    none: listsMembers ? 'No active member by that name.' : 'Your Unit Instance role does not list its members.',
  }), [org.id, listsMembers]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', org.id] });
  if (isPending) return <Skeleton className="h-64" />;
  if (error || !data) return <Failed error={error} retry={() => refetch()} />;
  const active = data.units.filter((u) => u.active);
  const rows = treeOf(data.units).filter((u) => show === 'all' || TEAM_ECHELONS.includes(u.echelon || ''));
  const isRoot = (u: OrgUnit) => u.id === org.root_unit_id || !u.parent_id;
  const save = async () => {
    if (!editing) return;
    const base = { name: editing.name, short_name: editing.short_name || null, echelon: editing.echelon, parent_id: editing.parent_id || null };
    if (editing.id) { if (await act('Unit saved.', () => api.updateUnit(editing.id!, base), refresh)) setEditing(null); return; }
    // Whoever creates a unit through the chain of command leads it; through a Unit Instance role, it is led from above.
    const made = await act(`${editing.name} created.`, () => api.createUnit({ ...base, location: editing.location || null }), refresh);
    if (made) { if (!made.owner_user_id) toast.info('It is led from above until you name its leader.'); setEditing(null); }
  };
  const start = (echelon: string) => setEditing({ name: '', short_name: '', echelon, location: '', parent_id: org.root_unit_id || active[0]?.id || '' });
  // A unit cannot move beneath itself or a unit beneath it; the server refuses it too.
  const below = (id: string) => { const out = new Set([id]); let grew = true; while (grew) { grew = false; for (const u of active) if (u.parent_id && out.has(u.parent_id) && !out.has(u.id)) { out.add(u.id); grew = true; } } return out; };
  const parents = editing?.id ? active.filter((u) => !below(editing.id!).has(u.id)) : active;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'Every unit' }, { value: 'teams', label: 'Teams' }]} size="sm" />
        <span className="text-xs text-ink-3">{rows.length} shown</span>
        {can('org.units') && <span className="ml-auto flex flex-wrap gap-2"><Button size="sm" onClick={() => start('fire_team')}><Users className="h-4 w-4" />New team</Button><Button size="sm" variant="primary" onClick={() => start('section')}><Building2 className="h-4 w-4" />New unit</Button></span>}
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        {!rows.length ? <EmptyState icon={Users} title={show === 'teams' ? 'No teams yet' : 'No units'} description={show === 'teams' ? 'A team is a squad or fire team. Create one under the unit it belongs to.' : undefined} /> : (
          <Table label={show === 'teams' ? 'Teams' : 'Units'} minWidth={780} head={<><th scope="col">Unit</th><th scope="col" className="w-40">Echelon</th><th scope="col" className="w-44">Leader</th><th scope="col" className="w-20 text-right">Members</th><th scope="col" className="w-24">Status</th><th scope="col" className="relative w-56"><span className="sr-only">Actions</span></th></>}>
            {rows.map((u) => (
              <tr key={u.id}>
                <td><span className="block font-medium text-ink" style={{ paddingLeft: `${u.depth * 1.25}rem` }}>{u.depth ? '└ ' : ''}{u.name}</span><span className="block text-xs text-ink-3" style={{ paddingLeft: `${u.depth * 1.25}rem` }}>{u.short_name ? `${u.short_name} · ` : ''}{u.code}</span></td>
                <td className="text-xs text-ink-2">{ECHELONS.find((e) => e.value === u.echelon)?.label || humanize(u.echelon || '')}</td>
                <td className="text-xs">{u.owner_user_id ? `${u.owner_first} ${u.owner_last}` : u.parent_id ? <span className="text-ink-3">led from above</span> : <Badge tone="warn">No leader</Badge>}</td>
                <td className="fig text-right">{u.members}</td>
                <td>{u.active ? <Badge tone="good">Active</Badge> : <Badge tone="neutral">Archived</Badge>}</td>
                <td className="text-right">{can('org.units') && u.active ? <span className="flex flex-wrap justify-end gap-1">
                  {!isRoot(u) && <Button size="xs" variant="ghost" aria-label={`Edit ${u.name}`} onClick={() => setEditing({ id: u.id, name: u.name, short_name: u.short_name || '', echelon: u.echelon || 'section', location: '', parent_id: u.parent_id || '' })}>Edit</Button>}
                  <Button size="xs" variant="ghost" aria-label={`Set leader for ${u.name}`} onClick={() => { setLeading(u); setLeader(null); }}>Set leader</Button>
                  {!isRoot(u) && <Button size="xs" variant="ghost" aria-label={`Archive ${u.name}`} onClick={() => setArchiving(u)}><Archive className="h-3 w-3" />Archive</Button>}
                </span> : null}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      <p className="text-xs text-ink-3">A unit you create as a Unit Manager is led from above until you name its leader; one you create where you lead through the chain of command is yours to lead. A leader holds every permission in their unit and the units beneath it. The top unit carries the Unit Instance’s name, which changes in Settings.</p>

      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} size="sm" title={editing?.id ? `Edit ${editing.name}` : TEAM_ECHELONS.includes(editing?.echelon || '') ? 'New team' : 'New unit'}
        description={editing?.id ? 'Moving a unit takes the units beneath it along. It stays in this Unit Instance.' : 'Under one of this Unit Instance’s units.'}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" disabled={!editing?.name.trim() || !editing?.parent_id} onClick={save}><Save className="h-4 w-4" />Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <Field label="Name" required><Input autoFocus maxLength={120} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Short name"><Input maxLength={40} value={editing.short_name} onChange={(e) => setEditing({ ...editing, short_name: e.target.value })} /></Field>
              <Field label="Echelon"><Select value={editing.echelon} onValueChange={(v) => setEditing({ ...editing, echelon: v })} options={ECHELONS.filter((e) => e.value !== 'command').map((e) => ({ value: e.value, label: e.label }))} /></Field>
            </div>
            <Field label="Beneath"><Select value={editing.parent_id} onValueChange={(v) => setEditing({ ...editing, parent_id: v })} placeholder="Choose a unit" options={unitOptions(parents)} /></Field>
            {!editing.id && <Field label="Location" hint="optional"><Input maxLength={120} value={editing.location} onChange={(e) => setEditing({ ...editing, location: e.target.value })} /></Field>}
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={Boolean(archiving)} onOpenChange={(o) => { if (!o) setArchiving(null); }} title={`Archive ${archiving?.name}?`} confirmLabel="Archive"
        body="It leaves the Unit Instance’s structure and its shared work stays on the record. A unit that still has members or units beneath it is not archived: move them first."
        onConfirm={async () => { if (archiving) await act('Unit archived.', () => api.archiveUnit(archiving.id), refresh); setArchiving(null); }} />
      <Dialog open={Boolean(leading)} onOpenChange={(o) => { if (!o) setLeading(null); }} title={`Leader for ${leading?.name}`} size="sm" description="The leader holds the Unit Leader role. A former leader loses it and is signed out."
        footer={<><Button variant="ghost" onClick={() => setLeading(null)}>Cancel</Button><Button variant="primary" disabled={!leader} onClick={async () => { if (!leading || !leader) return; const r = await act('Leader set.', () => api.orgSetLeader(org.id, leading.id, leader.id), refresh); if (r) setLeading(null); }}>Set leader</Button></>}>
        {leader ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
            <span className="font-medium text-ink">{leader.name}</span>
            <Button size="xs" variant="ghost" aria-label={`Change from ${leader.name} to someone else`} onClick={() => setLeader(null)}>Change</Button>
          </div>
        ) : <PersonPicker search={leaderSearch} label="Member" hint="An active member of the Unit Instance" onChoose={(p) => setLeader({ id: p.id, name: p.name })} />}
      </Dialog>
    </div>
  );
}
