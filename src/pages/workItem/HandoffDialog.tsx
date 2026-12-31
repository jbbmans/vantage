import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { Button, Field, Select, Textarea } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';

/** Passing held work on, or, for a leader, putting unheld work in somebody's hands. Same record either way. */
export function HandoffDialog({ itemId, version, assigning, onRefused, onClose, onDone }: { itemId: string; version: number; assigning: boolean; onRefused: (e: unknown, closed: () => boolean) => Promise<void>; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const candidates = useQuery({ queryKey: ['handoff-candidates', itemId], queryFn: () => api.handoffCandidates(itemId) });
  const [picked, setTo] = useState('');
  // The list is read again when the work changed under this dialog, and somebody picked before may be off it.
  const to = candidates.data?.some((p) => p.id === picked) ? picked : '';
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // Not the same as nobody being able to take it, so it is said, and tried again from here.
  const unread = candidates.isError && !candidates.data;
  // Closed before the answer came, the page only has to catch up: a dialog opened since is not this answer's to close.
  const closed = useRef(false);
  const close = () => { closed.current = true; onClose(); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={assigning ? 'Assign this' : 'Hand this off'} description={assigning ? 'Nobody holds this yet. The history records who assigned it, to whom, and what you said.' : 'Your entries stay yours. The history records who passed it, to whom, and what you said.'} size="sm"
      footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" loading={busy} disabled={!to} onClick={async () => {
        setBusy(true);
        try { await api.handOffWork(itemId, { to_user_id: to, note, version }); toast.success(assigning ? 'Assigned.' : 'Handed off.'); if (!closed.current) onClose(); onDone(); }
        catch (e) { await onRefused(e, () => closed.current); }
        finally { setBusy(false); }
      }}><Users className="h-4 w-4" />{assigning ? 'Assign' : 'Hand off'}</Button></>}>
      <div className="space-y-3">
        <Field label="To">
          <Select value={to} onValueChange={setTo} disabled={unread} placeholder={candidates.isPending ? 'Loading…' : candidates.data?.length === 0 ? 'Nobody else can pick this up' : 'Choose a teammate'}
            options={(candidates.data || []).map((p) => ({ value: p.id, label: [p.rank, p.name].filter(Boolean).join(' ') }))} />
        </Field>
        {unread && <PartFailed error={candidates.error} retry={() => void candidates.refetch()} />}
        <Field label="What they need to know" hint="optional"><Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Award and invoices recorded. Funding decision next." /></Field>
      </div>
    </Dialog>
  );
}
