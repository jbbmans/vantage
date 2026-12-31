import { Plus, X } from 'lucide-react';
import { Button, Textarea, Panel } from '@/components/ui/primitives';
import { AiAction, AiResult } from '@/components/AiPanel';
import { REPORT_LIMITS } from '../../../shared/api/misc';
import { sectionPrompt, sectionTooLong } from './sections';
import type { EditorState } from './useEditor';

export function SectionList({ identity, clock, sections, setSections, chosen, citedFacts, sectionAi, setSectionAi }:
  Pick<EditorState, 'identity' | 'clock' | 'sections' | 'setSections' | 'chosen' | 'citedFacts' | 'sectionAi' | 'setSectionAi'>) {
  return (
    <div className="space-y-4 lg:col-span-2">
      {sections.map((section, index) => (
        <Panel
          key={index}
          title={
            <span className="flex items-baseline gap-3">
              <span className="fig shrink-0 text-md font-semibold text-ink-3">{String(index + 1).padStart(2, '0')}</span>
              {/* The panel's heading cuts off what is drawn past its edge, so the focus outline is drawn inside the box. */}
              <input
                aria-label={`Section ${index + 1} heading`}
                value={section.heading}
                maxLength={REPORT_LIMITS.heading}
                onChange={(e) => setSections((prev) => prev.map((s, i) => (i === index ? { ...s, heading: e.target.value } : s)))}
                className="w-full bg-transparent px-1 text-xl font-semibold text-ink focus-visible:-outline-offset-2"
              />
            </span>
          }
          action={
            <>
              {identity?.instance.aiEnabled && (
                <AiAction
                  workflow="writing"
                  surface="studio"
                  input={{ kind: 'executive_summary', source: `Section: ${section.heading}\n${citedFacts}`, limit: 1600 }}
                  label="Draft from the cited records"
                  disabled={chosen.length === 0}
                  onResult={(output, meta) => setSectionAi((prev) => ({ ...prev, [index]: { output, meta } }))}
                />
              )}
              {sections.length > 1 && <Button size="xs" variant="ghost" onClick={() => setSections((prev) => prev.filter((_, i) => i !== index))} aria-label={`Remove ${section.heading}`}><X className="h-3.5 w-3.5" /></Button>}
            </>
          }
        >
          <Textarea
            aria-label={`${section.heading} text`} data-tutorial="package-section"
            className="doc-body border-0 bg-transparent px-0 py-0 focus:shadow-none"
            rows={Math.max(4, Math.ceil(section.body.length / 90))}
            value={section.body}
            aria-describedby={sectionTooLong(section) ? `section-${index}-length section-${index}-problem` : `section-${index}-length`}
            aria-invalid={sectionTooLong(section) ? true : undefined}
            onChange={(e) => { clock.current.beat(); setSections((prev) => prev.map((s, i) => (i === index ? { ...s, body: e.target.value } : s))); }}
            placeholder={sectionPrompt(section.heading)}
          />
          {/* Counted rather than cut: a box that stopped at the limit would drop the end of a long paste without a word. */}
          <p id={`section-${index}-length`} className="mt-1 text-2xs text-ink-3">{section.body.length.toLocaleString()} of {REPORT_LIMITS.body.toLocaleString()} characters</p>
          {sectionTooLong(section) && <p id={`section-${index}-problem`} className="mt-1 text-xs leading-snug text-bad" role="alert">{sectionTooLong(section)}</p>}
          {sectionAi[index] && (
            <div className="mt-3 space-y-2">
              <AiResult output={sectionAi[index].output} meta={sectionAi[index].meta} primaryKey="draft" />
              <div className="flex flex-wrap gap-2">
                {typeof sectionAi[index].output.draft === 'string' && (
                  <Button size="xs" variant="soft" onClick={() => { const text = String(sectionAi[index].output.draft); setSections((prev) => prev.map((sec, i) => (i === index ? { ...sec, body: text } : sec))); }}>Use this text</Button>
                )}
                <Button size="xs" variant="ghost" onClick={() => setSectionAi((prev) => { const next = { ...prev }; delete next[index]; return next; })}>Dismiss</Button>
              </div>
            </div>
          )}
        </Panel>
      ))}
      <Button onClick={() => setSections((prev) => [...prev, { heading: 'New section', body: '', source_ids: [] }])}><Plus className="h-4 w-4" />Add a section</Button>
    </div>
  );
}
