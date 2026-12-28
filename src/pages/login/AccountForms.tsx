import { ArrowRight, KeyRound, LifeBuoy, Mail } from 'lucide-react';
import { Button, Field, Input, Select, Textarea } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { passwordProblem, MIN_PASSWORD_LENGTH } from '../../../shared/password';
import { PasswordMeter } from './PasswordMeter';
import type { LoginState } from './useLoginState';
import type { LoginActions } from './useLoginActions';

export function AccountForm({
  mode, submitSetup, submitRegister, submitInvite, tokenInfo, goTo, status, fieldErrors, form, set, ranks, setForm, passwordInput, gated, busy,
}: Pick<LoginState, 'mode' | 'tokenInfo' | 'goTo' | 'status' | 'fieldErrors' | 'form' | 'set' | 'ranks' | 'setForm' | 'gated' | 'busy'>
  & Pick<LoginActions, 'submitSetup' | 'submitRegister' | 'submitInvite'> & { passwordInput: React.JSX.Element }) {
  const rankOptions = [{ value: '__none', label: 'No rank yet' }, ...ranks.map((rank) => ({ value: rank.id, label: `${rank.abbr} · ${rank.name}` }))];
  const RankSelect = <Select aria-label="Rank" value={form.rank_id || '__none'} onValueChange={(value) => setForm((current) => ({ ...current, rank_id: value === '__none' ? '' : value }))} options={rankOptions} />;
  return (
    <form className="auth-form" onSubmit={(e) => { e.preventDefault(); (mode === 'setup' ? submitSetup : mode === 'register' ? submitRegister : submitInvite)(); }}>
      {mode === 'invite' && tokenInfo && !tokenInfo.valid && <div className="auth-notice error compact">This invitation is invalid or has expired. Ask your leader for a new one.</div>}
      {mode === 'invite' && tokenInfo?.valid && <div className="auth-notice accent compact">Already use Vantage? <button type="button" className="link" onClick={() => goTo('login')}>Sign in to accept it</button> with the account you have, so your record and history stay together.</div>}
      {mode === 'setup' && status?.requiresSetupToken && <Field label="Deployment setup token" hint="from the server environment" error={fieldErrors.setup_token}><Input autoFocus value={form.setup_token} onChange={set('setup_token')} autoComplete="off" /></Field>}
      <div className="auth-two-col">
        <Field label="First name" required error={fieldErrors.first_name}><Input value={form.first_name} onChange={set('first_name')} autoComplete="given-name" /></Field>
        <Field label="Last name" required error={fieldErrors.last_name}><Input value={form.last_name} onChange={set('last_name')} autoComplete="family-name" /></Field>
        <Field label="Rank" error={fieldErrors.rank_id}>{RankSelect}</Field>
        <Field label="MOS" error={fieldErrors.mos}><Input value={form.mos} onChange={set('mos')} placeholder="3451" /></Field>
      </div>
      <Field label="Username" required hint="letters, numbers, dot, dash, underscore" error={fieldErrors.username}><Input value={form.username} onChange={set('username')} autoComplete="username" autoCapitalize="none" spellCheck={false} /></Field>
      <Field label="Email" hint={mode === 'invite' && tokenInfo?.email ? 'set by the invitation' : 'optional; used for reset links and the weekly digest'} error={fieldErrors.email}><Input type="email" spellCheck={false} value={form.email} onChange={set('email')} autoComplete="email" disabled={mode === 'invite' && Boolean(tokenInfo?.email)} /></Field>
      <Field label="Password" required hint={`${MIN_PASSWORD_LENGTH}+ characters`} error={fieldErrors.password}>{passwordInput}</Field>
      <PasswordMeter value={form.password} />
      {!gated && mode === 'setup' && (
        <div className="auth-two-col auth-unit-fields">
          <Field label="First unit" required hint="you will lead it" error={fieldErrors.unit_name}><Input value={form.unit_name} onChange={set('unit_name')} placeholder="Comptroller, MCB Quantico" /></Field>
          <Field label="Short name" error={fieldErrors.unit_short_name}><Input value={form.unit_short_name} onChange={set('unit_short_name')} placeholder="G-8" /></Field>
        </div>
      )}
      <Button type="submit" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={Boolean(passwordProblem(form.password)) || !form.username || !form.first_name || !form.last_name || (mode === 'invite' && tokenInfo?.valid === false)}>
        {mode === 'setup' ? 'Create Lead Vantage Administrator account' : mode === 'register' ? 'Create account' : 'Join and sign in'} <ArrowRight className="h-4 w-4" />
      </Button>
    </form>
  );
}

