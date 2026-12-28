import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Input, Select, Switch } from '@/components/ui/primitives';
import { PersonPicker, type PersonSearch } from '@/components/PersonPicker';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { keys, useRoles } from '@/lib/queries';
import * as api from '@/lib/api';
import type { AccountRef } from '../../../shared/types';
import type { Speaker } from '../../../shared/workflowMessages';

/** A name the enroll search offers, carrying the account it is. */
type Enrollable = Speaker & { candidate: AccountRef };
const isEnrollable = (p: Speaker): p is Enrollable => 'candidate' in p;

export function EnrollDialog({ open, onOpenChange, unitId, unitLabel }: { open: boolean; onOpenChange: (o: boolean) => void; unitId: string; unitLabel: string }) {
  const toast = useToast(); const qc = useQueryClient();
  const { data: rolesData } = useRoles(open);
  const [picked, setPicked] = useState<AccountRef | null>(null);
  const [roleId, setRoleId] = useState(''); const [billet, setBillet] = useState(''); const [primary, setPrimary] = useState(false); const [busy, setBusy] = useState(false);
  // Every choice starts again, Make this their primary unit included: the next Marine's primary unit never changes unasked.
  useEffect(() => { if (!open) { setPicked(null); setRoleId(''); setBillet(''); setPrimary(false); } }, [open]);
  // Each offered name carries the account it is, so the account itself is enrolled rather than the picker's row, even
  // when a search is answered again from the query cache after the roster was left and opened again.
  const search = useMemo<PersonSearch>(() => ({
    key: ['directory', unitId],
    load: async (q) => {
      const r = await api.directory(unitId, q);
      return { people: r.results.map((c): Enrollable => ({ id: c.id, username: c.username, name: `${c.rank_abbr || ''} ${c.last_name}, ${c.first_name}`.trim(), rank: c.rank_abbr, candidate: c })), more: r.more };
    },
    minLength: 2,
    none: 'Nobody you lead matches. Send an invitation from the Invitations page instead.',
  }), [unitId]);
  const roles = (rolesData?.roles || []).filter((r) => r.unit_id === unitId && r.key !== 'unit-leader' && !r.is_default);
  // Anyone else with an account, by their exact username: invited in their notices, or added at once and told (U9).
  const [username, setUsername] = useState(''); const [how, setHow] = useState<'invite' | 'add'>('invite');
  useEffect(() => { if (!open) { setUsername(''); setHow('invite'); } }, [open]);
  const byName = !picked && username.trim().length > 0;
  const submit = async () => {
    if (!picked && !byName) return;
    setBusy(true);
    try {
      if (picked) {
        await api.addMember(unitId, { user_id: picked.id, role_id: roleId || null, billet: billet || null, primary });
        toast.success(`${picked.last_name} enrolled in ${unitLabel}.`);
      } else {
        const r = await api.addByUsername(unitId, { username: username.trim(), mode: how, role_id: roleId || null, billet: billet || null });
        toast.success(r.mode === 'invite' ? `Invitation sent to ${r.name}. They join when they accept it.` : `${r.name} added to ${unitLabel}, and told.`);
      }
      qc.invalidateQueries({ queryKey: keys.team }); qc.invalidateQueries({ queryKey: ['personnel'] });
      onOpenChange(false);
    } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); }
  };
  const roleField = <Field label="Role" hint="Marine is always granted"><Select value={roleId || '__none'} onValueChange={(v) => setRoleId(v === '__none' ? '' : v)} options={[{ value: '__none', label: 'Marine (default)' }, ...roles.map((r) => ({ value: r.id, label: r.name }))]} /></Field>;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Enroll in ${unitLabel}`} description="Find a Marine you already lead, or name anyone else by their username." size="sm"
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy} disabled={!picked && !byName}>{picked ? 'Enroll' : how === 'invite' ? 'Send invitation' : 'Add now'}</Button></>}>
      <div className="space-y-3">
        {!picked && (
          <fieldset className="space-y-2 rounded-md border border-line p-3">
            <legend className="px-1 text-xs font-semibold text-ink-2">Anyone else, by username</legend>
            <Field label="Username" hint="Exactly as they sign in"><Input value={username} autoComplete="off" spellCheck={false} maxLength={40} onChange={(e) => setUsername(e.target.value)} placeholder="jsmith" /></Field>
            <div role="radiogroup" aria-label="How they join" className="space-y-1 text-sm">
              <label className="flex items-start gap-2"><input type="radio" name="how" className="mt-1" checked={how === 'invite'} onChange={() => setHow('invite')} /><span><span className="block font-medium text-ink">Send an invitation</span><span className="block text-xs text-ink-3">It waits in their notices; they join when they accept it.</span></span></label>
              <label className="flex items-start gap-2"><input type="radio" name="how" className="mt-1" checked={how === 'add'} onChange={() => setHow('add')} /><span><span className="block font-medium text-ink">Add them now</span><span className="block text-xs text-ink-3">For someone already in this Unit Instance: they are a member at once, and told who added them.</span></span></label>
            </div>
            {byName && roleField}
          </fieldset>
        )}
        {picked ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm">
            <span><span className="block font-medium text-ink">{picked.rank_abbr || ''} {picked.last_name}, {picked.first_name}</span><span className="block text-xs text-ink-3">@{picked.username}</span></span>
            <Button size="xs" variant="ghost" onClick={() => setPicked(null)} aria-label={`Change from ${picked.last_name} to someone else`}>Change</Button>
          </div>
        ) : <PersonPicker search={search} label="Find by username or last name" hint="Two letters or more" autoFocus onChoose={(p) => setPicked(isEnrollable(p) ? p.candidate : null)} />}
        {picked && <>{roleField}<Field label="Billet"><Input maxLength={80} value={billet} onChange={(e) => setBillet(e.target.value)} placeholder="Budget Analyst" /></Field><Switch checked={primary} onChange={setPrimary} label="Make this their primary unit" description="New entries default to sharing here." /></>}
      </div>
    </Dialog>
  );
}
