import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Field, Panel, Select, Textarea } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { PartFailed } from '@/components/Failed';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { Table } from '@/components/common';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { formatStamp } from '@/lib/utils';
import { useAdmin } from '../useAdmin';
import type { InstanceFlagStatus } from '../../../shared/api/platform';

/**
 * A feature withheld from one Unit Instance, with a reason its Lead Unit Managers are told (ADR-0014). Withholding never
 * turns on for one Unit Instance what the service has off.
 */
export function InstanceFlags({ report, editable, refresh }: { report: InstanceFlagStatus; editable: boolean; refresh: () => void }) {
  const orgs = useAdmin('orgs', api.platformOrgs);
  const toast = useToast(); const qc = useQueryClient();
  const [draft, setDraft] = useState({ orgId: '', flag: '', reason: '' });
  const [confirm, setConfirm] = useState<null | { orgId: string; orgName: string; flag: string; label: string; withheld: boolean; reason: string }>(null);
  const [busy, setBusy] = useState(false);
  const label = (key: string) => report.flags.find((f) => f.key === key)?.label ?? key;
  const choices = (orgs.data?.organizations ?? []).filter((o) => o.status !== 'archived');
  const taken = new Set(report.withheld.map((w) => `${w.org_id}:${w.flag}`));
  const ready = draft.orgId && draft.flag && draft.reason.trim().length >= 10 && !taken.has(`${draft.orgId}:${draft.flag}`);
  const apply = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      await withSudo(() => api.platformInstanceFeature(confirm.orgId, confirm.flag, { withheld: confirm.withheld, reason: confirm.reason || null }));
      toast.success(confirm.withheld ? `${confirm.label} off for ${confirm.orgName}. Its Lead Unit Managers are told.` : `${confirm.label} follows the service again for ${confirm.orgName}.`);
      if (confirm.withheld) setDraft({ orgId: '', flag: '', reason: '' });
      setConfirm(null); refresh(); qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Panel title="Withheld from one Unit Instance" subtitle={editable ? 'Turns a feature off for one Unit Instance only; its Lead Unit Managers are told why' : 'Changing these takes Platform settings'}>
      <ul className="mb-3 space-y-1 text-xs text-ink-3">
        {report.flags.map((f) => <li key={f.key}><span className="text-ink">{f.label}</span>: {f.hint}{f.serviceOn ? '' : ' The service has it off for everyone at the moment.'}</li>)}
      </ul>
      {!report.withheld.length ? <p className="text-sm text-ink-3">Nothing is withheld. Every Unit Instance has every feature the service runs.</p> : (
        <Table label="Withheld from one Unit Instance" minWidth={560} head={<><th>Unit Instance</th><th>Feature</th><th>Why</th><th>Since</th><th /></>}>
          {report.withheld.map((w) => (
            <tr key={`${w.org_id}:${w.flag}`}>
              <td className="text-xs">{w.org_name}</td>
              <td className="text-xs">{w.label}</td>
              <td className="max-w-xs text-xs text-ink-2">{w.reason}</td>
              <td className="fig text-xs text-ink-3">{formatStamp(w.set_at)}{w.set_by_name ? <span className="block">{w.set_by_name}</span> : null}</td>
              <td className="text-right">{editable && <Button size="sm" onClick={() => setConfirm({ orgId: w.org_id, orgName: w.org_name, flag: w.flag, label: w.label, withheld: false, reason: '' })}>Give it back</Button>}</td>
            </tr>
          ))}
        </Table>
      )}
      {editable && (
        <form className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (ready) { const org = choices.find((o) => o.id === draft.orgId); setConfirm({ orgId: draft.orgId, orgName: org?.name ?? 'the Unit Instance', flag: draft.flag, label: label(draft.flag), withheld: true, reason: draft.reason.trim() }); } }}>
          {readFailed(orgs) && <PartFailed className="sm:col-span-2" error={orgs.error} what="The Unit Instances" retry={() => void orgs.refetch()} />}
          <Field label="Unit Instance"><Select aria-label="Unit Instance" value={draft.orgId} onValueChange={(v) => setDraft({ ...draft, orgId: v })} options={choices.map((o) => ({ value: o.id, label: o.name }))} placeholder="Choose" /></Field>
          <Field label="Feature"><Select aria-label="Feature" value={draft.flag} onValueChange={(v) => setDraft({ ...draft, flag: v })} options={report.flags.map((f) => ({ value: f.key, label: f.label }))} placeholder="Choose" /></Field>
          <Field label="Why" required hint="its Lead Unit Managers read this; at least ten characters" className="sm:col-span-2"><Textarea rows={2} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} maxLength={500} placeholder="Attachments paused while the command’s records officer reviews spillage" /></Field>
          <div className="sm:col-span-2"><Button type="submit" disabled={!ready}>Turn off for this Unit Instance</Button>{draft.orgId && draft.flag && taken.has(`${draft.orgId}:${draft.flag}`) && <span className="ml-3 text-xs text-ink-3">Already off there.</span>}</div>
        </form>
      )}
      <ConfirmDialog open={Boolean(confirm)} onOpenChange={(o) => { if (!o) setConfirm(null); }} danger={Boolean(confirm?.withheld)} loading={busy}
        title={confirm ? (confirm.withheld ? `Turn ${confirm.label.toLowerCase()} off for ${confirm.orgName}?` : `Give ${confirm.orgName} ${confirm.label.toLowerCase()} back?`) : ''}
        body={confirm ? (confirm.withheld
          ? <><p>Nobody in {confirm.orgName} can use it until it is given back. What is already there stays readable. Its Lead Unit Managers are told, with your reason.</p><p className="mt-2 text-ink-3">Reason: {confirm.reason}</p></>
          : <p>{confirm.orgName} follows the service’s setting again, and its Lead Unit Managers are told.</p>) : null}
        confirmLabel={confirm?.withheld ? 'Turn off' : 'Give it back'} onConfirm={apply} />
    </Panel>
  );
}
