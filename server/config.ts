import { isAbsolute, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { parseAllowedDomains } from './lib/recipientDomains.ts';
import { pdfDraws } from './lib/winAnsi.ts';
import { lettersApart } from '../shared/plainForms.ts';
import type { DeploymentProfile, InstanceTopology } from '../shared/api/platform.ts';
import { AI_DEFAULT_MODEL } from '../shared/aiModels.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export type AccessMode = 'accounts' | 'demo';

export type { DeploymentProfile, InstanceTopology };

export interface DeploymentConfig {
  profile: DeploymentProfile;
  /** True when VANTAGE_DEPLOYMENT_PROFILE was not set and the profile was inferred from NODE_ENV. */
  inferred: boolean;
  topology: InstanceTopology;
  /** Whether the public marketing site (/, /about, /display, sitemap.xml, llms.txt) is served. Never on MCEN. */
  publicSite: boolean;
}

export interface DemoConfig {
  /** How long a visitor's workspace lasts before it is removed. */
  ttlHours: number;
  maxWorkspaces: number;
}

export interface AppConfig {
  production: boolean;
  test: boolean;
  deployment: DeploymentConfig;
  accessMode: AccessMode;
  demo: DemoConfig;
  port: number;
  databasePath: string;
  /**
   * Where each face of Vantage lives: the public site, the application, and the Unit Manager console. One address
   * serves all three unless the deployment names separate ones (VANTAGE_SITE_URL, _APP_URL, _CONSOLE_URL).
   */
  urls: { site: string; app: string; console: string; admin: string };
  rpId: string;
  secret: string;
  /** Secrets this instance ran with before VANTAGE_SECRET, kept for one start so stored values can be re-sealed. */
  previousSecrets: string[];
  setupToken: string;
  operatorUsernames: string[];
  timezone: string;
  trustProxy: boolean | number | string;
  /** "cloudflare": take CF-Connecting-IP, but only from a peer inside Cloudflare's published ranges. */
  clientIp: 'proxy' | 'cloudflare';
  /** Idle limits follow the Application Security and Development STIG: 15 minutes, and 10 for Vantage staff. */
  sessions: { idleMinutes: number; operatorIdleMinutes: number; absoluteHours: number; maxActive: number; sudoMinutes: number };
  limits: { mutationsPer15Minutes: number; registrationsPer15Minutes: number; consoleReadsPer15Minutes: number; maxRecordsPerUser: number; maxDatabaseBytes: number };
  attachments: { enabled: boolean; maxBytes: number; maxPerRecord: number; allowedTypes: string[] };
  intake: { enabled: boolean; maxBytes: number; maxBytesPerUser: number; maxRows: number; maxColumns: number; retainDays: number; scannerCommand: string | null; clamd: string | null; scanRequired: boolean };
  /** A person's import of their own records (ADR-0019): the largest file, and how long one waits unreviewed before its bytes go. */
  recordImports: { maxBytes: number; stagedHours: number };
  ai: {
    enabled: boolean; apiKey: string; baseUrl: string; models: string[]; defaultModel: string; maxOutputTokens: number; timeoutMs: number;
    requestsPerMinute: number; perUserRequestsPerMinute: number; dailyTokenBudget: number; perUserDailyTokens: number;
  };
  email: {
    provider: 'none' | 'resend' | 'smtp' | 'direct' | 'memory'; from: string; replyTo: string; resendApiKey: string; smtpUrl: string; dkimSelector: string; helo: string; directRoute: string; resendUrl: string; allowPrivate: boolean;
    /** Mail to the relay only over TLS 1.2 or later, to a certificate that checks: the MCEN profile (ADR-0040). */
    requireTls: boolean;
    /**
     * The domains mail may go to (VANTAGE_EMAIL_ALLOWED_DOMAINS, ADR-0048), each `usmc.mil` or `*.usmc.mil`; null for
     * every domain. A recipient outside it is refused and audited at the mailer.
     */
    allowedDomains: string[] | null;
    /**
     * Tests only (VANTAGE_EMAIL_TEST_RELAY_CA): a PEM file the relay's certificate is also checked against when files go
     * by email, so a test relay with its own certificate can stand in for the enterprise one. Empty everywhere else.
     */
    relayTestCa: string;
  };
  /**
   * The MARADMIN feed. `fetchPages` lets a sync also read a message's own page on the feed's host for its text when the
   * feed carried none, a second kind of outbound request, off unless a deployment turns it on (ADR-0068).
   */
  maradmins: { enabled: boolean; refreshMinutes: number; source: string; fetchPages: boolean; pagesPerSync: number };
  /** How the public page presents itself to search engines. */
  search: {
    /** Tokens for the meta tags Google Search Console and Bing Webmaster Tools use to confirm ownership. */
    googleVerification: string; bingVerification: string;
    /** Tell IndexNow engines (Bing and so Edge, DuckDuckGo and Yahoo; Yandex; Seznam; Naver) when the public page changes. */
    indexNow: boolean; indexNowEndpoint: string;
  };
  /** Where security.txt sends a vulnerability report first: a mailto: or https: address, or null for the request form only. */
  securityContact: string | null;
  /**
   * The Privacy Act statement the deployment shows beside a Marine's statistics and prints on their export
   * (VANTAGE_PRIVACY_ACT_STATEMENT, ADR-0051): plain text the command supplies, or null to show none. Vantage writes no
   * statement of its own.
   */
  privacyActStatement: string | null;
  m365: { clientId: string; clientSecret: string; tenant: string; redirectUri: string; endpointOverride: string | null };
  selfRegistration: boolean;
  /**
   * Procedure work closes without its outcome verified (VANTAGE_CLOSE_WITHOUT_PROOF): Done is a click, as on any case. Off
   * by default, and refused on MCEN, where procedure work closes on verified evidence.
   */
  closeWithoutProof: boolean;
  cac: CacConfig;
  audit: AuditConfig;
  security: SecurityConfig;
  oidc: OidcConfig;
  operations: OperationsConfig;
}

/** What the Vantage Administrator console holds the service to (ADR-0011). */
export interface OperationsConfig {
  /** A backup older than this, or none at all, shows as needing attention. Weekly by default, as the run book says (I-09). */
  backupMaxAgeHours: number;
  /**
   * Where the service notes the newest audit entry its database holds, beside the database (ADR-0014). A start that finds
   * the database no longer holds that entry, and no restore that explains it, records that the database was replaced.
   * `<database>.lineage` by default; none for an in-memory database or with VANTAGE_LINEAGE_FILE=off.
   */
  lineageFile: string | null;
  /**
   * The copy a start keeps before it upgrades the database (ADR-0041): the directory it goes in (the database's own when
   * null, VANTAGE_UPGRADE_COPY_DIR) and how many such copies stay there (VANTAGE_UPGRADE_COPIES_KEPT, 3 by default).
   */
  upgradeCopies: { dir: string | null; keep: number };
  /**
   * Backups the service takes on its own schedule, each by scripts/backup.ts so each is checked and recorded as one
   * taken by hand is: the directory they go in (VANTAGE_BACKUP_DIR, or `off`; unset, a `backups` folder beside the
   * database in production outside MCEN, and no schedule elsewhere), how often (VANTAGE_BACKUP_EVERY_HOURS, 24 by
   * default) and how many stay there, newest first (VANTAGE_BACKUPS_KEPT: 7 in a directory set, 3 in the default one).
   */
  scheduledBackups: { dir: string; everyHours: number; keep: number } | null;
  /**
   * How often the scheduled upkeep checks the database for damage, refreshes stale query statistics and empties the
   * write-ahead log (ADR-0042): it runs on the first hourly tick after this many hours (VANTAGE_DB_UPKEEP_HOURS, 24 by
   * default, 1 to 168).
   */
  upkeepHours: number;
}

export interface OidcConfig {
  enabled: boolean;
  /** The issuer exactly as the provider names it, e.g. https://login.microsoftonline.us/<tenant id>/v2.0 */
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  /** The button: "Sign in with Microsoft". */
  label: string;
  /** How a first sign-in finds its existing account: by email address, by EDIPI claim, or not at all. */
  linkBy: 'email' | 'edipi' | 'none';
  /** The claim carrying the DoD ID, where the tenant issues one. */
  edipiClaim: string;
  /** Trust the email claim without email_verified: true. Right for an organization's own Entra tenant, which owns its addresses. */
  trustProviderEmail: boolean;
  autoProvisionFromRoster: boolean;
  /** Only this sign-in (and CAC): no passwords, no self-registration. */
  exclusive: boolean;
}

function readOidcConfig(env: NodeJS.ProcessEnv, production: boolean, test: boolean): OidcConfig {
  const issuer = (env.VANTAGE_OIDC_ISSUER || '').trim();
  const clientId = (env.VANTAGE_OIDC_CLIENT_ID || '').trim();
  const enabled = Boolean(issuer && clientId);
  // Provider-only sign-in with half a provider would start with the restriction dropped and passwords accepted.
  const exclusive = envBool(env, 'VANTAGE_OIDC_EXCLUSIVE', false);
  if (exclusive && !enabled) {
    const missing = [issuer ? '' : 'VANTAGE_OIDC_ISSUER', clientId ? '' : 'VANTAGE_OIDC_CLIENT_ID'].filter(Boolean);
    throw new Error(`VANTAGE_OIDC_EXCLUSIVE=true makes the organization's provider the only way in, but ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set. Set both VANTAGE_OIDC_ISSUER and VANTAGE_OIDC_CLIENT_ID, or turn the restriction off with VANTAGE_OIDC_EXCLUSIVE=false.`);
  }
  if (issuer && !clientId) throw new Error('VANTAGE_OIDC_ISSUER is set but VANTAGE_OIDC_CLIENT_ID is not.');
  if (enabled && !/^https:\/\//.test(issuer) && !(test && /^http:\/\/127\.0\.0\.1:/.test(issuer))) throw new Error('VANTAGE_OIDC_ISSUER must be an https:// address.');
  const linkBy = (env.VANTAGE_OIDC_LINK || 'email').trim().toLowerCase();
  if (!['email', 'edipi', 'none'].includes(linkBy)) throw new Error('VANTAGE_OIDC_LINK must be email, edipi, or none.');
  const edipiClaim = (env.VANTAGE_OIDC_EDIPI_CLAIM || '').trim();
  if (linkBy === 'edipi' && !edipiClaim) throw new Error('VANTAGE_OIDC_LINK=edipi needs VANTAGE_OIDC_EDIPI_CLAIM, the claim that carries the DoD ID.');
  const microsoft = /^https:\/\/login\.microsoftonline\.(com|us)\//.test(issuer);
  void production;
  return {
    enabled, issuer, clientId,
    clientSecret: env.VANTAGE_OIDC_CLIENT_SECRET || '',
    scopes: (env.VANTAGE_OIDC_SCOPES || 'openid profile email').trim(),
    label: (env.VANTAGE_OIDC_LABEL || (microsoft ? 'Sign in with Microsoft' : 'Sign in with your organization')).trim(),
    linkBy: linkBy as OidcConfig['linkBy'],
    edipiClaim,
    trustProviderEmail: envBool(env, 'VANTAGE_OIDC_TRUST_EMAIL', microsoft),
    autoProvisionFromRoster: envBool(env, 'VANTAGE_OIDC_AUTO_PROVISION', false),
    exclusive,
  };
}

/** What the start log says of a client ID left without its issuer, which leaves organization sign-in off, or null. */
export function unusedOidcClient(oidc: OidcConfig): string | null {
  return oidc.clientId && !oidc.issuer ? 'VANTAGE_OIDC_CLIENT_ID is set but VANTAGE_OIDC_ISSUER is not, so organization sign-in is off. Set VANTAGE_OIDC_ISSUER to turn it on, or remove VANTAGE_OIDC_CLIENT_ID.' : null;
}

export interface SecurityConfig {
  /** PBKDF2-HMAC-SHA256 iterations for new password hashes. */
  passwordIterations: number;
  /** Consecutive failed sign-ins, step-ups or second factors before an account locks, and for how long. */
  lockoutAttempts: number;
  lockoutMinutes: number;
  /** The notice shown, and acknowledged, before the sign-in form: the standard DoD banner, custom text, or none. */
  consentBanner: 'off' | 'dod' | 'custom';
  consentText: string;
  /** Whether an operator may download the database or the instance archive through the browser. */
  browserBackups: boolean;
  /** Whether Vantage staff must hold a second factor to sign in and may not remove their last one (VANTAGE-SEC-002). */
  staffSecondFactor: boolean;
  /** 'device-bound' refuses a passkey its provider can copy to other devices (a synced passkey). */
  passkeyProfile: 'any' | 'device-bound';
}

function readSecurityConfig(env: NodeJS.ProcessEnv, production: boolean, test: boolean, profile: DeploymentProfile): SecurityConfig {
  const passwordIterations = envInt(env, 'VANTAGE_PBKDF2_ITERATIONS', test ? 1_000 : 600_000, 1_000, 10_000_000);
  if (production && passwordIterations < 210_000) throw new Error('VANTAGE_PBKDF2_ITERATIONS must be at least 210000 in production.');
  // A DoD information system shows the Notice and Consent Banner, so on MCEN it is on unless custom text replaces it.
  const banner = (env.VANTAGE_CONSENT_BANNER || (profile === 'mcen' ? 'dod' : 'off')).trim().toLowerCase();
  if (!['off', 'dod', 'custom'].includes(banner)) throw new Error('VANTAGE_CONSENT_BANNER must be off, dod, or custom.');
  const consentText = String(env.VANTAGE_CONSENT_TEXT || '').trim();
  if (banner === 'custom' && !consentText) throw new Error('VANTAGE_CONSENT_BANNER=custom needs the notice in VANTAGE_CONSENT_TEXT.');
  // Which passkeys an instance takes (register: c35-passkey-profile-and-removal). On MCEN, only one that stays on the
  // device that made it; elsewhere any, unless said.
  const passkeyProfile = (env.VANTAGE_PASSKEY_PROFILE || (profile === 'mcen' ? 'device-bound' : 'any')).trim().toLowerCase();
  if (!['any', 'device-bound'].includes(passkeyProfile)) throw new Error('VANTAGE_PASSKEY_PROFILE must be any or device-bound.');
  return {
    passwordIterations,
    lockoutAttempts: envInt(env, 'VANTAGE_LOCKOUT_ATTEMPTS', 3, 1, 100),
    lockoutMinutes: envInt(env, 'VANTAGE_LOCKOUT_MINUTES', 15, 1, 7 * 24 * 60),
    consentBanner: banner as SecurityConfig['consentBanner'],
    consentText,
    // On MCEN, backups are the hosting environment's job; a whole-database download through a browser is opt-in.
    // Off unless asked for (VANTAGE-SEC-008): a download of the whole database in a browser is a large prize for one stolen session.
    browserBackups: envBool(env, 'VANTAGE_BROWSER_BACKUPS', false),
    // On everywhere; off only to recover a staff account that has lost every factor.
    staffSecondFactor: envBool(env, 'VANTAGE_STAFF_SECOND_FACTOR', true),
    passkeyProfile: passkeyProfile as SecurityConfig['passkeyProfile'],
  };
}

export interface AuditConfig {
  /** Write every audit record to standard output as one JSON line, for a platform that ships container logs. */
  stdout: boolean;
  /** udp://, tcp:// or tls:// address of a syslog collector (RFC 5424, octet-counted framing on streams). */
  syslog: string | null;
  /** CA bundle for a tls:// collector whose certificate is not in the system store. */
  syslogCa: string | null;
  appName: string;
}

function readAuditConfig(env: NodeJS.ProcessEnv): AuditConfig {
  const syslog = (env.VANTAGE_AUDIT_SYSLOG || '').trim() || null;
  if (syslog) {
    let url: URL;
    try { url = new URL(syslog); } catch { throw new Error('VANTAGE_AUDIT_SYSLOG must be a udp://, tcp:// or tls:// address, such as tls://siem.example.mil:6514.'); }
    if (!['udp:', 'tcp:', 'tls:'].includes(url.protocol) || !url.hostname) throw new Error('VANTAGE_AUDIT_SYSLOG must be a udp://, tcp:// or tls:// address, such as tls://siem.example.mil:6514.');
  }
  return {
    stdout: envBool(env, 'VANTAGE_AUDIT_STDOUT', false),
    syslog,
    syslogCa: (env.VANTAGE_AUDIT_SYSLOG_CA || '').trim() || null,
    appName: (env.VANTAGE_AUDIT_APP_NAME || 'vantage').trim() || 'vantage',
  };
}

export interface CacConfig {
  mode: 'off' | 'direct' | 'proxy';
  exclusive: boolean;
  caBundlePath: string;
  certHeader: string;
  verifyHeader: string;
  verifySuccessValue: string;
  proxySecretHeader: string;
  proxySecret: string;
  requirePolicyOids: string[];
  autoProvisionFromRoster: boolean;
  /** Direct mode: a directory of the issuing CAs' CRLs (PEM or DER), reloaded as they are refreshed. */
  crlDir: string;
  /** Direct mode only: 'off' accepts a card without checking revocation, and has to be said out loud. */
  revocation: 'crl' | 'off';
}

function readCacConfig(env: NodeJS.ProcessEnv, production: boolean): CacConfig {
  const mode = (env.CAC_MODE || 'off').trim().toLowerCase();
  if (!['off', 'direct', 'proxy'].includes(mode)) throw new Error('CAC_MODE must be off, direct, or proxy.');
  const cfg: CacConfig = {
    mode: mode as CacConfig['mode'],
    exclusive: envBool(env, 'CAC_EXCLUSIVE', false),
    caBundlePath: (env.CAC_CA_BUNDLE || '').trim(),
    certHeader: (env.CAC_CERT_HEADER || 'x-client-cert').trim().toLowerCase(),
    verifyHeader: (env.CAC_VERIFY_HEADER || 'x-client-verify').trim().toLowerCase(),
    verifySuccessValue: (env.CAC_VERIFY_SUCCESS || 'SUCCESS').trim(),
    proxySecretHeader: (env.CAC_PROXY_SECRET_HEADER || 'x-cac-proxy-secret').trim().toLowerCase(),
    proxySecret: env.CAC_PROXY_SECRET || '',
    requirePolicyOids: envList(env, 'CAC_REQUIRE_POLICY_OIDS', []),
    autoProvisionFromRoster: envBool(env, 'CAC_AUTO_PROVISION', false),
    crlDir: (env.CAC_CRL_DIR || '').trim(),
    revocation: (env.CAC_REVOCATION || 'crl').trim().toLowerCase() === 'off' ? 'off' : 'crl',
  };
  if (cfg.mode === 'proxy') {
    if (cfg.proxySecret.length < 32) {
      throw new Error('CAC_MODE=proxy requires CAC_PROXY_SECRET of at least 32 characters. Without it, anyone who can reach this server directly could forge a certificate header.');
    }
  }
  if (cfg.mode === 'direct' && !cfg.caBundlePath) {
    throw new Error('CAC_MODE=direct requires CAC_CA_BUNDLE pointing at the PEM bundle of trusted issuing CAs.');
  }
  // A revoked card (lost, stolen, or its holder separated) must not sign in. In proxy mode the gateway checks; in
  // direct mode this server does, from the CAs' CRLs.
  if (cfg.mode === 'direct' && cfg.revocation === 'crl' && !cfg.crlDir) {
    throw new Error('CAC_MODE=direct requires CAC_CRL_DIR, a directory holding the issuing CAs\' CRLs, so a revoked card is refused. Set CAC_REVOCATION=off only to accept cards without that check.');
  }
  if (cfg.exclusive && cfg.mode === 'off') throw new Error('CAC_EXCLUSIVE needs CAC_MODE set to direct or proxy.');
  void production;
  return cfg;
}

/**
 * A numeric setting: a whole number written in digits, from `min` to `max`, on every profile. A sign, a fraction, an
 * exponent, hex or anything out of range stops the start and names the setting, so no limit is ever negative, a
 * fraction or so large that the date it makes is not a date (ADR-0040). Unset or empty is the fallback.
 */
function envInt(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const text = raw.trim();
  const n = /^\d{1,16}$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`);
  return n;
}

/**
 * Where scheduled backups go, if anywhere. VANTAGE_BACKUP_DIR names the directory, or `off` turns them off. Unset, a
 * production service outside MCEN backs its database file up into a `backups` folder beside it, three copies deep, so a
 * copy the service checked exists even where nobody set one up; the host's own snapshots of that disk then hold a
 * consistent copy as well. An MCEN host keeps its own backup plan, and a database in memory has nothing to copy.
 */
function scheduledBackupPlan(env: NodeJS.ProcessEnv, databasePath: string, byDefault: boolean): { dir: string; everyHours: number; keep: number } | null {
  const set = (env.VANTAGE_BACKUP_DIR || '').trim();
  if (databasePath === ':memory:' || set.toLowerCase() === 'off' || (!set && !byDefault)) return null;
  const dir = set ? (isAbsolute(set) ? set : resolve(ROOT, set)) : resolve(dirname(databasePath), 'backups');
  return { dir, everyHours: envInt(env, 'VANTAGE_BACKUP_EVERY_HOURS', 24, 1, 168), keep: envInt(env, 'VANTAGE_BACKUPS_KEPT', set ? 7 : 3, 1, 60) };
}

const KIB = 1024;
const MIB = 1024 * KIB;
const GIB = 1024 * MIB;

function envBool(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(`${name} must be true or false.`);
}

function envList(env: NodeJS.ProcessEnv, name: string, fallback: string[]): string[] {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

/** A security.txt Contact: one mailto: or https: URI on a single line, or nothing. Anything else stops the start. */
function securityContact(raw: string | undefined): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (!/^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/i.test(value)) throw new Error('VANTAGE_SECURITY_CONTACT must be one mailto: or https: address.');
  return value;
}

/** The most a Privacy Act statement may run to: a paragraph or a few, never a document. */
export const PRIVACY_ACT_STATEMENT_MAX = 4000;

/** An e-mail address or a web link in angle brackets: text, since nothing in it can open an attribute. */
const ANGLED_TEXT = /<(?:[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+|(?:https?:\/\/|mailto:)[^\s<>"'`=]+)>/gi;
/** What a browser reads as the start of markup: '<' and a letter, '/', '!' or '?'. */
const MARKUP_START = /<[a-z/!?]/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

const codeOf = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * A Privacy Act statement: plain text, with \n for a paragraph break since a setting is one line, or nothing. A
 * control character (C0 or C1), markup (an e-mail address or a web link in angle brackets is text), a character the PDF
 * cannot print as itself (winAnsi.ts), or more than PRIVACY_ACT_STATEMENT_MAX characters stops the start, and the error
 * names what it found, so the statement reads the same on the screen and in every file. A letter that joins two is
 * taken as the letters it joins, which is how every file prints it.
 */
export function privacyActStatement(raw: string | undefined): string | null {
  // A hyphen that shows only where a line ends is no part of the words: a page hides it and the PDF prints nothing for it.
  // A letter that joins two, as words copied out of a PDF hold "fi", is those two letters: every file prints it so.
  const value = lettersApart(String(raw ?? '').replace(/\u00ad/g, '')).replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!value) return null;
  if (value.length > PRIVACY_ACT_STATEMENT_MAX) throw new Error(`VANTAGE_PRIVACY_ACT_STATEMENT runs to ${value.length} characters; the most is ${PRIVACY_ACT_STATEMENT_MAX}.`);
  const control = value.match(CONTROL);
  if (control) throw new Error(`VANTAGE_PRIVACY_ACT_STATEMENT is plain text and holds the control character ${codeOf(control[0])} at character ${control.index! + 1}. Write \\n for a paragraph break.`);
  const left = value.replace(ANGLED_TEXT, (m) => ' '.repeat(m.length));
  const at = left.search(MARKUP_START);
  if (at >= 0) throw new Error(`VANTAGE_PRIVACY_ACT_STATEMENT is plain text and holds markup at character ${at + 1}: "${value.slice(at, at + 24)}". An e-mail address or a web link in angle brackets is text.`);
  const chars = [...value];
  const odd = chars.findIndex((ch) => !pdfDraws(ch));
  if (odd >= 0) throw new Error(`VANTAGE_PRIVACY_ACT_STATEMENT holds ${codeOf(chars[odd])} at character ${odd + 1}, which the PDF cannot print as itself. Type it again as plain letters, digits and punctuation.`);
  return value;
}

