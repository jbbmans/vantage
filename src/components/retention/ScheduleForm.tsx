import { useRef, useState } from 'react';
import { Button, Field, Input, Select, Switch, useRefusal } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { usePending } from '@/lib/useAct';
import * as api from '@/lib/api';
import { humanize } from '@/lib/utils';
import type { Disposition, RetentionSchedule } from '../../../shared/api/orgs';

export type ScheduleDraft = Pick<RetentionSchedule, 'record_type' | 'disposition' | 'authority' | 'notes'> & { retain_days: number | string; enabled: boolean };

/** One record type's retention schedule. It closes once saved; refused, it stays with what was typed and says why. */
export function ScheduleForm({ orgId, initial, onClose, onSaved }: { orgId: string; initial: ScheduleDraft; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState(initial);
  const [during, saving] = usePending();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refused, setRefused] = useState('');
  const form = useRef<HTMLDivElement | null>(null);
  const refuse = useRefusal(form, setRefused);
  const save = () => during(async (here) => {
    setErrors({}); setRefused('');
    try {
      await withSudo(() => api.orgSaveSchedule(orgId, { ...draft, retain_days: Number(draft.retain_days) }));
      toast.success('Schedule saved.'); onSaved(); if (here()) onClose();
    } catch (e) {
      if (!here()) { toast.error(api.errorText(e)); return; }
      setErrors(e instanceof api.ApiError ? e.fieldErrors || {} : {}); refuse(api.errorText(e));
    }
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={`Retention for ${humanize(draft.record_type)}`} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={save}>Save schedule</Button></>}>
      <div ref={form} className="space-y-3">
        <Field label="Keep for" hint="days from the record's own date" error={errors.retain_days}><Input inputMode="numeric" value={String(draft.retain_days)} onChange={(e) => setDraft({ ...draft, retain_days: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
        <Field label="Then">
          <Select value={draft.disposition} onValueChange={(v) => setDraft({ ...draft, disposition: v as Disposition })}
            options={[{ value: 'review', label: 'Report only: never acts on its own' }, { value: 'anonymize', label: 'Anonymize: keep the counts, drop the words' }, { value: 'destroy', label: 'Destroy: remove the row' }]} />
        </Field>
        <Field label="Authority" hint="the schedule this comes from" error={errors.authority}><Input maxLength={300} value={draft.authority || ''} onChange={(e) => setDraft({ ...draft, authority: e.target.value })} placeholder="NARA GRS 2.2, item 010" /></Field>
        <Switch checked={Boolean(draft.enabled)} onChange={(v) => setDraft({ ...draft, enabled: v })} label="Enabled" description="Off means this schedule is recorded but never runs." />
        {refused && <p role="alert" className="text-sm text-bad">{refused}</p>}
      </div>
    </Dialog>
  );
}
