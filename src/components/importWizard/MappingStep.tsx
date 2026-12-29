import { Badge, Field, Select } from '@/components/ui/primitives';
import { ScrollRegion } from '@/components/common';
import { assignWorkColumn } from '../../../shared/workColumns';
import { NO_VALUE } from '../../../shared/metrics';
import { PROCEDURES, PROCEDURE_LIST } from '../../../shared/procedures';
import type { useImportWizard } from './useImportWizard';

export const FIELD_OPTIONS = [
  { value: 'keep', label: 'Keep as a column' },
  { value: 'title', label: 'What the work is' },
  { value: 'reference', label: 'Reference' },
  { value: 'due_date', label: 'Due date' },
  { value: 'amount', label: 'Value' },
  { value: 'amount_type', label: 'Kind of value' },
  { value: 'quantity', label: 'How many' },
  { value: 'unit_label', label: 'Of what' },
  { value: 'state', label: 'State' },
  { value: 'commitment', label: 'Commitment amount' },
  { value: 'obligation', label: 'Obligation amount' },
  { value: 'delivered', label: 'Delivered (expensed) amount' },
  { value: 'paid', label: 'Paid (disbursed) amount' },
  { value: 'purchase_method', label: 'Purchase method' },
  { value: 'error_text', label: 'Error or status text' },
  { value: 'ignore', label: 'Ignore this column' },
];

/** What a column can mean, in the words the choice above uses. */
export const meaning = (field: string) => FIELD_OPTIONS.find((o) => o.value === field)?.label ?? field;

const PROCEDURE_OPTIONS = [
  { value: 'none', label: 'None: import the rows as plain work' },
  { value: 'auto', label: 'Choose per row from its figures and text' },
  ...PROCEDURE_LIST.map((p) => ({ value: p.key, label: p.title })),
];

type Props = Pick<ReturnType<typeof useImportWizard>,
  'keyColumn' | 'setKeyColumn' | 'keyColumn2' | 'setKeyColumn2' | 'headers' | 'mapping' | 'setMapping' | 'sheet' | 'headerRow' | 'procedure' | 'setProcedure'>;

export function MappingStep({ keyColumn, setKeyColumn, keyColumn2, setKeyColumn2, headers, mapping, setMapping, sheet, headerRow, procedure, setProcedure }: Props) {
  return (
    <div className="space-y-4">
      <Field label="Which column identifies each row" hint="This is how a reimport recognises the same piece of work. It is taken exactly as written.">
        <Select value={keyColumn} onValueChange={(v) => { setKeyColumn(v); if (v === keyColumn2) setKeyColumn2(''); }} options={headers.map((h) => ({ value: h, label: h }))} />
      </Field>
      <Field label="And, if one column is not enough" hint="For a sheet that repeats the first identifier on several lines, such as a document number with a line number, or another report keyed by the same document number.">
        <Select aria-label="Second identifying column" value={keyColumn2 || 'none'} onValueChange={(v) => setKeyColumn2(v === 'none' ? '' : v)}
          options={[{ value: 'none', label: 'No second column' }, ...headers.filter((h) => h !== keyColumn).map((h) => ({ value: h, label: h }))]} />
      </Field>
      <ScrollRegion label="What each column means" className="scroll-x rounded-md border border-line">
        <table className="w-full text-sm" style={{ minWidth: 560 }}>
          <caption className="sr-only">What each column means</caption>
          <thead className="bg-surface-2">
            <tr><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-ink-2">Column</th><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-ink-2">Means</th><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-ink-2">First value</th></tr>
          </thead>
          <tbody>
            {headers.map((h, i) => (
              <tr key={h} className="border-t border-line">
                <td className="px-3 py-1.5 text-ink">{h}{(h === keyColumn || h === keyColumn2) && <Badge tone="accent" className="ml-2">Identifier</Badge>}</td>
                <td className="px-3 py-1.5">
                  <Select
                    aria-label={`What ${h} means`} className="w-52"
                    value={mapping[h] || 'keep'}
                    onValueChange={(v) => setMapping((m) => assignWorkColumn(m, h, v))}
                    options={FIELD_OPTIONS}
                  />
                </td>
                <td className="px-3 py-1.5 text-xs text-ink-3">{sheet?.sample?.[headerRow]?.[i] || NO_VALUE}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <p className="text-xs text-ink-3">Each field takes one column. Choosing a different column keeps the previous one with the source row. Only ignored columns are left out.</p>
      <Field label="Put new rows under a procedure" hint="Optional. Each document is pinned to the procedure version current now, and you are recorded as having applied it.">
        <Select value={procedure} onValueChange={setProcedure} options={PROCEDURE_OPTIONS} />
      </Field>
      {procedure !== 'none' && (
        <p className="rounded-xl bg-surface-2/70 px-3.5 py-2.5 text-xs leading-relaxed text-ink-2 ring-1 ring-inset ring-line">
          {procedure === 'auto'
            ? 'Rows whose commitment, obligation, delivered and paid figures show an open condition get that condition’s research procedure; rows whose text names a UMT, hold or reject get that one. Rows nothing fits stay plain work.'
            : `New rows follow ${PROCEDURES[procedure]?.title}.`}{' '}
          Mapped figures enter each document labelled as coming from the sheet, so the research can cite them without retyping. The figures describe the sheet; they are never treated as proof of what caused a balance.
        </p>
      )}
    </div>
  );
}
