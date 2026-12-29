import { useEffect, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { usePending } from '@/lib/useAct';
import * as api from '@/lib/api';

/** A functional responsibility carried beside the billet: Safety NCO, Voting Assistance Officer. It grants nothing. */
export function ResponsibilityDialog({ target, onClose, onSaved }: { target: { userId: string; name: string; unitId: string; unitLabel: string } | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState(''); const [start, setStart] = useState(''); const [end, setEnd] = useState(''); const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [during, busy] = usePending(Boolean(target));
  useEffect(() => { setTitle(''); setStart(''); setEnd(''); setReason(''); setErrors({}); }, [target]);
  const save = () => during(async (here) => {
    if (!target) return;
    if (!title.trim()) { setErrors({ title: 'Name the responsibility.' }); return; }
    setErrors({});
    try {
      await api.addResponsibility(target.unitId, target.userId, { title: title.trim(), starts_on: start || null, ends_on: end || null, reason: reason.trim() || null });
      toast.success(`${title.trim()} added for ${target.name}.`);
      onSaved(); if (here()) onClose();
    } catch (e) {
      if (here() && e instanceof api.ApiError && e.fieldErrors) setErrors(e.fieldErrors);
      toast.error(api.errorText(e));
    }
  });
  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => { if (!o) onClose(); }} size="sm"
      title={target ? `New responsibility for ${target.name}` : ''}
      description={target ? `In ${target.unitLabel}. A duty they carry beside their billet. It gives no access in Vantage.` : ''}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy}>Add</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Responsibility" className="col-span-2" error={errors.title} required><Input autoFocus maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Safety NCO" /></Field>
        <Field label="From" error={errors.starts_on}><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Until" error={errors.ends_on}><Input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></Field>
        <Field label="Why (optional)" className="col-span-2" error={errors.reason}><Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Appointed by the commander’s letter" /></Field>
      </div>
    </Dialog>
  );
}
