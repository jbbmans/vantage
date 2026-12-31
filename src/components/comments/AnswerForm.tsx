import { useId, useRef, useState } from 'react';
import { Check, Pencil, Send } from 'lucide-react';
import { Button, Textarea } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { emptied } from '@/lib/useAct';
import { useKept } from '@/lib/useKept';
import { ANSWER_MAX, type DiscussionEntry } from '../../../shared/workflowMessages';
import { Count, sendKey, type Refresh, type Say } from './shared';

const blank = () => ({ text: '' });
const worded = (f: ReturnType<typeof blank>) => Boolean(f.text);

/** Answering what was asked of me: a question takes words; a review comes back looking right, or needing changes and what. */
export function AnswerForm({ host, request, asker, say, refresh, onAnswered }: {
  host: api.DiscussionHost; request: DiscussionEntry; asker: string; say: Say; refresh: Refresh; onAnswered: () => void;
}) {
  const uid = useId();
  const area = useRef<HTMLTextAreaElement | null>(null);
  const review = request.kind === 'review_request';
  const [{ text }, set] = useKept('answer', request.id, blank, worded);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'answer' | 'looks_right' | 'needs_changes'>(null);
  const body = text.trim();
  const over = body.length > ANSWER_MAX;

  const send = async (outcome?: 'looks_right' | 'needs_changes') => {
    if (!review && !body) { setError('Write your answer first.'); area.current?.focus(); return; }
    if (outcome === 'needs_changes' && !body) { setError('Say what needs changing first.'); area.current?.focus(); return; }
    if (over) { setError(`Keep it under ${ANSWER_MAX.toLocaleString()} characters.`); area.current?.focus(); return; }
    setBusy(outcome ?? 'answer'); setError(null);
    try {
      await api.answerRequest(host, request.id, review ? { outcome, ...(body ? { body } : {}) } : { body });
      set((now) => ({ text: emptied(text)(now.text) }));
      say(review
        ? `${outcome === 'looks_right' ? 'You said it looks right.' : 'You said it needs changes.'} ${asker} ${asker === 'You' ? 'are' : 'is'} told.`
        : `Answered. ${asker} ${asker === 'You' ? 'are' : 'is'} told.`);
      onAnswered();
      refresh(true);
    } catch (e) {
      // Withdrawn, or closed by its record, since it was shown: read again. It no longer offers this form, so the reason
      // goes to the panel's status line, said once, and focus moves to the entry as after an answer, not to the page.
      if (e instanceof api.ApiError && e.status === 409) { say(api.errorText(e)); onAnswered(); refresh(true); }
      else setError(api.errorText(e));
    }
    finally { setBusy(null); }
  };

  return (
    <div className="mt-3 space-y-2 rounded-lg bg-surface p-3 ring-1 ring-inset ring-line">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <label htmlFor={`${uid}-text`} className="text-sm font-medium text-ink">
          {review ? 'Your note' : 'Your answer'}<span className="sr-only"> to {asker === 'You' ? 'your own' : `${asker}’s`} {review ? 'review request' : 'question'}</span>
        </label>
        <span id={`${uid}-hint`} className="text-xs text-ink-3">{review ? 'Optional if it looks right. Say what needs changing if it does not.' : `${asker} is told when you answer.`}</span>
      </div>
      <Textarea ref={area} id={`${uid}-text`} rows={2} value={text} onChange={(e) => { set({ text: e.target.value }); if (error) setError(null); }}
        aria-describedby={`${uid}-hint ${uid}-count${error ? ` ${uid}-error` : ''}`} aria-invalid={Boolean(error) || over || undefined}
        onKeyDown={(e) => { if (!review) sendKey(e, () => void send()); }} />
      <div className="flex flex-wrap items-center gap-2">
        {review ? (
          <>
            <Button size="sm" variant="primary" loading={busy === 'looks_right'} disabled={Boolean(busy)} onClick={() => void send('looks_right')}><Check className="h-3.5 w-3.5" aria-hidden />Looks right</Button>
            <Button size="sm" loading={busy === 'needs_changes'} disabled={Boolean(busy)} onClick={() => void send('needs_changes')}><Pencil className="h-3.5 w-3.5" aria-hidden />Needs changes</Button>
          </>
        ) : (
          <Button size="sm" variant="primary" loading={busy === 'answer'} disabled={Boolean(busy)} onClick={() => void send()}><Send className="h-3.5 w-3.5" aria-hidden />Answer</Button>
        )}
        <span className="ml-auto"><Count id={`${uid}-count`} length={body.length} max={ANSWER_MAX} /></span>
      </div>
      {error && <p id={`${uid}-error`} role="alert" className="text-xs text-bad">{error}</p>}
    </div>
  );
}
