import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GraduationCap, Plus, RotateCcw, Save } from 'lucide-react';
import { Button, EmptyState, Field, Input, NumberInput, Select, Skeleton, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Table } from '@/components/common';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { humanize } from '@/lib/utils';
import type { OrgSummary } from '@/lib/tenancy';
import type { OrgPermission } from '../../../shared/permissions';
import { typedNumber } from '../../../shared/typedNumber';
import { useAct, usePendingAct } from '@/lib/useAct';
import { Failed } from '../sections';
import { NONE, StatusBadge, unitName, unitOptions, useConfiguration, useUnits } from './common';

type RequirementDraft = { id?: string; title: string; type: string; course_code: string; interval_months: string; unit_id: string; description: string };
const recurs = (m: number | null) => (!m ? 'Once' : m % 12 === 0 ? (m === 12 ? 'Every year' : `Every ${m / 12} years`) : `Every ${m} months`);

export function Training({ org }: { org: OrgSummary }) {
  const can = (p: OrgPermission) => org.permissions.includes(p);
  const qc = useQueryClient();
  const act = useAct();
  const { data, isPending, error, refetch } = useConfiguration(org.id);
  const units = useUnits(org.id);
  const [editing, setEditing] = useState<RequirementDraft | null>(null);
  const [send, sending] = usePendingAct(Boolean(editing));
  const refresh = () => qc.invalidateQueries({ queryKey: ['org', org.id] });
  if (isPending || units.isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  if (readFailed(units) || !units.data) return <Failed error={units.error} retry={() => units.refetch()} />;
  const active = units.data.units.filter((u) => u.active);
  const months = typedNumber(editing?.interval_months);
  const save = async () => {
    if (!editing || !months.ok) return;
    const body = { title: editing.title, type: editing.type, course_code: editing.course_code || null, interval_months: months.value, unit_id: editing.unit_id || null, description: editing.description || null };
    const r = await send(editing.id ? 'Requirement saved.' : 'Requirement added.', () => api.orgSaveTrainingRequirement(org.id, body, editing.id), refresh);
    if (r) setEditing(null);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="max-w-2xl text-sm text-ink-2">The training this Unit Instance requires, in one unit and the units beneath it or in every unit. The Training report checks each Marine’s shared training against it, by its title or its course code.</p>
        {can('org.config') && <Button className="ml-auto" size="sm" variant="primary" onClick={() => setEditing({ title: '', type: 'training', course_code: '', interval_months: '12', unit_id: '', description: '' })}><Plus className="h-4 w-4" />New requirement</Button>}
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        {!data.trainingRequirements.length ? <EmptyState icon={GraduationCap} title="No training requirements yet" description="Add the courses, qualifications and annual training your Marines must hold." /> : (
          <Table label="Training requirements" minWidth={760} head={<><th scope="col">Requirement</th><th scope="col" className="w-32">Kind</th><th scope="col" className="w-32">Recurs</th><th scope="col" className="w-40">Applies to</th><th scope="col" className="w-24">Status</th><th scope="col" className="relative w-40"><span className="sr-only">Actions</span></th></>}>
            {data.trainingRequirements.map((t) => (
              <tr key={t.id}>
                <td><span className="block text-sm font-medium text-ink">{t.title}</span><span className="block text-xs text-ink-3">{[t.course_code, t.description].filter(Boolean).join(' · ')}</span></td>
                <td className="text-xs text-ink-2">{humanize(t.type)}</td>
                <td className="text-xs text-ink-2">{recurs(t.interval_months)}</td>
                <td className="text-xs text-ink-2">{t.unit_id ? unitName(units.data.units, t.unit_id) : 'Every unit'}</td>
                <td><StatusBadge active={t.active} /></td>
                <td className="text-right">{can('org.config') && <span className="flex justify-end gap-1">
                  {t.active ? <Button size="xs" variant="ghost" aria-label={`Edit ${t.title}`} onClick={() => setEditing({ id: t.id, title: t.title, type: t.type, course_code: t.course_code || '', interval_months: t.interval_months ? String(t.interval_months) : '', unit_id: t.unit_id || '', description: t.description || '' })}>Edit</Button> : null}
                  {t.active
                    ? <Button size="xs" variant="ghost" aria-label={`Retire ${t.title}`} onClick={() => act('Requirement retired.', () => api.orgSaveTrainingRequirement(org.id, { active: false }, t.id), refresh)}>Retire</Button>
                    : <Button size="xs" variant="ghost" aria-label={`Restore ${t.title}`} onClick={() => act('Requirement restored.', () => api.orgSaveTrainingRequirement(org.id, { active: true }, t.id), refresh)}><RotateCcw className="h-3 w-3" />Restore</Button>}
                </span>}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} size="sm" title={editing?.id ? `Edit ${editing.title}` : 'New training requirement'}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={!editing?.title.trim() || !months.ok} onClick={save}><Save className="h-4 w-4" />Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <Field label="Title" required><Input autoFocus maxLength={120} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Annual Cyber Awareness" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Kind"><Select value={editing.type} onValueChange={(v) => setEditing({ ...editing, type: v })} options={data.catalog.trainingTypes.map((t) => ({ value: t, label: humanize(t) }))} /></Field>
              <Field label="Course code" hint="optional"><Input maxLength={40} className="mono" value={editing.course_code} onChange={(e) => setEditing({ ...editing, course_code: e.target.value })} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Recurs every" hint="months; empty for once" error={months.error}><NumberInput min={1} max={120} value={editing.interval_months} onChange={(e) => setEditing({ ...editing, interval_months: e.target.value })} /></Field>
              <Field label="Applies to"><Select value={editing.unit_id || NONE} onValueChange={(v) => setEditing({ ...editing, unit_id: v === NONE ? '' : v })} options={[{ value: NONE, label: 'Every unit' }, ...unitOptions(active)]} /></Field>
            </div>
            <Field label="Description" hint="optional"><Textarea rows={2} maxLength={300} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}
