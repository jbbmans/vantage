import { Lock, Trash2 } from 'lucide-react';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/primitives';
import type { Store } from '@/lib/api';
import { ConflictDialog } from '@/components/ConflictDialog';
import { LeaveDialog, LostDraft, ResumedNote } from '@/components/FormDrafts';
import type { FormDraft, RecordDraftKind } from '../../shared/drafts';
import { useRecordDialog } from './recordDialog/useRecordDialog';

type Problem = string | { message: string; fieldErrors: Record<string, string> } | null;

/** A field the form needs filled: said at the field, which takes focus, rather than only in a passing toast. */
export const missing = (field: string, message: string) => ({ message, fieldErrors: { [field]: message } });

/**
 * One way to save the form, as its own button: a counseling saves as a draft, is shared with its Marine, or is finalized
 * (ADR-0027). `patch` goes with the save; `then` runs on what was saved, as the next step. Enter in a field takes the first.
 */
export interface SaveAction<T> { label: string; done: string; variant?: 'primary' | 'default'; patch?: Partial<T>; check?: (draft: T) => Problem; then?: (saved: any) => Promise<any> }

/**
 * A new record of this kind may be saved as a draft to finish later (ADR-0030): only its author can read it, and nothing
 * counts it or tells anyone of it. When it is finished it is sent through the kind's own route, which checks it as any new
 * record and removes the draft in the same step.
 */
export interface DraftOptions<T> {
  kind: RecordDraftKind;
  /** The Marine an award recommendation is about; the draft keeps the unit the form names, or this one. */
  subjectId?: string | null;
  unitId?: string | null;
  saved?: FormDraft | null;
  /** The form again from a saved draft's values: to load a newer copy saved in another window. */
  restore: (payload: Record<string, unknown>) => T;
  /** Who is told when it is added now, by name: an award's Marine, a task's assignee. */
  told?: (draft: T) => string | null;
  /** After the draft is saved, sent or discarded: the page lets go of it. */
  onChange?: () => void;
}

