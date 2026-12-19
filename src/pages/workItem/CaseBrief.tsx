import { useState } from 'react';
import { Panel } from '@/components/ui/primitives';
import { AiAction, AiResult, useAiModel } from '@/components/AiPanel';

export function CaseBrief({ itemId }: { itemId: string }) {
  const [, , , available] = useAiModel();
  const [brief, setBrief] = useState<{ output: Record<string, unknown>; meta: { model: string; tokens: number } } | null>(null);
  if (!available) return null;
  return (
    <Panel title="Document brief" subtitle="An AI draft that explains the diagnosis. It ranks last, as inference: anything it adds that the diagnosis does not say is a lead to check, never policy, and causes are possibilities to research, never findings."
      action={<AiAction workflow="case_brief" surface="case" input={{ item_id: itemId }} label={brief ? 'Brief me again' : 'Brief me on this document'} onResult={(output, meta) => setBrief({ output, meta })} />}>
      {brief ? <AiResult output={brief.output} meta={brief.meta} primaryKey="observed_condition" /> : <p className="text-sm text-ink-3">Reads only what stands on this document. Nothing is saved, and nothing it says changes the document.</p>}
    </Panel>
  );
}
