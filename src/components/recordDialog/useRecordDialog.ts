import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { captureTimer } from '@/lib/telemetry';
import { useRefusal } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { usePending } from '@/lib/useAct';
import { newKey } from '@/lib/newKey';
import * as api from '@/lib/api';
import { errorText, type DraftRef, type Store } from '@/lib/api';
import { invalidateDomains, invalidateRecords, keys, useCreateRecord, useUpdateRecord } from '@/lib/queries';
import { lostFrom, type Lost } from '@/components/FormDrafts';
import type { DraftOptions, SaveAction } from '@/components/RecordDialog';

/** A form's values as a draft keeps them: everything but the record's own id and version. */
const payloadOf = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d).filter(([k, v]) => k !== 'id' && k !== 'version' && v !== undefined));

/** What is added cannot be taken away again (RecordDialog's `savedOnce`): every try of one opening goes under one name. */
function useOneRequest(on: boolean | undefined, store: Store) {
  const qc = useQueryClient();
  const name = useRef('');
  const [said, setSaid] = useState<string | null>(null);
  return {
    said,
    opened: () => { name.current = newKey(); setSaid(null); },
    sending: () => setSaid(null),
    name: () => (on ? name.current : undefined),
    /** An earlier try was saved, or saved and removed since: the list shows which, and the next press is a request of its own. */
    savedBefore: (err: unknown) => {
      if (!on || !(err instanceof api.ApiError)) return false;
      // With no answer the list is read again too: it shows what was saved to somebody who closes the form instead of pressing again.
      if (err.status === 0 || err.status >= 502 || err.status === 409) invalidateRecords(qc, store);
      if (err.status !== 409) return false;
      name.current = newKey();
      setSaid(errorText(err));
      return true;
    },
  };
}

