import { Button, EmptyState } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { DateText } from '@/components/common';
import { formatDollarsExact, formatNumber } from '../../../shared/metrics';
import { valueTypeLabel } from '../../../shared/constants';
import { useMetrics } from '@/lib/queries';
import type { EditorState } from './useEditor';

export function SourcePicker({ picker, setPicker, selected, sources, toggle }: Pick<EditorState, 'picker' | 'setPicker' | 'selected' | 'sources' | 'toggle'>) {
  const cfg = useMetrics();
  return (
    <Dialog
      open={picker} onOpenChange={setPicker} title="Choose the records this report cites" size="lg"
      description="Only records belonging to the person this report is about, with at least one day inside its period."
      footer={<Button variant="primary" onClick={() => setPicker(false)}>Use {selected.size} selected</Button>}
    >
      {sources.length === 0 ? (
        <EmptyState title="Nothing in this period" description="Nothing you logged has a day inside this report’s period. Log the work first, or start a new report for a wider period." />
      ) : (
        <ul className="divide-y divide-line">
          {sources.map((s) => (
            <li key={s.id}>
              <label className="flex cursor-pointer items-start gap-3 px-1 py-2.5 hover:bg-surface-2">
                <input type="checkbox" className="mt-1" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{s.title}</span>
                  <span className="block text-xs text-ink-3">
                    {s.table} · <DateText value={s.date} />
                    {s.quantity != null ? ` · ${formatNumber(s.quantity)} ${s.unit_label || ''}` : ''}
                    {s.dollar_amount != null ? ` · ${formatDollarsExact(s.dollar_amount)} ${valueTypeLabel(s.dollar_type, cfg)}` : ''}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
