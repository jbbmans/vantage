import { X } from 'lucide-react';
import { Button, Field, Input, EmptyState, Panel } from '@/components/ui/primitives';
import { DateText } from '@/components/common';
import { formatDollarsExact, formatNumber } from '../../../shared/metrics';
import { valueTypeLabel } from '../../../shared/constants';
import { useMetrics } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { REPORT_LIMITS } from '../../../shared/api/misc';
import type { EditorState } from './useEditor';

export function CitedRecords({ chosen, versions, setPeek, toggle, setPicker, note, setNote }:
  Pick<EditorState, 'chosen' | 'versions' | 'setPeek' | 'toggle' | 'setPicker' | 'note' | 'setNote'>) {
  const cfg = useMetrics();
  return (
    <Panel title={`${chosen.length} cited ${chosen.length === 1 ? 'record' : 'records'}`} subtitle="Every claim traces to one of these. Click one to check it." action={<Button size="xs" variant="ghost" onClick={() => setPicker(true)} data-tutorial="package-cite">Choose</Button>}>
      {chosen.length === 0 ? (
        <EmptyState title="Nothing cited yet" description="Pick the records this report is built from. A report cannot be saved without them." action={<Button onClick={() => setPicker(true)}>Choose records</Button>} />
      ) : (
        <ul className="space-y-2">
          {chosen.map((s) => {
            const moved = versions[s.id] != null && versions[s.id] !== s.version;
            return (
              <li key={s.id} className={cn('rounded-md border px-3 py-2 text-sm', moved ? 'border-warn/50 bg-warn/5' : 'border-line')}>
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <button type="button" onClick={() => setPeek(s)} title="Check this entry" className="block w-full truncate rounded-sm text-left font-medium text-ink underline-offset-2 hover:text-accent hover:underline">{s.title}</button>
                    <span className="block text-xs text-ink-3">
                      <DateText value={s.date} />
                      {s.quantity != null ? ` · ${formatNumber(s.quantity)} ${s.unit_label || ''}` : ''}
                      {s.dollar_amount != null ? ` · ${formatDollarsExact(s.dollar_amount)} ${valueTypeLabel(s.dollar_type, cfg)}` : ''}
                    </span>
                  </span>
                  <Button size="xs" variant="ghost" onClick={() => toggle(s.id)} aria-label={`Remove ${s.title}`}><X className="h-3.5 w-3.5" /></Button>
                </span>
                {moved && <span className="mt-1 block text-2xs text-warn">This changed after you cited it.</span>}
              </li>
            );
          })}
        </ul>
      )}
      <Field label="What changed in this revision" className="mt-4">
        <Input value={note} maxLength={REPORT_LIMITS.note} onChange={(e) => setNote(e.target.value)} placeholder="Tightened the mission section" />
      </Field>
    </Panel>
  );
}
