import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles, Wand2 } from 'lucide-react';
import { Button, Select } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { AUTHORITY_LABEL, PROCEDURE_LIST, PROCEDURES } from '../../../shared/procedures';

/**
 * Put a case under a procedure. With `current`, the case already follows one that an import chose from the words on the
 * row alone: applying the same one again confirms it, and choosing another replaces it (ADR-0022).
 */
export function ApplyProcedure({ itemId, current, onDone, simple = false }: { itemId: string; current?: string; onDone: () => void; simple?: boolean }) {
  const toast = useToast();
  const suggestion = useQuery({ queryKey: ['procedure-suggestion', itemId], queryFn: () => api.procedureSuggestion(itemId), staleTime: 60_000, enabled: !current });
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const key = choice || current || suggestion.data?.key || '';
  const confirming = Boolean(current && key === current);
  const apply = async () => {
    if (!key) return;
    setBusy(true);
    try { await api.applyProcedure(itemId, key); toast.success(confirming ? 'Confirmed. The diagnosis now builds on this procedure.' : 'The document now follows its procedure.'); onDone(); }
    catch (e) { toast.error(api.errorText(e)); }
    finally { setBusy(false); }
  };
  const suggested = !current && suggestion.data ? PROCEDURES[suggestion.data.key] : null;
  // The short view asks nothing: it offers the procedure the row points to, in one click, or stays out of the way.
  if (simple) {
    if (!suggested) return null;
    return (
      <section className="card flex flex-wrap items-center gap-3 px-4 py-3" aria-label="Suggested procedure">
        <Sparkles className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        <p className="min-w-0 flex-1 text-sm text-ink-2">This looks like <span className="font-medium text-ink">{suggested.title}</span>. Use its checklist?</p>
        <Button variant="primary" size="sm" loading={busy} onClick={apply}>Use it</Button>
      </section>
    );
  }
  return (
    <section className="card overflow-hidden" aria-label={current ? 'Confirm the issue type' : 'Put this under a procedure'}>
      <div className="flex flex-wrap items-start gap-4 p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"><Wand2 className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-md font-semibold text-ink">{current ? 'Confirm the issue type' : 'Work this under a procedure'}</h2>
          <p className="mt-0.5 text-sm text-ink-3">{current
            ? 'The import chose this procedure from the words on the row alone, so the diagnosis treats it as a lead. Confirm it, or choose the one that fits.'
            : 'A procedure keeps the order and the evidence honest: its steps, its controls, and what counts as resolved. You still decide every step.'}</p>
          {suggested && <p className="mt-2 flex items-center gap-1.5 text-xs text-accent"><Sparkles className="h-3.5 w-3.5" aria-hidden />Suggested: {suggested.title}. {suggestion.data!.why}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Select className="w-full sm:w-96" value={key} onValueChange={setChoice} placeholder="Choose a procedure"
              options={PROCEDURE_LIST.map((p) => ({ value: p.key, label: p.title }))} />
            <Button variant="primary" loading={busy} disabled={!key} onClick={apply}>{confirming ? 'Confirm' : 'Apply'}</Button>
          </div>
          {key && <p className="mt-2 text-2xs text-ink-3">{AUTHORITY_LABEL[PROCEDURES[key].authority]} · v{PROCEDURES[key].version}. The document is pinned to this version.</p>}
        </div>
      </div>
    </section>
  );
}