/** Where a request's client address comes from: the proxy chain (TRUST_PROXY), or Cloudflare's header when Cloudflare is the peer. */
function clientIpSource(raw: string | undefined): 'proxy' | 'cloudflare' {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value || value === 'proxy') return 'proxy';
  if (value === 'cloudflare') return 'cloudflare';
  throw new Error('VANTAGE_CLIENT_IP must be "proxy" or "cloudflare".');
}

/** A verification token goes into an HTML attribute, so only the characters the engines issue are accepted. */
function verificationToken(env: NodeJS.ProcessEnv, name: string): string {
  const raw = (env[name] || '').trim();
  if (raw && !/^[A-Za-z0-9_-]{8,128}$/.test(raw)) throw new Error(`${name} must be the token the search engine issued: letters, digits, - and _.`);
  return raw;
}

const PROFILES: readonly DeploymentProfile[] = ['mcen', 'legacy-public', 'development'];

/** Which profile and topology this deployment runs under. Unset in production keeps the legacy site running, and says so. */
export function readDeploymentConfig(env: NodeJS.ProcessEnv, production: boolean): DeploymentConfig {
  const raw = String(env.VANTAGE_DEPLOYMENT_PROFILE ?? '').trim().toLowerCase();
  if (raw && !PROFILES.includes(raw as DeploymentProfile)) throw new Error('VANTAGE_DEPLOYMENT_PROFILE must be mcen, legacy-public, or development.');
  const profile = (raw || (production ? 'legacy-public' : 'development')) as DeploymentProfile;
  if (profile === 'development' && production) throw new Error('VANTAGE_DEPLOYMENT_PROFILE=development cannot run with NODE_ENV=production. Use mcen.');
  const topology = String(env.VANTAGE_TOPOLOGY ?? '').trim().toLowerCase() || 'shared';
  if (topology !== 'shared' && topology !== 'dedicated') throw new Error('VANTAGE_TOPOLOGY must be shared or dedicated.');
  return { profile, inferred: !raw, topology, publicSite: profile !== 'mcen' };
}