export function useRecordDialog<T extends Record<string, unknown> & { id?: string; unit_id?: string | null }>({
  store, open, onOpenChange, initial, noun, validate, onSaved, actions, formDraft, savedOnce,
}: {
  store: Store; open: boolean; onOpenChange: (o: boolean) => void; initial: T | null; noun: string;
  validate?: SaveAction<T>['check']; onSaved?: (saved: unknown) => void; actions?: Array<SaveAction<T>>; formDraft?: DraftOptions<T>; savedOnce?: boolean;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const create = useCreateRecord(store);
  const update = useUpdateRecord(store);
  const [draft, setDraft] = useState<T | null>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // A refused save is said at the fields it is about, and focus goes to the first; only a refusal no field shows is a toast.
  const form = useRef<HTMLFormElement | null>(null);
  const refuse = useRefusal(form, toast.error);
  const refused = (message: string, fieldErrors: Record<string, string> | null | undefined) => { setErrors(fieldErrors || {}); refuse(message); };
  const [conflict, setConflict] = useState<any>(null);
  const once = useOneRequest(savedOnce, store);
  const [saving, setSaving] = useState<string | null>(null);
  // The saved draft this form came from, and the version of it last read: kept beside the form, never in it, so a record
  // conflict can never mistake it for the record's own id.
  const savedRef = useRef<DraftRef | null>(null);
  // The unit a draft about a Marine was saved in: it is sent there, or not at all.
  const savedUnit = useRef<string | null>(null);
  const [resumed, setResumed] = useState(false);
  const [lost, setLost] = useState<Lost | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [whileAsked] = usePending(discarding);
  // What the form held when it was opened or last saved, as a draft or as the record: closing with anything else asks first.
  const [baseline, setBaseline] = useState('');
  // The action a conflict interrupted, so overwriting finishes what was asked.
  const pending = useRef<SaveAction<T> | undefined>(undefined);
  useEffect(() => {
    // Closed, the form holds no saved draft: one discarded late finds nothing of its own here.
    if (!open) { savedRef.current = null; return; }
    setDraft(initial); setErrors({}); setConflict(null); setLost(null); setLeaving(false); once.opened();
    setBaseline(JSON.stringify(initial));
    // Seeded once per opening: a page reading its lists again never puts the form back to what was saved.
    const saved = formDraft?.saved;
    savedRef.current = saved ? { id: saved.id, version: saved.version } : null;
    savedUnit.current = saved?.unit_id ?? null;
    setResumed(Boolean(saved));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);
  const capture = useRef<ReturnType<typeof captureTimer> | null>(null);
  useEffect(() => {
    if (open) capture.current = captureTimer('record_form');
    return () => { capture.current?.abandoned('closed_immediately'); capture.current = null; };
  }, [open]);
  if (!draft) return null;
  // Only a new record is drafted: an edit is already in the record.
  const drafting = Boolean(formDraft) && !draft.id;
  const dirty = JSON.stringify(draft) !== baseline;
  const draftsChanged = (id?: string) => {
    // One that is gone is let go of first, so it is not read again with the rest.
    if (id) qc.removeQueries({ queryKey: keys.formDraft(id) });
    invalidateDomains(qc, 'draft');
  };
  const close = () => { setLeaving(false); onOpenChange(false); };

  const saveDraft = async () => {
    if (!formDraft) return;
    setSaving('draft');
    try {
      const payload = payloadOf(draft);
      const ref = savedRef.current;
      const saved = ref
        ? await api.updateFormDraft(ref.id, { payload, version: ref.version })
        : await api.createFormDraft({ kind: formDraft.kind, subject_id: formDraft.subjectId ?? null, unit_id: formDraft.subjectId ? (draft.unit_id || formDraft.unitId || null) : null, payload });
      savedRef.current = { id: saved.id, version: saved.version };
      savedUnit.current = saved.unit_id;
      capture.current?.abandoned('saved_draft');
      capture.current = null;
      // Opened again, it is this version, not the one read before (a refetch would come too late to seed the form).
      qc.setQueryData(keys.formDraft(saved.id), saved);
      draftsChanged();
      toast.success('Saved to Drafts. Only you can see it.', { label: 'Open Drafts', onClick: () => navigate('/record/drafts') });
      formDraft.onChange?.();
      close();
    } catch (err) {
      const l = savedRef.current ? lostFrom(err) : null;
      // From the leave check too: it closes, so the form says what happened and what can be done with what was typed.
      setLeaving(false);
      if (l) setLost(l);
      else refused(errorText(err), err instanceof api.ApiError ? err.fieldErrors : null);
    } finally { setSaving(null); }
  };

  const discardDraft = async () => { await whileAsked(async (here) => {
    const ref = savedRef.current;
    if (!ref) return;
    try {
      await api.discardFormDraft(ref.id, ref.version);
      toast.success('Draft discarded.');
    } catch (err) {
      const l = lostFrom(err);
      if (l?.why === 'changed' && savedRef.current === ref) { setLost(l); return; }
      if (!l || l.why === 'changed') { toast.error(errorText(err)); return; }
      toast.info('That draft was already sent or discarded.');
    }
    draftsChanged(ref.id);
    // Another form was opened since: it is no part of this draft.
    if (savedRef.current !== ref) return;
    formDraft?.onChange?.();
    // The question was cancelled meanwhile and the form is being typed in: what is there is a new form, in no draft, and
    // kept nowhere else, so closing it asks first even when nothing was typed since.
    if (!here()) { startOver(); setBaseline(''); return; }
    capture.current?.abandoned('typed_then_left');
    capture.current = null;
    savedRef.current = null;
    close();
  }); };

  const save = async (versionOverride?: number, action: SaveAction<T> | undefined = actions?.[0]) => {
    const problem = validate?.(draft) || action?.check?.(draft);
    if (problem) {
      capture.current?.abandoned('validation_blocked', { fields_filled: Object.values(draft).filter(Boolean).length });
      capture.current = captureTimer('record_form');
      if (typeof problem === 'string') refused(problem, null);
      else refused(problem.message, problem.fieldErrors);
      return;
    }
    setSaving(action?.label ?? 'save'); once.sending();
    pending.current = action;
    // A form opened from a saved draft is sent with it, so the draft is removed as the record is made, or neither happens.
    const fromSaved = !draft.id && drafting ? savedRef.current : null;
    try {
      const body: Record<string, unknown> = { ...draft, ...action?.patch };
      // A recommendation is placed in a unit whatever the form says (createRecord); from a draft, in the draft's, which was
      // fixed when it was saved where its author may counsel the Marine.
      if (fromSaved && formDraft?.subjectId && savedUnit.current) body.unit_id = savedUnit.current;
      let saved = draft.id
        ? await update.mutateAsync({ id: draft.id, patch: { ...body, version: versionOverride ?? draft.version } })
        : fromSaved || savedOnce
          ? await api.createRecord(store, body, fromSaved, once.name()).then((r) => { invalidateRecords(qc, store); return r; })
          : await create.mutateAsync(body);
      if (fromSaved) { savedRef.current = null; draftsChanged(fromSaved.id); formDraft?.onChange?.(); }
      if (action?.then) {
        // What was saved stays saved if the next step is refused: the form carries on from it, at its new version.
        try { saved = await action.then(saved); }
        catch (err: any) { setDraft((d) => (d ? { ...d, id: saved.id, version: saved.version } : d)); setBaseline(JSON.stringify({ ...draft, id: saved.id, version: saved.version })); refused(errorText(err), err?.fieldErrors); onSaved?.(saved); return; }
      }
      capture.current?.completed({
        had_measure: draft.quantity != null || draft.dollar_amount != null,
        had_outcome: Boolean(draft.result),
        ai_assisted: false,
        source: fromSaved ? 'saved_form' : 'manual',
      });
      capture.current = null;
      toast.success(action?.done ?? `${noun} ${draft.id ? 'updated' : 'added'}.`);
      onSaved?.(saved);
      close();
    } catch (err: any) {
      const l = fromSaved ? lostFrom(err) : null;
      if (l) setLost(l);
      else if (!draft.id && once.savedBefore(err)) return;
      else if (err?.status === 409 && err?.code === 'stale' && err?.extra?.current) setConflict(err.extra.current);
      else {
        capture.current?.abandoned('save_failed');
        capture.current = captureTimer('record_form');
        refused(errorText(err), err?.fieldErrors);
      }
    } finally { setSaving(null); }
  };

  const startOver = () => { savedRef.current = null; savedUnit.current = null; setResumed(false); setLost(null); };
  const leave = () => { capture.current?.abandoned('typed_then_left'); capture.current = null; close(); };

  return {
    toast, draft, setDraft, errors, setErrors, form, conflict, setConflict, saving, savedRef, resumed, lost, setLost, once, leaving, setLeaving, discarding, setDiscarding,
    setBaseline, pending, drafting, dirty, close, saveDraft, discardDraft, save, startOver, leave,
  };
}
