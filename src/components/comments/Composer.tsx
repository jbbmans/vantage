import { useId, useRef, useState } from 'react';
import { AtSign, MessageSquare, Send } from 'lucide-react';
import { Button, Textarea } from '@/components/ui/primitives';
import { PersonPicker } from '@/components/PersonPicker';
import * as api from '@/lib/api';
import { emptied } from '@/lib/useAct';
import { useKept } from '@/lib/useKept';
import { COMMENT_MAX, REQUEST_MAX, type Speaker } from '../../../shared/workflowMessages';
import { Count, sendKey, toldLine, type Mode, type Refresh, type Say } from './shared';

/** Which of a remark, a question or a review it is, null until one is chosen, and who is asked, go with the words. */
const blank = () => ({ chosen: null as Mode | null, draft: '', person: null as Speaker | null });
const worded = (f: ReturnType<typeof blank>) => Boolean(f.draft);

export function Composer({ host, modes, privateNow, between, say, refresh, textarea }: {
  host: api.DiscussionHost;
  modes: Array<{ value: Mode; label: string; icon: typeof MessageSquare }>;
  privateNow: boolean; between?: string; say: Say; refresh: Refresh;
  textarea: React.MutableRefObject<HTMLTextAreaElement | null>;
}) {
  const uid = useId();
  const table = host.kind === 'record' ? host.table : 'work_items';
  const [{ chosen, draft, person }, set] = useKept('remark', `${table}.${host.id}`, blank, worded);
  const mode = chosen ?? modes[0].value;
  const [picking, setPicking] = useState(false);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement | null>(null);
  const asking = mode !== 'comment';
  const max = asking ? REQUEST_MAX : COMMENT_MAX;
  const body = draft.trim();
  const over = body.length > max;

  const focusText = (caret?: number) => requestAnimationFrame(() => {
    const el = textarea.current;
    if (!el) return;
    el.focus();
    if (caret != null) el.setSelectionRange(caret, caret);
  });

  /** Puts @username where the caret was, with a space either side as needed. */
  const insertMention = (p: Speaker) => {
    const el = textarea.current;
    const start = el ? el.selectionStart : draft.length;
    const end = el ? el.selectionEnd : draft.length;
    const before = draft.slice(0, start);
    const after = draft.slice(end);
    const insert = `${before && !/\s$/.test(before) ? ' ' : ''}@${p.username}${/^\s/.test(after) ? '' : ' '}`;
    set({ draft: before + insert + after });
    setNaming(false);
    say(`Added @${p.username}. ${p.name} is told when you post.`);
    focusText(before.length + insert.length);
  };

  const send = async () => {
    if (busy) return;
    if (!body) { setError(asking ? 'Write what you are asking first.' : 'Write the comment first.'); focusText(); return; }
    if (over) { setError(`Keep it under ${max.toLocaleString()} characters.`); focusText(); return; }
    // While who to ask is being changed the screen names nobody: the question does not go to the person chosen before.
    if (asking && (!person || picking)) { setError('Choose who to ask first.'); requestAnimationFrame(() => picker.current?.focus()); return; }
    setBusy(true); setError(null);
    try {
      if (!asking) {
        if (host.kind !== 'record') return;
        const res = await api.addComment(host.table, host.id, body);
        set((now) => ({ draft: emptied(draft)(now.draft) }));
        say(toldLine('Posted.', res));
        refresh();
      } else {
        await api.askRequest(host, { kind: mode, addressee_id: person!.id, body });
        set((now) => ({ draft: emptied(draft)(now.draft), person: now.person === person ? null : now.person }));
        say(`Asked ${person!.name}. They are told, and their answer will show here.`);
        refresh(true);
      }
    } catch (e) { setError(api.errorText(e)); }
    finally { setBusy(false); }
  };

  const label = mode === 'comment' ? 'Write a remark' : mode === 'clarification_request' ? 'Your question' : 'What should they review';
  const placeholder = mode === 'comment' ? 'Type @ to name somebody who can already see this record.'
    : mode === 'clarification_request' ? 'What do you need to know?' : 'Say what to look at, and what you need from them.';
  const askHint = table === 'duties' && mode === 'review_request' ? 'Ask someone who reviews duty in its unit. Its Marine cannot review it.' : undefined;
  const where = privateNow && between
    ? `What you say here now stays between you and ${between}.`
    : host.kind === 'work'
      ? 'Only people who can already open this document can be asked.'
      : asking ? 'Only people who can already see this record can be asked. They are told you asked.' : 'A remark is only visible to whoever can already see this record.';
  const SendIcon = asking ? Send : MessageSquare;

  return (
    <div className="space-y-2.5" id={`${uid}-composer`}>
      {modes.length > 1 && (
        <fieldset>
          <legend className="sr-only">What to say</legend>
          <div className="flex flex-wrap gap-1.5">
            {modes.map((m) => {
              const ModeIcon = m.icon;
              return (
                <label key={m.value} className="relative">
                  <input type="radio" name={`${uid}-mode`} value={m.value} checked={mode === m.value} className="peer sr-only"
                    onChange={() => {
                      setError(null); setNaming(false);
                      // On a duty a review goes to fewer people than a question, never to its Marine, so whoever was
                      // chosen is chosen again from those who may review it.
                      const again = table === 'duties' && m.value === 'review_request';
                      set({ chosen: m.value, ...(again ? { person: null } : {}) });
                      if (again) setPicking(false);
                    }} />
                  <span className="tap inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-ink-2 ring-1 ring-inset ring-line transition-colors hover:bg-surface-2 hover:text-ink peer-checked:bg-accent-soft peer-checked:text-accent peer-checked:ring-accent/30 peer-focus-visible:shadow-[0_0_0_2px_rgb(var(--surface)),0_0_0_4px_rgb(var(--accent)/.6)]">
                    <ModeIcon className="h-3.5 w-3.5" aria-hidden />{m.label}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {asking && (person && !picking ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-ink-3">Asking</span>
          <span className="font-medium text-ink">{person.name}</span>
          <Button size="xs" variant="ghost" className="[@media(pointer:coarse)]:min-w-11" aria-label={`Change who to ask, now ${person.name}`} onClick={() => setPicking(true)}>Change</Button>
        </p>
      ) : (
        <PersonPicker host={host} kind={mode} label="Ask whom" hint={askHint} autoFocus={picking} inputRef={picker}
          onChoose={(p) => { set({ person: p }); setPicking(false); setError(null); focusText(); }}
          onCancel={person ? () => { setPicking(false); focusText(); } : undefined} />
      ))}

      <label htmlFor={`${uid}-text`} className="sr-only">{label}</label>
      <Textarea
        ref={textarea}
        id={`${uid}-text`}
        rows={3}
        value={draft}
        onChange={(e) => { set({ draft: e.target.value }); if (error) setError(null); }}
        placeholder={placeholder}
        aria-describedby={`${uid}-count ${uid}-where${error ? ` ${uid}-error` : ''}`}
        aria-invalid={over || undefined}
        onKeyDown={(e) => sendKey(e, () => void send())}
      />

      {naming && mode === 'comment' && (
        <PersonPicker host={host} label="Name someone" hint="They are told you named them when you post." autoFocus
          onChoose={insertMention} onCancel={() => { setNaming(false); focusText(); }} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" loading={busy} disabled={!body} onClick={() => void send()}>
          <SendIcon className="h-3.5 w-3.5" aria-hidden />{mode === 'comment' ? 'Post' : mode === 'clarification_request' ? 'Ask' : 'Ask for review'}
        </Button>
        {mode === 'comment' && (
          <Button size="sm" variant="ghost" aria-expanded={naming} onClick={() => setNaming((v) => !v)}>
            <AtSign className="h-3.5 w-3.5" aria-hidden />Name someone
          </Button>
        )}
        <span className="ml-auto"><Count id={`${uid}-count`} length={body.length} max={max} /></span>
      </div>
      {error && <p id={`${uid}-error`} role="alert" className="text-xs text-bad">{error}</p>}
      <p id={`${uid}-where`} className="text-2xs text-ink-3">{where}</p>
    </div>
  );
}
