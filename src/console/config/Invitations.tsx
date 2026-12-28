import { useState } from 'react';
import { Field, Select, Skeleton } from '@/components/ui/primitives';
import { Invitations as UnitInvitations } from '@/components/unitAdmin/Invitations';
import type { OrgSummary } from '@/lib/tenancy';
import { readFailed } from '@/lib/loadState';
import { Failed } from '../sections';
import { unitOptions, useUnits } from './common';

/**
 * Invitations and join codes for any unit of the Unit Instance, chosen above them. A unit's Invitations page draws them
 * with the same component (ADR-0081), so a Unit Manager who manages members enrolls people exactly as a unit leader does.
 */
export function Invitations({ org }: { org: OrgSummary }) {
  const { data, isPending, error, refetch } = useUnits(org.id);
  const [unitId, setUnitId] = useState('');
  if (isPending) return <Skeleton className="h-64" />;
  if (readFailed({ data, error }) || !data) return <Failed error={error} retry={() => refetch()} />;
  const active = data.units.filter((u) => u.active);
  const shown = unitId || org.root_unit_id || active[0]?.id || '';
  const unitLabel = (id: string) => { const u = data.units.find((x) => x.id === id); return u ? u.short_name || u.name : id; };
  return (
    <div className="space-y-4">
      <Field label="Unit" className="w-64"><Select aria-label="Unit" value={shown} onValueChange={setUnitId} options={unitOptions(active)} /></Field>
      <UnitInvitations key={shown} unitId={shown} unitLabel={unitLabel} />
    </div>
  );
}
