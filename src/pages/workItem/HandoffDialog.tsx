import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { Button, Field, Select, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';

/** Passing held work on, or, for a leader, putting unheld work in somebody's hands. Same record either way. */
export function HandoffDialog({ itemId, version, assigning, onClose, onDone }: { itemId: string; version: number; assigning: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const candidates = useQuery({ queryKey: ['handoff-candidates', itemId], queryFn: () => api.handoffCandidates(itemId) });
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={assigning ? 'Assign this' : 'Hand this off'} description={assigning ? 'Nobody holds this yet. The history records who assigned it, to whom, and what you said.' : 'Your entries stay yours. The history records who passed it, to whom, and what you said.'} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!to || !note.trim()} onClick={async () => {
        setBusy(true);
        try { await api.handOffWork(itemId, { to_user_id: to, note, version }); toast.success(assigning ? 'Assigned.' : 'Handed off.'); onDone(); }
        catch (e) { toast.error(api.errorText(e)); }
        finally { setBusy(false); }
      }}><Users className="h-4 w-4" />{assigning ? 'Assign' : 'Hand off'}</Button></>}>
      <div className="space-y-3">
        <Field label="To">
          <Select value={to} onValueChange={setTo} placeholder={candidates.isPending ? 'Loading…' : candidates.data?.length === 0 ? 'Nobody else can pick this up' : 'Choose a teammate'}
            options={(candidates.data || []).map((p) => ({ value: p.id, label: [p.rank, p.name].filter(Boolean).join(' ') }))} />
        </Field>
        <Field label="What they need to know" required><Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Award and invoices recorded. Funding decision next." /></Field>
      </div>
    </Dialog>
  );
}
