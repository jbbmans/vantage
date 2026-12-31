import { useEffect, useRef } from 'react';
import { AlertTriangle, Lock, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select } from '@/components/ui/primitives';
import { Dialog, ConfirmDialog } from '@/components/ui/Dialog';
import { LeaveDialog, LostDraft, ResumedNote } from '@/components/FormDrafts';
import type { AssignmentTarget } from '@/components/PersonnelRecord';
import type { AssignmentDraftPayload } from '../../../shared/drafts';
import { SupervisorPicker } from './SupervisorPicker';
import { billetPlace } from './movedFields';
import { useAssignmentDialog } from './useAssignmentDialog';

/** One Marine's assignment in one unit. Only what changed is sent, so the history names only that. */
export function AssignmentDialog({ target, onClose, onSaved }: { target: AssignmentTarget | null; onClose: () => void; onSaved: () => void }) {
  const {
    toast, listId, billet, setBillet, setPicked, start, setStart, end, setEnd, supervisor, setSupervisor, checkedIn, setCheckedIn, reason, setReason, errors, busy,
    savedRef, lost, setLost, leaving, setLeaving, discarding, setDiscarding, inPlace, setInPlace, fill, options, matches, listed, resumed, blocked, close, askToClose,
    saveDraft, discardDraft, save, drift, base, moved, setTyped, supervisorError,
  } = useAssignmentDialog(target, onClose, onSaved);
  // Save is at the foot of the form and this note at its head, which on a phone is off the screen.
  const movedNote = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (moved.length) movedNote.current?.scrollIntoView({ block: 'nearest' }); }, [moved]);
  return (
    <>
    <Dialog open={Boolean(target)} onOpenChange={(o) => { if (!o) askToClose(); }} size="md"
      title={target ? `${target.name}’s billet and assignment` : ''}
      description={target ? `In ${target.unitLabel}. Leave a field empty to clear it. Their history keeps what it said before.` : ''}
      footer={<>
        <span className="mr-auto basis-full text-xs text-ink-3 sm:basis-auto">Save draft keeps it to you and changes nothing. Save changes their assignment now, and their history records it.</span>
        {resumed && <Button variant="ghost" onClick={() => setDiscarding(true)} disabled={Boolean(busy)}><Trash2 className="h-4 w-4" />Discard draft</Button>}
        <Button variant="ghost" onClick={askToClose} disabled={Boolean(busy)}>Cancel</Button>
        <Button onClick={saveDraft} loading={busy === 'draft'} disabled={blocked || Boolean(busy && busy !== 'draft')}><Lock className="h-3.5 w-3.5" aria-hidden />Save draft</Button>
        <Button variant="primary" onClick={() => save()} loading={busy === 'save'} disabled={blocked || Boolean(busy && busy !== 'save')}>Save</Button>
      </>}>
      {resumed && !lost && <ResumedNote blocked={target?.saved?.blocked} />}
      {resumed && drift.length > 0 && !lost && <p role="note" className="mb-3 flex items-start gap-2 rounded-md border border-warn/40 bg-warn/[.06] px-3 py-2 text-xs text-ink-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden /><span>Since you saved this draft, someone changed their {listWords(drift)}. The form shows your draft; check it against their record before you save.</span></p>}
      {moved.length > 0 && (
        <div ref={movedNote} role="alert" className="mb-3 rounded-md border border-warn/40 bg-warn/[.06] px-3 py-2.5 text-sm text-ink-2">
          <p>Someone changed this assignment after you opened it, so nothing was saved. Save again to put what you entered in its place, or cancel to leave it as it is.</p>
          <ul className="mt-1.5 list-disc pl-5">{moved.map((m) => <li key={m.field}>{m.field}: their record now says {m.now}, and you entered {m.entered}.</li>)}</ul>
        </div>
      )}
      {inPlace && <div role="alert" className="mb-3 rounded-md border border-line bg-surface-2 px-3 py-2.5 text-sm text-ink-2"><p>This change is already in place: their record says what your draft says.</p><div className="mt-2 flex gap-2"><Button size="sm" onClick={discardDraft} loading={busy === 'discard'}>Discard the draft</Button><Button size="sm" variant="ghost" onClick={() => setInPlace(false)}>Keep it</Button></div></div>}
      {lost && <LostDraft lost={lost} busy={Boolean(busy)} addLabel="Save the change now" onAddNew={() => { savedRef.current = null; setLost(null); save(false); }} onSaveNew={() => { savedRef.current = null; setLost(null); saveDraft(); }}
        onLoadNewer={(d) => { const p = d.payload as unknown as AssignmentDraftPayload; if (base) fill(base, p.changes, p.supervisor_label); savedRef.current = { id: d.id, version: d.version }; setLost(null); }}
        onKeepMine={(d) => { if (d && savedRef.current) savedRef.current = { id: d.id, version: d.version }; setLost(null); toast.info('Kept what you have here. Saving replaces the copy saved elsewhere.'); }} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Billet" className="sm:col-span-2" error={errors.billet_id || errors.billet} hint={options.length ? 'Choose one from the unit’s billet list, or type a title that is not on it.' : 'This unit lists no billets yet; type a title.'}>
          <Input autoFocus maxLength={80} list={options.length ? listId : undefined} value={billet} onChange={(e) => setBillet(e.target.value)} placeholder="Budget analyst" />
        </Field>
        {options.length > 0 && <datalist id={listId}>{options.map((b) => <option key={b.id} value={b.title}>{b.code || undefined}</option>)}</datalist>}
        {matches.length > 1 && listed && (
          <Field label="Which billet" className="sm:col-span-2" hint="Two billets on the list have this title">
            <Select aria-label="Which billet" value={listed.id} onValueChange={setPicked}
              options={matches.map((b) => ({ value: b.id, label: billetPlace(b, target?.unitLabel) }))} />
          </Field>
        )}
        <Field label="Assignment start" error={errors.assignment_start}><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Assignment end" error={errors.assignment_end} hint="When the assignment is due to end"><Input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></Field>
        <div className="sm:col-span-2"><SupervisorPicker unitId={target?.assignment.unit_id || ''} exceptId={target?.userId} value={supervisor} onChange={setSupervisor} onType={setTyped} error={supervisorError} /></div>
        <Field label="Checked in" error={errors.checked_in_on} hint="The day they reported to this command"><Input type="date" value={checkedIn} onChange={(e) => setCheckedIn(e.target.value)} /></Field>
        <Field label="Why (optional)" error={errors.reason} hint="Kept with the change in their history"><Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="PCS orders" /></Field>
      </div>
    </Dialog>
    <LeaveDialog open={leaving} resumed={resumed} noun="change" saving={busy === 'draft'} canSave={!blocked} onStay={() => setLeaving(false)} onSave={saveDraft} onLeave={close} />
    <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title="Discard this draft?" confirmLabel="Discard"
      body="It is removed and cannot be brought back. Nothing was changed on their record, so nobody is affected." onConfirm={discardDraft} />
    </>
  );
}

const listWords = (w: string[]) => (w.length === 1 ? w[0] : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`);
