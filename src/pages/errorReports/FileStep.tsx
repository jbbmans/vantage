import { Upload } from 'lucide-react';
import { Field, Input, Select, Skeleton } from '@/components/ui/primitives';
import { todayIso } from '@/lib/utils';
import type { ErrorReportType } from '../../../shared/errorReports';
import type { FileFlow } from './useFileDialog';

export function FileStep({ types, units, errorOf, changed, unitId, setUnitId, type, typeId, setTypeId, asOf, setAsOf, note, setNote, why, busy, whyId, fileInput, kept, pick }:
  Pick<FileFlow, 'errorOf' | 'changed' | 'unitId' | 'setUnitId' | 'type' | 'typeId' | 'setTypeId' | 'asOf' | 'setAsOf' | 'note' | 'setNote' | 'why' | 'busy' | 'whyId' | 'fileInput' | 'kept' | 'pick'>
  & { types: ErrorReportType[]; units: Array<{ id: string; label: string }> }) {
  return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Unit" hint="Read by everyone who may view its shared records." error={errorOf('unit_id')}>
            <Select value={unitId} onValueChange={(v) => { changed('unit_id'); setUnitId(v); }} options={units.map((u) => ({ value: u.id, label: u.label }))} />
          </Field>
          <Field label="Report" hint={type?.description || undefined} error={errorOf('type_id')}>
            <Select value={typeId} onValueChange={(v) => { changed('type_id'); setTypeId(v); }} options={types.map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` }))} placeholder="No report type is active" />
          </Field>
          <Field label="Stands on" hint="The day the report was run." error={errorOf('as_of')}>
            <Input type="date" value={asOf} max={todayIso()} onChange={(e) => { changed('as_of'); setAsOf(e.target.value); }} />
          </Field>
        </div>
        <Field label="Note" hint="Optional: where the report came from, or anything a reader should know." error={errorOf('note')}>
          <Input value={note} maxLength={500} onChange={(e) => { changed('note'); setNote(e.target.value); }} />
        </Field>
        {/* The one tab stop for choosing the file. While a file is read it stays focusable and says so; when it cannot
            be used yet, the reason is shown under it and read with it. */}
        <button type="button" disabled={Boolean(why)} aria-disabled={busy || undefined} aria-describedby={why ? whyId : undefined}
          onClick={() => { if (!busy) fileInput.current?.click(); }}
          className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface-2 px-6 py-10 text-center transition-colors hover:border-accent disabled:opacity-60 aria-disabled:cursor-progress">
          {busy ? <Skeleton className="h-8 w-8 rounded-full" /> : <Upload className="h-8 w-8 text-ink-3" aria-hidden />}
          <span className="text-sm font-medium text-ink">{busy ? 'Reading the file' : 'Choose the report'}</span>
          <span className="text-xs text-ink-3">.xlsx, .xlsm, .csv or .tsv</span>
        </button>
        {why ? <p id={whyId} className="text-xs text-warn">{why}</p> : null}
        {kept && !why ? <p className="text-xs text-ink-2">{kept.name} is read. Go on with it, or choose another.</p> : null}
        {errorOf('source_file_id') ? <p className="text-xs text-bad" role="alert">{errorOf('source_file_id')}</p> : null}
        {/* Opened only by the button above, so it is no tab stop of its own and is not read twice. */}
        <input ref={fileInput} type="file" className="sr-only" aria-label="Error report to file" tabIndex={-1} aria-hidden="true" accept=".xlsx,.xlsm,.csv,.tsv,.txt"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
        <p className="text-xs text-ink-3">Macros are never run. Formulas are read as the value the spreadsheet saved. Filing a report never changes a document in the queue.</p>
      </div>
  );
}
