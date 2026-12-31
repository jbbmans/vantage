import { AlertTriangle } from 'lucide-react';
import { Field, NumberInput, Select } from '@/components/ui/primitives';
import { SamplePreview, ScanNotice } from '@/components/ImportWizard';
import type { SourceInspection } from '../../../shared/api/work';
import { formatNumber } from '../../../shared/metrics';
import { day } from './shared';
import { HEADING_ROWS } from './filing';
import type { FileFlow } from './useFileDialog';

export function SheetStep({ inspection, source, layout, errorOf, sheet, headers, changed, setSheetName, headerRow, setHeaderRow }:
  Pick<FileFlow, 'source' | 'layout' | 'errorOf' | 'sheet' | 'headers' | 'changed' | 'setSheetName' | 'headerRow' | 'setHeaderRow'> & { inspection: SourceInspection }) {
  // No headings is a box left empty, or a row past the sheet's own: Next waits, so the box says why.
  const noRow = sheet && !headers.length ? 'Choose a row from the sample below.' : null;
  return (
      <div className="space-y-4">
        <ScanNotice source={source} />
        {layout ? <p className="break-words text-sm text-ink-2">Set up as the report of {day(layout.from.as_of)} ({layout.from.filename}) was. Change anything that differs.</p> : null}
        {inspection.notes.length > 0 && (
          <ul className="space-y-1 rounded-md border border-line bg-surface-2 p-3 text-xs text-ink-2">
            {inspection.notes.map((n) => <li key={n} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />{n}</li>)}
          </ul>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Sheet" error={errorOf('sheet_name')}><Select value={sheet?.name || ''} onValueChange={(v) => { changed('sheet_name'); setSheetName(v); }} options={inspection.sheets.map((s) => ({ value: s.name, label: `${s.name} (${formatNumber(s.rows)} rows)` }))} /></Field>
          <Field label="Heading row" hint={`The row that names the columns, one of the first ${HEADING_ROWS}.`} error={errorOf('header_row') ?? noRow}><NumberInput value={headerRow ? String(headerRow) : ''} min={1} max={HEADING_ROWS} onChange={(e) => { changed('header_row'); setHeaderRow(Math.min(HEADING_ROWS, Number(e.target.value) || 0)); }} /></Field>
        </div>
        {sheet?.truncated && <p className="text-xs text-warn">This sheet is larger than Vantage reads in one pass. Only the first rows are filed.</p>}
        <SamplePreview sheet={sheet} headerRow={headerRow} />
      </div>
  );
}
