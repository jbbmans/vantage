import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '@/components/ui/toast';
import { withSudo } from '@/components/SudoDialog';
import { useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { humanize } from '@/lib/utils';
import { personName, type PlatformAccount } from '@/lib/tenancy';
import type { CredentialAction, CredentialApproval } from '../../../shared/api/platform';
import type { PlatformPermission } from '../../../shared/permissions';
import { useAct, usePending } from '@/lib/useAct';

type AccountAction = 'unlock' | 'logout' | 'temporary-password' | 'reset-mfa' | 'deactivate' | 'reactivate' | 'sign-in';
export const ACTION_COPY: Record<AccountAction, { title: string; body: string; confirm: string; danger?: boolean }> = {
  unlock: { title: 'Unlock this account?', body: 'The failed-attempt lock is lifted now.', confirm: 'Unlock' },
  logout: { title: 'Sign them out everywhere?', body: 'Every open session ends. Their account and data are untouched.', confirm: 'Sign out' },
  'temporary-password': { title: 'Set a temporary password?', body: 'Their current password stops working. You see the new one once; they must choose their own at sign-in. They are told it happened.', confirm: 'Set password', danger: true },
  'reset-mfa': { title: 'Reset their second factor?', body: 'Their authenticator, recovery codes and passkeys are removed and every session ends. They set up a second factor again in Settings. They are told it happened.', confirm: 'Reset', danger: true },
  deactivate: { title: 'Deactivate this account?', body: 'They can no longer sign in, in any Unit Instance. Their records stay. Use this for abuse or a confirmed compromise; leaving a command is the Unit Instance’s roster feed’s job.', confirm: 'Deactivate', danger: true },
  reactivate: { title: 'Reactivate this account?', body: 'They can sign in again, with whatever memberships they still hold.', confirm: 'Reactivate' },
  'sign-in': { title: 'Email their sign-in details?', body: 'Their username and a one-time link to choose a password, valid 72 hours. Their current password keeps working until they use it.', confirm: 'Send' },
};

export const APPROVAL_STATUS: Record<CredentialApproval['status'], [string, 'neutral' | 'warn' | 'good' | 'bad' | 'accent']> = {
  pending: ['Waiting for approval', 'warn'], approved: ['Approved', 'good'], denied: ['Denied', 'bad'], used: ['Done', 'neutral'], expired: ['Lapsed', 'neutral'], cancelled: ['Cancelled', 'neutral'],
};
export const changeLabel = (action: CredentialAction, edipi: string | null) =>
  action === 'temporary_password' ? 'Set a temporary password' : action === 'reset_mfa' ? 'Reset the second factor' : edipi ? `Link the CAC ending ${edipi.slice(-4)}` : 'Remove the linked CAC';
const needsApproval = (e: unknown) => e instanceof api.ApiError && e.code === 'approval_required';

export function useAccounts(can: (permission: PlatformPermission) => boolean) {
  const { data: identity } = useIdentity();
  const me = identity?.user.id;
  const act = useAct();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['admin', 'accounts', debounced, filter], queryFn: () => withSudo(() => api.platformAccounts(debounced, filter)), retry: false, placeholderData: (prev) => prev });
  const approvals = useQuery({ queryKey: ['admin', 'credential-approvals'], queryFn: () => withSudo(api.platformCredentialApprovals), retry: false, enabled: can('platform.accounts') });
  const [confirm, setConfirm] = useState<{ kind: AccountAction; user: PlatformAccount } | null>(null);
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  const [card, setCard] = useState<{ user: PlatformAccount; edipi: string; reason: string } | null>(null);
  const [asking, setAsking] = useState<{ userId: string; name: string; action: CredentialAction; edipi: string | null; reason: string } | null>(null);
  const [deciding, setDeciding] = useState<{ approval: CredentialApproval; approve: boolean; note: string } | null>(null);
  // One for the three dialogs that save here: only one of them is open at a time.
  const [during, sending] = usePending(Boolean(card || asking || deciding));
  const [carrying, setCarrying] = useState<CredentialApproval | null>(null);
  // Whether one of the dialogs here is open, for an answer that would open another.
  const opened = useRef(false);
  useEffect(() => { opened.current = Boolean(confirm || temp || card || asking || deciding || carrying); });
  const refresh = () => { refetch(); approvals.refetch(); };

  const saveCard = async () => {
    if (!card) return;
    const { user, edipi, reason } = card;
    await during(async (here) => {
      try {
        await withSudo(() => api.platformCorrectEdipi(user.id, { edipi: edipi.trim() || null, reason: reason.trim() }));
        toast.success(`CAC link changed: ${user.username}.`);
        if (here()) setCard(null);
        refetch();
      } catch (e) {
        // Approval is asked for in this dialog's place, so only while it is still open: whoever left it is told instead.
        if (!needsApproval(e) || !here()) { toast.error(api.errorText(e)); return; }
        setCard(null);
        setAsking({ userId: user.id, name: personName(user), action: 'edipi', edipi: edipi.trim() || null, reason: reason.trim() });
      }
    });
  };

  const run = async () => {
    if (!confirm) return;
    const { kind, user } = confirm;
    setConfirm(null);
    if (kind === 'sign-in') {
      try {
        const { results: [r] } = await withSudo(() => api.platformSendSignInDetails([user.id]));
        if (r.status === 'sent' || r.status === 'queued') toast.success(`Sign-in details ${r.status === 'queued' ? 'queued' : 'sent'} to ${user.email}.`);
        else toast.error(r.error || 'The sign-in details could not be sent.');
      } catch (e) { toast.error(api.errorText(e)); }
      return;
    }
    try {
      const r = await withSudo(() => api.platformAccountAction(user.id, kind));
      toast.success(`${humanize(kind.replace('-', ' '))}: ${user.username}.`);
      refetch();
      if ('password' in r) setTemp({ username: user.username, password: r.password });
    } catch (e) {
      // An account with authority needs a second staff member first: ask, with a reason. Not over a dialog opened since,
      // where the refusal says it.
      if (needsApproval(e) && !opened.current && (kind === 'temporary-password' || kind === 'reset-mfa')) setAsking({ userId: user.id, name: personName(user), action: kind === 'temporary-password' ? 'temporary_password' : 'reset_mfa', edipi: null, reason: '' });
      else toast.error(api.errorText(e));
    }
  };

  const ask = async () => {
    if (!asking) return;
    const { userId, action, edipi, reason } = asking;
    const done = await during(() => act('Asked for approval. Another member of Vantage staff answers it here.', () => api.platformRequestCredentialApproval(userId, { action, reason: reason.trim(), ...(action === 'edipi' ? { edipi } : {}) }), refresh));
    if (done) setAsking(null);
  };

  const decide = async () => {
    if (!deciding) return;
    const { approval, approve, note } = deciding;
    const done = await during(() => act(approve ? 'Approved. The staff member who asked is told.' : 'Denied. The staff member who asked is told.', () => api.platformDecideCredentialApproval(approval.id, approve ? 'approve' : 'deny', note.trim()), refresh));
    if (done) setDeciding(null);
  };

  /** The staff member who asked makes the approved change, naming the approval. */
  const carryOut = async () => {
    const a = carrying;
    setCarrying(null);
    if (!a) return;
    try {
      if (a.action === 'edipi') {
        await withSudo(() => api.platformCorrectEdipi(a.target_user_id, { edipi: a.edipi, reason: a.reason, approvalId: a.id }));
      } else {
        const r = await withSudo(() => api.platformAccountAction(a.target_user_id, a.action === 'temporary_password' ? 'temporary-password' : 'reset-mfa', { approvalId: a.id }));
        if ('password' in r) setTemp({ username: a.target_username, password: r.password });
      }
      toast.success(`${changeLabel(a.action, a.edipi)}: ${a.target_username}.`);
    } catch (e) { toast.error(api.errorText(e)); }
    refresh();
  };
  return {
    me, act, toast, q, setQ, filter, setFilter, data, isPending, error, refetch, approvals, confirm, setConfirm, temp, setTemp, card, setCard,
    asking, setAsking, deciding, setDeciding, carrying, setCarrying, refresh, saveCard, run, ask, decide, carryOut, sending,
  };
}