/**
 * What the MCEN profile refuses, all at once so one start names every problem. Each is a public-internet service or an
 * open door the legacy site used; on MCEN, traffic, mail and accounts go through the enterprise's own controls.
 */
function mcenRefusals(env: NodeJS.ProcessEnv, values: { accessMode: string; emailProvider: string; clientIp: string; site: string; app: string; allowedDomains: string[] | null }): string[] {
  const problems: string[] = [];
  if (values.accessMode === 'demo') problems.push('VANTAGE_ACCESS_MODE=demo: the synthetic demo is a non-production instance of its own.');
  if (envBool(env, 'VANTAGE_INDEXNOW', false)) problems.push('VANTAGE_INDEXNOW: search-engine notices belong to the public site, which MCEN does not serve.');
  if ((env.VANTAGE_GOOGLE_SITE_VERIFICATION || '').trim() || (env.VANTAGE_BING_SITE_VERIFICATION || '').trim()) problems.push('VANTAGE_GOOGLE_SITE_VERIFICATION / VANTAGE_BING_SITE_VERIFICATION: there is no public site to verify.');
  if (values.clientIp === 'cloudflare') problems.push('VANTAGE_CLIENT_IP=cloudflare: client addresses come from the enterprise proxy chain (TRUST_PROXY), not Cloudflare.');
  if (values.emailProvider === 'resend' || values.emailProvider === 'direct') problems.push(`VANTAGE_EMAIL_PROVIDER=${values.emailProvider}: mail leaves through the enterprise relay. Use smtp with SMTP_URL, or none.`);
  if (values.emailProvider === 'smtp') { const smtp = smtpUrlProblem(env.SMTP_URL); if (smtp) problems.push(smtp); }
  if (values.emailProvider === 'smtp' && !values.allowedDomains) problems.push('VANTAGE_EMAIL_ALLOWED_DOMAINS: on MCEN mail goes only to the domains the enterprise names. List them, such as usmc.mil, mail.mil.');
  if (envBool(env, 'VANTAGE_SELF_REGISTRATION', false)) problems.push('VANTAGE_SELF_REGISTRATION=true: accounts come from invitations, the personnel roster or CAC provisioning.');
  if (envBool(env, 'VANTAGE_CLOSE_WITHOUT_PROOF', false)) problems.push('VANTAGE_CLOSE_WITHOUT_PROOF=true: on MCEN procedure work closes only once its outcome is verified.');
  if ((env.VANTAGE_CONSENT_BANNER || '').trim().toLowerCase() === 'off') problems.push('VANTAGE_CONSENT_BANNER=off: a DoD information system shows the Notice and Consent Banner (dod, or custom text).');
  if (values.site !== values.app) problems.push('VANTAGE_SITE_URL / VANTAGE_PUBLIC_URL: MCEN serves no public site, so the site address is the application\'s. Leave both unset, or equal to VANTAGE_APP_URL.');
  return problems;
}

