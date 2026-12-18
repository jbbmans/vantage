import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { discussionKey, useIdentity, useWorkItem, invalidateWork } from '@/lib/queries';
import * as api from '@/lib/api';
import { useForgetVisit, useRememberVisit } from '@/lib/recent';
import type { Stage } from '../../../shared/caseModel';

export function useWorkItemPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const detail = useWorkItem(id);
  useForgetVisit(identity?.user.id, `/work/items/${id}`, detail.isError);
  useRememberVisit(identity?.user.id, detail.data ? { to: `/work/items/${id}`, title: [detail.data.item.reference, detail.data.item.title].filter(Boolean).join(' · '), kind: 'case' } : null);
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
  return { id, navigate, toast, qc, identity, detail, focusStep, setFocusStep, handoffOpen, setHandoffOpen, stageOpen, setStageOpen, busy, refresh, run, recordedOn, setRecordedOn };
}
