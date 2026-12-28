import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast, type ToastAction } from '@/components/ui/toast';
import { can, invalidateWork, useIdentity, useUpdateRecord } from '@/lib/queries';
import * as api from '@/lib/api';
import { PERMISSIONS } from '../../../shared/permissions';
import { documentName } from '../../../shared/documentName';
import type { NeedTask } from '../../../shared/today';

/** A piece of work as Today lists it: enough to claim it, or to close it where it stands and put it back as it was. */
export interface MovableWork extends api.BeforeClose {
  id: string; version: number; reference: string | null; natural_key: string; title: string; unit_id: string | null;
  owner_id?: string | null; procedure_key?: string | null;
}

/**
 * Today's one-click moves, made on the row without opening it: claim work nobody holds, close a case that follows no
 * procedure, and check a task off. The server decides each one, so a refusal says why, and the lists are read again
 * either way. A click made by mistake is one click to take back: the notice of each move offers Undo.
 */
export function useTodayMoves() {
  const toast = useToast();
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  const updateTask = useUpdateRecord('tasks');
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const me = identity?.user.id;

  const run = useCallback(async <T>(key: string, move: () => Promise<T>, said: string, offers?: (result: T) => ToastAction[]) => {
    setBusy((b) => new Set(b).add(key));
    try { const result = await move(); toast.success(said, offers?.(result)); }
    catch (e) { toast.error(api.errorText(e)); }
    finally {
      invalidateWork(qc);
      setBusy((b) => { const next = new Set(b); next.delete(key); return next; });
    }
  }, [toast, qc]);

  /** Undo on a move's notice: the move is taken back, a refusal says why, and the lists are read again either way. */
  const undo = useCallback((back: () => Promise<unknown>, said: string): ToastAction => ({
    label: 'Undo',
    onClick: () => { void back().then(() => toast.success(said), (e: unknown) => toast.error(api.errorText(e))).finally(() => invalidateWork(qc)); },
  }), [toast, qc]);

  const name = (w: MovableWork) => documentName(w);
  const canClaim = (w: MovableWork) => w.owner_id === me || can(identity, PERMISSIONS.CLAIM_WORK, w.unit_id);
  // Work under a procedure closes on its evidence, on its own page; only plain work closes from a list.
  const canFinish = (w: MovableWork) => !w.procedure_key && (!w.unit_id || w.owner_id === me || can(identity, PERMISSIONS.RESOLVE_WORK, w.unit_id));
  // The person's own task, or one set for them: the same rule the Tasks page checks a row off by.
  const canCheckOff = (t: NeedTask) => Boolean(me) && (t.user_id === me || t.assignee_id === me);

  const claim = (w: MovableWork) => run(w.id, () => api.claimWorkItem(w.id, w.version), `You picked up ${name(w)}. It is on your assigned list now.`,
    (claimed) => [undo(() => api.releaseWorkItem(w.id, claimed.version), `${name(w)} is back in the queue.`)]);
  const finish = (w: MovableWork) => run(w.id, () => api.changeStage(w.id, { stage: 'resolved', version: w.version, waiting_category: null, reason: null }), `${name(w)} is done.`,
    (closed) => (api.canUndoClose(w) ? [undo(() => api.undoClose(w.id, closed.version, w), `${name(w)} is open again.`)] : []));
  const checkOff = (t: NeedTask) => run(`task:${t.id}`, () => updateTask.mutateAsync({ id: t.id, patch: { status: 'completed', version: t.version } }), 'Task done.',
    (done) => [
      undo(() => updateTask.mutateAsync({ id: t.id, patch: { status: t.status, version: done.version } }), 'Task open again.'),
      // A finished task is one sentence away from the record: the log opens with its title already typed.
      { label: 'Log it', onClick: () => window.dispatchEvent(new CustomEvent('vantage:open-quick-log', { detail: t.title })) },
    ]);

  return { busy, canClaim, canFinish, canCheckOff, claim, finish, checkOff };
}

export type TodayMoves = ReturnType<typeof useTodayMoves>;
