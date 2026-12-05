import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Shield } from 'lucide-react';
import { Button, Field, Input, Textarea, Badge, Skeleton } from '@/components/ui/primitives';
import { Dialog, ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { keys, useRoles } from '@/lib/queries';
import * as api from '@/lib/api';
import { PERMISSIONS, PERMISSION_LIST, ROLE_TEMPLATE, listPermissions, namedTooLate } from '../../../shared/permissions';
import { cn } from '@/lib/utils';

export function Roles({ unitId, unitLabel }: { unitId: string; unitLabel: (id: string) => string }) {
  const toast = useToast(); const qc = useQueryClient();
  const { data, isPending } = useRoles();
  const [editing, setEditing] = useState<any>(null); const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState<any>(null);
  const roles = (data?.roles || []).filter((r) => r.unit_id === unitId);
  const myPosition = data?.positions?.[unitId] ?? 0;
  const save = async () => {
    setBusy(true);
    try {
      const body = { unit_id: unitId, name: editing.name, description: editing.description || null, color: editing.color || null, position: Number(editing.position) || 0, permissions: editing.permissions };
      if (editing.id) { const r = await api.updateRole(editing.id, body); if (r.sessionsRevoked) toast.info(`${r.sessionsRevoked} session${r.sessionsRevoked === 1 ? '' : 's'} signed out so the change applies.`); } else await api.createRole(body);
      qc.invalidateQueries({ queryKey: keys.roles }); qc.invalidateQueries({ queryKey: keys.team }); toast.success('Role saved.'); setEditing(null);
    } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); }
  };
  const togglePerm = (bit: number) => setEditing((e: any) => ({ ...e, permissions: e.permissions & bit ? e.permissions & ~bit : e.permissions | bit }));
  const groups = [...new Set(PERMISSION_LIST.map((p) => p.group))];
  // What the role being edited names now, as saved: a permission a role must name is settled when the role is made.
  const saved = editing?.id ? roles.find((r) => r.id === editing.id)?.permissions ?? null : null;
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2"><p className="text-sm text-ink-2">Roles in <strong className="text-ink">{unitLabel(unitId)}</strong>. Permissions apply in this unit and the units beneath it, never above it. You can only manage roles below your own position ({myPosition}).</p><Button variant="primary" onClick={() => setEditing({ name: '', description: '', color: '#6b7a8f', position: Math.max(0, myPosition - 10), permissions: ROLE_TEMPLATE[1].permissions })}><Shield className="h-4 w-4" />New role</Button></div>
      {isPending ? <Skeleton className="h-40" /> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {roles.map((r) => (
            <article key={r.id} className="card p-4">
              <div className="flex items-start justify-between gap-2"><div className="flex items-center gap-2"><span className="badge-dot h-3 w-3" style={{ backgroundColor: r.color || '#6b7a8f' }} /><h3 className="text-base font-semibold text-ink">{r.name}</h3>{r.is_default ? <Badge>Default</Badge> : null}{r.key === 'unit-leader' ? <Badge tone="accent">Leader</Badge> : null}</div><span className="fig text-xs text-ink-3">pos {r.position}</span></div>
              {r.description && <p className="mt-1 text-sm text-ink-2">{r.description}</p>}
              <ul className="mt-2 flex flex-wrap gap-1">{listPermissions(r.permissions).map((k) => <li key={k}><Badge tone={k === 'ADMINISTRATOR' ? 'bad' : 'neutral'}>{PERMISSION_LIST.find((p) => p.key === k)?.label}</Badge></li>)}</ul>
              {r.editable && <div className="mt-3 flex justify-end gap-1 border-t border-line pt-2"><Button size="xs" variant="ghost" onClick={() => setEditing({ ...r, description: r.description || '', color: r.color || '#6b7a8f' })}>Edit</Button>{!r.is_default && r.key !== 'unit-leader' && <Button size="xs" variant="ghost" onClick={() => setConfirm(r)}>Delete</Button>}</div>}
            </article>
          ))}
        </div>
      )}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} title={editing?.id ? `Edit ${editing.name}` : 'New role'} description="Changing permissions signs out everyone who holds the role so the new scope applies immediately." footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" onClick={save} loading={busy} disabled={!editing?.name?.trim()}>Save role</Button></>}>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3"><Field label="Name" required><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} disabled={editing.key === 'unit-leader' || editing.is_default} /></Field><Field label="Position" hint="0-99"><Input type="number" min={0} max={99} className="w-20" value={editing.position} onChange={(e) => setEditing({ ...editing, position: e.target.value })} /></Field><Field label="Color"><input type="color" className="h-9 w-12 cursor-pointer rounded-md border border-line bg-surface" value={editing.color || '#6b7a8f'} onChange={(e) => setEditing({ ...editing, color: e.target.value })} aria-label="Role color" /></Field></div>
            <Field label="Description"><Textarea rows={2} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-1.5"><span className="text-xs text-ink-3">Start from:</span>{ROLE_TEMPLATE.filter((t) => !t.owner).map((t) => <button key={t.key} type="button" className="rounded-full border border-line px-2 py-0.5 text-2xs hover:border-line-strong" onClick={() => setEditing({ ...editing, permissions: t.permissions })}>{t.name}</button>)}</div>
            {groups.map((g) => <fieldset key={g}><legend className="eyebrow mb-1.5">{g}</legend><div className="space-y-1">{PERMISSION_LIST.filter((p) => p.group === g).map((p) => { const late = namedTooLate(PERMISSIONS[p.key], saved); return <label key={p.key} className={cn('flex items-start gap-2 rounded-md px-2 py-1.5', late ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-surface-2', p.dangerous && 'border border-bad/30')}><input type="checkbox" className="mt-1" checked={Boolean(editing.permissions & PERMISSIONS[p.key])} disabled={late} onChange={() => togglePerm(PERMISSIONS[p.key])} /><span><span className="block text-sm font-medium text-ink">{p.label}</span><span className="block text-xs text-ink-3">{p.hint}</span>{late && <span className="block text-xs text-ink-2">Not for a role that exists. Make a new role that names it.</span>}</span></label>; })}</div></fieldset>)}
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} title={`Delete the ${confirm?.name} role?`} body="Everyone holding it loses those permissions and is signed out." onConfirm={async () => { try { await api.deleteRole(confirm.id); qc.invalidateQueries({ queryKey: keys.roles }); qc.invalidateQueries({ queryKey: keys.team }); toast.success('Role deleted.'); } catch (e) { toast.error(api.errorText(e)); } }} />
    </>
  );
}
