/** Why an organization sign-in came back without a session; the server sends the code, not the words. */
export const SSO_ERRORS: Record<string, string> = {
  oidc_unlinked: 'Your organization account is not linked to a Vantage account here. Ask your unit leader or Vantage support to add you, then sign in again.',
  oidc_conflict: 'That Vantage account is already linked to a different organization account. Ask Vantage support to check it.',
  oidc_card_bound: 'That Vantage account also signs in with a card, and your organization did not confirm the same DoD ID. Sign in with your card, or ask Vantage support to check it.',
  oidc_inactive: 'That Vantage account is turned off. Ask your unit leader or Vantage support.',
  oidc_denied: 'Your organization did not sign you in. Try again, or ask your help desk.',
  oidc_expired: 'The sign-in took too long. Try again.',
  oidc_state: 'That sign-in was already used or has expired. Start again.',
  oidc_browser: 'That sign-in was started in a different browser, or on another Vantage address. Start again from here.',
  credentials_changed: 'Your account changed while you were signing in. Sign in again.',
  oidc_bad_token: 'Your organization’s answer could not be verified, so you were not signed in. If this keeps happening, tell Vantage support.',
  oidc_unreachable: 'Your organization’s sign-in service could not be reached. Try again in a minute.',
  oidc_misconfigured: 'Organization sign-in is not set up correctly here. Tell Vantage support.',
  consent_required: 'Read and accept the notice first.',
  maintenance: 'Vantage is in maintenance, and new accounts are made again once it ends. Try again then.',
  console_owners_only: 'This console is not for your account. Sign in to the app instead.',
  throttled: 'Too many sign-in attempts. Wait a few minutes and try again.',
};
