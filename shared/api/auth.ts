/**
 * What the sign-in routes answer (server/routes/auth.ts): the sign-in page's first read, each way of opening a session,
 * the step-up for a sensitive change, and the reset and invitation links. Types only.
 */
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server';
import type { LiveNotices } from '../announcements.ts';
import type { Brand } from '../branding.ts';

/** How this instance is entered, and what it tells everyone before they sign in. */
export interface SetupStatus {
  accessMode: 'accounts' | 'demo';
  needsSetup: boolean;
  requiresSetupToken: boolean;
  selfRegistration: boolean;
  cac: { enabled: boolean; exclusive: boolean };
  /** Sign-in through the organization's identity provider (Entra ID and the like). */
  sso: { enabled: boolean; label: string; exclusive: boolean };
  emailEnabled: boolean;
  displayName: string;
  /** The service's standing message above the sign-in form, in plain text with its line breaks; null for none. */
  signInMessage: string | null;
  /**
   * What may be entered here, on a deployment that is not MCEN's (17 December audit, H3): commercial hosting holds no
   * CUI until the command approves it. Null on MCEN.
   */
  hostingNotice: string | null;
  /** The service's brand (ADR-0078), for the sign-in page: its palette where the device has none, and its mark. */
  brand: Brand;
  /** The service's announcements and maintenance planned ahead, each with its end (ADR-0053). */
  announcements: LiveNotices;
  maintenance: boolean;
  /** What everyone is told while maintenance is on, and when it should end (ADR-0011); null while it is off. */
  maintenanceNotice: { message: string; until: string | null } | null;
  /** A notice the person must accept before any sign-in, such as the DoD Notice and Consent Banner. */
  consent: string | null;
}

/** A session opened: when it lapses if left idle, and whether the password must be changed first. */
export interface SignedIn {
  ok: true;
  /** Sent as a Date, so it arrives as its ISO string. */
  expires: string;
  mustChangePassword: boolean;
  /** The session token itself, sent only to the test suite. */
  token?: string;
}

/** The password was right and a second factor is on: the challenge the code is sent with. */
export interface MfaChallenge { ok: false; mfa: 'totp'; challenge: string }

/** A password sign-in, or a reset link's: signed in, or one step from it. */
export type PasswordSignIn = SignedIn | MfaChallenge;

/** What the browser asks the passkey with, and the key its answer is sent back under. */
export interface PasskeyOptions { options: PublicKeyCredentialRequestOptionsJSON; key: string }

/** A sensitive change is confirmed until this time. */
export interface StepUp { ok: true; until: string }

/** The same answer whether or not the account exists; it says only whether email is on. */
export interface ForgotPassword { ok: true; emailEnabled: boolean }

/** A reset link looked at before it is used. A sign-in link (ADR-0009) also names its account and when it lapses. */
export interface ResetStatus {
  valid: boolean;
  /** The address the link went to, masked. */
  email: string | null;
  purpose?: 'sign_in';
  username?: string;
  expiresAt?: string;
}

/**
 * What a leader's invitation carries for the person it brings in (POST /org/units/:unitId/invites). One sent to an account
 * by its username (POST /org/units/:unitId/members/by-username) carries that, and no name for someone outside the Unit Instance.
 * `revoked` marks one that was ended before anyone accepted it.
 */
export interface InvitePayload {
  unit_id: string; role_id: string | null; billet: string | null; username?: string;
  first_name: string | null; last_name: string | null; rank_id: string | null; revoked?: boolean;
}

/** An invitation link looked at before it is accepted. */
export type InviteStatus =
  | { valid: false }
  | { valid: true; email: string | null; unit: string | null; invitedBy: string | null; suggested: InvitePayload };

/** An invitation accepted into the account already signed in (ADR-0009). */
export interface InviteClaimed { ok: true; unit_id: string; unit_name: string; primary: boolean }