/** The longest an idle session lasts on MCEN, in minutes (DISA Application Security and Development STIG). */
export const MCEN_IDLE_CEILING_MINUTES = 15;

/**
 * The security posture a deployed MCEN instance starts with, named all at once like the refusals above (register:
 * c08-mcen-weak-postures-not-refused; set by the owner on 2026-12-09): people sign in with a card or through the
 * enterprise provider, a card's revocation is checked, every upload is scanned, the audit trail leaves the host over
 * TLS, and an idle session ends within fifteen minutes. The test suite's MCEN instances are not deployments and are
 * not held to it.
 */
function mcenPostureRefusals(env: NodeJS.ProcessEnv, production: boolean): string[] {
  const problems: string[] = [];
  const cac = readCacConfig(env, production);
  if (cac.mode === 'off' && !(env.VANTAGE_OIDC_ISSUER || '').trim()) problems.push('CAC_MODE / VANTAGE_OIDC_ISSUER: on MCEN people sign in with a CAC or through the enterprise identity provider. Set CAC_MODE to direct or proxy, or configure VANTAGE_OIDC_ISSUER.');
  if (cac.mode === 'direct' && cac.revocation === 'off') problems.push('CAC_REVOCATION=off: a revoked card would still sign in. Use crl with CAC_CRL_DIR, or CAC_MODE=proxy behind a gateway that checks revocation.');
  if (!envBool(env, 'VANTAGE_SCAN_REQUIRED', true)) problems.push('VANTAGE_SCAN_REQUIRED=false: on MCEN a file that could not be scanned is refused. Leave it unset, and name the scanner with VANTAGE_CLAMD or VANTAGE_SCANNER_COMMAND.');
  const syslog = readAuditConfig(env).syslog;
  if (!syslog) problems.push('VANTAGE_AUDIT_SYSLOG: on MCEN the audit trail leaves the host. Set it to the collector, such as tls://siem.example.mil:6514.');
  else if (!syslog.toLowerCase().startsWith('tls://')) problems.push(`VANTAGE_AUDIT_SYSLOG=${syslog.split('://')[0]}://: audit records cross the network only over TLS on MCEN. Use tls://, with VANTAGE_AUDIT_SYSLOG_CA if the collector's certificate needs it.`);
  const idle = envInt(env, 'VANTAGE_IDLE_MINUTES', 15, 1, 24 * 60);
  const staffIdle = env.VANTAGE_STAFF_IDLE_MINUTES ? envInt(env, 'VANTAGE_STAFF_IDLE_MINUTES', 10, 1, 24 * 60) : envInt(env, 'VANTAGE_OPERATOR_IDLE_MINUTES', 10, 1, 24 * 60);
  if (idle > MCEN_IDLE_CEILING_MINUTES) problems.push(`VANTAGE_IDLE_MINUTES=${idle}: an idle session ends within ${MCEN_IDLE_CEILING_MINUTES} minutes on MCEN.`);
  if (staffIdle > MCEN_IDLE_CEILING_MINUTES) problems.push(`VANTAGE_STAFF_IDLE_MINUTES=${staffIdle}: an idle Vantage staff session ends within ${MCEN_IDLE_CEILING_MINUTES} minutes on MCEN.`);
  return problems;
}

