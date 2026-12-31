import type { UseQueryResult } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Badge, Button, Skeleton } from '@/components/ui/primitives';
import { PartFailed } from '@/components/Failed';
import { readFailed } from '@/lib/loadState';
import { cn } from '@/lib/utils';
import type * as api from '@/lib/api';
import { REPORT_GROUPS, REPORT_SPECS, REPORT_TYPES, isReportType, type ReportType } from '../../../shared/reportCatalog';

export function ReportNav({ type, choose, definitions, open, remove }: {
  type: ReportType; choose: (next: ReportType) => void; definitions: UseQueryResult<api.ReportDefinitionRow[]>;
  open: (d: api.ReportDefinitionRow) => void; remove: (d: api.ReportDefinitionRow) => void;
}) {
  return (
    <nav aria-label="Reports" className="space-y-4">
      {REPORT_GROUPS.map((g) => (
        <div key={g}>
          <h2 className="eyebrow mb-1.5">{g}</h2>
          <ul className="space-y-1">
            {REPORT_TYPES.filter((t) => REPORT_SPECS[t].group === g).map((t) => (
              <li key={t}>
                <button type="button" aria-current={t === type ? 'true' : undefined} onClick={() => choose(t)}
                  className={cn('w-full rounded-md border px-3 py-2 text-left transition-colors', t === type ? 'border-accent bg-accent-soft/60' : 'border-line hover:bg-surface-2')}>
                  <span className="block text-sm font-medium text-ink">{REPORT_SPECS[t].title}</span>
                  <span className="block text-xs leading-snug text-ink-3">{REPORT_SPECS[t].question}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <SavedReports list={definitions} onOpen={open} onDelete={remove} />
    </nav>
  );
}

/** The saved reports. A read that failed is said and offered again, never shown as none saved; a list read before stays. */
function SavedReports({ list, onOpen, onDelete }: { list: UseQueryResult<api.ReportDefinitionRow[]>; onOpen: (d: api.ReportDefinitionRow) => void; onDelete: (d: api.ReportDefinitionRow) => void }) {
  const rows = list.data;
  return (
    <div>
      <h2 className="eyebrow mb-1.5">Saved reports</h2>
      {list.isPending ? <Skeleton className="h-16" /> : readFailed(list) ? <PartFailed error={list.error} what="Saved reports" retry={() => void list.refetch()} /> : !rows?.length ? <p className="text-xs text-ink-3">Save a report’s choices to run it again in one step. Its records are read fresh each time.</p> : (
        <ul className="space-y-1">
          {rows.map((d) => (
            <li key={d.id} className="flex items-start gap-1 rounded-md border border-line px-2 py-1.5">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(d)}>
                <span className="block truncate text-sm text-ink">{d.name}</span>
                <span className="block truncate text-2xs text-ink-3">{isReportType(d.type) ? REPORT_SPECS[d.type].title : d.type}{d.mine ? '' : ` · ${d.owner_name || 'Shared'}`}</span>
              </button>
              {d.visibility === 'unit' ? <Badge tone="neutral" className="shrink-0">Shared</Badge> : null}
              {d.mine ? <Button size="xs" variant="ghost" aria-label={`Delete ${d.name}`} onClick={() => onDelete(d)}><Trash2 className="h-3.5 w-3.5" aria-hidden /></Button> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
