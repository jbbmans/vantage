// The filters that narrow a duty list: its period, unit and status.
import { Field, Select } from '@/components/ui/primitives';
import DateRangePicker from '@/components/DateRangePicker';
import { DUTY_STATUSES, DUTY_STATUS_LABELS } from '../../../shared/duty';
import type { useDutyPage } from './useDutyPage';

type Props = Pick<ReturnType<typeof useDutyPage>, 'range' | 'custom' | 'unitChoices' | 'unit' | 'setUnit' | 'status' | 'setStatus'>;

export function DutyFilters({ range, custom, unitChoices, unit, setUnit, status, setStatus }: Props) {
  return (
    <div role="group" aria-label="Narrow the list" className="card mb-3 grid grid-cols-1 gap-3 p-3 sm:grid-cols-3">
      <Field label="Period" className={custom ? 'sm:col-span-3' : undefined}>
        <DateRangePicker stacked value={range} ignored={range.ignored} onChange={range.set} className={custom ? 'w-full sm:w-56' : 'w-full'} />
      </Field>
      {unitChoices.length > 1 && (
        <Field label="Unit"><Select className="w-full" value={unit || 'all'} onValueChange={(v) => setUnit(v === 'all' ? '' : v)}
          options={[{ value: 'all', label: 'All units' }, ...unitChoices.map((u) => ({ value: u.id, label: u.name }))]} /></Field>
      )}
      <Field label="Status"><Select className="w-full" value={status ?? 'all'} onValueChange={(v) => setStatus(v === 'all' ? '' : v)}
        options={[{ value: 'all', label: 'Any status' }, ...DUTY_STATUSES.map((s) => ({ value: s, label: DUTY_STATUS_LABELS[s] }))]} /></Field>
    </div>
  );
}
