import { FileCheck2 } from 'lucide-react';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { sectionName } from '@/components/CaseGuidance';
import { formatStamp } from '@/lib/utils';
import { issueType } from '../../shared/diagnosisTerms';
import { provenanceOf, type Authority } from '../../shared/procedureTypes';
import type { FeedbackSummary } from '../../shared/diagnosisFeedback';

type Note = FeedbackSummary['notes'][number];

const counted = (f: FeedbackSummary) => [f.accepted && `${f.accepted} accepted`, f.rejected && `${f.rejected} rejected`, f.corrected && `${f.corrected} corrected`].filter(Boolean).join(', ');
const sourceOf = (authority: string) => (authority === 'none' ? 'No source' : provenanceOf(authority as Authority).label);
/** Enough of a correction to tell one "Put on file" from the next. */
const clip = (text: string | null) => { const t = (text ?? '').trim(); return t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t; };

/**
 * What the people who work a Unit Instance's cases said about its diagnoses' recommendations (ADR-0073). Feedback is a
 * lead for the next case like each one, ranked just above inference, and never becomes guidance by being repeated: a Unit
 * Manager puts a correction on file as the command's SOP or workflow, and the guidance then speaks instead.
 */
export function FeedbackPanel({ items, can, onPutOnFile }: { items: FeedbackSummary[]; can: boolean; onPutOnFile: (item: FeedbackSummary, note: Note) => void }) {
  return (
    <Panel title="What people said about the diagnosis"
      subtitle="Recommendations the people who work this Unit Instance’s documents accepted, rejected or corrected. Each reaches the next document like it as a lead, ranked just above inference, and never becomes guidance by being repeated. Put a correction on file to make it the command’s own.">
      {!items.length ? <p className="text-sm text-ink-3">No feedback yet. People give it on a document’s diagnosis, one recommendation at a time.</p> : (
        <ul aria-label="Feedback on recommendations" className="divide-y divide-line">
          {items.map((f) => (
            <li key={`${f.issue}-${f.key}`} className="space-y-2 py-3">
              <p className="text-sm text-ink">{f.text}</p>
              <p className="text-2xs text-ink-3">{issueType(f.issue)?.short ?? f.issue} · {sectionName(f.section)} · {sourceOf(f.authority)} · {counted(f)}</p>
              {f.notes.length > 0 && (
                <ul aria-label="What people wrote" className="space-y-1.5">
                  {f.notes.map((n) => (
                    <li key={n.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md bg-surface-2 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-ink-2">{n.verdict === 'corrected' ? 'Corrected to: ' : 'Rejected: '}</span>{n.note}
                        <span className="block text-2xs text-ink-3">{n.case ? n.case.title : 'A document of the unit'} · {formatStamp(n.at)}</span>
                      </span>
                      {n.on_file ? <Badge tone="good">On file</Badge>
                        : can && n.verdict === 'corrected' ? (
                          <Button size="sm" onClick={() => onPutOnFile(f, n)}>
                            <FileCheck2 className="h-4 w-4" />Put on file<span className="sr-only"> the correction “{clip(n.note)}”</span>
                          </Button>
                        ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
