import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileWarning, Plus, RotateCcw, Save } from 'lucide-react';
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
import type { DutyDraft } from './Duty';

// Financial error reports (ADR-0021)

/**
 * The kinds of financial error report the Unit Instance's units file and compare: the standard five and any of its own.
 * A retired type keeps its filed reports, still readable; no new report is filed under it until it is restored.
 */
export function ErrorReportTypes({ org }: { org: OrgSummary }) {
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
    const r = await send(editing.id ? 'Error report type saved.' : 'Error report type added.', () => api.orgSaveErrorReportType(org.id, { code: editing.code || editing.name, name: editing.name, description: editing.description || null }, editing.id), refresh);
    if (r) setEditing(null);
  };
  const missing = data.catalog.standardErrorReportTypes.filter((s) => !data.errorReportTypes.some((t) => t.code === s.code));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="max-w-2xl text-sm text-ink-2">Each unit files these reports under Work → Error reports, and compares each one with the report before it. Retiring a type keeps every report filed under it. Once a report is filed under a type, its name and code stay as they are, so the report keeps the type it was filed as: for a different report, retire the type and add another.</p>
        {can('org.config') && <span className="ml-auto flex flex-wrap gap-2">
          {missing.length > 0 && <Button size="sm" onClick={() => act(`Added ${missing.length} error report types.`, () => api.orgAddStandardErrorReportTypes(org.id), refresh)}>Add the standard list</Button>}
          <Button size="sm" variant="primary" onClick={() => setEditing({ code: '', name: '', description: '' })}><Plus className="h-4 w-4" />New error report type</Button>
        </span>}
      </div>
      <div className="card" style={{ overflow: 'hidden' }}>
        {!data.errorReportTypes.length ? <EmptyState icon={FileWarning} title="No error report types yet" description={`Start from the standard list (${data.catalog.standardErrorReportTypes.map((t) => t.code).join(', ')}) or add your own.`} /> : (
          <Table label="Error report types" minWidth={600} head={<><th scope="col" className="w-36">Code</th><th scope="col">Name</th><th scope="col" className="w-24">Status</th><th scope="col" className="relative w-40"><span className="sr-only">Actions</span></th></>}>
            {data.errorReportTypes.map((t) => (
              <tr key={t.id}>
                <td className="mono text-xs text-ink">{t.code}</td>
                <td><span className="block text-sm text-ink">{t.name}</span>{t.description && <span className="block text-xs text-ink-3">{t.description}</span>}</td>
                <td><StatusBadge active={t.active} /></td>
                <td className="text-right">{can('org.config') && <span className="flex justify-end gap-1">
                  {t.active ? <Button size="xs" variant="ghost" aria-label={`Edit ${t.name}`} onClick={() => setEditing({ id: t.id, code: t.code, name: t.name, description: t.description || '' })}>Edit</Button> : null}
                  {t.active
                    ? <Button size="xs" variant="ghost" aria-label={`Retire ${t.name}`} onClick={() => act('Error report type retired.', () => api.orgSaveErrorReportType(org.id, { active: false }, t.id), refresh)}>Retire</Button>
                    : <Button size="xs" variant="ghost" aria-label={`Restore ${t.name}`} onClick={() => act('Error report type restored.', () => api.orgSaveErrorReportType(org.id, { active: true }, t.id), refresh)}><RotateCcw className="h-3 w-3" />Restore</Button>}
                </span>}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => { if (!o) setEditing(null); }} size="sm" title={editing?.id ? `Edit ${editing.name}` : 'New error report type'}
        footer={<><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={sending} disabled={!editing?.name.trim()} onClick={save}><Save className="h-4 w-4" />Save</Button></>}>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-[1fr_8rem] gap-3">
              <Field label="Name" required><Input autoFocus maxLength={80} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Unliquidated obligations" /></Field>
              <Field label="Code" hint="from the name if empty"><Input maxLength={20} className="mono uppercase" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></Field>
            </div>
            <Field label="Description" hint="optional"><Textarea rows={2} maxLength={300} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}
