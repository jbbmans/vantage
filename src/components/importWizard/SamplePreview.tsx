import { useLayoutEffect, useRef } from 'react';
import { ScrollRegion } from '@/components/common';
import { cn } from '@/lib/utils';
import type { SheetSummary } from '../../../shared/api/work';

/** Every row the heading row can be chosen from, about eight at a time, with the chosen one kept in sight. */
export function SamplePreview({ sheet, headerRow }: { sheet: SheetSummary | undefined; headerRow: number }) {
  const chosen = useRef<HTMLTableRowElement>(null);
  // The sample is scrolled by hand: scrollIntoView would move the whole step under the number being typed.
  useLayoutEffect(() => {
    const row = chosen.current;
    const box = row?.closest('table')?.parentElement;
    if (!row || !box) return;
    const above = row.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop;
    const below = above + row.offsetHeight - box.clientHeight;
    if (above < 0) box.scrollTop += above;
    else if (below > 0) box.scrollTop += below;
  }, [headerRow, sheet]);
  if (!sheet?.sample?.length) return null;
  const width = sheet.sample.reduce((n, r) => Math.max(n, r.length), 0);
  return (
    <ScrollRegion label="First rows of the sheet" axis="both" className="max-h-52 overflow-auto rounded-md border border-line">
      <table className="w-full text-xs">
        <caption className="sr-only">First rows of the sheet</caption>
        <tbody>
          {sheet.sample.map((row, r) => (
            <tr key={r} ref={r === headerRow - 1 ? chosen : undefined} className={cn('border-b border-line', r === headerRow - 1 && 'bg-accent/5 font-semibold text-ink')}>
              <td className="w-10 px-2 py-1 text-right text-ink-3">{r + 1}</td>
              {Array.from({ length: width }, (_, c) => (
                <td key={c} className="max-w-[12rem] truncate px-2 py-1 text-ink-2">{row[c] || ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
