import { cn } from '@/lib/utils';
import type { SheetSummary } from '../../../shared/api/work';

export function SamplePreview({ sheet, headerRow }: { sheet: SheetSummary | undefined; headerRow: number }) {
  if (!sheet?.sample?.length) return null;
  const width = sheet.sample.reduce((n, r) => Math.max(n, r.length), 0);
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full text-xs">
        <tbody>
          {sheet.sample.slice(0, 8).map((row, r) => (
            <tr key={r} className={cn('border-b border-line', r === headerRow - 1 && 'bg-accent/5 font-semibold text-ink')}>
              <td className="w-10 px-2 py-1 text-right text-ink-3">{r + 1}</td>
              {Array.from({ length: width }, (_, c) => (
                <td key={c} className="max-w-[12rem] truncate px-2 py-1 text-ink-2">{row[c] || ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
