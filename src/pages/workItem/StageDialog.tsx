import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { Button, Field, Select, Switch, Textarea } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { PersonPicker } from '@/components/PersonPicker';
import { discussionKey, keys } from '@/lib/queries';
import * as api from '@/lib/api';
import { STAGE_LABEL, WAITING_CATEGORIES, WAITING_LABEL, type Stage } from '../../../shared/caseModel';
import { midSentence, type Procedure } from '../../../shared/procedures';
import type { CaseView } from '../../../shared/caseView';
import { REQUEST_MAX, type Speaker } from '../../../shared/workflowMessages';
import { SECOND_PERSON_NOTICE } from './stepForms';

/** The stages a case is worked in. Leaving "Verification required" for one of these sends it back for correction (ADR-0031). */
export const isReturn = (from: Stage, to: Stage) => from === 'verification_required' && !['verification_required', 'resolved', 'not_applicable'].includes(to);

export function StageDialog({ itemId, version, from, stage, holding, procedure, resolution, onRefused, onClose, onDone }: { itemId: string; version: number; from: Stage; stage: Stage; holding: boolean; procedure: Procedure | null; resolution: CaseView['resolution']; onRefused: (e: unknown, closed: () => boolean) => Promise<void>; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifier, setVerifier] = useState<Speaker | null>(null);
  const [verifyNote, setVerifyNote] = useState('');
  const host = { kind: 'work', id: itemId } as const;
  const returning = isReturn(from, stage);
  const verifying = stage === 'verification_required';
  // "Ask someone to check it" is what opens this for verification, so it starts by asking. Off, the move tells nobody.
  const [askVerify, setAskVerify] = useState(verifying);
  const needsCategory = stage === 'waiting';
  // The holder may take their own work back without saying why; anyone else says what needs correcting.
  const needsReason = stage === 'blocked' || (stage === 'not_applicable' && Boolean(procedure)) || (returning && !holding);
  // Where the deployment closes without proof, nothing waits on verification.
  const proofNeeded = resolution?.proof_required !== false;
  const blockedResolve = stage === 'resolved' && procedure && proofNeeded && !resolution?.met?.ok;
  // Where a second person resolves, whoever verified the outcome is told so here and not by a refusal after the click.
  const secondPerson = stage === 'resolved' && Boolean(procedure && resolution?.met?.ok && resolution.second_person.required && resolution.second_person.you_verified);
  const stillNeeded = [
    ...(resolution?.met?.check ? [] : [(resolution?.checks || []).map((r) => midSentence(r.label)).join(', or ')]),
    ...(resolution?.met?.missing || []).map((r) => midSentence(r.label)),
  ].join('; and ');
  const asking = verifying && askVerify && Boolean(verifier);
  const note = verifyNote.trim();
  const noteTooLong = note.length > REQUEST_MAX;
  const label = STAGE_LABEL[stage].toLowerCase();
  // Set when the document moved and the request did not go: the dialog stays for the request alone, with what was typed.
  const [moved, setMoved] = useState(false);
  // What a try that ended with no plain refusal had asked. It may have been sent and only its answer lost.
  const unanswered = useRef<string | null>(null);
  const cannotAsk = !verifier || !note || noteTooLong;
  // Set when this was closed before the answer came: nobody is left to press again, so the page only has to catch up. What
  // was opened since is not this answer's to close.
  const closed = useRef(false);
  const close = () => { closed.current = true; onClose(); if (moved) onDone(); };

  /** Asks whoever was chosen to verify it, and says whether they have the request. */
  const ask = async (who: Speaker) => {
    const asked = JSON.stringify([who.id, note]);
    try { await api.askRequest(host, { kind: 'review_request', addressee_id: who.id, body: note }); }
    catch (e) {
      const status = e instanceof api.ApiError ? e.status : 0;
      const sentBefore = unanswered.current === asked && e instanceof api.ApiError && e.code === 'request_open';
      if (!sentBefore) {
        if (!status || status >= 500) unanswered.current = asked;
        toast.error(`${moved ? '' : `Moved to ${label}, but `}${who.name} was not asked: ${api.errorText(e)}`);
        return false;
      }
    } finally {
      void qc.invalidateQueries({ queryKey: discussionKey(host) });
      void qc.invalidateQueries({ queryKey: keys.notifications });
    }
    toast.success(`${moved ? '' : `Moved to ${label}. `}${who.name} is asked to verify it.`);
    return true;
  };
  const submit = async () => {
    setBusy(true);
    if (!moved) {
      try { await api.changeStage(itemId, { stage, waiting_category: category || null, reason: reason.trim() || null, version }); }
      catch (e) { await onRefused(e, () => closed.current); setBusy(false); return; }
    }
    if (asking && verifier) {
      if (!(await ask(verifier)) && !closed.current) { setMoved(true); setBusy(false); return; }
    } else {
      toast.success(returning ? 'Returned for correction.' : `Moved to ${label}.`);
    }
    setBusy(false);
    if (!closed.current) onClose();
    onDone();
  };

  const request = (
    <>
      {verifier ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-ink-3">Asking</span>
          <span className="font-medium text-ink">{verifier.name}</span>
          <Button size="xs" variant="ghost" aria-label={`Change who to ask, now ${verifier.name}`} onClick={() => setVerifier(null)}>Change</Button>
        </p>
      ) : <PersonPicker host={host} label="Ask whom" hint="Someone who can open this document" autoFocus onChoose={setVerifier} />}
      {verifier && (
        <Field label="What should they check" required error={noteTooLong ? `Keep it under ${REQUEST_MAX.toLocaleString()} characters.` : null}
          hint={`${note.length.toLocaleString()}/${REQUEST_MAX.toLocaleString()}`}>
          <Textarea rows={2} value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} placeholder="The funds check and the closing balance." />
        </Field>
      )}
    </>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={moved ? 'Ask someone to verify it' : returning ? 'Return for correction' : `Move to ${label}`} size="sm"
      description={moved ? `It has moved to ${label}. Only the request is still to be sent.` : returning
        ? `It goes back to ${label}. ${holding ? 'You hold it, so saying what needs correcting is up to you.' : 'Its holder is told, and so is whoever asked for it to be verified.'}`
        : stage === 'resolved' && procedure && proofNeeded ? 'This work follows a procedure, so it resolves only once its outcome is verified.' : stage === 'waiting' ? 'Waiting time is tracked as elapsed time, never as work.' : stage === 'not_applicable' && procedure ? 'Closing procedure work as not applicable closes it without verifying it, so say why.' : undefined}
      footer={<><Button variant="ghost" onClick={close}>{moved ? 'Close' : 'Cancel'}</Button><Button variant="primary" loading={busy} disabled={moved ? cannotAsk
        : Boolean(blockedResolve) || secondPerson || (needsCategory && !category) || (needsReason && !reason.trim()) || (verifying && askVerify && cannotAsk)}
        onClick={submit}>{moved ? 'Ask for review' : returning ? 'Return for correction' : 'Move it'}</Button></>}>
      {moved ? <div className="space-y-3">{request}</div> : (
      <div className="space-y-3">
        {blockedResolve && <p className="flex items-start gap-2 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />Not yet: {stillNeeded}.</p>}
        {secondPerson && <p className="flex items-start gap-2 rounded-xl bg-warn/[.07] px-3.5 py-2.5 text-sm text-ink ring-1 ring-inset ring-warn/25"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />{SECOND_PERSON_NOTICE}</p>}
        {needsCategory && <Field label="Waiting on" required><Select value={category} onValueChange={setCategory} placeholder="Choose" options={WAITING_CATEGORIES.map((w) => ({ value: w, label: WAITING_LABEL[w] }))} /></Field>}
        <Field label={returning ? 'What needs correcting' : stage === 'blocked' ? 'What is blocking it' : 'Reason'} required={needsReason}
          hint={returning && holding ? 'Optional, since you hold it. It goes on the document history.' : returning ? 'It goes on the document history, where its holder reads it.' : undefined}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {verifying && (
          <div className="rounded-xl ring-1 ring-inset ring-line">
            <div className="px-3">
              <Switch checked={askVerify} onChange={(v) => { setAskVerify(v); if (!v) { setVerifier(null); setVerifyNote(''); } }} label="Ask someone to verify it"
                description="Optional. Once it has moved, they are asked to review it on this document, and told." />
            </div>
            {askVerify && (
              <div className="space-y-3 border-t border-line px-3 pb-3 pt-3">
                {request}
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </Dialog>
  );
}
