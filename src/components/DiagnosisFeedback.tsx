import { useState } from 'react';
import { Check, PencilLine, X } from 'lucide-react';
import { Button, Field, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import * as api from '@/lib/api';
import { usePending } from '@/lib/useAct';
import type { FeedbackCounts, FeedbackVerdict, Statement } from '../../shared/caseDiagnosis';
import type { FeedbackGiven, FeedbackState } from '../../shared/diagnosisFeedback';

/**
 * Feedback on one recommendation of a case's diagnosis (ADR-0073): accept it, reject it, or correct it. What a person says
 * is kept with the case; on the next case like it, it is a lead ranked just above inference, never policy.
 */

const plural = (n: number, one: string) => `${n} ${one}`;

/** What people said about the same recommendation on earlier cases like this one. */
export function feedbackLine(f: FeedbackCounts): string {
  const parts = [f.accepted && plural(f.accepted, 'accepted'), f.rejected && plural(f.rejected, 'rejected'), f.corrected && plural(f.corrected, 'corrected')].filter(Boolean);
  return parts.length ? `On earlier documents like this one: ${parts.join(', ')}.` : '';
}

const MINE: Record<FeedbackVerdict, string> = { accepted: 'You accepted this.', rejected: 'You rejected this', corrected: 'You corrected it to' };

function mineText(g: FeedbackGiven): string {
  if (g.verdict === 'accepted') return MINE.accepted;
  if (g.verdict === 'rejected') return g.note ? `${MINE.rejected}: ${g.note}` : `${MINE.rejected}.`;
  return `${MINE.corrected}: “${g.note}”`;
}

const ASK: Record<'rejected' | 'corrected', { title: string; label: string; hint: string; required: boolean }> = {
  rejected: { title: 'Reject this recommendation', label: 'Why it does not fit', hint: 'Optional. What about this document rules it out.', required: false },
  corrected: { title: 'Correct this recommendation', label: 'What it should say', hint: 'The wording you would have given. Up to 1,000 characters.', required: true },
};

export function FeedbackControls({ itemId, statement, state, onGiven }: { itemId: string; statement: Statement; state: FeedbackState; onGiven: (s: FeedbackState) => void }) {
  const toast = useToast();
  const [asking, setAsking] = useState<'rejected' | 'corrected' | null>(null);
  const [note, setNote] = useState('');
  const [during, busy] = usePending(Boolean(asking));
  // What was typed for the one is no reason or correction for the other, so each starts empty.
  const open = (verdict: 'rejected' | 'corrected') => { setNote(''); setAsking(verdict); };
  const given = statement.key ? state.mine[statement.key] : undefined;
  const send = (verdict: FeedbackVerdict, text: string | null) => during(async (here) => {
    if (!statement.key) return;
    try {
      const r = await api.giveDiagnosisFeedback(itemId, { key: statement.key, verdict, note: text });
      onGiven(r.feedback);
      toast.success('Feedback kept with the document. The next document like this one sees it as a lead.');
      // A dialog opened since is not this answer's to close.
      if (here()) setAsking(null);
    } catch (e) {
      toast.error(api.errorText(e));
    }
  });
  const ask = asking ? ASK[asking] : null;
  const pressed = (v: FeedbackVerdict) => given?.verdict === v;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span role="group" aria-label="Feedback on this recommendation" className="inline-flex items-center gap-0.5">
        <Button variant="ghost" size="icon-xs" aria-label="Accept this recommendation" aria-pressed={pressed('accepted')} disabled={busy}
          className={cn(pressed('accepted') && 'bg-good/10 text-good')} onClick={() => send('accepted', null)}><Check className="h-3.5 w-3.5" /></Button>
        <Button variant="ghost" size="icon-xs" aria-label="Reject this recommendation" aria-pressed={pressed('rejected')} disabled={busy}
          className={cn(pressed('rejected') && 'bg-bad/10 text-bad')} onClick={() => open('rejected')}><X className="h-3.5 w-3.5" /></Button>
        <Button variant="ghost" size="icon-xs" aria-label="Correct this recommendation" aria-pressed={pressed('corrected')} disabled={busy}
          className={cn(pressed('corrected') && 'bg-accent-soft text-accent')} onClick={() => open('corrected')}><PencilLine className="h-3.5 w-3.5" /></Button>
      </span>
      {given && <span className="text-2xs text-ink-2">{mineText(given)}</span>}
      <Dialog open={Boolean(asking)} onOpenChange={(o) => { if (!o) setAsking(null); }} size="md" title={ask?.title ?? ''}
        description="What you say is kept with this document. On the next document like this one it is offered as a lead, ranked just above inference and never as policy, until a Unit Manager puts a correction on file as the command’s guidance."
        footer={<><Button variant="ghost" onClick={() => setAsking(null)}>Cancel</Button><Button variant="primary" loading={busy} disabled={Boolean(ask?.required) && !note.trim()} onClick={() => asking && send(asking, note.trim() || null)}>Save</Button></>}>
        {ask && (
          <div className="space-y-3">
            <p className="rounded-md bg-surface-2 px-3 py-2 text-sm text-ink-2">{statement.text}</p>
            <Field label={ask.label} required={ask.required} hint={ask.hint}>
              <Textarea rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        )}
      </Dialog>
    </span>
  );
}
