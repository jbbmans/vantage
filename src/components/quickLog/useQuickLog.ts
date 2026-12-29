import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { captureTimer, track as trackEvent } from '@/lib/telemetry';
import { calendarNow } from '@/lib/calendar';
import { format } from 'date-fns/format';
import { useRefusal } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { parseQuickLog, primaryQuantity } from '../../../shared/quickLog';
import { EVAL_AREAS, categoryNames, valueType } from '../../../shared/constants';
import { countsHours, movedFields } from '../../../shared/recordKinds';
import { typedNumber } from '../../../shared/typedNumber';
import { mapAreaToTrack } from '../../../shared/evaluationTracks';
import { useCreateRecord, useDeleteRecord, useIdentity, usePrefs, useTrack, useMetrics } from '@/lib/queries';
import { draftKey, readDraft, writeDraft } from '@/lib/drafts';
import { errorText, isOffline } from '@/lib/api';
import { outbox } from '@/lib/outbox';
import { usePending } from '@/lib/useAct';
import { OutboxContext } from '@/components/outboxContext';
import { placeName } from '@/config/nav';

export const offlineNote = (to: 'awards' | 'trainings') => `You are offline, and only activities wait to sync. Keep it as an activity, or save it as ${to === 'awards' ? 'an award' : 'training'} once you are back online.`;
export const UNTITLED = 'Give the entry a title before saving.';

/** What an entry closed before it was saved leaves for the next opening: the sentence, and what was corrected in it. */
interface Unsaved { text: string; overrides: Record<string, unknown>; kept: boolean; aiUsed: boolean }
/** The fields under the fold, which opens with the dialog when one of them was filled in. */
const FOLDED = ['organization', 'system', 'notes', 'visibility'];

/** A tab open since before corrections were kept holds the sentence alone. */
function readUnsaved(key: string): Partial<Unsaved> {
  const draft = readDraft<string | Partial<Unsaved>>(key);
  return typeof draft === 'string' ? { text: draft } : draft ?? {};
}

/**
 * Opened by N or from the command palette, Log activity has no button of its own to give focus back to, and the Dialog's
 * own return leaves it on the page body. Focus then goes to the Log activity button on screen (the header's, or the tab
 * bar's on a phone), the control that opens it, so a keyboard user carries on from there.
 */
function useFocusLogButtonAfter(open: boolean) {
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) { wasOpen.current = true; return; }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    let timer = 0;
    // After the Dialog's own return (a frame, then a task), so a real opener keeps its focus.
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const shown = [...document.querySelectorAll<HTMLElement>('button[aria-label="Log activity"]')].find((b) => b.getClientRects().length > 0);
      (shown ?? document.getElementById('main'))?.focus({ preventScroll: true });
    }, 0); });
    return () => { cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [open]);
}

