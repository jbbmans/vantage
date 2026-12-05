// The duty a Marine shared, as a table on a wide screen and as a list on a phone.
import { Button, Badge } from '@/components/ui/primitives';
import { Table } from '@/components/common';
import { TimeframeText } from '@/components/Timeframe';
import { canCorrectDuty } from '@/lib/queries';
import { formatNumber } from '../../../shared/metrics';
import { DUTY_TONE } from '@/components/DutyDialog';
import { ApprovedPoints } from '@/components/DutyReview';
import { hasReviewOptions } from '../../../shared/dutyReview';
import { DUTY_STATUS_LABELS, formatHours } from '../../../shared/duty';
import type { useMemberDetail } from './useMemberDetail';

type MemberPage = ReturnType<typeof useMemberDetail>;
type Props = Pick<MemberPage, 'wide' | 'identity' | 'setDutyView' | 'setDuty'> & { records: NonNullable<MemberPage['data']> };

export function MemberDuties({ records, wide, identity, setDutyView, setDuty }: Props) {
  return (
    wide ? <div className="card" style={{ overflow: 'hidden' }}><Table label="Shared duty" minWidth={760} head={<><th scope="col" className="w-44">When</th><th scope="col">Duty</th><th scope="col" className="w-20 text-right">Hours</th><th scope="col" className="w-24 text-right">Calculated</th><th scope="col" className="w-24 text-right">Approved</th><th scope="col" className="w-28">Status</th><th scope="col" className="relative w-28"><span className="sr-only">Actions</span></th></>}>
      {records.duties.map((r) => <tr key={r.id}><td className="text-xs"><TimeframeText table="duties" row={r} /></td><td><button type="button" className="text-left font-medium text-ink hover:underline" onClick={() => setDutyView(r)}>{r.title || r.duty_type_name || 'Duty'}</button><span className="block text-xs text-ink-3">{[r.title ? r.duty_type_name : null, r.recorded_by && r.recorded_by !== r.user_id ? `recorded by ${r.recorded_by === identity?.user.id ? 'you' : r.recorder_name || 'a leader'}` : null].filter(Boolean).join(' · ')}</span></td><td className="fig text-right text-xs">{formatHours(r.hours)}</td><td className="fig text-right text-xs">{r.calculated_points == null ? <span className="text-ink-3">None</span> : formatNumber(r.calculated_points)}</td><td className="fig text-right text-xs"><ApprovedPoints row={r} /></td><td><Badge tone={DUTY_TONE[r.approval_status]}>{DUTY_STATUS_LABELS[r.approval_status]}</Badge></td><td className="text-right">{hasReviewOptions(r.review) && <Button size="xs" variant="soft" onClick={() => setDutyView(r)}>Review</Button>}{canCorrectDuty(identity, r) && <Button size="xs" variant="ghost" onClick={() => setDuty({ kind: 'edit', row: r })}>Edit</Button>}</td></tr>)}
    </Table></div>
      : <ul className="card divide-y divide-line overflow-hidden p-0" aria-label="Shared duty">
        {records.duties.map((r) => <li key={r.id} className="space-y-1.5 px-4 py-3">
          <div className="flex items-start justify-between gap-2"><div className="min-w-0"><button type="button" className="text-left font-medium text-ink hover:underline" onClick={() => setDutyView(r)}>{r.title || r.duty_type_name || 'Duty'}</button><span className="block text-xs text-ink-3"><TimeframeText table="duties" row={r} /></span><span className="block text-xs text-ink-3">{[r.title ? r.duty_type_name : null, r.recorded_by && r.recorded_by !== r.user_id ? `recorded by ${r.recorded_by === identity?.user.id ? 'you' : r.recorder_name || 'a leader'}` : null].filter(Boolean).join(' · ')}</span></div><Badge tone={DUTY_TONE[r.approval_status]}>{DUTY_STATUS_LABELS[r.approval_status]}</Badge></div>
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3"><div className="flex gap-1"><dt>Hours</dt><dd className="fig text-ink-2">{formatHours(r.hours)}</dd></div><div className="flex gap-1"><dt>Calculated</dt><dd className="fig text-ink-2">{r.calculated_points == null ? <span className="text-ink-3">None</span> : formatNumber(r.calculated_points)}</dd></div><div className="flex gap-1"><dt>Approved</dt><dd className="fig text-ink-2"><ApprovedPoints row={r} /></dd></div></dl>
          {(hasReviewOptions(r.review) || canCorrectDuty(identity, r)) && <div className="flex flex-wrap gap-2">{hasReviewOptions(r.review) && <Button size="xs" variant="soft" onClick={() => setDutyView(r)}>Review</Button>}{canCorrectDuty(identity, r) && <Button size="xs" variant="ghost" onClick={() => setDuty({ kind: 'edit', row: r })}>Edit</Button>}</div>}
        </li>)}
      </ul>
  );
}
