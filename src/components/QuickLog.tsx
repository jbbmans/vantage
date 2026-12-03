import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { captureTimer, track as trackEvent } from '@/lib/telemetry';
import { format } from 'date-fns';
import { ChevronDown, Sparkles, WifiOff, Zap } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Field, Input, NumberInput, Select, Textarea, Badge, Dot, useRefusal } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import { parseQuickLog, primaryQuantity } from '../../shared/quickLog';
import { EVAL_AREAS, categoryNames, categoryColor, valueType } from '../../shared/constants';
import { formatDollarsExact } from '../../shared/metrics';
import { STRENGTH_MAX, STRENGTH_TOOLTIP } from '../../shared/writer/strength';
import { MOVABLE_LABELS, kindText, movedFields, recordKindOf } from '../../shared/recordKinds';
import { areaOptions, mapAreaToTrack, trackMeta } from '../../shared/evaluationTracks';
import VisibilityPicker from '@/components/VisibilityPicker';
import { KindNote } from '@/components/KindNote';
import { AiAction, ModelPicker } from '@/components/AiPanel';
import { useCreateRecord, useDeleteRecord, useIdentity, usePrefs, useTrack, useMetrics } from '@/lib/queries';
import { draftKey, readDraft, writeDraft } from '@/lib/drafts';
import { errorText, isOffline } from '@/lib/api';
import { outbox } from '@/lib/outbox';
import { OutboxContext } from '@/components/outboxContext';
import { cn } from '@/lib/utils';
import { useAfterPage } from '@/lib/later';
import { placeName } from '@/config/nav';

// The bullet preview's coaching is the writer: it loads after the page, so Log activity itself opens with the page, offline too.
const loadCoach = () => import('../../shared/writer/coach');

const offlineNote = (to: 'awards' | 'trainings') => `You are offline, and only activities wait to sync. Keep it as an activity, or save it as ${to === 'awards' ? 'an award' : 'training'} once you are back online.`;

const EXAMPLES = ['Reconciled 30 ULOs totaling $1,118.38 in DAI for G-8', 'Led 22 Marines through 58.5 hours of instruction, 100% graduation', 'Processed 12 MIPRs, zero returns'];
const UNTITLED = 'Give the entry a title before saving.';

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

