import { Lock, Users } from 'lucide-react';
import { can, useIdentity } from '@/lib/queries';
import { Select } from '@/components/ui/primitives';
import { RadioCards, type RadioCard } from '@/components/RadioCards';

export default function VisibilityPicker({ value, unitId, onChange, compact = false, permission }: { value: 'private' | 'unit'; unitId?: string | null; onChange: (v: { visibility: 'private' | 'unit'; unit_id?: string | null }) => void; compact?: boolean; permission?: number }) {
  const { data: identity } = useIdentity();
  const allowed = (unit: string) => !permission || can(identity, permission, unit);
  const memberships = (identity?.memberships || []).filter((m) => allowed(m.unit_id));
  const canShare = memberships.length > 0;
  const options: Array<RadioCard<'private' | 'unit'>> = [
    { value: 'private', label: 'Only me', icon: Lock, hint: compact ? undefined : 'Never visible to leaders or the unit.' },
    { value: 'unit', label: 'Share with unit', icon: Users, hint: compact ? undefined : canShare ? 'Readable by leaders with the View shared records permission.' : permission ? 'Your role cannot post shared work here.' : 'Join a unit to share.', disabled: !canShare },
  ];
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs font-semibold text-ink-2">Who can see this</p>
      <RadioCards label="Visibility" className={compact ? 'grid-cols-2' : 'sm:grid-cols-2'} value={value} options={options}
        onChoose={(v) => onChange({ visibility: v, unit_id: v === 'unit' ? (unitId && allowed(unitId) ? unitId : memberships[0]?.unit_id || null) : unitId })} />
      {value === 'unit' && memberships.length > 1 && (
        <div className="mt-2"><Select aria-label="Unit" value={unitId || identity?.homeUnitId || ''} onValueChange={(u) => onChange({ visibility: 'unit', unit_id: u })} options={memberships.map((m) => ({ value: m.unit_id, label: m.unit_short || m.unit_name }))} /></div>
      )}
    </div>
  );
}