/**
 * Query settings in SMTP_URL that would decide the connection's security. On MCEN the service sets those itself, TLS
 * required and its certificate checked, so a URL that names one is refused rather than quietly overridden.
 */
const SMTP_SECURITY_QUERY = /^(?:secure|requiretls|ignoretls|opportunistictls|tls(?:\..*)?)$/i;

/** What is wrong with SMTP_URL for the MCEN profile, or null: a smtp:// or smtps:// relay address, nothing deciding TLS. */
function smtpUrlProblem(raw: string | undefined): string | null {
  const value = String(raw ?? '').trim();
  const example = 'such as smtp://relay.example.mil:587 (STARTTLS) or smtps://relay.example.mil:465';
  if (!value) return `VANTAGE_EMAIL_PROVIDER=smtp needs SMTP_URL, the enterprise relay's address, ${example}.`;
  let url: URL;
  try { url = new URL(value); } catch { return `SMTP_URL must be the enterprise relay's address, ${example}.`; }
  if ((url.protocol !== 'smtp:' && url.protocol !== 'smtps:') || !url.hostname) return `SMTP_URL must be the enterprise relay's address, ${example}.`;
  const named = [...url.searchParams.keys()].filter((k) => SMTP_SECURITY_QUERY.test(k));
  if (named.length) return `SMTP_URL sets ${[...new Set(named)].join(', ')}: on MCEN mail to the relay always uses TLS 1.2 or later with its certificate checked. Remove ${named.length === 1 ? 'it' : 'them'} from the address.`;
  try { decodeURIComponent(url.username); decodeURIComponent(url.password); } catch { return 'SMTP_URL has a % in its user name or password that starts no escape. Write a % there as %25.'; }
  return null;
}

/**
 * Whether SMTP_URL names a relay, outside MCEN. The mailer takes an address with none, such as smtp://, for this server
 * itself and then fails every message. It does read smtp:relay.example.com, whose slashes were left out, so that stands.
 */
function namesRelay(value: string): boolean {
  if (!/^smtps?:/i.test(value) || !URL.canParse(value)) return false;
  const { hostname, pathname } = new URL(value);
  return Boolean(hostname) || /^[^/]/.test(pathname);
}

/**
 * The service's time zone. A name that is no zone stops the start: days would quietly follow the host's clock, and
 * every message that words a time in the zone would fail.
 */
function readTimezone(raw: string | undefined): string {
  const zone = raw || 'America/New_York';
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { throw new Error('VANTAGE_TIMEZONE must be a time zone name, such as America/Chicago.'); }
  return zone;
}

function resolveTrustProxy(raw: string | undefined, production: boolean): boolean | number | string {
  if (raw === undefined || raw === '') return production ? 1 : false;
  const v = raw.trim().toLowerCase();
  if (['false', '0', 'no', 'off', 'none'].includes(v)) return false;
  if (['true', 'yes', 'on'].includes(v)) return 1;
  if (/^\d+$/.test(v)) return Number(v);
  // Express reads the rest, so Express is asked, here: left to createApp it refused a host name only once the database
  // had been opened and upgraded, in words that name no setting.
  try { express().set('trust proxy', raw); } catch {
    throw new Error(`TRUST_PROXY=${raw} is not something Vantage can match a proxy to. Give the proxy's IP address or subnet, not its name, such as 10.20.30.40 or 10.20.30.0/24 (commas between several), one of loopback, linklocal and uniquelocal, or a number of hops.`);
  }
  return raw;
}

/** What seals a workstation's values when VANTAGE_SECRET is not set. Anyone can read it here. */
const DEVELOPMENT_SECRET = 'vantage-development-secret-not-for-production-use';
/** Secrets this repository publishes, the second in .env.example: long enough to pass for one, and no secret at all. */
const PUBLISHED_SECRETS: readonly string[] = [DEVELOPMENT_SECRET, 'change-me-to-a-long-random-string-of-at-least-32-characters'];

