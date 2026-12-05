import { ArrowRight, Fingerprint, LockKeyhole, Moon, ShieldCheck, Sun } from 'lucide-react';
import { VERSION } from '@/lib/version';
import { LINKS, appHref, siteHref } from '@/lib/links';
import type { LoginState } from './useLoginState';

export function BrandPanel({ status }: Pick<LoginState, 'status'>) {
  return (
    <aside className="auth-brand-panel" aria-label="About Vantage">
      <div className="auth-brand-glow" aria-hidden />
      <a href={siteHref('/')} className="auth-panel-brand" aria-label="Vantage overview">
        <img src="/brand/mark-reversed.svg" alt="" width="28" height="28" />
        <span>VANTAGE</span>
      </a>
      <div className="auth-panel-copy">
        <p className="auth-panel-eyebrow">Performance and work management</p>
        <p className="auth-panel-title">Every action.<br /><span>A clearer picture.</span></p>
        <ul className="auth-panel-points">
          <li><ShieldCheck strokeWidth={1.75} aria-hidden /><span><b>Answerable</b>Every case history is sealed, and every change to a record is attributed.</span></li>
          <li><LockKeyhole strokeWidth={1.75} aria-hidden /><span><b>Private by default</b>Your record is yours; leaders see what you share, for their unit only.</span></li>
          <li><Fingerprint strokeWidth={1.75} aria-hidden /><span><b>Sign in your way</b>{status?.cac?.enabled ? 'CAC, passkeys and account security options, with sessions you can end.' : status?.sso?.enabled ? 'Organization sign-in and account security options, with sessions you can end.' : 'Passkeys and authenticator codes, with sessions you can end.'}</span></li>
        </ul>
      </div>
    </aside>
  );
}

export function AuthTopBar({ owners, theme, toggleTheme }: Pick<LoginState, 'theme'> & { owners: boolean; toggleTheme: () => void }) {
  return (
    <header className="auth-topbar">
      <a href={owners ? appHref('/') : siteHref('/')} className="auth-top-brand" aria-label={owners ? 'Open the Vantage app' : 'Vantage overview'}>
        <img src="/mark.svg" alt="" />
        <span>VANTAGE</span>
      </a>
      <div className="auth-top-actions">
        {owners
          ? <a href={appHref('/')} className="auth-overview-link">Open the app <ArrowRight /></a>
          : LINKS.publicSite ? <a href={siteHref('/display')} className="auth-overview-link">About Vantage <ArrowRight /></a> : null}
        <button type="button" onClick={toggleTheme} className="auth-theme" aria-label="Toggle theme">
          {theme === 'dark' ? <Sun /> : <Moon />}
        </button>
      </div>
    </header>
  );
}

export function TrustLine() {
  return (
    <div className="auth-trustline">
      <a href={siteHref('/security')}><ShieldCheck /> How it is secured</a>
      <i />
      <a href={siteHref('/privacy')}>Privacy</a>
      <i />
      <span>Vantage v{VERSION}</span>
    </div>
  );
}
