import { Panel } from '@/components/ui/primitives';
import type { PersonnelRecordResponse } from '../../../shared/types';

export function RecordsPanel({ record, links, onTab }: { record: PersonnelRecordResponse; links: Array<[string, number, string, string?]>; onTab?: (tab: string) => void }) {
  return (
    <Panel title="Records" subtitle={record.self ? 'Everything you have recorded' : 'What they shared that you may open'} padded={false}>
      <ul>{links.map(([label, n, tab, hint]) => (
        <li key={label}>{onTab ? (
          <button type="button" className="row flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm hover:bg-surface-2" onClick={() => onTab(tab)}>
            <span><span className="block text-ink">{label}</span>{hint && <span className="block text-2xs text-ink-3">{hint}</span>}</span><span className="fig text-xs text-ink-3">{n}</span>
          </button>
        ) : <span className="row flex items-center justify-between gap-2 px-4 py-2 text-sm"><span className="text-ink">{label}</span><span className="fig text-xs text-ink-3">{n}</span></span>}</li>
      ))}</ul>
    </Panel>
  );
}
