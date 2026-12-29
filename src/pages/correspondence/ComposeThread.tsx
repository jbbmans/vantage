import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button, Input, Select, Field } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import { readFailed } from '@/lib/loadState';
import { invalidateCorrespondence, type useContacts } from '@/lib/queries';
import { THREAD_SUBJECT_MAX } from '../../../shared/api/correspondence';

const emptyThread = { subject: '', unit_id: '', visibility: 'unit' as 'unit' | 'private', contact_id: '', follow_up_at: '' };

export function ComposeThread({ open, onOpenChange, contacts, units, defaultUnit, onOpen }: {
  open: boolean; onOpenChange: (o: boolean) => void; contacts: ReturnType<typeof useContacts>;
  units: string[]; defaultUnit: string; onOpen: (id: string) => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [d, setD] = useState({ ...emptyThread, unit_id: defaultUnit });
  const [during, busy] = usePending(open);
  const set = (k: keyof typeof emptyThread, v: string) => setD((prev) => ({ ...prev, [k]: v }));

  const save = () => during(async (here) => {
    if (!d.subject.trim()) { toast.error('Give the thread a subject.'); return; }
    try {
      const created = await api.createThread({
        subject: d.subject,
        unit_id: d.visibility === 'unit' ? (d.unit_id || defaultUnit) : null,
        visibility: d.visibility,
        contact_id: d.contact_id || null,
        follow_up_at: d.follow_up_at || null,
      });
      // Closed meanwhile and opened again, the form keeps what was typed in it since.
      setD((now) => (now === d ? { ...emptyThread, unit_id: defaultUnit } : now));
      invalidateCorrespondence(qc);
      if (here()) onOpen(created.id);
      toast.success('Thread started.', here() ? undefined : { label: 'Open', onClick: () => navigate(`/work/correspondence?thread=${encodeURIComponent(created.id)}`) });
    } catch (err) { toast.error(api.errorText(err)); }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New thread"
      description="A thread is one conversation about one thing. Link it to the work once it exists."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Start thread</Button></>}
    >
      <div className="space-y-3">
        <Field label="Subject" required><Input autoFocus value={d.subject} maxLength={THREAD_SUBJECT_MAX} onChange={(e) => set('subject', e.target.value)} placeholder="Aged obligation review, 1st Bn" /></Field>
        <Field label="Who it is with">
          <Select
            value={d.contact_id}
            onValueChange={(v) => set('contact_id', v === '__none' ? '' : v)}
            options={[{ value: '__none', label: 'Nobody yet' }, ...(contacts.data || []).map((c) => ({ value: String(c.id), label: `${c.name}${c.organization ? ` · ${c.organization}` : ''}` }))]}
          />
        </Field>
        {/* Contacts that could not be read are not the same as having none, so the form says so beside the list. */}
        {readFailed(contacts) && (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-ink-2">Your contacts could not load.<Button size="xs" onClick={() => contacts.refetch()}>Try again</Button></p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Who can see it" hint="private means only you">
            <Select value={d.visibility} onValueChange={(v) => set('visibility', v)} options={[{ value: 'unit', label: 'My unit' }, { value: 'private', label: 'Only me' }]} />
          </Field>
          {d.visibility === 'unit' && (
            <Field label="Unit"><Select value={d.unit_id} onValueChange={(v) => set('unit_id', v)} options={units.map((u) => ({ value: u, label: u }))} /></Field>
          )}
        </div>
        <Field label="Follow up on" hint="leave blank if nothing is owed back"><Input type="date" value={d.follow_up_at} onChange={(e) => set('follow_up_at', e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
