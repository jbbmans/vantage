import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Select, Switch } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { keys } from '@/lib/queries';
import * as api from '@/lib/api';

/** Who is moved: enough to name them and to leave out the teams they are already in. */
export type MovePerson = { id: string; rank_abbr: string | null; last_name: string; memberships: Array<{ unit_id: string }> };

export function MoveDialog({ move, onClose, targets, unitLabel }: { move: { person: MovePerson; from: string } | null; onClose: () => void; targets: Array<{ id: string; depth: number; label: string }>; unitLabel: (id: string) => string }) {
  const toast = useToast(); const qc = useQueryClient();
  const [to, setTo] = useState(''); const [carry, setCarry] = useState(false); const [busy, setBusy] = useState(false);
  const options = move ? targets.filter((t) => t.id !== move.from && !move.person.memberships.some((m) => m.unit_id === t.id)).sort((x, y) => y.depth - x.depth) : [];
  useEffect(() => { setTo(options[0]?.id || ''); setCarry(false); }, [move]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = move ? `${move.person.rank_abbr || ''} ${move.person.last_name}`.trim() : '';
  const submit = async () => {
    if (!move || !to) return;
    setBusy(true);
    try {
      const r = await api.moveMember(move.from, move.person.id, { to, entries: carry ? 'move' : 'stay' });
      qc.invalidateQueries({ queryKey: keys.team }); qc.invalidateQueries({ queryKey: ['unit-overview'] }); qc.invalidateQueries({ queryKey: ['personnel'] });
      toast.success(`${name} moved to ${unitLabel(to)}.${r.rolesSkipped?.length ? ` Not carried over: ${r.rolesSkipped.join(', ')}.` : ''}`);
      onClose();
    } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={Boolean(move)} onOpenChange={(o) => { if (!o) onClose(); }} title={`Move ${name}`} description={move ? `From ${unitLabel(move.from)}. Their account, private entries and history stay with them. They sign in again to see the new team.` : ''} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy} disabled={!to}>Move</Button></>}>
      <div className="space-y-3">
        <Field label="New team"><Select value={to} onValueChange={setTo} options={options.map((t) => ({ value: t.id, label: t.label }))} /></Field>
        <Switch checked={carry} onChange={setCarry} label="Take their shared entries with them" description={carry ? `Activities and training they shared with ${move ? unitLabel(move.from) : 'the old team'} move to the new team and stay editable. Team tasks, goals and projects stay behind.` : `Entries stay with ${move ? unitLabel(move.from) : 'the old team'}, where the work was done, and become read-only. They still count toward the command.`} />
        <p className="text-xs text-ink-3">Roles move with them when the new team has the same role and you may grant it. Open work they had claimed on the old team is released. Their assignment start and end stay with the old team; set them again in the new one.</p>
      </div>
    </Dialog>
  );
}
