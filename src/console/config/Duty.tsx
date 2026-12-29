import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw, Save, ShieldAlert } from 'lucide-react';
import { Button, EmptyState, Field, Input, Skeleton, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Table } from '@/components/common';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import type { OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import { useAct, usePendingAct } from '@/lib/useAct';
import { Failed } from '../sections';
import { StatusBadge, useConfiguration } from './common';
import { DutyScoring } from './DutyScoring';

export type DutyDraft = { id?: string; code: string; name: string; description: string };

export function Duty({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const act = useAct();
  const { data, isPending, error, refetch } = useConfiguration(org.id);
  const [editing, setEditing] = useState<DutyDraft | null>(null);
  const [send, sending] = usePendingAct(Boolean(editing));
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', org.id] });
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  const save = async () => {
    if (!editing) return;
    const r = await send(editing.id ? 'Duty type saved.' : 'Duty type added.', () => api.orgSaveDutyType(org.id, { code: editing.code || editing.name, name: editing.name, description: editing.description || null }, editing.id), refresh);
    if (r) setEditing(null);
  };
  const missing = data.catalog.standardDutyTypes.filter((s) => !data.dutyTypes.some((d) => d.code === s.code));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="max-w-2xl text-sm text-ink-2">Marines record the duty they stood under Records → Duty, choosing from these types. Each duty is scored under the scoring version in force on its first day, and keeps that score when a later version is published.</p>
        {can('org.config') && <span className="ml-auto flex flex-wrap gap-2">
          {missing.length > 0 && <Button size="sm" onClick={() => act(`Added ${missing.length} duty types.`, () => api.orgAddStandardDutyTypes(org.id), refresh)}>Add the standard list</Button>}
          <Button size="sm" variant="primary" onClick={() => setEditing({ code: '', name: '', description: '' })}><Plus className="h-4 w-4" />New duty type</Button>
        </span>}
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        {!data.dutyTypes.length ? <EmptyState icon={ShieldAlert} title="No duty types yet" description={`Start from the standard list (${data.catalog.standardDutyTypes.map((d) => d.name).join(', ')}) or add your own.`} /> : (
          <Table label="Duty types" minWidth={600} head={<><th scope="col" className="w-36">Code</th><th scope="col">Name</th><th scope="col" className="w-24">Status</th><th scope="col" className="relative w-40"><span className="sr-only">Actions</span></th></>}>
            {data.dutyTypes.map((d) => (
              <tr key={d.id}>
                <td className="mono text-xs text-ink">{d.code}</td>
                <td><span className="block text-sm text-ink">{d.name}</span>{d.description && <span className="block text-xs text-ink-3">{d.description}</span>}</td>
                <td><StatusBadge active={d.active} /></td>
                <td className="text-right">{can('org.config') && <span className="flex justify-end gap-1">
                  {d.active ? <Button size="xs" variant="ghost" aria-label={`Edit ${d.name}`} onClick={() => setEditing({ id: d.id, code: d.code, name: d.name, description: d.description || '' })}>Edit</Button> : null}
                  {d.active
                    ? <Button size="xs" variant="ghost" aria-label={`Retire ${d.name}`} onClick={() => act('Duty type retired.', () => api.orgSaveDutyType(org.id, { active: false }, d.id), refresh)}>Retire</Button>
                    : <Button size="xs" variant="ghost" aria-label={`Restore ${d.name}`} onClick={() => act('Duty type restored.', () => api.orgSaveDutyType(org.id, { active: true }, d.id), refresh)}><RotateCcw className="h-3 w-3" />Restore</Button>}
                </span>}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      <DutyScoring org={org} data={data} />
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} size="sm" title={editing?.id ? `Edit ${editing.name}` : 'New duty type'}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={!editing?.name.trim()} onClick={save}><Save className="h-4 w-4" />Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_8rem] gap-3">
              <Field label="Name" required><Input autoFocus maxLength={60} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Barracks Duty" /></Field>
              <Field label="Code" hint="from the name if empty"><Input maxLength={20} className="mono uppercase" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></Field>
            </div>
            <Field label="Description" hint="optional"><Textarea rows={2} maxLength={300} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}