/** The form can be longer than its window, and what is said below it is said to somebody at its buttons. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

export default function RecordDialog<T extends Record<string, any>>({ store, open, onOpenChange, initial, title, noun, fields, size = 'md', validate, onSaved, actions, note, fromCurrent, formDraft, savedOnce }: {
  store: Store; open: boolean; onOpenChange: (o: boolean) => void; initial: T | null; title: string; noun: string; size?: 'sm' | 'md' | 'lg';
  fields: (draft: T, set: (k: keyof T & string, v: unknown) => void, errors: Record<string, string>) => React.ReactNode;
  /** What stops the save, in words, or with the fields it is about (a timeframe out of order marks its end date). */
  validate?: (draft: T) => Problem; onSaved?: (saved: any) => void;
  /** The ways to save, in place of the one Save button. */
  actions?: Array<SaveAction<T>>;
  /** A line beside the buttons: what saving does. */
  note?: React.ReactNode;
  /**
   * The newest copy of the record, after a conflict, as this form edits it: the mapping its Edit button uses. It is given
   * the server's row, where a column that holds nothing is null. A field handed null keeps showing what was typed in it
   * while the form holds nothing for it, so every form says how its row becomes a draft.
   */
  fromCurrent: (current: never) => Partial<T>;
  formDraft?: DraftOptions<T>;
  /**
   * What is added cannot be taken away again, so every try of one opening is one request: changed after its answer was
   * lost, it is not a second record, and the form says that the first is saved.
   */
  savedOnce?: boolean;
}) {
  const dialog = useRecordDialog({ store, open, onOpenChange, initial, noun, validate, onSaved, actions, formDraft, savedOnce });
  if (!dialog) return null;
  const {
    toast, draft, setDraft, errors, setErrors, form, conflict, setConflict, saving, savedRef, resumed, lost, setLost, once, leaving, setLeaving, discarding, setDiscarding,
    setBaseline, pending, drafting, dirty, close, saveDraft, discardDraft, save, startOver, leave,
  } = dialog;
  const set = (k: keyof T & string, v: unknown) => { setDraft((d) => (d ? { ...d, [k]: v } : d)); setErrors((e) => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n; }); };
  const askToClose = (o: boolean) => {
    if (o) return onOpenChange(true);
    if (saving) return;
    if (dirty) return setLeaving(true);
    close();
  };
  const loadNewer = (current: FormDraft) => {
    const next = formDraft!.restore(current.payload);
    setDraft(next);
    setBaseline(JSON.stringify(next));
    savedRef.current = { id: current.id, version: current.version };
    setLost(null);
  };
  // What is loaded is what the record holds, so closing the form then loses nothing.
  const loadNewest = () => {
    const next = { ...draft, ...fromCurrent(conflict as never) };
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setConflict(null);
  };
  const keepMine = (current: FormDraft | null) => {
    if (current && savedRef.current) savedRef.current = { id: current.id, version: current.version };
    setLost(null);
    toast.info('Kept what you have here. Saving or adding it replaces the copy saved elsewhere.');
  };

  const busy = saving !== null;
  // A draft its author may no longer send is theirs to read and discard, not to save or add.
  const blocked = drafting && resumed && Boolean(formDraft?.saved?.blocked);
  const told = drafting ? formDraft?.told?.(draft) : null;
  const draftNote = drafting ? `Save draft keeps it to you. Adding it puts it in the record now${told ? `, and ${told} is told` : ''}.` : null;
  const footNote = note || draftNote ? <span className="mr-auto basis-full text-xs text-ink-3 sm:basis-auto">{note}{note && draftNote ? ' ' : ''}{draftNote}</span> : null;
  return (
    <>
      <Dialog open={open} onOpenChange={askToClose} title={title} size={size} footer={<>{footNote}
        {drafting && resumed && <Button variant="ghost" onClick={() => setDiscarding(true)} disabled={busy}><Trash2 className="h-4 w-4" />Discard draft</Button>}
        <Button variant="ghost" onClick={() => askToClose(false)} disabled={busy}>Cancel</Button>
        {drafting && <Button onClick={saveDraft} loading={saving === 'draft'} disabled={blocked || (busy && saving !== 'draft')}><Lock className="h-3.5 w-3.5" aria-hidden />Save draft</Button>}
        {actions ? actions.map((a) => <Button key={a.label} variant={a.variant ?? 'default'} onClick={() => save(undefined, a)} loading={saving === a.label} disabled={busy && saving !== a.label}>{a.label}</Button>)
          : <Button variant="primary" onClick={() => save()} loading={busy && saving !== 'draft'} disabled={blocked || saving === 'draft'}>{draft.id ? 'Save changes' : `Add ${noun.toLowerCase()}`}</Button>}</>}>
        {drafting && resumed && !lost && <ResumedNote blocked={formDraft?.saved?.blocked} />}
        {lost && <LostDraft lost={lost} busy={busy} addLabel={`Add it as a new ${noun.toLowerCase()}`} onAddNew={() => { startOver(); save(); }} onSaveNew={() => { startOver(); saveDraft(); }} onLoadNewer={loadNewer} onKeepMine={keepMine} />}
        <form ref={form} className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>{fields(draft, set, errors)}<button type="submit" className="hidden" aria-hidden /></form>
        {once.said && <p ref={intoView} role="alert" className="mt-3 rounded-md border border-bad/30 bg-bad/5 px-3 py-2 text-sm text-bad">{once.said}</p>}
      </Dialog>
      <ConflictDialog conflict={conflict} onClose={() => setConflict(null)} onOverwrite={() => { const v = conflict.version; setConflict(null); save(v, pending.current); }} onReload={loadNewest} />
      <LeaveDialog open={leaving} resumed={resumed} noun={noun.toLowerCase()} saving={saving === 'draft'} existing={Boolean(draft.id)} canSave={drafting && !blocked} onStay={() => setLeaving(false)} onSave={saveDraft}
        onLeave={leave} />
      <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title="Discard this draft?" confirmLabel="Discard"
        body="It is removed and cannot be brought back. Nothing was sent, so nobody else is affected." onConfirm={discardDraft} />
    </>
  );
}
