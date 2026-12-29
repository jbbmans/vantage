import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Plus, RotateCcw, Save, UserPlus } from 'lucide-react';
import { Badge, Button, EmptyState, Field, Input, Panel, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Table } from '@/components/common';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { withSudo } from '@/lib/sudo';
import { personName, type OrgMember, type OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import type { AssignmentPresent } from '../../../shared/types';
import { useAct, usePendingAct } from '@/lib/useAct';
import { Failed } from '../sections';
import { useIdentity } from '@/lib/queries';
import { NONE, StatusBadge, unitName, unitOptions, useConfiguration, useUnitMembers, useUnits } from './common';

type BilletDraft = { id?: string; title: string; code: string; unit_id: string; description: string };
/** A listed billet being given to a member. `now` is what a refusal said they hold, when someone else changed it first. */
type Assigning = { id: string; title: string; userId: string; now?: AssignmentPresent };
const sameTitle = (a: string | null | undefined, b: string) => (a || '').trim().toLowerCase() === b.trim().toLowerCase();
/** Holds this billet: filled from the catalogue, or (from before memberships named one) the same title and no other. */
const holds = (held: { billet: string | null; billet_id?: string | null } | undefined, b: { id: string; title: string }) =>
  Boolean(held) && (held!.billet_id ? held!.billet_id === b.id : sameTitle(held!.billet, b.title));

export function Billets({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const act = useAct();
  const toast = useToast();
  const config = useConfiguration(org.id);
  const units = useUnits(org.id);
  const { data: identity } = useIdentity();
  const [editing, setEditing] = useState<BilletDraft | null>(null);
  const [unitId, setUnitId] = useState('');
  const members = useUnitMembers(org, unitId || org.root_unit_id || (units.data?.units ?? []).find((u) => u.active)?.id || '');
  const [assigning, setAssigning] = useState<Assigning | null>(null);
  const [send, sending, during] = usePendingAct(Boolean(editing) || Boolean(assigning));
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', org.id] });
  if (config.isPending || units.isPending) return <Skeleton className="h-64" />;
  if (readFailed(config) || !config.data) return <Failed error={config.error} retry={() => config.refetch()} />;
  if (readFailed(units) || !units.data) return <Failed error={units.error} retry={() => units.refetch()} />;
  const active = units.data.units.filter((u) => u.active);
  const nameOf = (id: string | null) => (id ? unitName(units.data.units, id) : 'Any unit');
  const shownUnit = unitId || org.root_unit_id || active[0]?.id || '';
  const billets = config.data.billets;
  const forUnit = billets.filter((b) => b.active && (!b.unit_id || b.unit_id === shownUnit));
  const people = (readFailed(members) ? [] : members.data?.members ?? []).filter((m) => m.active && m.units.some((u) => u.unit_id === shownUnit));
  const membershipHere = (m: OrgMember) => m.units.find((u) => u.unit_id === shownUnit);
  const billetHere = (m: OrgMember) => membershipHere(m)?.billet || null;
  const offList = people.filter((m) => !forUnit.some((b) => holds(membershipHere(m), b)));
  const save = async () => {
    if (!editing) return;
    const body = { title: editing.title, code: editing.code || null, unit_id: editing.unit_id || null, description: editing.description || null };
    const r = await send(editing.id ? 'Billet saved.' : 'Billet added.', () => api.orgSaveBillet(org.id, body, editing.id), refresh);
    if (r) setEditing(null);
  };
  const assign = async () => {
    if (!assigning) return;
    // What this page showed them holding goes with it, so a billet someone else has given them since is not replaced unseen.
    const shown = assigning.now ?? people.find((m) => m.id === assigning.userId)?.units.find((u) => u.unit_id === shownUnit);
    const was = { billet: shown?.billet ?? null, billet_id: shown?.billet_id ?? null };
    const done = await during(async (here) => {
      try {
        await withSudo(() => api.updateMembership(shownUnit, assigning.userId, { billet_id: assigning.id, was }));
        toast.success(`${assigning.title} assigned.`); refresh(); return true;
      } catch (e) {
        const now = e instanceof api.ApiError && e.code === 'assignment_changed' ? e.extra.current as AssignmentPresent : null;
        if (now) refresh();
        // Said at the field while they are still at it, with what a second press would do; anywhere else, in a message.
        if (now && here()) setAssigning((a) => (a ? { ...a, now } : a)); else toast.error(api.errorText(e));
        return false;
      }
    });
    if (done) setAssigning(null);
  };
  const seeRoster = (['org.members', 'org.owners', 'org.roles'] as const).some(can);
  return (
    <div className="space-y-4">
      <Panel title="Billet list" subtitle="The billets this Unit Instance staffs, in one unit or in any. A member’s billet is chosen from it." padded={false}
        action={can('org.config') ? <Button size="sm" variant="primary" onClick={() => setEditing({ title: '', code: '', unit_id: '', description: '' })}><Plus className="h-4 w-4" />New billet</Button> : undefined}>
        {!billets.length ? <EmptyState icon={ClipboardList} title="No billets listed yet" description="Add the billets your table of organization staffs; the empty ones then show as vacant." /> : (
          <Table label="Billet list" minWidth={680} head={<><th scope="col">Billet</th><th scope="col" className="w-28">Code</th><th scope="col" className="w-44">Unit</th><th scope="col" className="w-24">Status</th><th scope="col" className="relative w-40"><span className="sr-only">Actions</span></th></>}>
            {billets.map((b) => (
              <tr key={b.id}>
                <td><span className="block font-medium text-ink">{b.title}</span>{b.description && <span className="block text-xs text-ink-3">{b.description}</span>}</td>
                <td className="mono text-xs text-ink-2">{b.code || ''}</td>
                <td className="text-xs text-ink-2">{nameOf(b.unit_id)}</td>
                <td><StatusBadge active={b.active} /></td>
                <td className="text-right">{can('org.config') && <span className="flex justify-end gap-1">
                  {b.active ? <Button size="xs" variant="ghost" aria-label={`Edit ${b.title}`} onClick={() => setEditing({ id: b.id, title: b.title, code: b.code || '', unit_id: b.unit_id || '', description: b.description || '' })}>Edit</Button> : null}
                  {b.active
                    ? <Button size="xs" variant="ghost" aria-label={`Retire ${b.title}`} onClick={() => act('Billet retired. Whoever holds it keeps it until it is changed.', () => api.orgSaveBillet(org.id, { active: false }, b.id), refresh)}>Retire</Button>
                    : <Button size="xs" variant="ghost" aria-label={`Restore ${b.title}`} onClick={() => act('Billet restored.', () => api.orgSaveBillet(org.id, { active: true }, b.id), refresh)}><RotateCcw className="h-3 w-3" />Restore</Button>}
                </span>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      {seeRoster && (
        <Panel title="Billet roster" subtitle="Who holds each listed billet in a unit, and which are vacant." action={<Select aria-label="Unit" value={shownUnit} onValueChange={setUnitId} className="w-56" options={unitOptions(active)} />}>
          {/* With nobody read, every billet would show as vacant. */}
          {members.isPending ? <Skeleton className="h-32" /> : readFailed(members) ? <Failed error={members.error} retry={() => members.refetch()} /> : !forUnit.length ? <p className="text-sm text-ink-3">No billets are listed for this unit.</p> : (
            <ul className="divide-y divide-line" aria-label="Billet roster">
              {forUnit.map((b) => {
                const held = people.filter((m) => holds(membershipHere(m), b));
                return (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0"><span className="block text-sm font-medium text-ink">{b.title}</span><span className="block text-xs text-ink-2">{held.length ? held.map((m) => personName(m)).join(', ') : <Badge tone="warn">Vacant</Badge>}</span></span>
                    {can('org.members') && <Button size="xs" variant="ghost" aria-label={`Assign ${b.title}`} onClick={() => setAssigning({ id: b.id, title: b.title, userId: '' })}><UserPlus className="h-3 w-3" />Assign</Button>}
                  </li>
                );
              })}
            </ul>
          )}
          {offList.length > 0 && <p className="mt-3 text-xs text-ink-3">Not in a listed billet here: {offList.map((m) => `${personName(m)}${billetHere(m) ? ` (${billetHere(m)})` : ''}`).join(', ')}.</p>}
        </Panel>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} size="sm" title={editing?.id ? `Edit ${editing.title}` : 'New billet'}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={!editing?.title.trim()} onClick={save}><Save className="h-4 w-4" />Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <Field label="Title" required><Input autoFocus maxLength={80} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Budget Analyst" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Code" hint="optional, such as a T/O line"><Input maxLength={20} className="mono" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></Field>
              <Field label="Unit"><Select value={editing.unit_id || NONE} onValueChange={(v) => setEditing({ ...editing, unit_id: v === NONE ? '' : v })} options={[{ value: NONE, label: 'Any unit' }, ...unitOptions(active)]} /></Field>
            </div>
            <Field label="Description" hint="optional"><Textarea rows={2} maxLength={300} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
      <Dialog open={Boolean(assigning)} onOpenChange={(o) => { if (!o) setAssigning(null); }} size="sm" title={`Assign ${assigning?.title}`} description={`To a member of ${nameOf(shownUnit)}. Their billet history keeps the one it replaces. Your own billet is another Unit Manager’s to assign.`}
        footer={<><Button variant="ghost" onClick={() => setAssigning(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={!assigning?.userId} onClick={assign}>Assign</Button></>}>
        {/* Nobody fills their own billet from the list (ADR-0017), so they are not offered it. */}
        <Field label="Member" error={assigning?.now && `${assigning.now.billet ? `${assigning.now.billet} was given to them` : 'Their billet was taken off'} after you opened this. Press Assign again to replace it.`}><Select value={assigning?.userId ?? ''} onValueChange={(v) => setAssigning((a) => (a ? { ...a, userId: v, now: undefined } : a))} placeholder="Choose a member" options={people.filter((m) => m.id !== identity?.user.id).map((m) => ({ value: m.id, label: `${personName(m)}${billetHere(m) ? ` · now ${billetHere(m)}` : ''}` }))} /></Field>
      </Dialog>
    </div>
  );
}