export default function QuickLog({ open, onOpenChange, initialText = '' }: { open: boolean; onOpenChange: (o: boolean) => void; initialText?: string }) {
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
  const [text, setText] = useState(initialText);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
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
    if (open) { capture.current = captureTimer('quick_log'); setAiUsed(false); setUntitled(false); }
    return () => { capture.current?.abandoned('closed_immediately'); capture.current = null; };
  }, [open]);
  const key = draftKey(identity?.user.id, 'quicklog');

  useEffect(() => {
    if (!open) return;
    setText(initialText || readDraft<string>(key) || '');
    setOverrides({});
    setKept(false);
    setExpanded(Boolean(prefs.quickLogExpanded));
  }, [open, initialText, key, prefs.quickLogExpanded]);
  useEffect(() => { if (open) writeDraft(key, text.trim() ? text : null); }, [text, open, key]);

  const cfg = useMetrics();
  const parsed = useMemo(() => (text.trim() ? parseQuickLog(text) : null), [text]);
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

  const payload = () => record && ({
    ...record,
    quantity: record.quantity != null && record.quantity !== '' ? Number(record.quantity) : null,
    dollar_amount: record.dollar_amount != null && record.dollar_amount !== '' ? Number(String(record.dollar_amount).replace(/[$,]/g, '')) : null,
  });

  const save = async () => {
    if (!record?.title?.trim()) {
      capture.current?.abandoned('validation_blocked', { fields_filled: record ? Object.values(record).filter(Boolean).length : 0, had_measure: false });
      capture.current = captureTimer('quick_log');
      setUntitled(true); refuse(UNTITLED);
      return;
    }
    setSaving(true);
    // Kept as an activity when told it reads like an award or training: it is not offered for a move later (ADR-0015).
    const body = { ...payload()!, ...(kept ? { kind_confirmed: true } : {}) };
    try {
      const saved = await create.mutateAsync(body) as { id?: string } | undefined;
      capture.current?.completed({
        had_measure: body.quantity != null || body.dollar_amount != null,
        had_outcome: Boolean(record.result),
        ai_assisted: aiUsed,
        source: aiUsed ? 'ai_draft' : 'manual',
      });
      capture.current = null;
      // A slip of the thumb is one tap to take back: the entry goes to the recycle bin, as a delete does.
      toast.success('Activity logged.', saved?.id ? { label: 'Undo', onClick: () => { remove.mutateAsync(saved.id!).then(() => toast.info('Entry removed. It is in the recycle bin for 30 days.')).catch((e) => toast.error(errorText(e))); } } : undefined);
      writeDraft(key, null);
      onOpenChange(false);
    } catch (err) {
      if (isOffline(err) || !navigator.onLine) {
        await outbox.add(body, identity?.user.id || '');
        toast.info('You are offline. The entry is queued and will sync when the connection returns.');
        writeDraft(key, null);
        onOpenChange(false);
      } else {
        capture.current?.abandoned('save_failed');
        capture.current = captureTimer('quick_log');
        toast.error(`${errorText(err)} Your text is kept here.`);
      }
    } finally { setSaving(false); }
  };

  // An award received or a course completed keeps a record of its own (ADR-0015). Only activities wait in the offline
  // outbox, so these are saved while the connection is up, or kept as an activity.
  const saveAs = async (to: 'awards' | 'trainings') => {
    if (!record?.title?.trim()) { setUntitled(true); refuse(UNTITLED); return; }
    if (!navigator.onLine) { toast.info(offlineNote(to)); return; }
    setSaving(true);
    const body = payload()!;
    try {
      const saved = await (to === 'awards' ? createAward : createTraining).mutateAsync({ ...movedFields('activities', body, to), visibility: record.visibility, unit_id: record.unit_id }) as { id?: string } | undefined;
      capture.current?.completed({ had_measure: body.quantity != null || body.dollar_amount != null, had_outcome: Boolean(record.result), ai_assisted: aiUsed, source: aiUsed ? 'ai_draft' : 'manual' });
      capture.current = null;
      // The page opens an award or a course named by ?open= (src/pages/Career.tsx), so Open goes to the entry itself.
      const page = to === 'awards' ? '/career/awards' : '/career/training';
      toast.success(`Saved to ${placeName(page)}.`, { label: 'Open', onClick: () => navigate(saved?.id ? `${page}?open=${encodeURIComponent(saved.id)}` : page) });
      writeDraft(key, null);
      onOpenChange(false);
    } catch (err) {
      if (isOffline(err) || !navigator.onLine) toast.info(offlineNote(to));
      else {
        capture.current?.abandoned('save_failed');
        capture.current = captureTimer('quick_log');
        toast.error(`${errorText(err)} Your text is kept here.`);
      }
    } finally { setSaving(false); }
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

  // The bullet as the narrative will write it, the reviewer's notes for it and its strength, while it is being typed. A
  // load that failed is tried again each time Log activity opens, and the dialog says so while it is missing.
  const [coachFailed, setCoachFailed] = useState(false);
  const coaching = useAfterPage(loadCoach, open, () => setCoachFailed(true));
  // A failure is this opening's: closed, the dialog forgets it, and opening tries again before saying anything.
  useEffect(() => { if (!open) setCoachFailed(false); }, [open]);
  const coach = useMemo(() => (record && coaching ? coaching.coachEntry(record, track, cfg) : null), [record, track, cfg, coaching]);
  const s = coach?.strength.points ?? 0;
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;
  const reading = useMemo(() => (record && !kept ? recordKindOf(kindText('activities', record)) : null), [record, kept]);
  const target = reading?.kind === 'award' ? 'awards' : 'trainings';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Log activity" description="Write it the way you'd say it. Vantage pulls out the numbers." variant="drawer" footer={
      <>
        <span className="mr-auto hidden text-2xs text-ink-3 sm:inline">⌘↵ to save{pending ? ` · ${pending} queued offline` : ''}</span>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" onClick={save} loading={saving}>{offline ? <><WifiOff className="h-4 w-4" />Queue offline</> : 'Save activity'}</Button>
      </>
    }>
      <div ref={body} className="space-y-4" onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); save(); } }}>
        <Field label="What did you do?" hint="include the result, quantity, and value when you have them" error={untitled ? UNTITLED : null}>
          <Textarea ref={input} autoFocus rows={3} value={text} onChange={(e) => { setText(e.target.value); setUntitled(false); }} placeholder="Reconciled 30 ULOs totaling $1,118.38 in DAI yesterday" className="text-md" />
        </Field>
        <div aria-live="polite" className={cn(!reading && '!mt-0')}>
          {reading && (
            <KindNote reading={reading} note={offline ? offlineNote(target) : undefined}>
              <Button size="xs" variant="soft" onClick={() => saveAs(target)} disabled={offline || saving}>Save as {MOVABLE_LABELS[target].one}</Button>
              <Button size="xs" variant="ghost" onClick={() => { setKept(true); input.current?.focus(); }}>Keep as activity</Button>
            </KindNote>
          )}
        </div>
        {!text.trim() && <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((ex) => <button key={ex} type="button" onClick={() => setText(ex)} className="rounded-md border border-line px-2.5 py-1.5 text-left text-xs text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2">{ex}</button>)}</div>}
        {parsed && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex flex-wrap items-center gap-1.5"><Zap className="h-3.5 w-3.5 text-accent" />{parsed.inferred.map((chip) => <Badge key={chip} tone="accent">{chip}</Badge>)}</span>
              <span className="ml-auto flex items-center gap-2"><ModelPicker className="h-8 w-44 text-xs" /><AiAction workflow="quick_log" surface="quick_log" input={{ text }} label="Extract with AI" onResult={applyAi} /></span>
            </div>
            <div className="card p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Date"><Input type="date" value={record!.date} onChange={setEvent('date')} /></Field>
                <Field label="Category"><Select value={record!.category} onValueChange={set('category')} options={categoryNames(cfg).map((c) => ({ value: c, label: c }))} /></Field>
                <Field label="Action amount" hint="how many"><NumberInput value={record!.quantity ?? ''} onChange={setEvent('quantity')} placeholder="30" /></Field>
                <Field label="Action unit"><><Input list="quicklog-units" value={record!.unit_label ?? ''} onChange={setEvent('unit_label')} placeholder="ULOs" /><datalist id="quicklog-units">{cfg.unit_suggestions.map((u) => <option key={u} value={u} />)}</datalist></></Field>
                <Field label="Transaction value" hint="dollars tied to the action"><NumberInput value={record!.dollar_amount ?? ''} onChange={setEvent('dollar_amount')} placeholder="1118.38" /></Field>
                <Field label="Value type"><Select value={record!.dollar_type} onValueChange={set('dollar_type')} options={cfg.value_types.map((d) => ({ value: d.key, label: d.label }))} /></Field>
                <Field label={trackMeta(track).areaLabel}><Select value={mapAreaToTrack(record!.eval_area, track)} onValueChange={set('eval_area')} options={areaOptions(track)} /></Field>
                <Field label="Result" hint="the so-what"><Input value={record!.result} onChange={setEvent('result')} placeholder="cleared the aged backlog" /></Field>
              </div>
              <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-3 flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ChevronDown className={cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-180')} />{expanded ? 'Fewer fields' : 'Organization, system, notes, visibility'}</button>
              {expanded && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Organization"><Input value={record!.organization} onChange={setEvent('organization')} placeholder="G-8" /></Field>
                  <Field label="System"><Input value={record!.system} onChange={setEvent('system')} placeholder="DAI" /></Field>
                  <div className="sm:col-span-2"><Field label="Notes"><Textarea rows={2} value={record!.notes} onChange={setEvent('notes')} /></Field></div>
                  <div className="sm:col-span-2"><VisibilityPicker value={record!.visibility} unitId={record!.unit_id} onChange={(v) => setOverrides((o) => ({ ...o, ...v }))} /></div>
                </div>
              )}
            </div>
            {!coaching && coachFailed && <p role="status" className="text-xs leading-relaxed text-ink-3">The bullet preview could not load. {offline ? 'It comes back once you are online' : 'Open Log activity again, or reload, to try again'}; the activity saves as usual.</p>}
            {(coach || record!.dollar_amount) ? <div className="card p-4">
              {coach && (
                <>
                  <div className="mb-2 flex items-center justify-between"><span className="eyebrow">Bullet preview</span><span className="flex items-center gap-1" role="img" aria-label={`Strength ${s} of ${STRENGTH_MAX}`} title={STRENGTH_TOOLTIP}>{Array.from({ length: STRENGTH_MAX }, (_, i) => <span key={i} className={cn('h-1.5 w-5 rounded-full', i < s ? 'bg-accent' : 'bg-surface-3')} />)}<span className="fig ml-1 text-2xs text-ink-3" aria-hidden>{s}/{STRENGTH_MAX}</span></span></div>
                  <p className="flex items-start gap-2 text-base leading-relaxed text-ink"><Dot color={categoryColor(record!.category, cfg)} className="mt-2" /><span>{coach.bullet}</span></p>
                  {coach.held && <p className="mt-2 rounded-md bg-warn/10 px-2.5 py-1.5 text-xs leading-relaxed text-ink">{coach.held} It is saved to your record, and held out of your evaluation input.</p>}
                  {coach.notes.length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink-3">
                      {coach.notes.slice(0, 3).map((n) => <li key={n.code} className="flex items-start gap-1.5"><Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-accent" aria-hidden /><span><span className="font-medium text-ink-2">{n.message}.</span> {n.advice}</span></li>)}
                    </ul>
                  )}
                </>
              )}
              {record!.dollar_amount ? <p className="fig mt-2 text-2xs text-ink-3">Recorded to the cent as {formatDollarsExact(Number(String(record!.dollar_amount).replace(/[$,]/g, '')) || 0)}</p> : null}
            </div> : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
