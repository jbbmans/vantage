import { useMemo } from 'react';
import { Copy } from 'lucide-react';
import { Button, Panel } from '@/components/ui/primitives';
import type { Narrative } from '../../../shared/narrative';
import { entriesInText, worksheetBlocks } from '../../../shared/writer/worksheet';
import type { Report } from '../../../shared/api/misc';

/**
 * The MRO worksheet's PME and Other blocks beside the Section C draft. They are read from the draft on screen, as the PDF
 * reads them from the same choices, so an entry the Marine keeps in Section C leaves its block as it is kept.
 */
export function WorksheetPanels({ report, narrative, copy }: { report: Report; narrative: Narrative; copy: (text: string, what: string) => Promise<void> }) {
  const worksheet = useMemo(
    () => worksheetBlocks({ activities: report.activities as never, trainings: report.trainings, awards: report.awards, metrics: report.metricsConfig, inText: entriesInText(narrative) }),
    [report, narrative],
  );
  return (
    <>
      {([['PME and self-education', 'The worksheet’s PME/Self Education block: courses, PME and reading in the period.', worksheet.pme, 'PME block'],
        ['Other', 'The worksheet’s Other block: awards, commendatory correspondence, community involvement.', worksheet.other, 'Other block']] as const).map(([title, subtitle, lines, what]) => (
        <Panel key={title} title={title} subtitle={subtitle} action={lines.length ? <Button size="sm" variant="ghost" onClick={() => copy(lines.map((l) => `-${l}`).join('\n'), what)}><Copy className="h-3.5 w-3.5" />Copy</Button> : undefined}>
          {lines.length ? <ul className="space-y-1 font-mono text-sm text-ink">{lines.map((l, i) => <li key={i}>-{l}</li>)}</ul> : <p className="text-sm text-ink-3">Nothing in this period.</p>}
        </Panel>
      ))}
    </>
  );
}
