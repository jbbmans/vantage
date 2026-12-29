import { useState } from 'react';
import { Archive, Building2, Save, Users } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Segmented, Select } from '@/components/ui/primitives';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { Table } from '@/components/common';
import { PersonPicker, type PersonSearch } from '@/components/PersonPicker';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import { treeOf, unitOptions } from '@/lib/unitTree';
import { humanize } from '@/lib/utils';
import { ECHELONS } from '../../../shared/constants';
import { TEAM_ECHELONS } from '../../../shared/unitConfig';

/**
 * A unit as the page knows it. A page that does not read a unit's location leaves `location` out, and an edit there
 * never sends one, so it cannot clear a location it never saw.
 */
export interface ShownUnit {
  id: string; code?: string | null; name: string; short_name: string | null; echelon: string | null; parent_id: string | null;
  owner_user_id: string | null;
  /** The leader's name as the page shows it. */
  leader?: string | null;
  /** How many members it has, and whether it is in use, where the page reads them. */
  members?: number; active?: number;
  location?: string | null;
}

/** How a unit's leader is changed where the component is shown. */
export type LeaderControl =
  /** A Unit Manager names any active member of the Unit Instance. */
  | { kind: 'set'; search: PersonSearch; set: (unitId: string, userId: string) => Promise<unknown> }
  /** The leader, or a Unit Manager, hands the unit to one of its members. */
  | { kind: 'transfer'; may: (u: ShownUnit) => boolean; candidates: (unitId: string) => Array<{ id: string; name: string }>; transfer: (unitId: string, userId: string) => Promise<unknown> };

type UnitDraft = { id?: string; name: string; short_name: string; echelon: string; parent_id: string; location?: string };

/**
 * Units and teams (ADR-0081): the tree, its leaders, a new unit or team beneath one, an edit or a move, a new leader and
 * archiving, for whoever may. The Unit Manager console shows every unit of the Unit Instance and a unit's Units page the
 * units its reader manages, with this one component, so the two cannot drift. The server decides every change and asks
 * for the password again where it wants it.
 */