export function useQuickLog(open: boolean, onOpenChange: (o: boolean) => void, initialText: string) {
  const track = useTrack();
  const { data: identity } = useIdentity();
  const prefs = usePrefs();
  const toast = useToast();
  const navigate = useNavigate();
  const create = useCreateRecord('activities');
  const remove = useDeleteRecord('activities');
  const createAward = useCreateRecord('awards');
  const createTraining = useCreateRecord('trainings');
  const { pending } = useContext(OutboxContext);
  const [text, setWords] = useState(initialText);
  const [expanded, setExpanded] = useState(false);
  const [during, saving] = usePending(open);
  // What is on its way to the server, as its draft reads: Log activity opened again meanwhile does not offer it a second time.
  const sending = useRef(new Set<string>());
  const signedIn = useRef(true);
  useEffect(() => { signedIn.current = true; return () => { signedIn.current = false; }; }, []);
  const [overrides, setOverrides] = useState<Record<string, unknown>>({});
  const [aiUsed, setAiUsed] = useState(false);
  const [kept, setKept] = useState(false);
  const capture = useRef<ReturnType<typeof captureTimer> | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  // Nothing to save is said at the text box, which takes focus; a refusal from the server stays a toast.
  const [untitled, setUntitled] = useState(false);
  const body = useRef<HTMLDivElement | null>(null);
  const refuse = useRefusal(body, toast.error);
  useFocusLogButtonAfter(open);
  useEffect(() => {
    if (open) { capture.current = captureTimer('quick_log'); setUntitled(false); }
    return () => { capture.current?.abandoned('closed_immediately'); capture.current = null; };
  }, [open]);
  const key = draftKey(identity?.user.id, 'quicklog');

  useEffect(() => {
    if (!open) return;
    // A sentence from Search is a new one: nothing corrected in the last belongs to it.
    const unsaved: Partial<Unsaved> = initialText ? { text: initialText } : sending.current.has(JSON.stringify(readDraft(key))) ? {} : readUnsaved(key);
    const corrected = unsaved.overrides ?? {};
    setWords(unsaved.text ?? '');
    setOverrides(corrected);
    setKept(Boolean(unsaved.kept));
    setAiUsed(Boolean(unsaved.aiUsed));
    setExpanded(Boolean(prefs.quickLogExpanded) || FOLDED.some((field) => field in corrected));
  }, [open, initialText, key, prefs.quickLogExpanded]);
  useEffect(() => { if (open) writeDraft(key, text.trim() ? { text, overrides, kept, aiUsed } satisfies Unsaved : null); }, [text, overrides, kept, aiUsed, open, key]);
  // Corrections belong to the sentence they were made to. With it cleared they go too, and never reach the next one.
  const setText = (words: string) => {
    setWords(words);
    if (!words.trim()) { setOverrides({}); setKept(false); setAiUsed(false); }
  };

  const cfg = useMetrics();
  // Today, yesterday and an entry with no day written are read on the calendar the person chose, not the device's.
  const parsed = useMemo(() => (text.trim() ? parseQuickLog(text, calendarNow()) : null), [text]);
  const fallbackType = cfg.value_types.find((d) => d.summable)?.key || cfg.value_types[0]?.key || null;
  const record = useMemo(() => {
    if (!parsed) return null;
    const { quantity, unit } = primaryQuantity(parsed.quantities);
    return {
      // Save the area the select shows: the parser only knows JEPES names, and a Sgt's package reads FITREP ones.
      title: parsed.title, date: format(parsed.date, 'yyyy-MM-dd'), category: parsed.category, eval_area: mapAreaToTrack(parsed.eval_area, track), quantity, unit_label: unit,
      dollar_amount: parsed.dollar_amount, dollar_type: valueType(parsed.dollar_type, cfg) ? parsed.dollar_type : fallbackType, system: parsed.system || '', organization: '', result: parsed.result || '', notes: '', status: 'completed',
      visibility: prefs.defaultVisibility || 'private', unit_id: identity?.homeUnitId || null,
      ...overrides,
    } as Record<string, any>;
  }, [parsed, overrides, prefs.defaultVisibility, identity?.homeUnitId, cfg, fallbackType, track]);

  const set = (k: string) => (v: unknown) => setOverrides((o) => ({ ...o, [k]: v }));
  const setEvent = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k)(e.target.value);

  // A figure that cannot be read is said at its field, and stops a save that would keep it.
  const quantity = typedNumber(record?.quantity);
  const dollars = typedNumber(record?.dollar_amount);
  const payload = () => record && ({ ...record, quantity: quantity.ok ? quantity.value : null, dollar_amount: dollars.ok ? dollars.value : null });

  /**
   * Sends what is typed. The answer belongs to the opening it was pressed in: Log activity closed and opened again
   * meanwhile holds another entry, which is neither closed nor cleared by it. `log` is the save, with what it says when
   * it went in; `unsent` answers for no connection, and says whether the entry is kept anyway.
   */
  const send = (log: () => Promise<void>, unsent: () => Promise<boolean>) => during(async (here) => {
    const words = { text, overrides, kept, aiUsed } satisfies Unsaved;
    const sent = JSON.stringify(words);
    const left = () => JSON.stringify(readDraft(key));
    const timer = capture.current;
    const finished = () => { if (here() || left() === sent) writeDraft(key, null); if (here()) onOpenChange(false); };
    sending.current.add(sent);
    try {
      await log();
      timer?.completed({
        had_measure: (quantity.ok && quantity.value != null) || (dollars.ok && dollars.value != null),
        had_outcome: Boolean(record?.result),
        ai_assisted: aiUsed,
        source: aiUsed ? 'ai_draft' : 'manual',
      });
      if (here()) capture.current = null;
      finished();
    } catch (err) {
      const offline = isOffline(err) || !navigator.onLine;
      if (offline && await unsent()) { finished(); return; }
      if (here()) {
        if (offline) return;
        timer?.abandoned('save_failed');
        capture.current = captureTimer('quick_log');
        toast.error(`${errorText(err)} Your text is kept here.`);
        return;
      }
      // Left since, and refused: the words wait where they are looked for, unless another entry is being typed there.
      const free = left() === 'null';
      // Signing out forgot what was typed here, and an answer after it does not bring it back.
      if (free && !signedIn.current) { if (!offline) toast.error(errorText(err)); return; }
      if (free) { writeDraft(key, words); setWords(text); setOverrides(overrides); setKept(kept); setAiUsed(aiUsed); }
      if (!free && left() !== sent) toast.error(`“${text.trim()}” was not saved.${offline ? '' : ` ${errorText(err)}`}`);
      else if (!offline) toast.error(`${errorText(err)} Your text is kept in Log activity.`);
    } finally { sending.current.delete(sent); }
  });

  const save = async () => {
    if (saving) return;
    const refusal = record?.title?.trim() ? quantity.error ?? dollars.error : UNTITLED;
    if (!record || refusal) {
      capture.current?.abandoned('validation_blocked', { fields_filled: record ? Object.values(record).filter(Boolean).length : 0, had_measure: false });
      capture.current = captureTimer('quick_log');
      setUntitled(refusal === UNTITLED); refuse(refusal ?? UNTITLED);
      return;
    }
    // Kept as an activity when told it reads like an award or training: it is not offered for a move later (ADR-0015).
    const body = { ...payload()!, ...(kept ? { kind_confirmed: true } : {}) };
    await send(async () => {
      const saved = await create.mutateAsync(body);
      // A slip of the thumb is one tap to take back: the entry goes to the recycle bin, as a delete does.
      toast.success('Activity logged.', saved?.id ? { label: 'Undo', onClick: () => { remove.mutateAsync(saved.id).then(() => toast.info('Entry removed. It is in the recycle bin for 30 days.')).catch((e) => toast.error(errorText(e))); } } : undefined);
    }, async () => {
      await outbox.add(body, identity?.user.id || '');
      toast.info('You are offline. The entry is queued and will sync when the connection returns.');
      return true;
    });
  };

  // An award received or a course completed keeps a record of its own (ADR-0015). Only activities wait in the offline
  // outbox, so these are saved while the connection is up, or kept as an activity.
  const saveAs = async (to: 'awards' | 'trainings') => {
    if (saving) return;
    if (!record?.title?.trim()) { setUntitled(true); refuse(UNTITLED); return; }
    // An award keeps neither figure, and a course only its hours, so nothing else stops it.
    if (to === 'trainings' && countsHours(record.unit_label) && quantity.error) { refuse(quantity.error); return; }
    if (!navigator.onLine) { toast.info(offlineNote(to)); return; }
    const body = payload()!;
    await send(async () => {
      const saved = await (to === 'awards' ? createAward : createTraining).mutateAsync({ ...movedFields('activities', body, to), visibility: record.visibility, unit_id: record.unit_id });
      // The page opens an award or a course named by ?open= (src/pages/Career.tsx), so Open goes to the entry itself.
      const page = to === 'awards' ? '/career/awards' : '/career/training';
      toast.success(`Saved to ${placeName(page)}.`, { label: 'Open', onClick: () => navigate(saved?.id ? `${page}?open=${encodeURIComponent(saved.id)}` : page) });
    }, async () => { toast.info(offlineNote(to)); return false; });
  };

  const applyAi = (out: Record<string, unknown>) => {
    const next: Record<string, unknown> = {};
    for (const [src, dst] of [['title', 'title'], ['date', 'date'], ['action_amount', 'quantity'], ['action_unit', 'unit_label'], ['transaction_value', 'dollar_amount'], ['organization', 'organization'], ['system', 'system'], ['result', 'result'], ['status', 'status']]) {
      if (out[src] != null && out[src] !== '') next[dst] = out[src];
    }
    if (typeof out.category === 'string' && categoryNames(cfg).includes(out.category)) next.category = out.category;
    if (typeof out.evaluation_area === 'string' && EVAL_AREAS.includes(out.evaluation_area)) next.eval_area = mapAreaToTrack(out.evaluation_area, track);
    if (typeof out.dollar_type === 'string' && valueType(out.dollar_type, cfg)) next.dollar_type = out.dollar_type;
    setOverrides((o) => ({ ...o, ...next }));
    setExpanded(true);
    setAiUsed(true);
    trackEvent('ai.accepted', { workflow: 'quick_log', edited: false });
  };
  return {
    pending, saving, save, body, untitled, input, text, setText, setUntitled, saveAs, kept, setKept, parsed, applyAi, record, setEvent, set, cfg, track,
    expanded, setExpanded, setOverrides, quantity, dollars,
  };
}
