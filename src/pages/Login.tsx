import { ArrowLeft, Eye, EyeOff, WifiOff } from 'lucide-react';
import { Button, Input } from '@/components/ui/primitives';
import * as api from '@/lib/api';
import { cn } from '@/lib/utils';
import { NoticeList } from '@/components/AnnouncementBanner';
import { Mark } from '@/components/Logo';
import { appHref } from '@/lib/links';
import { AuthTopBar, BrandPanel, TrustLine } from './login/AuthFrame';
import { ConsentForm, MfaForm, OrganizationSignIn, PasswordSignIn } from './login/SignInForms';
import { AccountForm, ForgotForm, HelpForm, ResetForm } from './login/AccountForms';
import { useLoginState } from './login/useLoginState';
import { useLoginActions } from './login/useLoginActions';
import type { Mode } from './login/types';

/**
 * The sign-in screen of the application, of the Unit Manager console (variant="console", for the people who hold a Unit
 * Instance's roles) or of the Vantage Administrator console (variant="admin", for Vantage staff).
 */
export default function Login({ serverError, onRetry, variant = 'app' }: { serverError: string | null; onRetry: () => void; variant?: 'app' | 'console' | 'admin' }) {
  const owners = variant !== 'app';
  const faceName = variant === 'admin' ? 'Vantage Administrator console' : 'Unit Manager console';
  const loginState = useLoginState(owners);
  const {
    ranks, status, keepStatus, statusError, setStatusError, mode, goTo, heading: headingRef, securityReport, busy, error, setError, fieldErrors, card, showPassword, setShowPassword,
    form, setForm, tokenInfo, linkError, checking, checkLink, theme, agree, gated, set, notices, noticesAt,
  } = loginState;
  const {
    noPassword, submitLogin, submitMfa, submitSetup, submitRegister, submitForgot, submitHelp, submitReset, submitInvite, cac, organization, passkey, toggleTheme,
  } = useLoginActions(loginState);

  const offline = typeof navigator !== 'undefined' && !navigator.onLine;

  const heading: Record<Mode, [string, string, string]> = {
    login: variant === 'admin' ? ['Vantage Administrator console', 'Sign in', 'For Vantage staff. Commands sign in to the app or their Unit Manager console.']
      : owners ? ['Unit Manager console', 'Sign in', 'For authorized Unit Instance managers and Fire Team Leaders. Everyone else signs in to the app.'] : ['Welcome back', 'Sign in', 'Continue to your Vantage workspace.'],
    mfa: ['Secure sign-in', 'Second step', 'Enter the six-digit code from your authenticator app, or a recovery code.'],
    setup: ['First launch', 'Set up Vantage', 'Create the first Lead Vantage Administrator account and the first Unit Instance. This only happens once.'],
    register: ['Join Vantage', 'Create your account', 'Then join your unit with a join code or invitation from your leader.'],
    forgot: ['Account recovery', 'Reset your password', 'Enter your username or email. If email is configured, a one-time link follows.'],
    reset: noPassword ? ['Account recovery', 'Passwords are off', 'This link was made to choose a password, and Vantage does not use one here.']
      : tokenInfo?.purpose === 'sign_in'
      ? ['Welcome to Vantage', 'Choose your password', `You sign in as ${tokenInfo.username}. Choose a password to finish; you are signed in as soon as it is saved.`]
      : ['Account recovery', 'Choose a new password', tokenInfo?.email ? `Resetting the account for ${tokenInfo.email}.` : 'This link works once and expires after 30 minutes.'],
    help: ['Account recovery', 'Ask for help', 'Tell the people who run Vantage here what is wrong. You need no account to ask, and nobody will ever ask for your password.'],
    invite: ['Your invitation', 'Accept your invitation', `${tokenInfo?.unit ? `${tokenInfo.invitedBy || 'A leader'} invited you to ${tokenInfo.unit}. ` : ''}${noPassword ? 'Sign in to accept it.' : 'New to Vantage? Create your account below.'}`],
  };

  const passwordInput = (
    <div className="auth-password-wrap" role="group" aria-label="Password controls">
      <Input
        aria-label="Password"
        type={showPassword ? 'text' : 'password'}
        required
        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
        value={form.password}
        onChange={set('password')}
      />
      <button type="button" className="auth-eye" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
        {showPassword ? <EyeOff /> : <Eye />}
      </button>
    </div>
  );

  return (
    <div className="auth-page">
      <BrandPanel status={status} />

      <div className="auth-side">
      <AuthTopBar owners={owners} theme={theme} toggleTheme={toggleTheme} />

      <main className="auth-stage">
        <section className="auth-shell" aria-labelledby="auth-heading">
          {/* The lockup shows when the service named itself or uploaded its own mark (ADR-0078); otherwise the panel beside says it all. */}
          <div className={cn('auth-brand-lockup', !(status?.displayName && status.displayName !== 'Vantage') && !status?.brand?.mark && 'auth-brand-lockup-default')}>
            <div className={cn('auth-mark-wrap', status?.brand?.mark && 'auth-mark-wrap-image')}>{status?.brand?.mark ? <img src={`/api/brand/mark?v=${status.brand.mark}`} alt="" className="h-10 w-auto max-w-[10rem] object-contain" /> : <Mark size={40} />}</div>
            <p>{status?.displayName && status.displayName !== 'Vantage' ? status.displayName : 'Vantage'}</p>
            <span>{owners ? faceName : status?.displayName && status.displayName !== 'Vantage' ? 'Powered by Vantage' : 'Performance · Productivity · Readiness'}</span>
          </div>

          <div ref={card} className="auth-card">
            {mode !== 'login' && mode !== 'setup' && (
              <button type="button" onClick={() => goTo('login')} className="auth-back">
                <ArrowLeft /> Back to sign in
              </button>
            )}

            <div className="auth-heading-block">
              <p className="auth-eyebrow">{heading[mode][0]}</p>
              <h1 id="auth-heading" ref={headingRef} tabIndex={-1} className="outline-none">{heading[mode][1]}</h1>
              <p>{heading[mode][2]}</p>
            </div>

            {/* The service's standing message, as its Vantage Administrators wrote it: text, its line breaks kept. */}
            {status?.signInMessage && mode !== 'mfa' && (
              <div className="auth-notice" data-sign-in-message><span className="whitespace-pre-line break-words">{status.signInMessage}</span></div>
            )}
            {status?.hostingNotice && mode !== 'mfa' && <div className="auth-notice" data-hosting-notice>{status.hostingNotice}</div>}
            <NoticeList notices={notices} nowMs={noticesAt} variant="auth" />
            {owners && status?.needsSetup && <div className="auth-notice accent">Vantage is not set up yet. <a className="link" href={appHref('/setup')}>Set it up in the app</a>, then come back here.</div>}
            {/* Always on the page, so a screen reader hears it when scheduled maintenance closes the service while it is open. */}
            <div aria-live="polite">
              {status?.maintenance && <div className="auth-notice warn">{status.maintenanceNotice?.message ?? 'Vantage is in maintenance.'} Only Vantage staff can sign in right now.</div>}
            </div>
            {(serverError || statusError) && (
              <div className="auth-notice error">
                <WifiOff /><span>{serverError || statusError}</span>
                <Button size="xs" onClick={() => { setStatusError(''); onRetry(); api.setupStatus().then(keepStatus).catch((e) => setStatusError(api.errorText(e))); }}>Retry</Button>
              </div>
            )}
            {api.signOutPending() && <div role="status" className="auth-notice warn compact">You are signed out on this device. Vantage could not reach the server to end your session there. It ends it as soon as the connection returns, and the session ends on its own once idle.</div>}
            {error && <div role="alert" className="auth-notice error compact">{error}</div>}

            {!gated && linkError && (mode === 'invite' || (mode === 'reset' && !noPassword)) && (
              <div role="alert" className="auth-notice error">
                <WifiOff /><span>This link could not be checked. {linkError}</span>
                <Button size="xs" loading={checking} onClick={() => checkLink(true)}>Retry</Button>
              </div>
            )}

            {gated && <ConsentForm status={status} agree={agree} />}

            {!gated && (mode === 'login' || mode === 'invite') && noPassword && (
              <OrganizationSignIn status={status} busy={busy} offline={offline} organization={organization} cac={cac} owners={owners} goTo={goTo} />
            )}

            {!gated && mode === 'login' && !noPassword && (
              <PasswordSignIn
                submitLogin={submitLogin} fieldErrors={fieldErrors} form={form} set={set} passwordInput={passwordInput} goTo={goTo} status={status} owners={owners}
                busy={busy} offline={offline} organization={organization} passkey={passkey} cac={cac}
              />
            )}

            {!gated && mode === 'mfa' && (
              <MfaForm submitMfa={submitMfa} form={form} set={set} setForm={setForm} setError={setError} busy={busy} />
            )}

            {!gated && (mode === 'setup' || mode === 'register' || (mode === 'invite' && !noPassword)) && (
              <AccountForm
                mode={mode} submitSetup={submitSetup} submitRegister={submitRegister} submitInvite={submitInvite} tokenInfo={tokenInfo} goTo={goTo}
                status={status} fieldErrors={fieldErrors} form={form} set={set} ranks={ranks} setForm={setForm} passwordInput={passwordInput} gated={gated} busy={busy}
              />
            )}

            {!gated && mode === 'forgot' && (
              <ForgotForm submitForgot={submitForgot} form={form} set={set} fieldErrors={fieldErrors} status={status} busy={busy} goTo={goTo} />
            )}

            {!gated && mode === 'help' && (
              <HelpForm submitHelp={submitHelp} form={form} set={set} fieldErrors={fieldErrors} securityReport={securityReport} setForm={setForm} busy={busy} offline={offline} />
            )}

            {!gated && mode === 'reset' && (
              <ResetForm submitReset={submitReset} noPassword={noPassword} tokenInfo={tokenInfo} fieldErrors={fieldErrors} passwordInput={passwordInput} form={form} busy={busy} />
            )}
          </div>

          <TrustLine />
        </section>
      </main>
      </div>
    </div>
  );
}
