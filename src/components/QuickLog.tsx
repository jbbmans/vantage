import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Sparkles, WifiOff, Zap } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Field, Input, NumberInput, Select, Textarea, Badge, Dot } from '@/components/ui/primitives';
import { categoryNames, categoryColor } from '../../shared/constants';
import { formatDollarsExact } from '../../shared/metrics';
import { STRENGTH_MAX, STRENGTH_TOOLTIP } from '../../shared/writer/strength';
import { MOVABLE_LABELS, kindText, recordKindOf } from '../../shared/recordKinds';
import { areaOptions, mapAreaToTrack, trackMeta } from '../../shared/evaluationTracks';
import VisibilityPicker from '@/components/VisibilityPicker';
import { KindNote } from '@/components/KindNote';
import { AiAction, ModelPicker } from '@/components/AiPanel';
import { cn } from '@/lib/utils';
import { shortcutLabel } from '@/lib/keyboard';
import { useAfterPage } from '@/lib/later';
import { UNTITLED, offlineNote, useQuickLog } from '@/components/quickLog/useQuickLog';

// The bullet preview's coaching is the writer: it loads after the page, so Log activity itself opens with the page, offline too.
const loadCoach = () => import('../../shared/writer/coach');

const EXAMPLES = ['Reconciled 30 ULOs totaling $1,118.38 in DAI for G-8', 'Led 22 Marines through 58.5 hours of instruction, 100% graduation', 'Processed 12 MIPRs, zero returns'];

export default function QuickLog({ open, onOpenChange, initialText = '' }: { open: boolean; onOpenChange: (o: boolean) => void; initialText?: string }) {
  const {
    pending, saving, save, body, untitled, input, text, setText, setUntitled, saveAs, kept, setKept, parsed, applyAi, record, setEvent, set, cfg, track,
    expanded, setExpanded, setOverrides, quantity, dollars,
  } = useQuickLog(open, onOpenChange, initialText);

  // The bullet as the narrative will write it, the reviewer's notes for it and its strength, while it is being typed. A
  // load that failed is tried again each time Log activity opens, and the dialog says so while it is missing.
  const [coachFailed, setCoachFailed] = useState(false);
  const coaching = useAfterPage(loadCoach, 'coachEntry', open, () => setCoachFailed(true));
  // A failure is this opening's: closed, the dialog forgets it, and opening tries again before saying anything.
  useEffect(() => { if (!open) setCoachFailed(false); }, [open]);
  // The figures go in as the save reads them, so "1,200" is in the bullet as it will be in the entry.
  const count = quantity.ok ? quantity.value : null;
  const centsNote = dollars.ok ? dollars.value : null;
  const coach = useMemo(() => (record && coaching ? coaching.coachEntry({ ...record, quantity: count, dollar_amount: centsNote }, track, cfg) : null), [record, count, centsNote, track, cfg, coaching]);
  const s = coach?.strength.points ?? 0;
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;
  const reading = useMemo(() => (record && !kept ? recordKindOf(kindText('activities', record)) : null), [record, kept]);
  const target = reading?.kind === 'award' ? 'awards' : 'trainings';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Log activity" description="Write it the way you'd say it. Vantage pulls out the numbers." variant="drawer" footer={
      <>
        <span className="mr-auto hidden text-2xs text-ink-3 sm:inline">{shortcutLabel('Enter')} to save{pending ? ` · ${pending} queued offline` : ''}</span>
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
                <Field label="Action amount" hint="how many" error={quantity.error}><NumberInput value={record!.quantity ?? ''} onChange={setEvent('quantity')} placeholder="30" /></Field>
                <Field label="Action unit"><><Input list="quicklog-units" value={record!.unit_label ?? ''} onChange={setEvent('unit_label')} placeholder="ULOs" /><datalist id="quicklog-units">{cfg.unit_suggestions.map((u) => <option key={u} value={u} />)}</datalist></></Field>
                <Field label="Transaction value" hint="dollars tied to the action" error={dollars.error}><NumberInput value={record!.dollar_amount ?? ''} onChange={setEvent('dollar_amount')} placeholder="1118.38" /></Field>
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
            {(coach || centsNote != null) ? <div className="card p-4">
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
              {centsNote != null ? <p className="fig mt-2 text-2xs text-ink-3">Recorded to the cent as {formatDollarsExact(centsNote)}</p> : null}
            </div> : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
