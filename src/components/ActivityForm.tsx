import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Field, Input, NumberInput, Select, Textarea } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import VisibilityPicker from '@/components/VisibilityPicker';
import { KindNote } from '@/components/KindNote';
import { ACTIVITY_STATUS, categoryNames, valueType } from '../../shared/constants';
import { areaOptions, mapAreaToTrack, trackMeta } from '../../shared/evaluationTracks';
import { MOVABLE_LABELS, recordKindOf, kindText, movedFields } from '../../shared/recordKinds';
import { useCreateRecord, useProjectChoices, useTrack, useMetrics } from '@/lib/queries';
import { errorText } from '@/lib/api';
import { onText } from '@/components/common';
import { TimeframeFields, timeframeDraft, type TimeframeDraft } from '@/components/Timeframe';
import { humanize, todayIso } from '@/lib/utils';
import { formatNumber } from '../../shared/metrics';
import { RECORD_COUNTED } from '../../shared/recordLists';
import { typedNumber } from '../../shared/typedNumber';
import { placeName } from '@/config/nav';

export interface ActivityDraft extends TimeframeDraft { id?: string; version?: number; title: string; date: string; category: string | null; eval_area: string | null; quantity: number | string | null; unit_label: string; dollar_amount: number | string | null; dollar_type: string | null; result: string; organization: string; system: string; project_id: string | null; status: string; notes: string; evidence_links: Array<{ label?: string | null; url?: string | null }>; visibility: 'private' | 'unit'; unit_id: string | null; kind_confirmed?: boolean }

export const emptyActivity = (defaults: Partial<ActivityDraft> = {}): ActivityDraft => ({
  title: '', date: todayIso(), end_date: '', start_time: '', end_time: '', ongoing: false, category: null, eval_area: 'Unassigned', quantity: '', unit_label: '', dollar_amount: '', dollar_type: null, result: '', organization: '', system: '', project_id: null, status: 'completed', notes: '', evidence_links: [], visibility: 'private', unit_id: null, ...defaults,
});
export const toActivityDraft = (a: Record<string, any>): ActivityDraft => ({ ...emptyActivity(), ...a, ...timeframeDraft(a), quantity: a.quantity ?? '', dollar_amount: a.dollar_amount ?? '', unit_label: a.unit_label || '', result: a.result || '', organization: a.organization || '', system: a.system || '', notes: a.notes || '', evidence_links: a.evidence_links || [] });

/**
 * The fields of an activity. Given onSavedAs, a new entry that reads like an award or training can be saved as one
 * instead, and the form is closed by it.
 */
