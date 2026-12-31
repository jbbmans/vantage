import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import type { DraftRef } from '@/lib/api';
import { invalidateDomains, keys } from '@/lib/queries';
import { lostFrom, type Lost } from '@/components/FormDrafts';
import type { AssignmentTarget } from '@/components/PersonnelRecord';
import { fullName } from '@/lib/utils';
import type { AssignmentDraftPayload } from '../../../shared/drafts';
import type { AssignmentPresent, PersonnelPersonRef } from '../../../shared/types';
import { movedFields, seenBefore, withPresent, type MovedField } from './movedFields';
import { savedSentence } from './savedSentence';
import { NAME_NOT_CHOSEN } from './SupervisorPicker';

const DRIFT_WORDS: Record<string, string> = { billet: 'billet', billet_id: 'billet', assignment_start: 'assignment start', assignment_end: 'assignment end', supervisor_id: 'supervisor', checked_in_on: 'check-in date', primary: 'primary unit' };

export function useAssignmentDialog(target: AssignmentTarget | null, onClose: () => void, onSaved: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  const listId = useId();
  const [billet, setBillet] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [start, setStart] = useState(''); const [end, setEnd] = useState('');
  const [supervisor, setSupervisor] = useState<PersonnelPersonRef | null>(null);
  // A name typed in the supervisor field and never chosen from its list: saved so, the Marine would answer to nobody.
  const [typed, setTyped] = useState(''); const [unchosen, setUnchosen] = useState(false);
  const leftUnchosen = () => { const left = !supervisor && Boolean(typed.trim()); setUnchosen(left); return left; };
  const [checkedIn, setCheckedIn] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'draft' | 'discard' | null>(null);
  // A change saved as a draft (ADR-0030): the draft it was opened from, as last read, beside the form and never in it.
  const savedRef = useRef<DraftRef | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [inPlace, setInPlace] = useState(false);
  const [baseline, setBaseline] = useState('');
  // The assignment the form is compared with: as it was when the form opened, then as a refusal says it is now.
  const [base, setBase] = useState<AssignmentTarget | null>(null);
  const [moved, setMoved] = useState<MovedField[]>([]);
  const fill = (t: AssignmentTarget, changes: AssignmentDraftPayload['changes'] = {}, supervisorLabel?: string | null) => {
    const a = t.assignment;
    const has = (f: string) => Object.prototype.hasOwnProperty.call(changes, f);
    const listedBillet = has('billet_id') ? t.billets.find((b) => b.id === changes.billet_id) : undefined;
    const b = listedBillet ? listedBillet.title : has('billet') ? String(changes.billet ?? '') : a.billet || '';
    const s = has('assignment_start') ? String(changes.assignment_start ?? '') : a.assignment_start || '';
    const e = has('assignment_end') ? String(changes.assignment_end ?? '') : a.assignment_end || '';
    const sup = has('supervisor_id') ? (changes.supervisor_id ? { id: String(changes.supervisor_id), first_name: '', last_name: supervisorLabel || 'The supervisor you chose', rank_abbr: null } : null) : t.supervisor;
    const c = has('checked_in_on') ? String(changes.checked_in_on ?? '') : t.checked_in_on || '';
    const r = has('reason') ? String(changes.reason ?? '') : '';
    setBillet(b); setPicked(listedBillet?.id ?? null); setStart(s); setEnd(e); setSupervisor(sup); setCheckedIn(c); setReason(r);
    setBaseline(JSON.stringify([b, listedBillet?.id ?? null, s, e, sup?.id ?? null, c, r]));
  };
  // Built once each time it is opened, from the assignment as it was then and the draft's changes, if it came from one:
  // the page reading the record again never puts back what was typed.
  useEffect(() => {
    if (!target) return;
    const saved = target.saved;
    const p = saved?.payload as unknown as AssignmentDraftPayload | undefined;
    fill(target, p?.changes, p?.supervisor_label);
    setBase(target); setMoved([]);
    savedRef.current = saved ? { id: saved.id, version: saved.version } : null;
    setErrors({}); setLost(null); setLeaving(false); setInPlace(false); setTyped(''); setUnchosen(false);
  }, [target]);
  const options = useMemo(() => (target?.billets || []).filter((b) => !b.unit_id || b.unit_id === target?.assignment.unit_id), [target]);
  // A title that is on the unit's list fills that billet; anything else is kept as typed, off the list. The command's list
  // and the unit's own can share a title, so then the billet is chosen by name and where it belongs, starting from the
  // one the Marine holds, and a save that changes only a date never swaps one for the other.
  const matches = options.filter((b) => b.title.trim().toLowerCase() === billet.trim().toLowerCase());
  const listed = matches.find((b) => b.id === (picked ?? base?.assignment.billet_id)) ?? matches[0];
  const resumed = Boolean(target?.saved);
  // A draft its author may no longer send is theirs to read and discard.
  const blocked = Boolean(target?.saved?.blocked);
  const dirty = JSON.stringify([billet, picked, start, end, supervisor?.id ?? null, checkedIn, reason]) !== baseline;
  /** What this form changes, against the assignment as this person last saw it. */
  const changes = (): Record<string, unknown> => {
    if (!base) return {};
    const a = base.assignment;
    const payload: Record<string, unknown> = {};
    const text = billet.trim();
    if (listed) { if (listed.id !== a.billet_id) payload.billet_id = listed.id; } else if (text !== (a.billet || '')) payload.billet = text || null;
    if ((start || null) !== a.assignment_start) payload.assignment_start = start || null;
    if ((end || null) !== a.assignment_end) payload.assignment_end = end || null;
    if ((supervisor?.id ?? null) !== (base.supervisor?.id ?? null)) payload.supervisor_id = supervisor?.id ?? null;
    if ((checkedIn || null) !== base.checked_in_on) payload.checked_in_on = checkedIn || null;
    return payload;
  };
  // Drafts, the menu count and the record overview count it (ADR-0030).
  const draftsChanged = (id?: string) => { if (id) qc.removeQueries({ queryKey: keys.formDraft(id) }); invalidateDomains(qc, 'draft'); target?.onDraft?.(); };
  const close = () => { setLeaving(false); onClose(); };
  const askToClose = () => { if (busy) return; if (dirty) setLeaving(true); else close(); };
  const saveDraft = async () => {
    if (!target) return;
    if (leftUnchosen()) { setLeaving(false); return; }
    const payload = changes();
    if (!Object.keys(payload).length) { toast.info('Change something before saving it as a draft.'); setLeaving(false); return; }
    if (reason.trim()) payload.reason = reason.trim();
    const body = { changes: payload, ...(payload.supervisor_id && supervisor ? { supervisor_label: fullName(supervisor) } : {}) };
    setBusy('draft');
    try {
      const ref = savedRef.current;
      const saved = ref
        ? await api.updateFormDraft(ref.id, { payload: body, version: ref.version })
        : await api.createFormDraft({ kind: 'personnel_change', subject_id: target.userId, unit_id: target.assignment.unit_id, payload: body });
      savedRef.current = { id: saved.id, version: saved.version };
      // Opened again, it is this version, not the one read before.
      qc.setQueryData(keys.formDraft(saved.id), saved);
      draftsChanged();
      toast.success('Saved to Drafts. Only you can see it, and nothing changes until you save it.');
      close();
    } catch (e) {
      const l = savedRef.current ? lostFrom(e) : null;
      // From the leave check too: it closes, so the form says what happened and what can be done with what was typed.
      setLeaving(false);
      if (l) setLost(l);
      else { if (e instanceof api.ApiError && e.fieldErrors) setErrors(e.fieldErrors); toast.error(api.errorText(e)); }
    } finally { setBusy(null); }
  };
  const discardDraft = async () => {
    const ref = savedRef.current;
    if (!ref) return;
    setBusy('discard');
    try { await api.discardFormDraft(ref.id, ref.version); toast.success('Draft discarded.'); }
    catch (e) {
      const l = lostFrom(e);
      if (l?.why === 'changed') { setLost(l); setInPlace(false); return; }
      if (!l) { toast.error(api.errorText(e)); return; }
      toast.info('That draft was already sent or discarded.');
    } finally { setBusy(null); }
    savedRef.current = null;
    draftsChanged(ref.id);
    close();
  };
  const save = async (withDraft = true) => {
    if (!target || !base || leftUnchosen()) return;
    const a = target.assignment;
    const payload = changes();
    if (!Object.keys(payload).length) {
      // A drafted change someone else already made: say so, and offer to let the draft go.
      if (withDraft && savedRef.current) { setInPlace(true); return; }
      toast.info('Nothing changed.'); close(); return;
    }
    if (reason.trim()) payload.reason = reason.trim();
    const ref = withDraft ? savedRef.current : null;
    setBusy('save'); setErrors({}); setMoved([]);
    try {
      const r = await api.updateMembership(a.unit_id, target.userId, { ...payload, was: seenBefore(base, payload) }, ref);
      toast.success(savedSentence(r.changed, target.name));
      if (ref) { savedRef.current = null; draftsChanged(ref.id); }
      onSaved(); close();
    } catch (e) {
      const l = ref ? lostFrom(e) : null;
      if (l) setLost(l);
      else if (e instanceof api.ApiError && e.code === 'assignment_changed' && e.extra.current) {
        const now = e.extra.current as AssignmentPresent;
        setMoved(movedFields(base, now, { billet, listed, start, end, supervisor, checkedIn }));
        // Compared with what it says now from here on, so saving again is this person's choice. The page behind the form
        // still shows what it said before.
        if (listed) setPicked(listed.id);
        setBase(withPresent(base, now));
        onSaved();
      } else {
        if (e instanceof api.ApiError && e.fieldErrors) setErrors(e.fieldErrors);
        toast.error(api.errorText(e));
      }
    } finally { setBusy(null); }
  };
  // What moved since the draft was saved: each field the draft changes whose value then is not its value now.
  const drift = useMemo(() => {
    const was = (target?.saved?.payload as unknown as AssignmentDraftPayload | undefined)?.was;
    if (!target || !was) return [];
    const a = target.assignment;
    const now: Record<string, unknown> = { billet: a.billet, billet_id: a.billet_id, assignment_start: a.assignment_start, assignment_end: a.assignment_end, supervisor_id: target.supervisor?.id ?? null, checked_in_on: target.checked_in_on, primary: Boolean(a.is_primary) };
    return [...new Set(Object.entries(was).filter(([f, v]) => f in now && (v ?? null) !== (now[f] ?? null)).map(([f]) => DRIFT_WORDS[f]).filter(Boolean))];
  }, [target]);

  return {
    toast, listId, billet, setBillet, setPicked, start, setStart, end, setEnd, supervisor, setSupervisor, checkedIn, setCheckedIn, reason, setReason, errors, busy,
    savedRef, lost, setLost, leaving, setLeaving, discarding, setDiscarding, inPlace, setInPlace, fill, options, matches, listed, resumed, blocked, close, askToClose,
    saveDraft, discardDraft, save, drift, base, moved, setTyped,
    supervisorError: unchosen && !supervisor && typed.trim() ? NAME_NOT_CHOSEN : errors.supervisor_id,
  };
}
