import { EXCEPTION_SHEET } from '../../../shared/evaluationSamples';
import { Upload } from 'lucide-react';
import { Field, Select, Skeleton } from '@/components/ui/primitives';
import type { useImportWizard } from './useImportWizard';

type Props = Pick<ReturnType<typeof useImportWizard>, 'postable' | 'unitId' | 'setUnitId' | 'fileInput' | 'busy' | 'pick' | 'identity' | 'takeSample'>;

export function FileStep({ postable, unitId, setUnitId, fileInput, busy, pick, identity, takeSample }: Props) {
  return (
    <div className="space-y-4">
      {postable.length > 0 && (
        <Field label="Who is this work for" hint="The units listed are those you may post work to. Choose Just me to keep it to yourself.">
          <Select
            value={unitId} onValueChange={setUnitId}
            options={[{ value: '', label: 'Just me' }, ...postable.map((m) => ({ value: m.unit_id, label: m.unit_short || m.unit_name }))]}
          />
        </Field>
      )}
      {!identity?.demo && <><button
        type="button"
        onClick={() => fileInput.current?.click()}
        className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface-2 px-6 py-10 text-center transition-colors hover:border-accent"
      >
        {busy ? <Skeleton className="h-8 w-8 rounded-full" /> : <Upload className="h-8 w-8 text-ink-3" />}
        <span className="text-sm font-medium text-ink">{busy ? 'Reading the file' : 'Choose a file'}</span>
        <span className="text-xs text-ink-3">.xlsx, .xlsm, .csv or .tsv</span>
      </button>
      {/* The button above is the one Tab stop; this input only holds the file it picks. */}
      <input
        ref={fileInput} type="file" className="sr-only" aria-label="Spreadsheet to import" tabIndex={-1} aria-hidden="true"
        accept=".xlsx,.xlsm,.csv,.tsv,.txt"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }}
      /></>}
      {identity?.demo && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-ink">Choose a synthetic file. Keep real financial and personal data off this server.</p>
          <button type="button" className="block w-full rounded-lg border border-line p-4 text-left hover:border-accent" disabled={busy} onClick={takeSample}>
            <strong className="block text-accent">Use the synthetic sample sheet</strong>Ten unmatched transactions for the work queue.
          </button>
          <button type="button" className="block w-full rounded-lg border border-line p-4 text-left hover:border-accent" disabled={busy}
            onClick={() => pick(new File([EXCEPTION_SHEET], 'Synthetic-checks.csv', { type: 'text/csv' }))}>
            <strong className="block text-accent">Test row validation</strong>Five rows with an invalid date, a fractional cent, a repeated key and a zero balance. Expect two accepted and three held on the first run.
          </button>
        </div>
      )}
      <p className="text-xs text-ink-3">
        Macros are never run. Formulas are read as the value the spreadsheet saved, never recalculated. Links to other files are not followed.
      </p>
    </div>
  );
}
