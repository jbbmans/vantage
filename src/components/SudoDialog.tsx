import { useEffect, useState } from 'react';
import { Building2, CreditCard } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Field, Input } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { useQueryClient } from '@tanstack/react-query';
import { keys, useIdentity } from '@/lib/queries';

/**
 * Confirms it is you before a sensitive change, for ten minutes: with your password, with your CAC where one is linked
 * to your account (ADR-0009), or through your organization's sign-in, which is asked to authenticate you again and
 * brings you back to this page. An account with none of these signs in again.
 */
export default function SudoDialog({ open, onOpenChange, onConfirmed }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirmed: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // This outlives each opening, and a password left in it would confirm for the next person at the screen. Cleared on
  // closing, and on opening too: the refusal of a try that was canceled can arrive in between.
  useEffect(() => { setPassword(''); setError(''); }, [open]);
  const qc = useQueryClient();
  const { data: identity } = useIdentity();
  // Older servers did not say; a password is what they took.
  const ways = identity?.session.stepUp ?? ['password'];
  const byPassword = ways.includes('password');
  const byCard = ways.includes('cac');
  const byProvider = ways.includes('oidc');
  const throughProvider = () => { window.location.assign(`/api/auth/oidc/start?reauth=1&return=${encodeURIComponent(window.location.pathname + window.location.search)}`); };
  const confirmed = () => { setPassword(''); qc.invalidateQueries({ queryKey: keys.me }); onConfirmed(); };
  const attempt = async (step: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await step(); confirmed(); }
    catch (err) { setError(api.errorText(err)); }
    finally { setBusy(false); }
  };
  const submit = (e: React.FormEvent) => { e.preventDefault(); void attempt(() => api.sudo(password)); };
  const description = byPassword && byCard ? 'Sensitive settings ask for your password or your CAC again. This lasts ten minutes.'
    : byCard ? 'Sensitive settings ask for your CAC again. Put your card in the reader; your browser asks for your PIN. This lasts ten minutes.'
      : byPassword ? 'Sensitive settings ask for your password again. This lasts ten minutes.'
        : byProvider ? 'Sensitive settings ask you to sign in through your organization again. You come back to this page; then make the change. This lasts ten minutes.'
          : 'Your account has no password or card to confirm with here. Sign out and sign in again; a fresh sign-in counts for ten minutes.';
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Confirm it is you" description={description} size="sm">
      <form onSubmit={submit} className="space-y-3">
        {byPassword && <Field label="Current password" error={error}><Input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
        {!byPassword && error && <p role="alert" className="text-sm text-bad">{error}</p>}
        {byCard && <Button type="button" variant={byPassword ? 'outline' : 'primary'} className="w-full" loading={busy && !byPassword} disabled={busy} onClick={() => void attempt(api.cacStepUp)}><CreditCard className="h-4 w-4" /> Confirm with your CAC</Button>}
        {byProvider && <Button type="button" variant={byPassword || byCard ? 'outline' : 'primary'} className="w-full" disabled={busy} onClick={throughProvider}><Building2 className="h-4 w-4" /> Confirm through your organization</Button>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>{byPassword && <Button type="submit" variant="primary" loading={busy} disabled={!password}>Confirm</Button>}</div>
      </form>
    </Dialog>
  );
}

export { withSudo, type SudoRequest } from '@/lib/sudo';