export function loadConfig(env = process.env): AppConfig {
  const production = env.NODE_ENV === 'production';
  const test = env.VANTAGE_TEST === '1';
  if (production && test) throw new Error('VANTAGE_TEST must never be enabled in production.');
  // Test mode accepts session tokens in an Authorization header and hands them back at sign-in, which is the test suite's
  // way in and nobody else's (ADR-0009). Two settings have to say so: one stray variable is not enough to turn it on.
  if (test && env.NODE_ENV !== 'test') throw new Error('VANTAGE_TEST=1 is for the test suite only, and needs NODE_ENV=test as well.');
  const deployment = readDeploymentConfig(env, production);
  // MCEN is the production target. Run without NODE_ENV=production, Vantage would fall back to development settings (a
  // built-in secret, no setup token, cookies without Secure), so the profile refuses that outside the test suite.
  if (deployment.profile === 'mcen' && !production && !test) {
    throw new Error('VANTAGE_DEPLOYMENT_PROFILE=mcen needs NODE_ENV=production. Use VANTAGE_DEPLOYMENT_PROFILE=development to try Vantage on a workstation.');
  }
  // The legacy public site faces the internet: the same fallback would run it on the built-in secret (VANTAGE-SEC-008).
  if (deployment.profile === 'legacy-public' && !production && !test) {
    throw new Error('VANTAGE_DEPLOYMENT_PROFILE=legacy-public needs NODE_ENV=production. Use VANTAGE_DEPLOYMENT_PROFILE=development to try Vantage on a workstation.');
  }

  let secret = String(env.VANTAGE_SECRET || '');
  if (secret.length < 32) {
    if (production) throw new Error('VANTAGE_SECRET must be at least 32 characters in production.');
    secret = env.VANTAGE_SECRET || DEVELOPMENT_SECRET;
  }
  // Refused only as the current secret: a service already sealed under one names it as the earlier secret to change it.
  if (production && PUBLISHED_SECRETS.includes(secret.trim())) {
    throw new Error('VANTAGE_SECRET is a value published with Vantage (the placeholder in .env.example or the development secret), so it protects nothing. Set a random one of at least 32 characters. If this service already ran with the published value, put that value in VANTAGE_SECRET_PREVIOUS for one start (docs/operations.md, Changing the secret).');
  }
  const previousSecrets = envList(env, 'VANTAGE_SECRET_PREVIOUS', []).filter((s) => s !== secret);
  if (production && previousSecrets.some((s) => s.length < 32)) throw new Error('VANTAGE_SECRET_PREVIOUS must hold the earlier secret exactly, at least 32 characters.');
  const setupToken = String(env.VANTAGE_SETUP_TOKEN || '');
  if (production && setupToken.length < 24) throw new Error('VANTAGE_SETUP_TOKEN must be at least 24 characters in production.');

  const origin = (name: string, value: string | undefined) => {
    const url = String(value || '').replace(/\/$/, '');
    if (production && !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url)) throw new Error(`${name} must be an HTTPS origin, such as https://vantage.example.mil, in production.`);
    if (url && !/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url)) throw new Error(`${name} must be an origin: a scheme, a host and at most a port.`);
    return url;
  };
  // VANTAGE_PUBLIC_URL names the one address of a single-host deployment; the three below split it.
  // On MCEN there is no public site: its address is the application's, so VANTAGE_APP_URL alone is enough.
  const siteFallback = deployment.profile === 'mcen' ? env.VANTAGE_APP_URL : undefined;
  const site = origin('VANTAGE_SITE_URL', env.VANTAGE_SITE_URL || env.VANTAGE_PUBLIC_URL || siteFallback || (production ? '' : 'http://localhost:5173'));
  const app = origin('VANTAGE_APP_URL', env.VANTAGE_APP_URL || site);
  const consoleUrl = origin('VANTAGE_CONSOLE_URL', env.VANTAGE_CONSOLE_URL || app);
  // Vantage staff's dashboard: on the console's host at /admin unless it is given a host of its own.
  const adminUrl = origin('VANTAGE_ADMIN_URL', env.VANTAGE_ADMIN_URL || consoleUrl);
  // Passkeys made on the application must also work on the console, so they belong to the domain both share.
  const rpId = env.VANTAGE_RP_ID || sharedDomain(sharedDomain(new URL(app).hostname, new URL(consoleUrl).hostname), new URL(adminUrl).hostname);

  const dbPath = env.VANTAGE_DB || (test ? ':memory:' : 'data/vantage.db');
  const databasePath = dbPath === ':memory:' || isAbsolute(dbPath) ? dbPath : resolve(ROOT, dbPath);
  const lineage = (env.VANTAGE_LINEAGE_FILE || '').trim();
  const upgradeCopyDir = (env.VANTAGE_UPGRADE_COPY_DIR || '').trim();
  const emailProvider = (env.VANTAGE_EMAIL_PROVIDER || 'none') as AppConfig['email']['provider'];
  if (!['none', 'resend', 'smtp', 'direct', 'memory'].includes(emailProvider)) throw new Error('VANTAGE_EMAIL_PROVIDER must be none, direct, resend, or smtp.');
  if (emailProvider === 'direct' && production && !/@[a-z0-9-]+(\.[a-z0-9-]+)+>?\s*$/i.test(env.VANTAGE_EMAIL_FROM || '')) throw new Error('Direct email needs VANTAGE_EMAIL_FROM on your own domain, such as "Vantage <no-reply@example.com>".');
  if (emailProvider === 'memory' && production) throw new Error('The memory email provider is for tests only.');
  // Read with the other settings, before the database is opened and upgraded: the mailer, built after that, takes no other
  // address. Left empty, email is off and the console says so. MCEN asks more of the address, below.
  const smtpUrl = (env.SMTP_URL || '').trim();
  if (emailProvider === 'smtp' && smtpUrl && deployment.profile !== 'mcen' && !namesRelay(smtpUrl)) {
    throw new Error("SMTP_URL must be the mail relay's address, such as smtp://relay.example.com:587 (STARTTLS) or smtps://relay.example.com:465.");
  }
  const allowed = parseAllowedDomains(env.VANTAGE_EMAIL_ALLOWED_DOMAINS);
  if (allowed.problems.length) {
    const named = allowed.problems.map((p) => `"${p}"`).join(', ');
    throw new Error(`VANTAGE_EMAIL_ALLOWED_DOMAINS: ${named} ${allowed.problems.length === 1 ? 'is not a domain' : 'are not domains'}. List domains separated by commas, such as usmc.mil, mail.mil, or *.usmc.mil for every subdomain of one.`);
  }

  const models = envList(env, 'VANTAGE_GENAI_MODELS', [AI_DEFAULT_MODEL]);
  const baseUrl = String(env.VANTAGE_GENAI_BASE_URL || 'https://api.genai.mil/v1').replace(/\/$/, '');
  if (production && !/^https:\/\/([a-z0-9-]+\.)*genai\.mil(\/.*)?$/i.test(baseUrl)) {
    throw new Error('VANTAGE_GENAI_BASE_URL must point at GenAI.mil in production.');
  }

  const accessMode = String(env.VANTAGE_ACCESS_MODE || 'accounts').trim().toLowerCase();
  if (accessMode !== 'accounts' && accessMode !== 'demo') throw new Error('VANTAGE_ACCESS_MODE must be accounts or demo.');
  if (accessMode === 'demo') {
    if (production) throw new Error('VANTAGE_ACCESS_MODE=demo is refused when NODE_ENV=production. The synthetic demo runs as its own non-production instance.');
    if ((env.CAC_MODE || 'off').trim().toLowerCase() !== 'off') throw new Error('The synthetic demo cannot run with CAC sign-in enabled.');
    if (!['', 'none', 'memory'].includes(String(env.VANTAGE_EMAIL_PROVIDER || '').trim().toLowerCase())) throw new Error('The synthetic demo sends no email. Set VANTAGE_EMAIL_PROVIDER=none.');
    if (envBool(env, 'VANTAGE_AI_ENABLED', false)) throw new Error('The synthetic demo runs without AI. Set VANTAGE_AI_ENABLED=false.');
    if (envBool(env, 'VANTAGE_MARADMIN_ENABLED', false)) throw new Error('The synthetic demo makes no outbound requests. Set VANTAGE_MARADMIN_ENABLED=false.');
    if (env.VANTAGE_M365_CLIENT_ID) throw new Error('The synthetic demo reads no mailboxes. Unset VANTAGE_M365_CLIENT_ID.');
    if (env.VANTAGE_OIDC_ISSUER) throw new Error('The synthetic demo has no sign-in. Unset VANTAGE_OIDC_ISSUER.');
    if (deployment.topology === 'dedicated') throw new Error('The synthetic demo gives every visitor a unit of their own. It cannot run with VANTAGE_TOPOLOGY=dedicated.');
  }
  const clientIp = clientIpSource(env.VANTAGE_CLIENT_IP);
  if (deployment.profile === 'mcen') {
    const problems = mcenRefusals(env, { accessMode, emailProvider, clientIp, site, app, allowedDomains: allowed.domains });
    if (production) problems.push(...mcenPostureRefusals(env, production));
    if (problems.length) throw new Error(`VANTAGE_DEPLOYMENT_PROFILE=mcen refuses:\n- ${problems.join('\n- ')}`);
  }

  return {
    production,
    test,
    deployment,
    accessMode: accessMode as AccessMode,
    demo: {
      ttlHours: envInt(env, 'VANTAGE_DEMO_TTL_HOURS', 24, 1, 168),
      maxWorkspaces: envInt(env, 'VANTAGE_DEMO_MAX_WORKSPACES', 200, 1, 5000),
    },
    port: envInt(env, 'PORT', 8787, 0, 65_535),
    databasePath,
    urls: { site, app, console: consoleUrl, admin: adminUrl },
    rpId,
    secret,
    previousSecrets,
    setupToken,
    // Bootstrap platform owners. VANTAGE_OPERATOR is the name this had when Vantage was installed per command.
    operatorUsernames: [...envList(env, 'VANTAGE_PLATFORM_OWNERS', []), ...envList(env, 'VANTAGE_OPERATOR', [])].map((s) => s.toLowerCase()),
    timezone: readTimezone(env.VANTAGE_TIMEZONE),
    trustProxy: resolveTrustProxy(env.TRUST_PROXY, production),
    clientIp,
    sessions: {
      idleMinutes: envInt(env, 'VANTAGE_IDLE_MINUTES', 15, 1, 24 * 60),
      // For anyone who holds a Vantage staff role; VANTAGE_OPERATOR_IDLE_MINUTES was its name before organizations, read
      // only when the new name is not set.
      operatorIdleMinutes: env.VANTAGE_STAFF_IDLE_MINUTES
        ? envInt(env, 'VANTAGE_STAFF_IDLE_MINUTES', 10, 1, 24 * 60)
        : envInt(env, 'VANTAGE_OPERATOR_IDLE_MINUTES', 10, 1, 24 * 60),
      absoluteHours: envInt(env, 'VANTAGE_SESSION_HOURS', 12, 1, 7 * 24),
      maxActive: envInt(env, 'VANTAGE_MAX_SESSIONS', 8, 1, 100),
      sudoMinutes: envInt(env, 'VANTAGE_SUDO_MINUTES', 10, 1, 60),
    },
    limits: {
      mutationsPer15Minutes: envInt(env, 'VANTAGE_MUTATIONS_PER_15_MINUTES', 300, 1, 1_000_000),
      registrationsPer15Minutes: envInt(env, 'VANTAGE_REGISTRATIONS_PER_15_MINUTES', 20, 1, 100_000),
      // Reads from the two consoles, per person: two a second for fifteen minutes is more than anyone clicks (ADR-0013).
      consoleReadsPer15Minutes: envInt(env, 'VANTAGE_CONSOLE_READS_PER_15_MINUTES', 1800, 1, 1_000_000),
      maxRecordsPerUser: envInt(env, 'VANTAGE_MAX_RECORDS_PER_USER', 20000, 1, 10_000_000),
      maxDatabaseBytes: envInt(env, 'VANTAGE_MAX_DB_BYTES', 800 * MIB, MIB, 1024 * GIB),
    },
    attachments: {
      enabled: envBool(env, 'VANTAGE_ATTACHMENTS_ENABLED', true),
      maxBytes: envInt(env, 'VANTAGE_ATTACHMENT_MAX_BYTES', 10 * MIB, 1, GIB),
      maxPerRecord: envInt(env, 'VANTAGE_ATTACHMENTS_PER_RECORD', 10, 1, 1000),
      allowedTypes: ['application/pdf', 'image/jpeg', 'image/png', 'text/plain', 'text/csv'],
    },
    intake: {
      enabled: envBool(env, 'VANTAGE_INTAKE_ENABLED', true),
      maxBytes: envInt(env, 'VANTAGE_INTAKE_MAX_BYTES', 25 * MIB, 1, GIB),
      maxRows: envInt(env, 'VANTAGE_INTAKE_MAX_ROWS', 20000, 1, 10_000_000),
      maxColumns: envInt(env, 'VANTAGE_INTAKE_MAX_COLUMNS', 128, 1, 10_000),
      maxBytesPerUser: envInt(env, 'VANTAGE_INTAKE_MAX_BYTES_PER_USER', 250 * MIB, 1, 1024 * GIB),
      // 0 keeps uploaded workbooks for good: nothing else clears them.
      retainDays: envInt(env, 'VANTAGE_INTAKE_RETAIN_DAYS', 400, 0, 36_500),
      scannerCommand: env.VANTAGE_SCANNER_COMMAND ? String(env.VANTAGE_SCANNER_COMMAND) : null,
      clamd: (env.VANTAGE_CLAMD || '').trim() || null,
      // Accredited hosts: refuse a file that could not be scanned rather than keep it marked as not scanned.
      // On MCEN that is the default, and the profile refuses to start with it turned off.
      scanRequired: envBool(env, 'VANTAGE_SCAN_REQUIRED', deployment.profile === 'mcen'),
    },
    recordImports: {
      maxBytes: envInt(env, 'VANTAGE_RECORD_IMPORT_MAX_BYTES', 50 * MIB, 1, GIB),
      stagedHours: envInt(env, 'VANTAGE_RECORD_IMPORT_STAGED_HOURS', 24, 1, 30 * 24),
    },
    ai: {
      enabled: envBool(env, 'VANTAGE_AI_ENABLED', false),
      apiKey: String(env.VANTAGE_GENAI_API_KEY || ''),
      baseUrl,
      models,
      defaultModel: env.VANTAGE_GENAI_DEFAULT_MODEL || models[0],
      maxOutputTokens: envInt(env, 'VANTAGE_GENAI_MAX_OUTPUT_TOKENS', 2000, 1, 1_000_000),
      timeoutMs: envInt(env, 'VANTAGE_GENAI_TIMEOUT_MS', 45000, 1000, 600_000),
      // The gateway's default tier: 60 requests a minute and 2,000,000 credits in 24 hours. A token costs a credit or more.
      requestsPerMinute: envInt(env, 'VANTAGE_GENAI_REQUESTS_PER_MINUTE', 60, 1, 100_000),
      perUserRequestsPerMinute: envInt(env, 'VANTAGE_GENAI_PER_USER_REQUESTS_PER_MINUTE', 12, 1, 10_000),
      // A budget of 0 spends nothing: the assistant answers that the day's budget is used.
      dailyTokenBudget: envInt(env, 'VANTAGE_GENAI_DAILY_TOKEN_BUDGET', 2_000_000, 0, 1_000_000_000_000),
      perUserDailyTokens: envInt(env, 'VANTAGE_GENAI_PER_USER_DAILY_TOKENS', 250_000, 0, 1_000_000_000_000),
    },
    email: {
      provider: emailProvider,
      from: env.VANTAGE_EMAIL_FROM || 'Vantage <no-reply@localhost>',
      replyTo: env.VANTAGE_EMAIL_REPLY_TO || '',
      resendApiKey: env.RESEND_API_KEY || '',
      smtpUrl,
      dkimSelector: (env.VANTAGE_DKIM_SELECTOR || 'vantage').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'vantage',
      helo: (env.VANTAGE_EMAIL_HELO || '').trim(),
      directRoute: test ? (env.VANTAGE_EMAIL_DIRECT_ROUTE || '') : '',
      resendUrl: (test && env.VANTAGE_RESEND_URL) || 'https://api.resend.com/emails',
      // Direct delivery to a private address is refused unless the network's mail hosts really are private.
      allowPrivate: envBool(env, 'VANTAGE_EMAIL_ALLOW_PRIVATE', false),
      requireTls: deployment.profile === 'mcen',
      allowedDomains: allowed.domains,
      relayTestCa: test ? (env.VANTAGE_EMAIL_TEST_RELAY_CA || '') : '',
    },
    search: {
      googleVerification: verificationToken(env, 'VANTAGE_GOOGLE_SITE_VERIFICATION'),
      bingVerification: verificationToken(env, 'VANTAGE_BING_SITE_VERIFICATION'),
      // Off by default: with it on, a deploy that changes the public page makes one outbound request.
      indexNow: accessMode === 'accounts' && envBool(env, 'VANTAGE_INDEXNOW', false),
      indexNowEndpoint: (test && env.VANTAGE_INDEXNOW_URL) || 'https://api.indexnow.org/indexnow',
    },
    securityContact: securityContact(env.VANTAGE_SECURITY_CONTACT),
    privacyActStatement: privacyActStatement(env.VANTAGE_PRIVACY_ACT_STATEMENT),
    maradmins: {
      enabled: envBool(env, 'VANTAGE_MARADMIN_ENABLED', false),
      refreshMinutes: envInt(env, 'VANTAGE_MARADMIN_REFRESH_MINUTES', 30, 1, 7 * 24 * 60),
      source: env.VANTAGE_MARADMIN_SOURCE || 'https://www.marines.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=6&Site=481&category=14336&max=50',
      fetchPages: envBool(env, 'VANTAGE_MARADMIN_FETCH_PAGES', false),
      pagesPerSync: envInt(env, 'VANTAGE_MARADMIN_PAGES_PER_SYNC', 12, 1, 50),
    },
    m365: readM365Config(env, production, test, app),
    // A demo visitor is handed a synthetic person; nobody registers.
    // On MCEN nobody signs themselves up: accounts come from an invitation, the roster or CAC provisioning.
    selfRegistration: accessMode === 'demo' || deployment.profile === 'mcen' ? false : envBool(env, 'VANTAGE_SELF_REGISTRATION', true),
    closeWithoutProof: envBool(env, 'VANTAGE_CLOSE_WITHOUT_PROOF', false),
    cac: readCacConfig(env, production),
    audit: readAuditConfig(env),
    security: readSecurityConfig(env, production, test, deployment.profile),
    oidc: readOidcConfig(env, production, test),
    operations: {
      backupMaxAgeHours: envInt(env, 'VANTAGE_BACKUP_MAX_AGE_HOURS', 168, 1, 24 * 366),
      lineageFile: databasePath === ':memory:' || lineage.toLowerCase() === 'off' ? null : lineage ? (isAbsolute(lineage) ? lineage : resolve(ROOT, lineage)) : `${databasePath}.lineage`,
      upgradeCopies: {
        dir: upgradeCopyDir ? (isAbsolute(upgradeCopyDir) ? upgradeCopyDir : resolve(ROOT, upgradeCopyDir)) : null,
        keep: envInt(env, 'VANTAGE_UPGRADE_COPIES_KEPT', 3, 1, 20),
      },
      scheduledBackups: scheduledBackupPlan(env, databasePath, production && !test && deployment.profile !== 'mcen'),
      upkeepHours: envInt(env, 'VANTAGE_DB_UPKEEP_HOURS', 24, 1, 168),
    },
  };
}

