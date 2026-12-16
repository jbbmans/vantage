import { AlertTriangle } from 'lucide-react';
import { Field, Select, NumberInput } from '@/components/ui/primitives';
import { formatNumber } from '../../../shared/metrics';
import type { SourceInspection } from '../../../shared/api/work';
import { ScanNotice } from './ScanNotice';
import { SamplePreview } from './SamplePreview';
import type { useImportWizard } from './useImportWizard';

type Props = Pick<ReturnType<typeof useImportWizard>, 'source' | 'sheet' | 'setSheetName' | 'headerRow' | 'setHeaderRow' | 'headerError'> & { inspection: SourceInspection };

export function SheetStep({ source, inspection, sheet, setSheetName, headerRow, setHeaderRow, headerError }: Props) {
  return (
    <div className="space-y-4">
      <ScanNotice source={source} />
      {inspection.notes.length > 0 && (
        <ul className="space-y-1 rounded-md border border-line bg-surface-2 p-3 text-xs text-ink-2">
          {inspection.notes.map((n: string) => <li key={n} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />{n}</li>)}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Sheet">
          <Select value={sheet?.name || ''} onValueChange={(v) => { if (v !== sheet?.name) { setSheetName(v); setHeaderRow(1); } }} options={inspection.sheets.map((s) => ({ value: s.name, label: `${s.name} (${formatNumber(s.rows)} rows)` }))} />
        </Field>
        <Field label="Heading row" hint="The row that names the columns." error={headerError}>
          <NumberInput value={headerRow ? String(headerRow) : ''} min={1} max={sheet?.sample.length || 20} onChange={(e) => setHeaderRow(Number(e.target.value) || 0)} />
        </Field>
      </div>
      {sheet?.truncated && <p className="text-xs text-warn">This sheet is larger than Vantage reads in one pass. Only the first rows are shown and imported.</p>}
      <SamplePreview sheet={sheet} headerRow={headerRow} />
    </div>
  );
}