export function ActivityFields({ draft, set, errors, onSavedAs }: { draft: ActivityDraft; set: (k: any, v: unknown) => void; errors: Record<string, string>; onSavedAs?: () => void }) {
  const track = useTrack();
  const cfg = useMetrics();
  // The projects the entry may be filed under, with the one it was opened with, whatever its age. They are read for that
  // project, not for each pick, so choosing never changes the list chosen from; a form given a project they do not list
  // (reloaded from the server) reads them again with it.
  const [held, setHeld] = useState(draft.project_id);
  const { data: choices } = useProjectChoices(held);
  useEffect(() => { if (draft.project_id && choices && !choices.projects.some((p) => p.id === draft.project_id)) setHeld(draft.project_id); }, [draft.project_id, choices]);
  const moreProjects = useId();
  const links = draft.evidence_links || [];
  const setLink = (i: number, patch: Partial<{ label: string; url: string }>) => set('evidence_links', links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  // A new entry that reads like an award received or a course completed can be saved as its own record (ADR-0015). An
  // existing one is moved from its page instead, where the move keeps its history and can be undone. Kept as an activity,
  // it is saved saying so, and not offered for a move later.
  const kept = Boolean(draft.kind_confirmed);
  const title = useRef<HTMLInputElement | null>(null);
  const reading = useMemo(() => (!draft.id && !kept ? recordKindOf(kindText('activities', { title: draft.title, result: draft.result })) : null), [draft.id, draft.title, draft.result, kept]);
  const target = reading?.kind === 'award' ? 'awards' : 'trainings';
  const toast = useToast();
  const navigate = useNavigate();
  const createAward = useCreateRecord('awards');
  const createTraining = useCreateRecord('trainings');
  const [savingAs, setSavingAs] = useState(false);
  const saveAs = async () => {
    if (!draft.title.trim()) { toast.error('A title is required.'); return; }
    setSavingAs(true);
    try {
      const saved = await (target === 'awards' ? createAward : createTraining).mutateAsync({ ...movedFields('activities', activityPayload(draft), target), visibility: draft.visibility, unit_id: draft.unit_id });
      const page = target === 'awards' ? '/career/awards' : '/career/training';
      toast.success(`Saved to ${placeName(page)}.`, { label: 'Open', onClick: () => navigate(saved?.id ? `${page}?open=${encodeURIComponent(saved.id)}` : page) });
      onSavedAs?.();
    } catch (err) {
      toast.error(errorText(err));
    } finally { setSavingAs(false); }
  };
  return (
    <>
      <Field label="Title" required error={errors.title}><Input ref={title} autoFocus value={draft.title} onChange={onText(set, 'title')} placeholder="Reconciled 30 ULOs in DAI" /></Field>
      <div aria-live="polite" className={reading ? undefined : '!mt-0'}>
        {reading && (
          <KindNote reading={reading}>
            {onSavedAs && <Button size="xs" variant="soft" onClick={saveAs} loading={savingAs}>Save as {MOVABLE_LABELS[target].one}</Button>}
            <Button size="xs" variant="ghost" onClick={() => { set('kind_confirmed', true); title.current?.focus(); }}>Keep as activity</Button>
          </KindNote>
        )}
      </div>
      <TimeframeFields table="activities" d={draft} set={set} errors={errors}
        extra={<Field label="Status"><Select value={draft.status} onValueChange={(v) => set('status', v)} options={ACTIVITY_STATUS.map((s) => ({ value: s, label: humanize(s) }))} /></Field>} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Category"><Select value={draft.category} onValueChange={(v) => set('category', v)} options={categoryNames(cfg).map((c) => ({ value: c, label: c }))} placeholder="Pick a category" /></Field>
        <Field label={trackMeta(track).areaLabel}><Select value={mapAreaToTrack(draft.eval_area, track)} onValueChange={(v) => set('eval_area', v)} options={areaOptions(track)} /></Field>
        <Field label="Action amount" hint="how many" error={errors.quantity}><NumberInput value={draft.quantity ?? ''} onChange={onText(set, 'quantity')} placeholder="30" /></Field>
        <Field label="Action unit"><><Input list="activity-units" value={draft.unit_label} onChange={onText(set, 'unit_label')} placeholder="ULOs" /><datalist id="activity-units">{cfg.unit_suggestions.map((u) => <option key={u} value={u} />)}</datalist></></Field>
        <Field label="Transaction value" hint={`${cfg.currency_label.toLowerCase()} tied to the action`} error={errors.dollar_amount}><NumberInput value={draft.dollar_amount ?? ''} onChange={onText(set, 'dollar_amount')} placeholder="1118.38" /></Field>
        <Field label="Value type" hint={draft.dollar_type ? valueType(draft.dollar_type, cfg)?.definition : undefined}><Select value={draft.dollar_type} onValueChange={(v) => set('dollar_type', v)} options={cfg.value_types.map((d) => ({ value: d.key, label: d.label }))} placeholder="None" /></Field>
      </div>
      <Field label="Result" hint="the so-what: what changed because you did it"><Input value={draft.result} onChange={onText(set, 'result')} placeholder="cleared the aged backlog with zero findings" /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Organization"><Input value={draft.organization} onChange={onText(set, 'organization')} placeholder="G-8" /></Field>
        <Field label="System"><Input value={draft.system} onChange={onText(set, 'system')} placeholder="DAI" /></Field>
        <div className="min-w-0">
          <Field label="Project"><Select value={draft.project_id || '__none'} onValueChange={(v) => set('project_id', v === '__none' ? null : v)} options={[{ value: '__none', label: 'No project' }, ...(choices?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))]} aria-describedby={choices?.more ? moreProjects : undefined} /></Field>
          {choices?.more && <p id={moreProjects} className="mt-1 text-2xs leading-snug text-ink-3">Listing the {formatNumber(RECORD_COUNTED)} most recently changed projects; there are more.</p>}
        </div>
      </div>
      <Field label="Notes"><Textarea rows={3} value={draft.notes} onChange={onText(set, 'notes')} /></Field>
      <div>
        <div className="mb-1.5 flex items-center justify-between"><span className="text-xs font-semibold text-ink-2">Evidence links</span><button type="button" className="text-xs text-accent hover:underline" onClick={() => set('evidence_links', [...links, { label: '', url: '' }])} disabled={links.length >= 20}>Add link</button></div>
        {links.length === 0 && <p className="text-xs text-ink-3">Point at the ticket, report, or email that proves it. Links only; files attach after saving.</p>}
        <div className="space-y-2">
          {links.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_2fr_auto] gap-2">
              <Input aria-label="Link label" value={l.label || ''} onChange={(e) => setLink(i, { label: e.target.value })} placeholder="Label" />
              <Input aria-label="Link URL" value={l.url || ''} onChange={(e) => setLink(i, { url: e.target.value })} placeholder="https://" inputMode="url" />
              <button type="button" className="text-xs text-ink-3 hover:text-bad" onClick={() => set('evidence_links', links.filter((_, j) => j !== i))} aria-label="Remove link">Remove</button>
            </div>
          ))}
        </div>
      </div>
      <VisibilityPicker value={draft.visibility} unitId={draft.unit_id} onChange={(v) => { set('visibility', v.visibility); set('unit_id', v.unit_id ?? null); }} />
    </>
  );
}

/** A figure that cannot be read goes as typed: the server refuses it where the record keeps it, and never takes it for a blank. */
const typedFigure = (typed: number | string | null) => { const read = typedNumber(typed); return read.ok ? read.value : typed; };
export const activityPayload = (d: ActivityDraft) => ({
  ...d,
  quantity: typedFigure(d.quantity),
  dollar_amount: typedFigure(d.dollar_amount),
  evidence_links: (d.evidence_links || []).filter((l) => (l.url || '').trim() || (l.label || '').trim()),
});
