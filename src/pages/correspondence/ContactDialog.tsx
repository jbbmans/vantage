import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, Select, Textarea, Field } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { can, useIdentity, correspondenceKeys } from '@/lib/queries';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import { CONTACT_LIMITS } from '../../../shared/api/correspondence';
import { PERMISSIONS } from '../../../shared/permissions';

const emptyContact = { name: '', email: '', organization: '', role: '', phone: '', notes: '', visibility: 'unit' as 'unit' | 'private', unit_id: '' };

/** A new contact, or, given one, a correction to it: people change jobs, numbers and addresses. */
export function ContactDialog({ open, onOpenChange, contact, units, defaultUnit, onSaved }: {
  open: boolean; onOpenChange: (o: boolean) => void; contact?: api.ContactRow | null; units: string[]; defaultUnit: string; onSaved: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const [d, setD] = useState(() => (contact
    ? Object.fromEntries((Object.keys(emptyContact) as Array<keyof typeof emptyContact>).map((k) => [k, contact[k] ?? ''])) as typeof emptyContact
    : { ...emptyContact, unit_id: defaultUnit }));
  const [during, busy] = usePending(open);
  const set = (k: keyof typeof emptyContact, v: string) => setD((prev) => ({ ...prev, [k]: v }));
  // Someone else's shared contact stays shared, and moves only to a unit where this leader manages records too (ADR-0035).
  const delegated = Boolean(contact) && contact!.owner_id !== identity?.user.id;
  const unitChoices = delegated ? units.filter((u) => u === contact!.unit_id || can(identity, PERMISSIONS.MANAGE_RECORDS, u)) : units;

  const save = () => during(async (here) => {
    if (!d.name.trim()) { toast.error('A contact needs a name.'); return; }
    try {
      const body = { ...d, unit_id: d.visibility === 'unit' ? (d.unit_id || defaultUnit) : null };
      if (contact) await api.updateContact(String(contact.id), { ...body, version: contact.version }); else await api.createContact(body);
      // Closed meanwhile and opened again, the form keeps what was typed in it since.
      setD((now) => (now === d ? { ...emptyContact, unit_id: defaultUnit } : now));
      onSaved();
      if (here()) onOpenChange(false);
    } catch (err) {
      toast.error(api.errorText(err));
      // Changed or withdrawn meanwhile: the dialog closes and the list reloads, so opening it again starts from the
      // contact as it now stands, as the message says, rather than refusing the same stale version again.
      if (err instanceof api.ApiError && (err.status === 409 || err.status === 404)) {
        qc.invalidateQueries({ queryKey: correspondenceKeys.contacts });
        if (here()) onOpenChange(false);
      }
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={contact ? 'Edit contact' : 'New contact'}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save contact</Button></>}
    >
      <div className="space-y-3">
        <Field label="Name" required><Input autoFocus value={d.name} maxLength={CONTACT_LIMITS.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Email"><Input value={d.email} maxLength={CONTACT_LIMITS.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Phone"><Input value={d.phone} maxLength={CONTACT_LIMITS.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Organization"><Input value={d.organization} maxLength={CONTACT_LIMITS.organization} onChange={(e) => set('organization', e.target.value)} placeholder="DFAS" /></Field>
          <Field label="Role"><Input value={d.role} maxLength={CONTACT_LIMITS.role} onChange={(e) => set('role', e.target.value)} placeholder="Budget analyst" /></Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Who can see it" hint={delegated ? 'only the person who added it can make it private' : undefined}>
            <Select value={d.visibility} onValueChange={(v) => set('visibility', v)} disabled={delegated} options={[{ value: 'unit', label: 'My unit' }, { value: 'private', label: 'Only me' }]} />
          </Field>
          {d.visibility === 'unit' && <Field label="Unit"><Select value={d.unit_id} onValueChange={(v) => set('unit_id', v)} options={unitChoices.map((u) => ({ value: u, label: u }))} /></Field>}
        </div>
        <Field label="Notes"><Textarea rows={2} value={d.notes} maxLength={CONTACT_LIMITS.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
