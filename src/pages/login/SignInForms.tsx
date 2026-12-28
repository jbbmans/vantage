import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Building2, CreditCard, Fingerprint, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import { Button, Field, Input } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import type { LoginState } from './useLoginState';
import type { LoginActions } from './useLoginActions';

export function ConsentForm({ status, setConsented }: Pick<LoginState, 'status' | 'setConsented'>) {
  return (
    <div className="auth-form" role="region" aria-labelledby="consent-heading">
      <h2 id="consent-heading" className="text-sm font-semibold text-ink">Notice and consent</h2>
      <div className="max-h-72 overflow-y-auto whitespace-pre-line rounded-md border border-line bg-surface-2 p-3 text-xs leading-relaxed text-ink-2" tabIndex={0}>{status?.consent}</div>
      <Button type="button" variant="primary" size="lg" className="auth-submit" autoFocus onClick={() => { api.acceptConsent(); setConsented(true); }}>I agree</Button>
    </div>
  );
}

export function OrganizationSignIn({ status, busy, offline, organization, cac, owners, setMode }: Pick<LoginState, 'status' | 'busy' | 'setMode'>
  & Pick<LoginActions, 'organization' | 'cac'> & { offline: boolean; owners: boolean }) {
  return (
    <div className="auth-form">
      {status?.sso?.enabled && <Button type="button" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={offline} onClick={organization}><Building2 className="h-4 w-4" /> {status.sso.label}</Button>}
      {status?.cac?.enabled && <Button type="button" variant={status?.sso?.enabled ? 'outline' : 'primary'} size="lg" className={status?.sso?.enabled ? 'auth-passkey' : 'auth-submit'} loading={busy && !status?.sso?.enabled} disabled={offline || (busy && Boolean(status?.sso?.enabled))} onClick={cac}><CreditCard className="h-4 w-4" /> Sign in with your CAC</Button>}
      <p className="text-sm text-ink-3">
        {status?.cac?.enabled ? 'For your CAC, put your card in the reader first; your browser asks which certificate to use and for your PIN. ' : 'Your organization’s sign-in page opens, then brings you back here. '}
        {!owners && <button type="button" className="link" onClick={() => setMode('help')}>Need help?</button>}
      </p>
    </div>
  );
}

export function PasswordSignIn({ submitLogin, fieldErrors, form, set, passwordInput, setMode, status, owners, busy, offline, organization, passkey, cac }:
  Pick<LoginState, 'fieldErrors' | 'form' | 'set' | 'setMode' | 'status' | 'busy'> & Pick<LoginActions, 'submitLogin' | 'organization' | 'passkey' | 'cac'>
  & { passwordInput: React.JSX.Element; offline: boolean; owners: boolean }) {
  return (
    <form className="auth-form" onSubmit={(e) => { e.preventDefault(); submitLogin(); }}>
      <Field label="Username" error={fieldErrors.username}>
        <div className="auth-input-wrap" role="group" aria-label="Username controls"><UserRound /><Input aria-label="Username" autoFocus required autoComplete="username webauthn" spellCheck={false} autoCapitalize="none" value={form.username} onChange={set('username')} /></div>
      </Field>
      <Field label="Password" error={fieldErrors.password}>
        <div className="auth-input-wrap" role="group" aria-label="Password field"><LockKeyhole />{passwordInput}</div>
      </Field>
      <div className="auth-form-links">
        <button type="button" className="link" onClick={() => setMode('forgot')}>Forgot your password?</button>
        {status?.selfRegistration && !owners && <button type="button" className="link" onClick={() => setMode('register')}>Create an account</button>}
        {!owners && <button type="button" className="link" onClick={() => setMode('help')}>Need help?</button>}
      </div>
      <Button type="submit" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={offline}>
        Sign in <ArrowRight className="h-4 w-4" />
      </Button>
      <div className="auth-divider"><span>or continue with</span></div>
      {status?.sso?.enabled && <Button type="button" variant="outline" size="lg" className="auth-passkey" onClick={organization} disabled={busy || offline}><Building2 className="h-4 w-4" /> {status.sso.label}</Button>}
      <Button type="button" variant="outline" size="lg" className="auth-passkey" onClick={passkey} disabled={busy || offline}>
        <Fingerprint className="h-4 w-4" /> Sign in with a passkey
      </Button>
      {status?.cac?.enabled && <Button type="button" variant="outline" size="lg" className="auth-passkey" onClick={cac} disabled={busy || offline}><CreditCard className="h-4 w-4" /> Sign in with your CAC</Button>}
    </form>
  );
}

export function MfaForm({ submitMfa, form, set, setForm, setError, busy }: Pick<LoginState, 'form' | 'set' | 'setForm' | 'setError' | 'busy'> & Pick<LoginActions, 'submitMfa'>) {
  const [recovery, setRecovery] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const swapped = useRef(false);
  // The swap was asked for, so the new field takes focus on a phone too, where no field does by itself.
  useEffect(() => { if (swapped.current) field.current?.focus(); }, [recovery]);
  const swap = () => {
    swapped.current = true;
    setRecovery((current) => !current);
    setForm((current) => ({ ...current, code: '' }));
    setError('');
  };
  return (
    <form className="auth-form" onSubmit={(e) => { e.preventDefault(); submitMfa(); }}>
      {/* A recovery code holds letters, which a phone's number pad cannot type. Each field is its own element, so the phone changes keyboards. */}
      {recovery
        ? <Field key="recovery" label="Recovery code" hint="each works once"><Input ref={field} inputMode="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={form.code} onChange={set('code')} className="fig text-lg tracking-[0.15em]" /></Field>
        : <Field key="app" label="Code" hint="6 digits"><Input ref={field} autoFocus inputMode="numeric" autoComplete="one-time-code" spellCheck={false} value={form.code} onChange={set('code')} className="fig text-lg tracking-[0.3em]" /></Field>}
      <Button type="submit" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={form.code.replace(/\s/g, '').length < 6}><ShieldCheck className="h-4 w-4" /> Verify</Button>
      <p className="text-sm text-ink-3"><button type="button" className="link" onClick={swap}>{recovery ? 'Use the authenticator app' : 'Use a recovery code'}</button></p>
    </form>
  );
}
