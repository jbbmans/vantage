import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { discussionKey, useIdentity, useMyRequests, useWorkItem, invalidateWork } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { useForgetVisit, useRememberVisit } from '@/lib/recent';
import type { Stage } from '../../../shared/caseModel';

/**
 * Whether the document has a question or review request to the reader still open, or one of theirs that is open or was
 * answered in the two weeks Notifications lists it for. One that was withdrawn, or that closed with the document's move,
 * has nothing left to say. Once seen it counts for the rest of the visit, so an answer just sent stays on the page.
 */
export function useAskedHere(id: string, wanted: boolean): boolean {
  const { data } = useMyRequests(wanted);
  const [seenOn, setSeenOn] = useState<string | null>(null);
  const here = wanted && [...(data?.asked_of_you ?? []), ...(data?.you_asked ?? [])]
    .some((r) => r.record_table === 'work_items' && r.record_id === id && r.state !== 'withdrawn' && r.state !== 'closed');
  if (here && seenOn !== id) setSeenOn(id);
  return here || seenOn === id;
}

export function useWorkItemPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const detail = useWorkItem(id);
  // Remembered, then forgotten: opened again once it is gone, the page still holds what it read before.
  useRememberVisit(identity?.user.id, detail.data ? { to: `/work/items/${id}`, title: [detail.data.item.reference, detail.data.item.title].filter(Boolean).join(' · '), kind: 'case' } : null);
  useForgetVisit(identity?.user.id, `/work/items/${id}`, detail.error);
  const [focusStep, setFocusStep] = useState<string | null>(null);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState<Stage | null>(null);
  const [busy, setBusy] = useState(false);
  // The case a step was last recorded on in this visit: its next step then opens ready to type in.
  const [recordedOn, setRecordedOn] = useState<string | null>(null);

  // Closing a case closes what was asked on it, so its Discussion is read again with the case.
  const refresh = () => { invalidateWork(qc, id); void qc.invalidateQueries({ queryKey: discussionKey({ kind: 'work', id }) }); };
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await fn(); if (done) toast.success(done); refresh(); return true; }
    catch (e) { toast.error(api.errorText(e)); refresh(); return false; }
    finally { setBusy(false); }
  };
  /**
   * Says why a dialog's request was refused. A document that changed under the dialog is read again first, with who may
   * take it, so the dialog, left open with what was typed, goes through on the next press. Nothing else is read again:
   * with no connection that read fails too, and the page's error would take the dialog and its text away.
   */
  const refused = async (e: unknown) => {
    if (!(e instanceof api.ApiError && e.code === 'version_conflict')) { toast.error(api.errorText(e)); return; }
    refresh();
    const read = await detail.refetch({ cancelRefetch: false });
    if (read.isError) {
      // The page behind is still the document as it was, or, once it is no longer theirs to open, gone with the dialog.
      toast.error(readFailed(read) ? api.errorText(read.error) : `This work changed while you were looking at it, and it could not be read again. What you typed is still here. ${api.errorText(read.error)}`);
      return;
    }
    toast.error('This work changed while you were looking at it. What you typed is still here. Check the page behind this, then try again.');
  };
  return { id, navigate, toast, qc, identity, detail, focusStep, setFocusStep, handoffOpen, setHandoffOpen, stageOpen, setStageOpen, busy, refresh, run, refused, recordedOn, setRecordedOn };
}
