import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { startRegistration } from '@simplewebauthn/browser';
import { KeyRound, Fingerprint, Smartphone, LogOut, Download, Check, Copy } from 'lucide-react';
import { Button, Field, Input, Panel, Badge, Skeleton } from '@/components/ui/primitives';
import { Dialog, ConfirmDialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { QueryFailure } from '@/components/QueryFailure';
import { withSudo } from '@/components/SudoDialog';
import { keys, useIdentity } from '@/lib/queries';
import * as api from '@/lib/api';
import { readFailed } from '@/lib/loadState';
import { usePending } from '@/lib/useAct';
import { isCardUsername } from '../../../shared/cardUsername';
import { passwordProblem, passwordStrength } from '../../../shared/password';
import { copyToClipboard, downloadText, timeAgo } from '@/lib/utils';
import type { TotpSetup } from '../../../shared/api/me';
import { RecordAccessLog } from './RecordAccessLog';

export function Security() {
  const { data: identity } = useIdentity(); const toast = useToast(); const qc = useQueryClient();
  const [pw, setPw] = useState({ current: '', next: '' }); const [busy, setBusy] = useState(false);
  const { data: sessions, isPending: sessionsPending, error: sessionsError, refetch: refetchSessions } = useQuery({ queryKey: ['sessions'], queryFn: api.mySessions });
  // The synthetic demo has no sign-in, so its password, authenticator and passkey routes are closed.
  const demo = Boolean(identity?.demo);
  const { data: pk, isPending: pkPending, error: pkError, refetch: refetchPk } = useQuery({ queryKey: ['passkeys'], queryFn: api.passkeys, enabled: !demo });
  // Where the CAC or the organization's sign-in is the only way in, the server adds no passkey and takes no password.
  // Neither is offered then, and what is there from before can still be removed. An authenticator app can still be set
  // up: it is not asked for at sign-in, but a Vantage staff role is given only to an account that has a second factor.
  const only = identity?.instance.onlySignIn;
  const passkeysUnread = readFailed({ data: pk, error: pkError });
  const [totp, setTotp] = useState<TotpSetup | null>(null); const [code, setCode] = useState(''); const [codes, setCodes] = useState<string[] | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false); const [pkName, setPkName] = useState('');
  const [startDuring, starting] = usePending(); const [confirmDuring, confirming] = usePending(Boolean(totp));
  const [regenDuring, regenerating] = usePending(); const [addDuring, adding] = usePending(); const [revokeDuring, revoking] = usePending();
  const changePassword = async () => { setBusy(true); try { const r = await api.changePassword(pw.current, pw.next); toast.success(`Password changed. ${r.otherSessionsRevoked} other session${r.otherSessionsRevoked === 1 ? '' : 's'} signed out.`); setPw({ current: '', next: '' }); qc.invalidateQueries({ queryKey: keys.me }); refetchSessions(); } catch (e) { toast.error(api.errorText(e)); } finally { setBusy(false); } };
  const startTotp = () => startDuring(async () => { try { setTotp(await withSudo(() => api.totpStart())); setCode(''); } catch (e) { toast.error(api.errorText(e)); } });
  // An answer that comes after the dialog was closed is taken too: the authenticator is on, and its codes are shown only once.
  const confirmTotp = () => confirmDuring(async () => { try { const r = await withSudo(() => api.totpConfirm(code)); setCodes(r.recoveryCodes); setTotp(null); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Authenticator enabled.'); } catch (e) { toast.error(api.errorText(e)); } });
  const disableTotp = async () => { try { await withSudo(() => api.totpDisable()); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Authenticator disabled.'); } catch (e) { toast.error(api.errorText(e)); } };
  const regen = () => regenDuring(async () => { try { const r = await withSudo(() => api.regenerateRecovery()); setCodes(r.recoveryCodes); } catch (e) { toast.error(api.errorText(e)); } });
  const revokeOthers = () => revokeDuring(async () => { try { const r = await api.revokeOtherSessions(); toast.success(`${r.revoked} other session${r.revoked === 1 ? '' : 's'} signed out.`); refetchSessions(); } catch (e) { toast.error(api.errorText(e)); } });
  const addPasskey = () => addDuring(async () => {
    try {
      const options = await withSudo(() => api.passkeyRegisterOptions());
      let response; try { response = await startRegistration({ optionsJSON: options }); } catch (e) { throw new Error((e as Error).name === 'NotAllowedError' ? 'Passkey prompt was cancelled.' : (e as Error).message, { cause: e }); }
      await withSudo(() => api.passkeyRegister(response, pkName || defaultPasskeyName()));
      setPkName(''); refetchPk(); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Passkey added. Next time, sign in without a password.');
    } catch (e) { toast.error(api.errorText(e)); }
  });
  const removePasskey = async (id: string) => { try { await withSudo(() => api.passkeyDelete(id)); refetchPk(); qc.invalidateQueries({ queryKey: keys.me }); toast.success('Passkey removed.'); } catch (e) { toast.error(api.errorText(e)); } };
  const u = identity!.user;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {demo ? (
        <Panel title="Sign-in security" subtitle="Password, authenticator app and passkeys">
          <p className="text-sm text-ink-2">The synthetic demo has no sign-in, so there is nothing here to set. On a real deployment this is where a Marine changes their password, turns on an authenticator app and registers passkeys.</p>
        </Panel>
      ) : <>
      {only && (
        <Panel title="Sign-in security">
          <p className="text-sm text-ink-2">This deployment accepts only {only === 'cac' ? 'the CAC' : 'your organization’s sign-in'}, so there is no password or passkey to set up here.</p>
        </Panel>
      )}
      {!only && <Panel title="Password" subtitle="Fifteen characters or more; changing it signs out other devices">
        <div className="space-y-3">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password" hint={pw.next ? passwordStrength(pw.next).label : undefined}><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          {pw.next && passwordProblem(pw.next) && <p className="text-xs text-warn">{passwordProblem(pw.next)}</p>}
          <Button variant="primary" onClick={changePassword} loading={busy} disabled={!pw.current || Boolean(passwordProblem(pw.next))}><KeyRound className="h-4 w-4" />Change password</Button>
        </div>
      </Panel>}
      {(!only || passkeysUnread || Boolean(pk?.passkeys.length)) && <Panel title="Passkeys" subtitle={only ? 'Not used to sign in here. You can remove one you added before.' : 'Face ID, Windows Hello, or a security key. Phishing-resistant.'} action={pk ? <Badge tone={pk.passkeys.length ? 'good' : 'neutral'}>{pk.passkeys.length} registered</Badge> : undefined}>
        {pkPending ? <Skeleton className="mb-3 h-10" /> : passkeysUnread ? <QueryFailure error={pkError} onRetry={() => refetchPk()} what="Your passkeys" className="mb-3" /> : <ul className="mb-3 space-y-1.5">{(pk?.passkeys || []).map((p) => <li key={p.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm"><span className="flex items-center gap-2"><Fingerprint className="h-4 w-4 text-ink-3" /><span><span className="block text-ink">{p.name}</span><span className="block text-2xs text-ink-3">added {timeAgo(p.created_at)}{p.last_used_at ? ` · used ${timeAgo(p.last_used_at)}` : ''}{p.backed_up ? ' · synced' : ''}</span></span></span><Button size="xs" variant="ghost" onClick={() => removePasskey(p.id)}>Remove</Button></li>)}</ul>}
        {!only && <><div className="flex gap-2"><Input aria-label="Passkey name" placeholder="This phone" value={pkName} onChange={(e) => setPkName(e.target.value)} /><Button variant="primary" onClick={addPasskey} loading={adding} data-tutorial="add-passkey"><Fingerprint className="h-4 w-4" />Add passkey</Button></div>
        <p className="mt-2 text-2xs text-ink-3">Registered for {pk?.rpId || window.location.hostname}. Add one per device you sign in from.</p></>}
      </Panel>}
      <Panel title="Authenticator app" subtitle={only ? 'Not used to sign in here. Vantage staff need one.' : 'A six-digit code as a second step'} action={<Badge tone={u.totp_enabled ? 'good' : 'neutral'}>{u.totp_enabled ? 'On' : 'Off'}</Badge>}>
        {u.totp_enabled ? <div className="flex flex-wrap gap-2">{!only && <Button onClick={regen} loading={regenerating}>New recovery codes</Button>}<Button variant="danger" onClick={() => setConfirmDisable(true)}>Turn off</Button></div> : <div className="space-y-2"><p className="text-sm text-ink-2">Scan a QR code with any authenticator app. You get eight recovery codes for when the phone is not around.</p><Button variant="primary" onClick={startTotp} loading={starting}><Smartphone className="h-4 w-4" />Set up</Button></div>}
      </Panel>
      </>}
      <Panel title="Signed-in devices" action={<Button size="sm" variant="ghost" onClick={revokeOthers} loading={revoking}><LogOut className="h-3.5 w-3.5" />Sign out others</Button>}>
        {sessionsPending ? <Skeleton className="h-16" /> : readFailed({ data: sessions, error: sessionsError }) ? <QueryFailure error={sessionsError} onRetry={() => refetchSessions()} what="Your signed-in devices" className="py-2" /> : <ul className="space-y-1.5">{(sessions?.sessions || []).map((s) => <li key={s.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm"><span><span className="flex items-center gap-2 text-ink">{s.current ? <Badge tone="accent">This device</Badge> : null}<span className="truncate">{describeAgent(s.user_agent)}</span></span><span className="block text-2xs text-ink-3">{s.method} · {s.ip || 'unknown IP'} · active {timeAgo(s.last_used_at || s.created_at)}</span></span>{!s.current && <Button size="xs" variant="ghost" onClick={async () => { try { await api.revokeSession(s.id); refetchSessions(); } catch (e) { toast.error(api.errorText(e)); } }}>Sign out</Button>}</li>)}</ul>}
      </Panel>
      <RecordAccessLog />

      <Dialog open={Boolean(totp)} onOpenChange={(o) => { if (!o) setTotp(null); }} title="Set up your authenticator" description="Scan, then enter the code the app shows." size="sm" footer={<><Button variant="ghost" onClick={() => setTotp(null)}>Cancel</Button><Button variant="primary" onClick={confirmTotp} loading={confirming} disabled={code.replace(/\s/g, '').length < 6}>Turn on</Button></>}>
        {totp && <div className="space-y-3 text-center"><img src={totp.qr} alt="QR code for authenticator app" width={192} height={192} className="mx-auto h-48 w-48 rounded-md border border-line bg-white p-1" /><p className="text-xs text-ink-3">Cannot scan? Enter this key: <code className="mono select-all break-all text-ink">{totp.secret}</code></p><Field label="Code from the app"><Input inputMode="numeric" autoComplete="one-time-code" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} className="fig text-center text-lg tracking-[0.3em]" /></Field></div>}
      </Dialog>
      <Dialog open={Boolean(codes)} onOpenChange={(o) => { if (!o) setCodes(null); }} title="Recovery codes" description="Each works once. Keep them somewhere other than your phone. Old codes no longer work." size="sm" footer={<><Button variant="ghost" onClick={async () => { if (await copyToClipboard((codes || []).join('\n'))) toast.success('Copied.'); }}><Copy className="h-4 w-4" />Copy</Button><Button variant="ghost" onClick={() => downloadText('vantage-recovery-codes.txt', `Vantage recovery codes for ${isCardUsername(u.username) ? `${u.first_name} ${u.last_name}` : u.username}\n\n${(codes || []).join('\n')}\n`)}><Download className="h-4 w-4" />Download</Button><Button variant="primary" onClick={() => setCodes(null)}><Check className="h-4 w-4" />I saved them</Button></>}>
        <ul className="grid grid-cols-2 gap-1.5">{(codes || []).map((c) => <li key={c} className="mono rounded-md border border-line bg-surface-2 px-2 py-1.5 text-center text-sm text-ink">{c}</li>)}</ul>
      </Dialog>
      <ConfirmDialog open={confirmDisable} onOpenChange={setConfirmDisable} title="Turn off the authenticator?" body={only ? 'Recovery codes are deleted. You sign in as you do now.' : 'Sign-in goes back to password only (plus any passkeys). Recovery codes are deleted.'} confirmLabel="Turn off" onConfirm={disableTotp} />
    </div>
  );
}

function defaultPasskeyName() { const ua = navigator.userAgent; if (/iPhone|iPad/.test(ua)) return 'iPhone'; if (/Android/.test(ua)) return 'Android phone'; if (/Mac/.test(ua)) return 'Mac'; if (/Windows/.test(ua)) return 'Windows PC'; return 'Passkey'; }
function describeAgent(ua?: string | null) { if (!ua) return 'Unknown device'; const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Device'; const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'browser'; return `${browser} on ${os}`; }