export function ForgotForm({ submitForgot, form, set, fieldErrors, status, busy, goTo }: Pick<LoginState, 'form' | 'set' | 'fieldErrors' | 'status' | 'busy' | 'goTo'> & Pick<LoginActions, 'submitForgot'>) {
  return (
    <form className="auth-form" onSubmit={(e) => { e.preventDefault(); submitForgot(); }}>
      <Field label="Username or email" error={fieldErrors.identifier}><Input autoFocus value={form.identifier} onChange={set('identifier')} autoCapitalize="none" /></Field>
      {status && !status.emailEnabled && <p className="text-xs text-ink-3">Email is off on Vantage right now. Ask Vantage support through Need help? and they can set you a temporary password.</p>}
      <Button type="submit" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={!form.identifier}><Mail className="h-4 w-4" /> Send reset link</Button>
      <p className="text-sm text-ink-3">Still stuck? <button type="button" className="link" onClick={() => goTo('help')}>Ask for help</button></p>
    </form>
  );
}

export function HelpForm({ submitHelp, form, set, fieldErrors, securityReport, setForm, busy, offline }:
  Pick<LoginState, 'form' | 'set' | 'fieldErrors' | 'securityReport' | 'setForm' | 'busy'> & Pick<LoginActions, 'submitHelp'> & { offline: boolean }) {
  return (
    <form className="auth-form" onSubmit={(e) => { e.preventDefault(); submitHelp(); }}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name"><Input autoFocus value={form.first_name} onChange={set('first_name')} autoComplete="given-name" /></Field>
        <Field label="Last name"><Input value={form.last_name} onChange={set('last_name')} autoComplete="family-name" /></Field>
      </div>
      <Field label="Your email" hint="where the answer goes" error={fieldErrors.requester_email}><Input type="email" required value={form.email} onChange={set('email')} autoComplete="email" autoCapitalize="none" spellCheck={false} /></Field>
      <Field label="What is wrong" error={fieldErrors.subject}><Input value={form.help_subject} onChange={set('help_subject')} maxLength={200} placeholder={securityReport ? 'Security vulnerability report' : 'I cannot sign in'} /></Field>
      <Field label="What happened" hint="what you tried, and what it said" error={fieldErrors.body}><Textarea rows={4} required value={form.help_body} maxLength={8000} onChange={(e) => setForm((current) => ({ ...current, help_body: e.target.value }))} /></Field>
      <Button type="submit" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={!form.email.trim() || !form.help_body.trim() || offline}><LifeBuoy className="h-4 w-4" /> Send request</Button>
    </form>
  );
}

export function ResetForm({ submitReset, noPassword, tokenInfo, fieldErrors, passwordInput, form, busy }:
  Pick<LoginState, 'tokenInfo' | 'fieldErrors' | 'form' | 'busy'> & Pick<LoginActions, 'submitReset' | 'noPassword'> & { passwordInput: React.JSX.Element }) {
  // Where passwords are off the server takes none, however good the link: there is no form to fill in, no new link to ask
  // for, and no sign-in details a leader could send.
  if (noPassword) {
    return (
      <div className={cn('auth-notice compact', tokenInfo?.valid === false && 'error')}>
        <span>{tokenInfo?.valid === false && 'This link is invalid, has expired, or was already used. '}Passwords are off here: choose “Back to sign in” for the way to sign in.</span>
      </div>
    );
  }
  return (
    <form className="auth-form" onSubmit={(e) => { e.preventDefault(); submitReset(); }}>
      {tokenInfo && !tokenInfo.valid && <div className="auth-notice error compact">This link is invalid, has expired, or was already used. Request a new one with “Forgot your password?”, or ask your leader to send your sign-in details again.</div>}
      {tokenInfo?.username && <Field label="Username" hint="yours to keep"><Input value={tokenInfo.username} readOnly autoComplete="username" spellCheck={false} className="mono" /></Field>}
      <Field label={tokenInfo?.purpose === 'sign_in' ? 'Password' : 'New password'} hint={`${MIN_PASSWORD_LENGTH}+ characters`} error={fieldErrors.password}>{passwordInput}</Field>
      <PasswordMeter value={form.password} />
      <Button type="submit" variant="primary" size="lg" className="auth-submit" loading={busy} disabled={Boolean(passwordProblem(form.password)) || tokenInfo?.valid === false}><KeyRound className="h-4 w-4" /> Set password and sign in</Button>
    </form>
  );
}
