import { startAuthentication } from '@simplewebauthn/browser';
import * as api from '@/lib/api';
import { keys } from '@/lib/queries';
import { applyTheme } from '@/lib/theme';
import type { LoginState } from './useLoginState';

export function useLoginActions({
  qc, toast, status, params, path, mode, goTo, securityReport, setBusy, setError, setFieldErrors, refuse, form, setForm, challenge, setChallenge, theme, setTheme,
  consented,
}: LoginState) {
  // An invitation stays in the address through sign-in, so an existing account lands on it and accepts it (ADR-0009).
  const inviteToken = path.startsWith('/invite') ? params.get('token') : null;
  const finish = () => {
    qc.invalidateQueries({ queryKey: keys.me });
    const authPath = ['/login', '/register', '/reset', '/invite', '/setup'].some((p) => path.startsWith(p));
    const accepted = mode === 'invite' && !noPassword;
    window.history.replaceState(null, '', inviteToken && !accepted ? `/invite?token=${encodeURIComponent(inviteToken)}` : authPath ? '/' : `${window.location.pathname}${window.location.search}`);
  };

  const fail = (e: unknown) => {
    const err = e as api.ApiError;
    const message = err.fieldErrors && Object.keys(err.fieldErrors).length ? 'Check the highlighted fields.' : api.errorText(e);
    setError(message);
    setFieldErrors(err.fieldErrors || {});
    refuse(message);
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    setFieldErrors({});
    try { await fn(); } catch (e) { fail(e); } finally { setBusy(false); }
  };

  /** The second step, with nothing in its field: a code refused at an earlier sign-in is not offered again. */
  const askForCode = (of: string) => {
    setChallenge(of);
    setForm((current) => ({ ...current, code: '' }));
    goTo('mfa');
  };
  const submitLogin = () => run(async () => {
    const result = await api.login(form.username, form.password);
    if (result.ok) finish();
    else if (result.mfa === 'totp') {
      askForCode(result.challenge);
    }
  });
  const submitMfa = () => run(async () => { await api.loginMfa(challenge, form.code); finish(); });
  const submitSetup = () => run(async () => {
    await api.runSetup({ ...form, email: form.email || null, rank_id: form.rank_id || null, mos: form.mos || null, middle_initial: form.middle_initial || null, unit_short_name: form.unit_short_name || null });
    finish();
  });
  const submitRegister = () => run(async () => {
    await api.register({ username: form.username, password: form.password, first_name: form.first_name, last_name: form.last_name, middle_initial: form.middle_initial || null, rank_id: form.rank_id || null, mos: form.mos || null, email: form.email || null });
    finish();
  });
  const submitForgot = () => run(async () => {
    const result = await api.forgotPassword(form.identifier);
    toast.info(result.emailEnabled ? 'If that account has an email on file, a reset link is on its way.' : 'Email is off on Vantage right now. Ask Vantage support through Need help? for a temporary password.');
    goTo('login');
  });
  const submitHelp = () => run(async () => {
    await api.askForHelp({ subject: form.help_subject.trim() || (securityReport ? 'Security vulnerability report' : 'I cannot sign in'), body: form.help_body, category: securityReport ? 'bug' : 'sign_in', requester_name: [form.first_name, form.last_name].filter(Boolean).join(' ') || undefined, requester_email: form.email.trim() });
    toast.success(`Your request is in. Someone who runs Vantage here will write to ${form.email.trim()}.`);
    setForm((current) => ({ ...current, help_subject: '', help_body: '' }));
    goTo('login');
  });
  const submitReset = () => run(async () => {
    const result = await api.resetPassword(params.get('token') || '', form.password);
    if (!result.ok && result.mfa === 'totp') {
      askForCode(result.challenge);
    } else finish();
  });
  const submitInvite = () => run(async () => {
    await api.acceptInvite({ token: params.get('token') || '', username: form.username, password: form.password, first_name: form.first_name, last_name: form.last_name, rank_id: form.rank_id || null, mos: form.mos || null, email: form.email || undefined });
    finish();
  });
  const cac = () => run(async () => { await api.cacLogin(); finish(); });
  // A full-page trip to the organization's sign-in page and back; the notice, if any, was accepted here first.
  const organization = () => {
    const query = new URLSearchParams();
    if (consented) query.set('consent', '1');
    if (!/^\/(login|register|reset|invite|setup)(\/|$)/.test(path)) query.set('return', `${path}${window.location.search}`);
    else if (inviteToken) query.set('return', `/invite?token=${encodeURIComponent(inviteToken)}`);
    setBusy(true);
    const qs = query.toString();
    window.location.assign(`/api/auth/oidc/start${qs ? `?${qs}` : ''}`);
  };
  const noPassword = Boolean(status?.cac?.exclusive || status?.sso?.exclusive);
  const passkey = () => run(async () => {
    const { options, key } = await api.passkeyOptions(form.username || undefined);
    let response;
    try {
      response = await startAuthentication({ optionsJSON: options });
    } catch (e) {
      throw new Error((e as Error).name === 'NotAllowedError' ? 'Passkey prompt was cancelled.' : (e as Error).message, { cause: e });
    }
    await api.passkeyVerify(key, response);
    finish();
  });

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyTheme(next);
  };

  return { noPassword, submitLogin, submitMfa, submitSetup, submitRegister, submitForgot, submitHelp, submitReset, submitInvite, cac, organization, passkey, toggleTheme };
}

export type LoginActions = ReturnType<typeof useLoginActions>;