export const PROJECT_ROOT = ROOT;

/** The registrable domain two hosts share (secure.example.com and dev.example.com share example.com), or the first host. */
export function sharedDomain(a: string, b: string): string {
  if (a === b || /^[\d.]+$|:/.test(a) || /^[\d.]+$|:/.test(b)) return a;
  const x = a.split('.').reverse(); const y = b.split('.').reverse();
  const common: string[] = [];
  for (let i = 0; i < Math.min(x.length, y.length) && x[i] === y[i]; i++) common.push(x[i]);
  return common.length >= 2 ? common.reverse().join('.') : a;
}

function readM365Config(env: NodeJS.ProcessEnv, production: boolean, test: boolean, publicUrl: string): AppConfig['m365'] {
  const clientId = String(env.VANTAGE_M365_CLIENT_ID || '').trim();
  const clientSecret = String(env.VANTAGE_M365_CLIENT_SECRET || '');
  const tenant = String(env.VANTAGE_M365_TENANT || 'organizations').trim();
  if (clientId && !/^[0-9a-f-]{36}$/i.test(clientId)) throw new Error('VANTAGE_M365_CLIENT_ID must be the application (client) id, a GUID.');
  if (clientId && !clientSecret) throw new Error('VANTAGE_M365_CLIENT_SECRET is required when VANTAGE_M365_CLIENT_ID is set.');
  if (!/^(organizations|[0-9a-f-]{36}|[a-z0-9.-]+\.[a-z]{2,})$/i.test(tenant)) throw new Error('VANTAGE_M365_TENANT must be organizations, a tenant id, or a verified domain.');
  const override = env.VANTAGE_M365_TEST_ENDPOINT ? String(env.VANTAGE_M365_TEST_ENDPOINT).replace(/\/$/, '') : null;
  if (override && (production || !test)) throw new Error('VANTAGE_M365_TEST_ENDPOINT is for the test suite only.');
  return { clientId, clientSecret, tenant, redirectUri: `${publicUrl}/api/correspondence/connectors/callback`, endpointOverride: override };
}