export function UnitsManager({ units, manages, canCreate, parents, fixed = () => false, leader, refresh, note, foundsOrgs = false }: {
  units: ShownUnit[];
  /** Whether the reader may edit, lead and archive this unit. */
  manages: (u: ShownUnit) => boolean;
  canCreate: boolean;
  /** The units a new or moved unit may sit beneath. */
  parents: ShownUnit[];
  /** A unit that is not edited or archived here, such as the top unit of the Unit Instance. */
  fixed?: (u: ShownUnit) => boolean;
  leader: LeaderControl;
  refresh: () => void;
  note?: React.ReactNode;
  /** Vantage staff found an organization with a unit beneath none. */
  foundsOrgs?: boolean;
}) {
  const toast = useToast();
  const [show, setShow] = useState<'all' | 'teams'>('all');
  const [editing, setEditing] = useState<UnitDraft | null>(null);
  const [archiving, setArchiving] = useState<ShownUnit | null>(null);
  const [leading, setLeading] = useState<ShownUnit | null>(null);
  const [chosen, setChosen] = useState<{ id: string; name: string } | null>(null);
  const [saveDuring, saving] = usePending(Boolean(editing));
  const [leadDuring, naming] = usePending(Boolean(leading));
  const act = async <T,>(done: string, fn: () => Promise<T>): Promise<T | null> => {
    try { const r = await fn(); toast.success(done); refresh(); return r; } catch (e) { toast.error(api.errorText(e)); return null; }
  };
  const rows = treeOf(units).filter((u) => show === 'all' || TEAM_ECHELONS.includes(u.echelon || ''));
  // The members and whether a unit is in use are shown where the page reads them.
  const detail = units.some((u) => u.members != null);
  // A unit cannot move beneath itself or a unit beneath it; the server refuses it too.
  const below = (id: string) => { const out = new Set([id]); let grew = true; while (grew) { grew = false; for (const u of units) if (u.parent_id && out.has(u.parent_id) && !out.has(u.id)) { out.add(u.id); grew = true; } } return out; };
  const beneath = editing?.id ? parents.filter((u) => !below(editing.id!).has(u.id)) : parents;
  const start = (echelon: string) => setEditing({ name: '', short_name: '', echelon, parent_id: parents[0]?.id || '', location: '' });
  const edit = (u: ShownUnit) => setEditing({ id: u.id, name: u.name, short_name: u.short_name || '', echelon: u.echelon || 'section', parent_id: u.parent_id || '', ...('location' in u ? { location: u.location || '' } : {}) });
  const save = () => saveDuring(async (here) => {
    if (!editing) return;
    const body = { name: editing.name, short_name: editing.short_name || null, echelon: editing.echelon, parent_id: editing.parent_id || null, ...(editing.location !== undefined ? { location: editing.location || null } : {}) };
    if (editing.id) { if (await act('Unit saved.', () => api.updateUnit(editing.id!, body)) && here()) setEditing(null); return; }
    // Whoever creates a unit through the chain of command leads it; through a Unit Instance role, it is led from above.
    const made = await act(`${editing.name} created.`, () => api.createUnit(body));
    if (made) { if (!made.owner_user_id) toast.info('It is led from above until you name its leader.'); if (here()) setEditing(null); }
  });
  const lead = () => leadDuring(async (here) => {
    if (!leading || !chosen) return;
    const done = leader.kind === 'set' ? await act('Leader set.', () => leader.set(leading.id, chosen.id)) : await act('Leadership transferred.', () => leader.transfer(leading.id, chosen.id));
    if (done && here()) setLeading(null);
  });
  const echelons = ECHELONS.filter((e) => foundsOrgs || e.value !== 'command').map((e) => ({ value: e.value, label: e.label }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'Every unit' }, { value: 'teams', label: 'Teams' }]} size="sm" />
        <span className="text-xs text-ink-3">{rows.length} shown</span>
        {canCreate && <span className="ml-auto flex flex-wrap gap-2"><Button size="sm" onClick={() => start('fire_team')}><Users className="h-4 w-4" />New team</Button><Button size="sm" variant="primary" onClick={() => start('section')}><Building2 className="h-4 w-4" />New unit</Button></span>}
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        {!rows.length ? <EmptyState icon={Users} title={show === 'teams' ? 'No teams yet' : 'No units'} description={show === 'teams' ? 'A team is a squad or fire team. Create one under the unit it belongs to.' : undefined} /> : (
          <Table label={show === 'teams' ? 'Teams' : 'Units'} minWidth={detail ? 780 : 620} head={<><th scope="col">Unit</th><th scope="col" className="w-40">Echelon</th><th scope="col" className="w-44">Leader</th>{detail && <><th scope="col" className="w-20 text-right">Members</th><th scope="col" className="w-24">Status</th></>}<th scope="col" className="relative w-48"><span className="sr-only">Actions</span></th></>}>
            {rows.map((u) => (
              <tr key={u.id}>
                <td><span className="block font-medium text-ink" style={{ paddingLeft: `${u.depth * 1.25}rem` }}>{u.depth ? '└ ' : ''}{u.name}</span><span className="block text-xs text-ink-3" style={{ paddingLeft: `${u.depth * 1.25}rem` }}>{[u.short_name, u.code].filter(Boolean).join(' · ')}</span></td>
                <td className="text-xs text-ink-2">{ECHELONS.find((e) => e.value === u.echelon)?.label || humanize(u.echelon || '')}</td>
                <td className="text-xs">{u.owner_user_id ? (u.leader || <span className="text-ink-3">named</span>) : u.parent_id ? <span className="text-ink-3">led from above</span> : <Badge tone="warn">No leader</Badge>}</td>
                {detail && <><td className="fig text-right">{u.members}</td><td>{u.active === 0 ? <Badge tone="neutral">Archived</Badge> : <Badge tone="good">Active</Badge>}</td></>}
                <td className="text-right">{manages(u) && u.active !== 0 ? <span className="flex flex-wrap justify-end gap-1">
                  {!fixed(u) && <Button size="xs" variant="ghost" aria-label={`Edit ${u.name}`} onClick={() => edit(u)}>Edit</Button>}
                  {leader.kind === 'set' && <Button size="xs" variant="ghost" aria-label={`Set leader for ${u.name}`} onClick={() => { setLeading(u); setChosen(null); }}>Set leader</Button>}
                  {leader.kind === 'transfer' && leader.may(u) && <Button size="xs" variant="ghost" aria-label={`Transfer leadership of ${u.name}`} onClick={() => { setLeading(u); setChosen(null); }}>Transfer</Button>}
                  {!fixed(u) && <Button size="xs" variant="ghost" aria-label={`Archive ${u.name}`} onClick={() => setArchiving(u)}><Archive className="h-3 w-3" />Archive</Button>}
                </span> : null}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      {note && <p className="text-xs text-ink-3">{note}</p>}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} size="sm" title={editing?.id ? `Edit ${editing.name}` : TEAM_ECHELONS.includes(editing?.echelon || '') ? 'New team' : 'New unit'}
        description={editing?.id ? 'Moving a unit takes the units beneath it along.' : 'Beneath one of the units you manage.'}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={saving} disabled={!editing?.name.trim() || (!editing?.parent_id && !foundsOrgs)} onClick={save}><Save className="h-4 w-4" />Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <Field label="Name" required><Input autoFocus maxLength={120} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Short name"><Input maxLength={40} value={editing.short_name} onChange={(e) => setEditing({ ...editing, short_name: e.target.value })} /></Field>
              <Field label="Echelon"><Select value={editing.echelon} onValueChange={(v) => setEditing({ ...editing, echelon: v })} options={echelons} /></Field>
            </div>
            <Field label="Beneath" hint={foundsOrgs ? 'none founds a new organization' : undefined}><Select value={editing.parent_id || '__none'} onValueChange={(v) => setEditing({ ...editing, parent_id: v === '__none' ? '' : v })} placeholder="Choose a unit"
              options={[...(foundsOrgs ? [{ value: '__none', label: 'None (a new organization)' }] : []), ...unitOptions(beneath)]} /></Field>
            {editing.location !== undefined && <Field label="Location" hint="optional"><Input maxLength={120} value={editing.location} onChange={(e) => setEditing({ ...editing, location: e.target.value })} /></Field>}
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={Boolean(archiving)} onOpenChange={(o) => { if (!o) setArchiving(null); }} title={`Archive ${archiving?.name}?`} confirmLabel="Archive"
        body="Its shared work stays on the record. A unit that still has Marines or units beneath it is not archived: move them first. A leader who is its only member leaves it as it closes."
        onConfirm={async () => { if (archiving) await act('Unit archived.', () => api.archiveUnit(archiving.id)); }} />
      <Dialog open={Boolean(leading)} onOpenChange={(o) => { if (!o) setLeading(null); }} size="sm"
        title={leader.kind === 'set' ? `Leader for ${leading?.name}` : `Transfer leadership of ${leading?.short_name || leading?.name}`}
        description={leader.kind === 'set' ? 'The leader holds the Unit Leader role. A former leader loses it and is signed out.' : 'The new leader receives the Unit Leader role. A former leader keeps their other roles.'}
        footer={<><Button variant="ghost" onClick={() => setLeading(null)}>Cancel</Button><Button variant="primary" loading={naming} disabled={!chosen} onClick={lead}>{leader.kind === 'set' ? 'Set leader' : 'Transfer'}</Button></>}>
        {leading && leader.kind === 'transfer' ? (
          <Field label="New leader"><Select value={chosen?.id || ''} onValueChange={(v) => setChosen(leader.candidates(leading.id).find((p) => p.id === v) ?? null)} placeholder="Pick a member" options={leader.candidates(leading.id).map((p) => ({ value: p.id, label: p.name }))} /></Field>
        ) : leading && leader.kind === 'set' ? (chosen ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
            <span className="font-medium text-ink">{chosen.name}</span>
            <Button size="xs" variant="ghost" aria-label={`Change from ${chosen.name} to someone else`} onClick={() => setChosen(null)}>Change</Button>
          </div>
        ) : <PersonPicker search={leader.search} label="Member" hint="An active member of the Unit Instance" onChoose={(p) => setChosen({ id: p.id, name: p.name })} />) : null}
      </Dialog>
    </div>
  );
}
