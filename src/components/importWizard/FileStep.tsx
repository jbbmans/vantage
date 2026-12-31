import { Upload } from 'lucide-react';
import { Field, Select, Skeleton } from '@/components/ui/primitives';
import type { useImportWizard } from './useImportWizard';

type Props = Pick<ReturnType<typeof useImportWizard>, 'postable' | 'unitId' | 'setUnitId' | 'fileInput' | 'busy' | 'pick' | 'identity' | 'takeSample' | 'source' | 'again'>;

export function FileStep({ postable, unitId, setUnitId, fileInput, busy, pick, identity, takeSample, source, again }: Props) {
  return (
    <div className="space-y-4">
      {postable.length > 0 && (
        <Field label="Who is this work for" hint="The units listed are those you may post work to. Choose Just me to keep it to yourself.">
          <Select
            disabled={busy} value={unitId} onValueChange={setUnitId}
            options={[{ value: '', label: 'Just me' }, ...postable.map((m) => ({ value: m.unit_id, label: m.unit_short || m.unit_name }))]}
          />
        </Field>
      )}
      {/* Back here with a file already read: the same file can be read again for whoever is now chosen, with no second trip to the folder. */}
      {source && !busy && (
        <p className="break-words text-sm text-ink-2">
          <span className="font-medium text-ink">{source.filename}</span> is already here.{' '}
          <button type="button" className="link" onClick={again}>Read it again</button> for whoever is chosen above, or choose another file.
        </p>
      )}
      <button
        type="button"
        disabled={busy} onClick={() => fileInput.current?.click()}
        // A file dragged from a folder lands here as well as through the picker.
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f && !busy) void pick(f); }}
        className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface-2 px-6 py-10 text-center transition-colors hover:border-accent"
      >
        {busy ? <Skeleton className="h-8 w-8 rounded-full" /> : <Upload className="h-8 w-8 text-ink-3" />}
        <span className="text-sm font-medium text-ink">{busy ? 'Reading the file' : 'Choose a file, or drop one here'}</span>
        <span className="text-xs text-ink-3">.xlsx, .xlsm, .csv or .tsv</span>
      </button>
      {/* The button above is the one Tab stop; this input only holds the file it picks. */}
      <input
        ref={fileInput} disabled={busy} type="file" className="sr-only" aria-label="Spreadsheet to import" tabIndex={-1} aria-hidden="true"
        accept=".xlsx,.xlsm,.csv,.tsv,.txt"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }}
      />
      {identity?.demo && (
        <p className="text-sm text-ink-2">
          No spreadsheet to hand? <button type="button" className="link" disabled={busy} onClick={takeSample}>Use the synthetic sample sheet</button>: ten unmatched transactions, the way a tasker arrives.
        </p>
      )}
      <p className="text-xs text-ink-3">
        Macros are never run. Formulas are read as the value the spreadsheet saved, never recalculated. Links to other files are not followed.
      </p>
    </div>
  );
}
