import { Badge, Field, Select } from '@/components/ui/primitives';
import { ScrollRegion } from '@/components/common';
import { NO_VALUE } from '../../../shared/metrics';
import { COLUMN_ROLES, COLUMN_ROLE_LABELS, type ColumnRole } from '../../../shared/errorReports';
import type { FileFlow } from './useFileDialog';

export function ColumnsStep({ errorOf, keys, changed, setKeys, headers, roles, setRoles, sheet, headerRow, twice }:
  Pick<FileFlow, 'errorOf' | 'keys' | 'changed' | 'setKeys' | 'headers' | 'roles' | 'setRoles' | 'sheet' | 'headerRow' | 'twice'>) {
  return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Which column identifies each error" hint="How the next report recognises the same error. Taken exactly as written." error={errorOf('key_columns')}>
            <Select value={keys[0]} onValueChange={(v) => { changed('key_columns'); setKeys(([, b]) => [v, b === v ? '' : b]); }} options={headers.map((h) => ({ value: h, label: h }))} />
          </Field>
          <Field label="And, if one column is not enough" hint="A document number and its line, say.">
            <Select aria-label="Second identifying column" value={keys[1] || 'none'} onValueChange={(v) => { changed('key_columns'); setKeys(([a]) => [a, v === 'none' ? '' : v]); }}
              options={[{ value: 'none', label: 'No second column' }, ...headers.filter((h) => h !== keys[0]).map((h) => ({ value: h, label: h }))]} />
          </Field>
        </div>
        <ScrollRegion label="What each column holds" className="scroll-x rounded-md border border-line">
          <table className="w-full text-sm" style={{ minWidth: 560 }}>
            <caption className="sr-only">What each column holds</caption>
            <thead className="bg-surface-2">
              <tr><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-ink-2">Column</th><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-ink-2">Holds</th><th scope="col" className="px-3 py-2 text-left text-xs font-semibold text-ink-2">First value</th></tr>
            </thead>
            <tbody>
              {headers.map((h, i) => (
                <tr key={h} className="border-t border-line">
                  <td className="px-3 py-1.5 text-ink">{h}{keys.includes(h) && <Badge tone="accent" className="ml-2">Identifier</Badge>}</td>
                  <td className="px-3 py-1.5">
                    <Select aria-label={`What ${h} holds`} className="w-52" value={roles[h] || 'keep'} onValueChange={(v) => { changed('columns'); setRoles((m) => ({ ...m, [h]: v as ColumnRole })); }}
                      options={COLUMN_ROLES.filter((role) => role !== 'ignore' || !keys.includes(h)).map((role) => ({ value: role, label: COLUMN_ROLE_LABELS[role].label }))} />
                  </td>
                  <td className="max-w-[14rem] truncate px-3 py-1.5 text-xs text-ink-3">{sheet?.sample?.[headerRow]?.[i] || NO_VALUE}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
        {errorOf('columns') ? <p className="text-sm text-bad" role="alert">{errorOf('columns')}</p> : null}
        {twice.length ? <p className="text-sm text-bad" role="alert">{twice.map((role) => `Two columns hold the ${COLUMN_ROLE_LABELS[role].label.toLowerCase()}.`).join(' ')} Choose one for each.</p> : null}
        <p className="text-xs text-ink-3">A column kept is filed with the row and shown with it. Only a column left out is not kept.</p>
      </div>
  );
}
