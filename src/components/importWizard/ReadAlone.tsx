import { FIELD_OPTIONS } from './MappingStep';

const meaning = (field: string) => FIELD_OPTIONS.find((o) => o.value === field)?.label ?? field;

/**
 * Shown above the preview when Vantage read the file without asking: what it took each column to mean, where a person
 * checks it at a glance, and the way to the two steps that change it. Nothing is imported until they say so below.
 */
export function ReadAlone({ headers, mapping, keyColumn, forWhom, change, changeWho }: {
  headers: string[]; mapping: Record<string, string>; keyColumn: string;
  /** The unit the cases are for, or null when they are the person's own: a dropped file never passed the step that asks. */
  forWhom: string | null;
  change: () => void; changeWho: () => void;
}) {
  const known = headers.filter((h) => mapping[h] && mapping[h] !== 'keep' && mapping[h] !== 'ignore');
  const kept = headers.length - known.length;
  return (
    <div className="mb-4 rounded-lg bg-surface-2 px-3.5 py-2.5 text-sm text-ink-2" role="note" aria-label="How this sheet was read">
      <p>
        <span className="font-medium text-ink">Vantage read this sheet without asking.</span> The headings are on row 1, and <span className="font-medium text-ink">{keyColumn}</span> identifies
        each row. The work is for <span className="font-medium text-ink">{forWhom ?? 'you alone'}</span>.
      </p>
      <ul aria-label="What each column was read as" className="mt-1.5 flex flex-wrap gap-1.5">
        {known.map((h) => <li key={h} className="chip">{h}: {meaning(mapping[h])}</li>)}
        {kept > 0 && <li className="chip">{kept} more {kept === 1 ? 'column' : 'columns'} kept with each row</li>}
      </ul>
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        <button type="button" className="link" onClick={change}>Change how it is read</button>
        <button type="button" className="link" onClick={changeWho}>Change who it is for</button>
      </p>
    </div>
  );
}
