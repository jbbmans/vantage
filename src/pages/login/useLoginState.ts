import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRefusal } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/toast';
import * as api from '@/lib/api';
import { resolveTheme, storedTheme } from '@/lib/theme';
import { useOnTime } from '@/components/AnnouncementBanner';
import type { SetupStatus } from '../../../shared/api/auth';
import { SSO_ERRORS } from './ssoErrors';
import type { LinkStatus, Mode } from './types';
import { useRanks } from './useRanks';

export function useLoginState(owners: boolean) {
  const qc = useQueryClient();
  const toast = useToast();
  const ranks = useRanks();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [statusAt, setStatusAt] = useState(0);
  const keepStatus = useCallback((s: SetupStatus) => {
    setStatus(s); setStatusAt(Date.now());
    // A device that never chose a palette shows the service's on its sign-in page (ADR-0078); one that did keeps its own.
    let stored: string | null = null;
    try { stored = localStorage.getItem('vantage.accent'); } catch { /* no storage: the service's */ }
    if (s.brand?.accent && !stored) document.documentElement.setAttribute('data-accent', s.brand.accent);
  }, []);
  const [statusError, setStatusError] = useState('');
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const path = window.location.pathname;
  const [mode, setMode] = useState<Mode>(() => (
    path.startsWith('/reset') && params.get('token') ? 'reset'
      : path.startsWith('/invite') && params.get('token') ? 'invite'
        : path.startsWith('/register') ? 'register'
          // /login?help opens the request form straight away; the security page links here with ?help=security.
          : path.startsWith('/login') && params.has('help') ? 'help'
            : 'login'
  ));
  const securityReport = params.get('help') === 'security';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => {
    const code = params.get('sso_error');
    return code ? SSO_ERRORS[code] || 'Organization sign-in did not finish. Try again.' : '';
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const card = useRef<HTMLDivElement>(null);
  // Focus goes to the first field to fix. A refusal that names no field is already said by the page's own alert.
  const refuse = useRefusal(card, () => undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const [moved, setMoved] = useState<{ to: Mode } | null>(null);
  /**
   * Another step, because someone pressed for it. What the last one was refused for goes with it. The control pressed
   * went too, so focus moves to the heading unless a field of the new form took it: none does on a touch screen.
   */
  const goTo = useCallback((to: Mode) => { setMode(to); setError(''); setFieldErrors({}); setMoved({ to }); }, []);
  useEffect(() => {
    if (moved && (!document.activeElement || document.activeElement === document.body)) heading.current?.focus();
  }, [moved]);
  const [showPassword, setShowPassword] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({
    username: '', password: '', first_name: '', last_name: '', middle_initial: '', rank_id: '', mos: '', email: '', unit_name: '', unit_short_name: '', setup_token: '', code: '', identifier: '', help_subject: '', help_body: '',
  });
  const [challenge, setChallenge] = useState('');
  const [tokenInfo, setTokenInfo] = useState<LinkStatus | null>(null);
  const [theme, setTheme] = useState(() => resolveTheme(storedTheme()));
  const [consented, setConsented] = useState(() => api.consentWasAccepted());
  // Until the notice is accepted, the forms behind it are not shown. The button pressed goes with it, as in goTo.
  const gated = Boolean(status?.consent) && !consented;
  const agree = () => { api.acceptConsent(); setConsented(true); setMoved({ to: mode }); };

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((current) => ({ ...current, [key]: e.target.value }));
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  useEffect(() => {
    // The shell this renders in is already kept out of search results; only the tab needs naming.
    document.title = 'Sign in | Vantage';
    if (params.has('sso_error')) {
      const rest = new URLSearchParams(params);
      rest.delete('sso_error');
      const query = rest.toString();
      window.history.replaceState(null, '', `${path}${query ? `?${query}` : ''}`);
    }

    api.setupStatus().then((s) => {
      keepStatus(s);
      if (s.needsSetup && mode === 'login' && !owners) setMode('setup');
    }).catch((e) => setStatusError(api.errorText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Announcements and maintenance planned ahead show and go on time here too: read again at the next start, and each
  // minute while the page is in view, so one withdrawn meanwhile goes (ADR-0053).
  const reloadStatus = useCallback(() => { api.setupStatus().then(keepStatus).catch(() => undefined); }, [keepStatus]);
  const { notices, nowMs: noticesAt } = useOnTime(status?.announcements, statusAt, reloadStatus);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') reloadStatus(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [reloadStatus]);

  // The server says of a spent link that it is spent. No answer says nothing about the link, so the page says that it
  // could not be checked, offers to look again, and leaves the form open: the server decides when it is sent.
  const [linkError, setLinkError] = useState('');
  const [checking, setChecking] = useState(false);
  const checkLink = useCallback((asked = false) => {
    const token = params.get('token') || '';
    if (!token || (mode !== 'reset' && mode !== 'invite')) return;
    setChecking(true);
    const looked = mode === 'reset' ? api.resetStatus(token).then(setTokenInfo) : api.inviteStatus(token).then((info) => {
      setTokenInfo(info);
      // What was typed while the link could not be checked stands. An address the invitation sets is the invitation's.
      if (info.valid) {
        setForm((current) => ({
          ...current,
          first_name: current.first_name || info.suggested.first_name || '',
          last_name: current.last_name || info.suggested.last_name || '',
          rank_id: current.rank_id || info.suggested.rank_id || '',
          email: info.email || current.email,
        }));
      }
    });
    // The control that asked again goes with the notice, so focus moves as it does for another step.
    looked.then(() => { setLinkError(''); if (asked) setMoved({ to: mode }); }, (e) => setLinkError(api.errorText(e))).finally(() => setChecking(false));
  }, [mode, params]);
  useEffect(() => { checkLink(); }, [checkLink]);

  return {
    qc, toast, ranks, status, keepStatus, statusError, setStatusError, params, path, mode, goTo, heading, securityReport, busy, setBusy, error, setError,
    fieldErrors, setFieldErrors, card, refuse, showPassword, setShowPassword, form, setForm, challenge, setChallenge, tokenInfo, linkError, checking, checkLink, theme, setTheme, consented, agree,
    gated, set, notices, noticesAt,
  };
}

export type LoginState = ReturnType<typeof useLoginState>;
