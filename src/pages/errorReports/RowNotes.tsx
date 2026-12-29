import { ScrollRegion } from '@/components/common';
import type { Rejection } from '../../../shared/api/common';

/** Rows of a file and what was said of each, by the row number the sheet shows: on the preview, and of a report filed. */
export const RowNotes = ({ label, notes, className }: { label: string; notes: Rejection[]; className: string }) => (
  <ScrollRegion label={label} axis="y" className={`${className} overflow-y-auto`}>
    <ul className="space-y-1 text-xs">
      {notes.map((x, i) => (
        <li key={`${x.source_row}-${i}`} className="rounded-md border border-line px-3 py-1.5"><span className="font-medium text-ink">Row {x.source_row}{x.value ? `: ${x.value}` : ''}</span><span className="block text-ink-3">{x.reason}</span></li>
      ))}
    </ul>
  </ScrollRegion>
);
