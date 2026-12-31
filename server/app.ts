import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppConfig } from './config.ts';
import { PROJECT_ROOT } from './config.ts';
import { openDatabase, metaSet, metaGet } from './db/index.ts';
import type { AppContext } from './context.ts';
import { auditMailRefusal, createMailer } from './services/email.ts';
import { attachContext } from './auth/middleware.ts';
import { HttpError, forbidden, isBoundaryRefusal } from './lib/errors.ts';
import { anchorAuditChainIfChanged, audit } from './services/audit.ts';
import { checkTrailOf } from './services/backupCheck.ts';
import { databaseUpkeepTick, describeUpkeep, runDatabaseUpkeep, stopDatabaseUpkeep, upkeepRunning } from './services/databaseUpkeep.ts';
import { countDays } from './services/dailyCounts.ts';
import { hostPlan, facesOf, linksMeta, type Face, type HostPlan } from './lib/hosts.ts';
import { clientIp, sendError, trustProxySetting } from './lib/http.ts';
import { precompressed, sendDocument } from './lib/compress.ts';
import { VERSION } from './version.ts';
import { authRouter, restoreSignedInMarker } from './routes/auth.ts';
import { meRouter } from './routes/me.ts';
import { recordsRouter } from './routes/records.ts';
import { workRouter } from './routes/work.ts';
import { correspondenceRouter } from './routes/correspondence.ts';
import { recordRouter } from './routes/record.ts';
import { draftsRouter } from './routes/drafts.ts';
import { demoRouter, demoGuard } from './routes/demo.ts';
import { assertDatabaseMatchesMode, purgeExpired } from './services/demo.ts';
import { record } from './services/telemetry.ts';
import { pruneEvents } from './services/usage.ts';
import { pruneSources, reconcileInterruptedJobs } from './services/intake.ts';
import { pruneStagedImports } from './services/recordImport.ts';
import { expireFormDrafts } from './services/drafts.ts';
import { DRAFT_KEPT_DAYS } from '../shared/drafts.ts';
import { expireNotifications } from './services/notifications.ts';
import { expireTeamMessages, settleInterruptedTeamSends } from './services/teamMessages.ts';
import { TEAM_MESSAGE_RETENTION_DAYS } from '../shared/teamMessages.ts';
import { NOTICE_RETENTION_DAYS } from '../shared/notifications.ts';
import { pruneStagedCatalogs } from './services/courseCatalog.ts';
import { STAGED_CATALOG_HOURS } from '../shared/courses.ts';
import { orgRouter } from './routes/org.ts';
import { teamMessagesRouter } from './routes/teamMessages.ts';
import { miscRouter } from './routes/misc.ts';
import { reportCenterRouter } from './routes/reportCenter.ts';
import { errorReportsRouter } from './routes/errorReports.ts';
import { platformRouter } from './routes/platform.ts';
import { sweepExpiries, warnEndingAccess } from './services/access.ts';
import { demoAccessEndsNow, endExpiredDemoAccess } from './services/demoInstances.ts';
import { orgsRouter } from './routes/orgs.ts';
import { brandRouter } from './routes/brand.ts';
import { supportRouter, publicSupportRouter } from './routes/support.ts';
import { pruneSessions, sessionCount } from './auth/sessions.ts';
import { staffWithoutFactor } from './auth/staffFactor.ts';
import { configureLimits, configureAiLimits, pruneLimiters } from './auth/limiter.ts';
import { syncMaradmins } from './services/maradmins.ts';
import { DigestsFailed, runDigestTick } from './services/digest.ts';
import { now } from './lib/ids.ts';
import { sweepSpools } from './lib/spool.ts';
import { purgeDeleted } from './services/records.ts';
import { releaseStaleClaims } from './services/work.ts';
import { sealBacklog, anchorCaseHeads } from './services/caseSeal.ts';
import { loadRuntime } from './runtime.ts';
import { describeUnopened, loadChainKey, readChainKey, resealStoredSecrets, sealedUnderPreviousSecret, unopenedSealedValues } from './lib/keys.ts';
import { configurePasswordHashing } from './lib/crypto.ts';
import { announcePublicPage, indexNowKey } from './services/indexNow.ts';
import { applyRuntimeLocks, installTopologyGuard } from './services/deployment.ts';
import { maintenanceNotice } from './services/maintenance.ts';
import { armMaintenanceTimer, disarmMaintenanceTimer, sweepScheduledMaintenance } from './services/maintenanceSchedule.ts';
import { auditMigrations, LONG_INTERVAL_MS, noteJobsStarted, recordRelease, runWhenDue, trackedJob, type ByHand } from './services/operations.ts';
import { takeScheduledBackup } from './services/scheduledBackup.ts';
import { tallyNotFound } from './lib/notFoundTally.ts';
import { auditDrills, auditRestores, auditServerBackups, auditUpgrades, detectReplacement, runLineageJob, writeLineage } from './services/recovery.ts';
import { plural } from '../shared/metrics.ts';
export { loadRuntime };

/**
 * Opens the database with what every process needs to use it: its keys, the runtime settings and the guards. A start also
 * settles what the last server left: it re-seals secrets, audits what happened since, ends old sessions, marks unfinished
 * imports and messages as failed and notes the lineage. All of that is in use while a server runs, so a script beside one
 * leaves it out with `settle: false` (openForScript in start.ts).
 */
export function createContext(config: AppConfig, { settle = true }: { settle?: boolean } = {}): AppContext {
  configurePasswordHashing(config.security.passwordIterations);
  // The copy kept before an upgrade has its trail checked under this secret, so a start says before it migrates when a
  // restore would refuse that copy (ADR-0041).
  const trail = (copy: Parameters<typeof checkTrailOf>[0]) => { const { fault } = checkTrailOf(copy, config); return fault ? { ok: false, reason: fault.message } : { ok: true }; };
  const db = openDatabase(config.databasePath, { upgradeCopy: { ...config.operations.upgradeCopies, trail } });
  // Before anything is written: a database put in place outside the restore command is recorded (ADR-0014).
  if (settle) detectReplacement({ db, config });
  const rotated = sealedUnderPreviousSecret(db, config);
  // Moving the keys to a new secret is a start's to do: the server running now would not open what was sealed under it.
  if (!settle && rotated && readChainKey(db, config).key !== null) {
    db.close();
    throw new Error('VANTAGE_SECRET is not the one this database was last started with. Nothing was changed. Start the server with the new secret first, or run this with the one the server is using.');
  }
  const chainKey = loadChainKey(db, config);
  const resealed = settle ? resealStoredSecrets(db, config) : 0;
  if (resealed) console.log(`Re-sealed ${resealed} stored secret(s) under the new VANTAGE_SECRET. Remove VANTAGE_SECRET_PREVIOUS before the next start.`);
  const unopened = unopenedSealedValues(db);
  if (unopened.length) console.warn(`No secret this start was given opens ${unopened.reduce((n, u) => n + u.count, 0)} stored value(s) (${describeUnopened(unopened)}). They were left as they are and will not work: set every earlier secret in VANTAGE_SECRET_PREVIOUS and start again, or have their owners set them up again.`);
  const runtime = loadRuntime(db, config);
  const ctx: AppContext = { db, config, chainKey, mailer: createMailer(config, db, (refused) => auditMailRefusal(ctx, refused)), runtime, saveRuntime: () => metaSet(db, 'runtime', JSON.stringify(runtime)) };
  assertDatabaseMatchesMode(ctx);
  // A dedicated deployment's database holds one Unit Instance; the database connection refuses a second (ADR-0007).
  installTopologyGuard(db, config.deployment);
  applyRuntimeLocks(config, runtime);
  configureLimits({ mutations: config.limits.mutationsPer15Minutes, registrations: config.limits.registrationsPer15Minutes, consoleReads: config.limits.consoleReadsPer15Minutes });
  configureAiLimits({ global: config.ai.requestsPerMinute, perUser: config.ai.perUserRequestsPerMinute });
  if (!settle) return ctx;
  // Each schema migration this start ran, or the schema a new database began at, goes in the audit trail (ADR-0013); so does
  // what the upgrade verification found, each restore or replacement of the database, and each backup taken on the
  // server since the service last ran (ADR-0014), and each restore drill run beside it (ADR-0041).
  auditMigrations(ctx);
  auditUpgrades(ctx);
  auditRestores(ctx);
  auditServerBackups(ctx);
  auditDrills(ctx);
  // A changed VANTAGE_SECRET is a key rotation: the trail says this start made it, and what it sealed again.
  if (rotated || resealed) audit(ctx, { actor_id: null, action: 'secret_rotated', entity: 'database', detail: `VANTAGE_SECRET changed: ${rotated ? 'the audit chain key wrapped under it, ' : ''}${resealed} stored secret${resealed === 1 ? '' : 's'} sealed again` });
  // What neither secret opened is on the trail too: where, and how many, never a value.
  if (unopened.length) audit(ctx, { actor_id: null, action: 'sealed_values_unopened', entity: 'database', detail: `no configured secret opens: ${describeUnopened(unopened)}`.slice(0, 300) });
  // Usernames named in VANTAGE_PLATFORM_OWNERS (or the older VANTAGE_OPERATOR) always own the platform. A grant the
  // configuration makes is audited when it is made, not on every start that finds it already in place.
  if (config.operatorUsernames.length) {
    const named = db.prepare('SELECT id, username FROM users WHERE lower(username) IN (SELECT value FROM json_each(?))').all(JSON.stringify(config.operatorUsernames)) as Array<{ id: string; username: string }>;
    const grant = db.prepare("INSERT OR IGNORE INTO platform_roles (user_id, role, granted_by, created_at) VALUES (?, 'owner', NULL, ?)");
    for (const u of named) {
      if (grant.run(u.id, now()).changes) audit(ctx, { actor_id: null, action: 'platform_owner_configured', entity: 'platform_roles', entity_id: u.id, subject_id: u.id, detail: `${u.username} is Lead Vantage Administrator (owner): named in VANTAGE_PLATFORM_OWNERS` });
    }
  }
  if (config.security.staffSecondFactor) {
    const exposed = staffWithoutFactor(ctx);
    if (exposed.length) console.warn(`${exposed.length} Vantage staff account(s) have no second factor and cannot sign in with a password: ${exposed.join(', ')}. See docs/operations.md.`);
  }
  pruneSessions(ctx);
  const interrupted = reconcileInterruptedJobs(ctx);
  if (interrupted) console.warn(`Marked ${interrupted} interrupted import job(s) as failed.`);
  const unsent = settleInterruptedTeamSends(ctx);
  if (unsent) console.warn(`Marked ${unsent} team message copies a stopped send never emailed as not delivered.`);
  if (!metaGet(db, 'case_seals_backfilled')) {
    const sealed = sealBacklog(ctx);
    metaSet(db, 'case_seals_backfilled', now());
    if (sealed) console.log(`Sealed ${sealed} existing document-history entries.`);
  }
  // The newest entry this start leaves, noted beside the database: what the next start checks it against (ADR-0014).
  writeLineage(ctx, { force: true });
  return ctx;
}

/**
 * Refusals that are not a denial of authority: asking the person to confirm it is them (step-up with a password, a CAC
 * or the organization's sign-in), a wrong password while confirming, and the Unit Instance boundary, which audits its own.
 */
const NOT_DENIALS = new Set(['sudo_required', 'cac_required', 'oidc_required', 'bad_password', 'cross_instance']);
const DENIAL_QUIET_MS = 10 * 60_000;
/** Refusals remembered for the quiet period at most; past this, expired ones go first, then the oldest. */
const DENIALS_REMEMBERED = 5000;
const recentDenials = new WeakMap<AppContext, Map<string, number>>();

/**
 * A signed-in person refused at the administration routes goes in the audit trail (ADR-0013): the Vantage Administrator
 * console's as enterprise administration, a unit's or a Unit Instance's as unit administration. The same refusal of the
 * same person on the same route is written once in ten minutes, so a page that keeps asking does not flood the trail.
 */
function auditDenial(ctx: AppContext, req: Request, err: HttpError) {
  // Drafts too: a refusal there is someone saving a draft for a Marine they may not act for (ADR-0030).
  const area = /^\/api\/(platform|orgs?|drafts)(?:\/|$)/.exec(req.originalUrl.split('?')[0])?.[1];
  if (!area || !req.user || err.status !== 403 || NOT_DENIALS.has(err.code ?? '')) return;
  // The route as declared under its router's mount, so one key covers every id; the mount alone where no route matched
  // (a router's own guard), so made-up paths beneath it are one refusal, not one each. By the time the error reaches here
  // the router has restored baseUrl, so the mount is named.
  const route = (req.route?.path ? `/api/${area}${String(req.route.path)}` : `/api/${area}/*`).slice(0, 200);
  // Where only the mount names it, the address first asked for in the quiet period says which, cut short.
  const asked = req.route?.path ? '' : ` (${req.originalUrl.split('?')[0].slice(0, 120)})`;
  const code = err.code ?? 'forbidden';
  const key = `${req.user.id}|${req.method}|${route}|${code}`;
  const at = Date.now();
  if (!recentDenials.has(ctx)) recentDenials.set(ctx, new Map());
  const seen = recentDenials.get(ctx)!;
  if ((seen.get(key) ?? 0) > at) return;
  if (seen.size >= DENIALS_REMEMBERED) {
    for (const [k, until] of seen) if (until <= at) seen.delete(k);
    // Oldest first: a Map keeps the order its keys were written in.
    for (const k of seen.keys()) { if (seen.size < DENIALS_REMEMBERED) break; seen.delete(k); }
  }
  seen.delete(key);
  seen.set(key, at + DENIAL_QUIET_MS);
  // A refusal inside a Unit Instance's routes is in that instance's trail as well.
  const orgId = area === 'orgs' ? /^\/api\/orgs\/([^/?]+)/.exec(req.originalUrl)?.[1] : undefined;
  const org = orgId ? (ctx.db.prepare('SELECT id FROM organizations WHERE id = ?').get(decodeURIComponent(orgId)) as { id: string } | undefined) : undefined;
  audit(ctx, {
    actor_id: req.user.id, action: 'access_denied', category: area === 'platform' ? 'enterprise' : 'unit', entity: 'request',
    org_id: org?.id ?? null, ip: clientIp(req), detail: `${req.method} ${route}: ${code}${asked}`,
  });
}

/** The ownership tags Google Search Console and Bing Webmaster Tools look for on the home page. */
function siteVerification({ googleVerification, bingVerification }: AppConfig['search']): string {
  return [
    googleVerification && `<meta name="google-site-verification" content="${googleVerification}" />`,
    bingVerification && `<meta name="msvalidate.01" content="${bingVerification}" />`,
  ].filter(Boolean).join('\n    ');
}

/**
 * A document as a deployment without a public site serves it (MCEN, ADR-0007): nothing in it is published, so it keeps
 * no canonical address, link-preview card, structured data or search-engine directive from the public site's build,
 * and no link into the public page it does not have.
 */
export function unpublished(html: string): string {
  return html
    .replace(/\s*<link rel="canonical"[^>]*>/g, '')
    .replace(/\s*<meta (?:property="og:|name="twitter:)[^>]*>/g, '')
    .replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
    .replace(/<meta name="robots" content="[^"]*"/, '<meta name="robots" content="noindex, nofollow"')
    .replace('<!--site-verification-->', '')
    // The plain-language pages hide their links into the public page, which is not there.
    .replace(/<html(?=[\s>])/, '<html data-public-site="none"');
}

/** The brand images other sites legitimately embed: link previews, search results, bookmarks, email. */
const SHAREABLE = /^\/(?:og\.png|favicon\.(?:ico|svg)|apple-touch-icon\.png|icon-[\w-]+\.png|mark\.svg|brand\/)/;

function inlineScriptHashes(distDir: string): string[] {
  const hashes = new Set<string>();
  for (const name of ['index.html', 'public.html', 'console.html', 'admin.html']) {
    // A build in progress may not have written the file yet: skip it rather than fail to start.
    let html: string;
    try { html = readFileSync(join(distDir, name), 'utf8'); } catch { continue; }
    // Only scripts the browser runs; JSON-LD is data, and the policy does not cover it.
    const pattern = /<script(?![^>]*\b(?:src=|type="application\/ld\+json"))[^>]*>([\s\S]*?)<\/script>/g;
    for (const match of html.matchAll(pattern)) hashes.add(`'sha256-${createHash('sha256').update(match[1], 'utf8').digest('base64')}'`);
  }
  return [...hashes];
}

/** Every path the application serves a page at; a sign-in link sent before a move still finds it. */
const APP_PATH = /^\/(?:login|register|reset|invite|setup|goals|reference|maradmins|readiness|settings|notifications|profile|governance|queue|correspondence|studio|assist)\/?$|^\/(?:work|record|records|activities|career|reports|team|support|help)(?:\/[^/]+){0,2}\/?$|^\/career\/counseling\/[^/]+\/print\/?$/;
const CONSOLE_PATH = /^\/(?:operator|console)(?:\/.*)?$/;
const ADMIN_PATH = /^\/admin(?:\/.*)?$/;
/** What every console page calls: signing in, the person's identity, ranks. */
const SIGN_IN_API = /^\/me(?:\/|$)|^\/auth\/(?:setup|login|login\/mfa|passkey\/options|passkey\/verify|cac|logout|sudo|forgot|oidc\/start|oidc\/callback)$|^\/ranks$/;

/**
 * Each host answers only the calls its own pages make (ADR-0006). The platform's administration answers only where the
 * Vantage Administrator console is served, and an organization's only where the Unit Manager console is: a session on the application
 * never reaches either unless they share its host.
 */
export function apiAllowed(faces: ReadonlySet<Face>, path: string): boolean {
  if (/^\/platform(?:\/|$)/.test(path)) return faces.has('admin');
  if (/^\/orgs(?:\/|$)/.test(path)) return faces.has('console');
  if (faces.has('app')) return true;
  if (SIGN_IN_API.test(path)) return faces.has('console') || faces.has('admin');
  // The Unit Manager console manages units and roles through the same calls the application's Team pages make.
  if (/^\/org(?:\/|$)/.test(path)) return faces.has('console');
  // Vantage support works its queue from the Vantage Administrator console.
  if (/^\/support(?:\/|$)/.test(path)) return faces.has('admin');
  return false;
}
/** The public site's plain-language pages and the prerendered document that answers each (scripts/prerender.mjs). */
export const TRUST_DOCUMENTS: Record<string, string> = { '/security': 'pages/security.html', '/accessibility': 'pages/accessibility.html', '/privacy': 'pages/privacy.html', '/changes': 'pages/changes.html' };

/** security.txt (RFC 9116) for this deployment. Expires six months after it is served; the RFC asks for under a year. */
export function securityTxt(site: string, contact: string | null, at = new Date()): string {
  const base = site.replace(/\/$/, '');
  const expires = new Date(at.getTime() + 180 * 24 * 60 * 60 * 1000);
  expires.setUTCHours(0, 0, 0, 0);
  return [
    ...(contact ? [`Contact: ${contact}`] : []),
    `Contact: ${base}/login?help=security`,
    `Expires: ${expires.toISOString().replace('.000Z', 'Z')}`,
    `Policy: ${base}/security#report`,
    'Preferred-Languages: en',
    `Canonical: ${base}/.well-known/security.txt`,
    '',
  ].join('\n');
}

/** The answer for an address that is nothing here: on brand, readable without scripts, light or dark with the device. */
const NOT_FOUND_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>Page not found · Vantage</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>
@font-face{font-family:Figtree;src:url(/fonts/figtree-normal.woff2) format("woff2");font-weight:300 900;font-display:swap}
:root{--bg:#fff;--card:#fff;--ink:#37352F;--ink2:#4A4945;--line:rgba(55,53,47,.14);--accent:#1F6FC5;--button:#1F6FC5;--logo:#37352F}
@media (prefers-color-scheme:dark){:root{--bg:#191919;--card:#202020;--ink:#E6E6E3;--ink2:#C3C2BE;--line:rgba(255,255,255,.1);--accent:#6FB0EE;--button:#1F6FC5;--logo:#E6E6E3}}
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font-family:Figtree,Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{width:min(100%,440px);padding:36px 32px;border-radius:12px;background:var(--card);box-shadow:0 0 0 1px var(--line),0 16px 40px -24px rgba(15,15,15,.22);text-align:center}
.mark{display:inline-flex;align-items:center;gap:6px;font-weight:700;letter-spacing:-.015em;font-size:18px;color:var(--logo)}.mark img{width:22px;height:22px}
.code{margin:28px 0 0;font-size:14px;font-weight:600;color:var(--accent)}
h1{margin:6px 0 0;font-size:28px;line-height:1.15;letter-spacing:-.03em;font-weight:700}p{margin:12px 0 0;font-size:15px;line-height:1.6;color:var(--ink2)}
nav{margin-top:28px;display:flex;flex-wrap:wrap;justify-content:center;gap:10px}a{color:inherit}
nav a{display:inline-flex;align-items:center;padding:10px 16px;border-radius:8px;font-weight:600;font-size:14px;text-decoration:none;box-shadow:inset 0 0 0 1px var(--line)}
nav a:first-child{background:var(--button);color:#fff;box-shadow:none}nav a:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
</style></head><body><main><span class="mark"><img src="/favicon.svg" alt="" width="22" height="22">Vantage</span><p class="code">404</p><h1>Page not found</h1><p>This address does not match anything here. It may have moved, or the link may be incomplete.</p><nav><a href="/">Go to Vantage</a><a href="/login">Sign in</a></nav></main></body></html>`;
const APP_ROBOTS = 'User-agent: *\nAllow: /login\nAllow: /register\nAllow: /reset\nAllow: /invite\nDisallow: /\n';

/** The console address for an old /operator?tab= link or a /console path, on whichever host the console lives. */
function consoleTarget(hosts: HostPlan, path: string, query: string): string {
  const rest = path.startsWith('/console') ? path.slice('/console'.length) : '';
  return hosts.url('console', `${hosts.consoleBase}${rest || '/'}${query}`);
}

/**
 * /operator?tab=… was the single Unit Manager console of a self-hosted instance. Its tabs now live in two places: what runs
 * the service in the Vantage Administrator console, what runs an organization in the Unit Manager console. Old links land on the right one.
 */
const ADMIN_TABS: Record<string, string> = { overview: '', settings: 'settings', ai: 'ai', metrics: 'metrics', users: 'accounts', units: 'orgs', email: 'email', usage: 'usage', audit: 'audit', data: 'data' };
const CONSOLE_TABS: Record<string, string> = { personnel: 'personnel', retention: 'retention', privacy: 'privacy' };
function operatorTarget(hosts: HostPlan, query: string): string {
  const tab = new URLSearchParams(query.replace(/^\?/, '')).get('tab') || '';
  if (tab in CONSOLE_TABS) return consoleTarget(hosts, `/console/${CONSOLE_TABS[tab]}`, '');
  if (tab in ADMIN_TABS) return adminTarget(hosts, `/admin${ADMIN_TABS[tab] ? `/${ADMIN_TABS[tab]}` : ''}`, '');
  return consoleTarget(hosts, '/console', '');
}

function adminTarget(hosts: HostPlan, path: string, query: string): string {
  const rest = path.startsWith('/admin') ? path.slice('/admin'.length) : '';
  return hosts.url('admin', `${hosts.adminBase}${rest || '/'}${query}`);
}

export function createApp(ctx: AppContext) {
  const { config } = ctx;
  const app = express();
  // Without a public site (MCEN), / is the application's front door like any other page of it.
  const { publicSite } = config.deployment;
  const isAppPath = (path: string) => APP_PATH.test(path) || (!publicSite && path === '/');
  const distDir = join(PROJECT_ROOT, 'dist');
  const scriptSrc = ["'self'", ...inlineScriptHashes(distDir)].join(' ');
  // Read once, and tolerate a build in progress: the API serves without the client rather than failing to start.
  let shellHtml: string | null;
  try { shellHtml = readFileSync(join(distDir, 'index.html'), 'utf8'); } catch { shellHtml = null; }
  const clientBuild = shellHtml ? shellHtml.match(/<meta name="vantage-client-build" content="([a-f0-9]{16})"/)?.[1] ?? createHash('sha256').update(shellHtml).digest('hex').slice(0, 16) : null;
  const build = String(process.env.RENDER_GIT_COMMIT || process.env.VANTAGE_BUILD_ID || clientBuild || VERSION).slice(0, 64);
  // The Vantage Administrator console says which build serves, and since when (ADR-0011).
  recordRelease(ctx, { build, client: clientBuild });

  app.disable('x-powered-by');
  app.set('trust proxy', trustProxySetting(config.trustProxy));
  app.set('etag', false);
  app.use(attachContext(ctx));
  // Which addresses end in 404, by path alone, for the console's Health page (the host keeps no request log).
  app.use(tallyNotFound);

  // Pages talk to this server only, every console included: GenAI.mil takes no calls from a page (it refuses the CORS
  // preflight), so the server asks it and the gateway never appears in connect-src.
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src 'none'; worker-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'${config.production ? '; upgrade-insecure-requests' : ''}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=(), interest-cohort=(), publickey-credentials-get=(self), publickey-credentials-create=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', SHAREABLE.test(req.path) ? 'cross-origin' : 'same-origin');
    res.setHeader('Origin-Agent-Cluster', '?1');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    if (req.path.startsWith('/api/')) { res.setHeader('Cache-Control', 'no-store, max-age=0'); res.setHeader('Pragma', 'no-cache'); }
    if (config.production) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    next();
  });

  if (config.search.indexNow) {
    const key = indexNowKey(ctx);
    app.get(`/${key}.txt`, (_req, res) => res.type('text/plain').send(key));
  }

  app.get('/api/health', (req, res) => {
    try {
      ctx.db.prepare('SELECT 1').get();
      // Unauthenticated, so it says only that the service and its database answer, and which client build to load. The
      // version, uptime, mode and profile are on the Vantage Administrator console's health page (VANTAGE-SEC-013).
      res.json({ ok: true, client: clientBuild });
    } catch (error) {
      console.error('Health check failed:', error);
      res.status(503).json({ ok: false, error: 'Database health check failed.' });
    }
  });

  // Which face of Vantage the request's host serves. A host the deployment does not name (the bare domain, the
  // platform's own hostname) is sent on to the one that serves the page, so old links and bookmarks keep working.
  const hosts = hostPlan(config);
  app.use((req, res, next) => {
    const faces = hosts.facesFor(req);
    if (faces) { res.locals.faces = faces; return next(); }
    if (req.path.startsWith('/api/')) return res.status(421).json({ error: `Vantage is at ${config.urls.app} now. Reload the page.`, code: 'moved' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(421).end();
    const query = req.originalUrl.slice(req.path.length);
    if (req.path === '/operator') return res.redirect(301, operatorTarget(hosts, query));
    if (CONSOLE_PATH.test(req.path)) return res.redirect(301, consoleTarget(hosts, req.path, query));
    if (ADMIN_PATH.test(req.path)) return res.redirect(301, adminTarget(hosts, req.path, query));
    return res.redirect(301, hosts.url(isAppPath(req.path) ? 'app' : 'site', req.path + query));
  });

  // Signing in and confirming it is you stay open during maintenance, by every method staff may be required to use: where
  // only a card signs in, closing the card routes would leave nobody able to end it. requireAuth refuses everyone but
  // staff once they are signed in.
  const MAINTENANCE_OPEN = new Set(['/auth/login', '/auth/login/mfa', '/auth/passkey/options', '/auth/passkey/verify', '/auth/logout', '/auth/sudo', '/auth/cac', '/auth/cac/step-up']);
  app.use('/api', (req, res, next) => {
    const path = req.path.toLowerCase().replace(/\/+$/, '');
    if (!apiAllowed(facesOf(res), path)) return res.status(404).json({ error: 'No such API route.', code: 'not_found' });
    if (ctx.runtime.maintenance && path.startsWith('/auth') && !MAINTENANCE_OPEN.has(path) && req.method !== 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({ error: maintenanceNotice(ctx), code: 'maintenance' });
    }
    next();
  });

  const json = express.json({ limit: '4mb' });
  // Paths whose body is a file, taken in by the route itself once it has decided who is asking. A file sent to a record
  // (ADR-0025) is one of them whatever type it is declared as, so a body declared as JSON is not read here first. A
  // message to a unit carries its files in JSON, read by the route's own parser once the sender is settled (ADR-0049).
  const RAW_BODY_PATHS = /^\/api\/(?:(?:admin|platform)\/import\/?$|work\/sources\/?$|correspondence\/messages\/import\/?$|me\/imports\/?$|records\/[^/]+\/[^/]+\/attachments\/?$|platform\/course-sources\/[^/]+\/import\/?$|org\/units\/[^/]+\/message\/?$|(?:platform|orgs\/[^/]+)\/brand\/mark\/?$)/i;
  app.use((req, res, next) => (RAW_BODY_PATHS.test(req.path) ? next() : json(req, res, next)));
  app.use(cookieParser());

  app.use(demoGuard);
  app.use('/api/demo', demoRouter);
  // The uploaded marks, as images (ADR-0078): the service's for anyone, a Unit Instance's for its own people.
  app.use('/api/brand', brandRouter);

  app.get('/api/ranks', (_req, res) => res.json(ctx.db.prepare('SELECT id, grade, abbr, name, tier FROM ranks ORDER BY sort').all()));
  app.use('/api/auth', authRouter);
  app.use('/api/me', meRouter);
  app.use('/api/records', recordsRouter);
  app.use('/api/work', workRouter);
  app.use('/api/record', recordRouter);
  app.use('/api/drafts', draftsRouter);
  app.use('/api/correspondence', correspondenceRouter);
  app.use('/api/org', orgRouter);
  app.use('/api/team-messages', teamMessagesRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/public-support', publicSupportRouter);
  app.use('/api/report-center', reportCenterRouter);
  app.use('/api/error-reports', errorReportsRouter);
  app.use('/api', miscRouter);
  app.use('/api/platform', platformRouter);
  app.use('/api/orgs', orgsRouter);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'No such API route.', code: 'not_found' }));

  const routeFamily = (path: string): string => {
    const segment = path.replace(/^\/api\//, '').split('/')[0] || 'other';
    const known = ['records', 'record', 'work', 'correspondence', 'studio', 'metrics', 'reports', 'org', 'auth', 'admin', 'ai'];
    if (segment === 'imports') return 'imports';
    return known.includes(segment) ? segment : 'other';
  };

  /** A change to an audit entry the database refused: the log is append-only (ADR-0013). */
  const appendOnlyRefusal = (err: unknown) => err instanceof Error && (err as { code?: string }).code === 'SQLITE_CONSTRAINT_TRIGGER' && err.message.startsWith('audit_append_only:');
  /** Dates the database refused because they end before they start (ADR-0018): a request to correct, not a failure. */
  const timeframeRefusal = (err: unknown) => err instanceof Error && (err as { code?: string }).code === 'SQLITE_CONSTRAINT_TRIGGER' && err.message.startsWith('timeframe:');

  app.use((caught: unknown, req: Request, res: Response, _next: NextFunction) => {
    // A failed streamed download may already have sent its headers. Express must close that response instead of
    // attempting a second JSON response and raising ERR_HTTP_HEADERS_SENT.
    if (res.headersSent) return _next(caught);
    const err = isBoundaryRefusal(caught) ? forbidden('That would join records from two Unit Instances.', 'cross_instance')
      : appendOnlyRefusal(caught) ? forbidden('The audit trail is append-only: an entry is never changed or removed.', 'audit_append_only')
        : timeframeRefusal(caught) ? new HttpError(400, 'A record cannot end before it starts, and one still going on has no end yet.', 'timeframe')
          : caught;
    if (err instanceof HttpError) {
      if (err.status === 403) {
        record(ctx, 'security.authorization_denied', { route: routeFamily(req.path) });
        try { auditDenial(ctx, req, err); } catch { /* the refusal stands */ }
      }
      // A refusal at the boundary goes in the audit trail with who asked, so reaching across it is seen, not just counted.
      if (err.code === 'cross_instance') {
        try { audit(ctx, { actor_id: req.user?.id ?? null, action: 'cross_instance_refused', entity: 'request', detail: `${req.method} ${req.path}: ${err.message}` }); } catch { /* the refusal stands */ }
      }
      if (err.status >= 500) record(ctx, 'reliability.request_failed', { status: err.status, route: routeFamily(req.path) });
      return sendError(res, err);
    }
    const e = err as { type?: string; status?: number; message?: string };
    if (e?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.', code: 'too_large' });
    if (e?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON.', code: 'bad_json' });
    if (e?.type === 'charset.unsupported') return res.status(415).json({ error: 'Use UTF-8 for this request.', code: 'unsupported_charset' });
    if (e?.type === 'encoding.unsupported') return res.status(415).json({ error: 'That request encoding is not supported.', code: 'unsupported_encoding' });
    // A part of an address with a broken percent sign, which the router could not read (it marks the error 400).
    if (err instanceof URIError && e.status === 400) return res.status(400).json({ error: 'That address cannot be read. Check the link.', code: 'bad_address' });
    // The sender stopped part way, as a page does with a file its person has left: nobody reads this, and nothing failed.
    if (e?.type === 'request.aborted') return res.status(400).json({ error: 'The request was stopped before all of it arrived.', code: 'request_aborted' });
    if (e?.type === 'request.size.invalid') return res.status(400).json({ error: 'The request body length does not match its declared size.', code: 'invalid_body_size' });
    console.error('Unhandled request error:', err);
    record(ctx, 'reliability.request_failed', { status: 500, route: routeFamily(req.path) });
    return res.status(500).json({ error: 'The server could not complete that request.', code: 'server_error' });
  });

  if (shellHtml) {
    // Only public marketing routes are indexable, before any JavaScript runs. Without a public site, none are, and
    // only the plain-language pages (security, accessibility, privacy, changes) remain, for users and their ISSM.
    const publicRoutes = new Set([...(publicSite ? ['/', '/display', '/about'] : []), ...Object.keys(TRUST_DOCUMENTS)]);
    // Each document says where the other faces live, for the links between them.
    const withLinks = (html: string) => html.replace('</head>', `    ${linksMeta(hosts.links)}\n  </head>`);
    const served = (html: string) => (publicSite ? html.replace('<!--site-verification-->', siteVerification(config.search)) : unpublished(html));
    // The application shell is noindex in its source; the public page is its own document, public.html.
    const shell = withLinks(publicSite ? shellHtml : unpublished(shellHtml));
    const read = (name: string) => { try { return readFileSync(join(distDir, name), 'utf8'); } catch { return null; } };
    const publicPage = publicSite ? read('public.html')?.replace('<!--site-verification-->', siteVerification(config.search)) ?? null : null;
    const trustPages = new Map(Object.entries(TRUST_DOCUMENTS).map(([path, file]) => [path, (() => { const html = read(file); return html ? served(html) : null; })()] as const));
    const consolePage = read('console.html');
    const consoleDocument = consolePage ? withLinks(consolePage) : null;
    const adminPage = read('admin.html');
    const adminDocument = adminPage ? withLinks(adminPage) : null;
    app.use((req, res, next) => {
      if (/^\/(?:index|public|console|admin)\.html$|^\/pages\//.test(req.path)) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      next();
    });
    // The public site's crawl rules belong to the public site. The application lets crawlers read its sign-in
    // pages' noindex and nothing else; the console is closed to them.
    app.get('/robots.txt', (_req, res, next) => {
      const faces = facesOf(res);
      if (!publicSite) return res.type('text/plain').send('User-agent: *\nDisallow: /\n');
      if (faces.has('site')) return next();
      res.type('text/plain').send(faces.has('app') ? APP_ROBOTS : 'User-agent: *\nDisallow: /\n');
    });
    // RFC 9116: where to report a vulnerability. Generated, so its expiry is always ahead of it and its links name this
    // deployment; an owner's own contact (VANTAGE_SECURITY_CONTACT) comes first when one is set.
    app.get(['/.well-known/security.txt', '/security.txt'], (req, res) => {
      if (req.path === '/security.txt') return res.redirect(301, '/.well-known/security.txt');
      res.type('text/plain').setHeader('Cache-Control', 'public, max-age=86400');
      res.send(securityTxt(config.urls.site, config.securityContact));
    });
    // Without a public site there is nothing to map or describe, and its prerendered page is not served either.
    if (!publicSite) app.get(/^\/(?:sitemap\.xml|llms\.txt|public\.html)$/, (_req, res) => res.status(404).type('html').send(NOT_FOUND_HTML));
    app.get(/^\/(?:sitemap\.xml|llms\.txt)$/, (req, res, next) => (facesOf(res).has('site') ? next() : res.redirect(301, hosts.url('site', req.path))));
    // The build leaves a Brotli and a gzip copy beside each script and style; a browser that takes one gets it.
    app.use('/assets', precompressed(join(distDir, 'assets')), express.static(join(distDir, 'assets'), { immutable: true, maxAge: '1y', index: false }));
    app.use(express.static(distDir, { index: false, maxAge: '1h', setHeaders: (res, path) => {
      const req = (res as unknown as { req: Request }).req;
      if (path.endsWith('sw.js')) { res.setHeader('Cache-Control', 'no-cache'); res.setHeader('CDN-Cache-Control', 'no-store'); }
      else if (req.path.startsWith('/videos/')) res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=86400');
      // Icons, the manifest and the social card are addressed by content hash, so a versioned URL never changes.
      else if (req.query.v) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (req.path.startsWith('/fonts/')) res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
      else if (req.path.startsWith('/brand/')) res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
    } }));

    const notFound = (res: Response) => res.status(404).type('html').send(NOT_FOUND_HTML);
    // Once somebody has an account the instance never goes back to first-time setup, so the answer is kept.
    let setUp = false;
    const instanceSetUp = () => (setUp ||= Boolean(ctx.db.prepare('SELECT 1 FROM users LIMIT 1').get()));
    app.get(/^(?!\/api\/).*/, (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.vary('Cookie');
      // A page can clear the signed-in marker just after a newer sign-in set it; a document served to a live session
      // puts it back, so the page loads signed in. A dead session cookie is left in place; without its own marker it
      // counts as signed out here (routes/auth.ts).
      const signedIn = restoreSignedInMarker(req, res);
      const faces = facesOf(res);
      const path = req.path;
      const query = req.originalUrl.slice(req.path.length);
      const page = (html: string) => sendDocument(req, res, html);

      // The Vantage Administrator console, for Vantage staff: the whole of a host of its own, or /admin on a shared one.
      const adminPath = ADMIN_PATH.test(path);
      if (faces.has('admin') && (hosts.adminBase === '' || adminPath) && config.accessMode === 'accounts') {
        if (hosts.adminBase === '' && adminPath) return res.redirect(301, adminTarget(hosts, path, query));
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        return adminDocument ? page(adminDocument) : notFound(res);
      }
      if (adminPath && config.accessMode === 'accounts') return res.redirect(301, adminTarget(hosts, path, query));

      // The Unit Manager console: the whole of a host of its own, or /console on a shared one.
      const consolePath = CONSOLE_PATH.test(path);
      if (faces.has('console') && (hosts.consoleBase === '' || consolePath) && config.accessMode === 'accounts') {
        if (path === '/operator') return res.redirect(301, operatorTarget(hosts, query));
        if (hosts.consoleBase === '' && consolePath) return res.redirect(301, consoleTarget(hosts, path, query));
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        return consoleDocument ? page(consoleDocument) : notFound(res);
      }
      if (path === '/operator' && config.accessMode === 'accounts') return res.redirect(301, operatorTarget(hosts, query));
      if (consolePath && config.accessMode === 'accounts') return res.redirect(301, consoleTarget(hosts, path, query));

      // The public site. / is the public page on a host of its own; on a host shared with the application, only
      // for a signed-out visitor to a set-up instance with accounts (first-time setup and the demo are the app's).
      if (publicRoutes.has(path)) {
        if (faces.has('site')) {
          const servePublic = path !== '/' || !faces.has('app') || (!signedIn && config.accessMode === 'accounts' && instanceSetUp());
          const document = trustPages.get(path) ?? publicPage;
          if (!publicSite) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          if (servePublic && document) return page(document);
          if (!faces.has('app')) return notFound(res);
        } else if (path !== '/') return res.redirect(301, hosts.url('site', path + query));
      }

      // The application.
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (!publicRoutes.has(path) && !isAppPath(path)) {
        // Somebody signed in who follows a bad link keeps the app around them: the shell, answered 404, shows its
        // own "no page here" with the navigation still there. A file-like path, or anyone else, gets the plain page.
        if (signedIn && faces.has('app') && !/\.[a-z0-9]{1,8}$/i.test(path)) return res.status(404).type('html').send(shell);
        return notFound(res);
      }
      if (!faces.has('app')) return res.redirect(301, hosts.url('app', path + query));
      // The service worker keeps only this document as the app's offline copy (public/sw.js).
      res.setHeader('X-Vantage-Document', 'app');
      return page(shell);
    });
  }
  return app;
}

/** A scheduled job (ADR-0054). */
export interface ScheduledJob {
  name: string;
  label: string;
  everyMs: number;
  /** Returns what it did in a sentence, the run's result in the job's history. */
  run: () => unknown;
  /** Absent for a job that runs only on its schedule: one that removes something kept, sends the digest, or purges demos. */
  byHand?: ByHand;
  /** A first run this long after the start, as well as every `everyMs`. */
  firstAfterMs?: number;
}

/**
 * The service's scheduled jobs. Each is tracked for the Vantage Administrator console (ADR-0011) and each run saved
 * (ADR-0054). A job that removes something on its schedule (the recycle bin, sources, imports, catalogs, saved drafts,
 * notices, team messages, product events, export files a stopped process left), the digest, which mails each person at their own hour, and the demo purge run
 * only on their schedules; every other job may also be started by hand, as its schedule would run it.
 */
export function scheduledJobs(ctx: AppContext): ScheduledJob[] {
  const job = (name: string, label: string, everyMs: number, run: () => unknown, byHand?: ByHand, firstAfterMs?: number): ScheduledJob => ({ name, label, everyMs, run, byHand, firstAfterMs });
  const jobs: ScheduledJob[] = [
    job('sessions', 'Session prune', 15 * 60_000, () => { const before = sessionCount(ctx); pruneLimiters(); pruneSessions(ctx); return `${plural(before - sessionCount(ctx), 'expired session')} removed.`; }, {}),
    job('recycle_bin', 'Purge', 6 * 60 * 60_000, () => {
      const r = purgeDeleted(ctx);
      if (r.records) console.log(`${now()} purged ${r.records} records from the recycle bin`);
      return r.blocked ? 'Nothing purged: a legal hold covers every Unit Instance.' : `${plural(r.records, 'record')}, ${plural(r.attachments, 'file')} and ${plural(r.comments, 'comment')} purged${r.held ? `; ${r.held} kept under a legal hold` : ''}.`;
    }),
    // Time-bound authority ends on time: expired roles and Vantage access leave the tables and enter the audit trail.
    job('expiries', 'Expiry sweep', 60_000, () => {
      // Roles that end with a demonstration's access are told once, by the demonstration below.
      const r = sweepExpiries(ctx, undefined, (orgId, userId, at) => demoAccessEndsNow(ctx, orgId, userId, at));
      // Access to a demonstration instance ends on its date too (ADR-0076).
      const demo = endExpiredDemoAccess(ctx);
      if (demo) console.log(`${now()} expiry sweep: ${demo} demonstration accesses ended`);
      const warned = warnEndingAccess(ctx);
      if (r.accessExpired || r.unitRoles || r.orgRoles) console.log(`${now()} expiry sweep: ${r.accessExpired} access grants, ${r.unitRoles} unit roles, ${r.orgRoles} organization roles ended`);
      return `Ended ${plural(r.accessExpired, 'Vantage access grant')}, ${plural(r.unitRoles, 'unit role')} and ${plural(r.orgRoles, 'Unit Instance role')}; ${plural(r.accessLapsed, 'access request')} lapsed; ${warned} told their access ends soon.`;
    }, {}),
    // Maintenance planned ahead closes the service at its start (ADR-0053): a timer to the second, and this sweep as the net
    // for a start the timer missed (a restart, a clock change) and for telling the staff once its planned end has passed.
    job('maintenance_schedule', 'Scheduled maintenance', 60_000, () => {
      const r = sweepScheduledMaintenance(ctx);
      if (r.started || r.missed) console.log(`${now()} scheduled maintenance: ${r.started} started, ${r.missed} missed`);
      return `Planned maintenance: ${r.started} started, ${r.missed} missed, ${r.reopened} opened again at its end.`;
    }, {}),
    // A file being drawn for download that a stopped process left in the temporary directory (ADR-0057); the server's
    // start sweeps them too. It removes files, so it runs only on its schedule.
    job('export_spools', 'Export file sweep', 60 * 60_000, () => { const n = sweepSpools(); if (n) console.log(`${now()} removed ${n} export files a stopped process left`); return `${plural(n, 'export file')} a stopped process left removed.`; }),
    job('stale_claims', 'Stale claim sweep', 60 * 60_000, () => { const n = releaseStaleClaims(ctx); if (n) console.log(`${now()} released ${n} stale work claims`); return `${plural(n, 'stale work claim')} released.`; }, {}),
    job('case_anchor', 'Document history anchor', 24 * 60 * 60_000, () => `Anchored the histories of ${plural(anchorCaseHeads(ctx).cases, 'document')}.`, {}),
    // The audit chain's head, written into the chain and so forwarded off the host, each day something was written (ADR-0013).
    job('audit_anchor', 'Audit chain anchor', 24 * 60 * 60_000, () => { const head = anchorAuditChainIfChanged(ctx); return head ? `Anchored the chain at entry ${head.seq}.` : 'Nothing written since the last anchor.'; }, {}),
    // A backup taken on the server and a restore drill run beside the service go in the audit trail (ADR-0014, ADR-0041),
    // and the lineage beside the database keeps up with them.
    job('backup_audit', 'Backup audit', 5 * 60_000, () => {
      const n = auditServerBackups(ctx);
      const d = auditDrills(ctx);
      if (n || d) console.log(`${now()} audited ${n} server backups and ${d} restore drills`);
      return `${plural(n, 'server backup')} and ${plural(d, 'restore drill')} entered in the trail.`;
    }, {}),
    job('lineage', 'Database lineage', 60_000, () => runLineageJob(ctx), {}),
  ];
  // A backup on the service's own schedule, where VANTAGE_BACKUP_DIR names a place for it. It looks each hour, and from
  // 15 minutes after a start, whether one is due by the age of the newest copy there, so a host that restarts often
  // neither misses one nor takes one at every start.
  const backups = ctx.config.operations.scheduledBackups;
  if (backups && !ctx.config.test) jobs.push(job('scheduled_backup', 'Scheduled backup', 60 * 60_000, () => takeScheduledBackup(ctx), {}, 15 * 60_000));
  // The database checked for damage, its statistics refreshed and its log emptied, on a thread of its own (ADR-0042). By
  // hand it runs whether due or not, never during maintenance and never beside a run already going.
  if (ctx.db.name !== ':memory:') {
    jobs.push(job('database_upkeep', 'Database upkeep', 60 * 60_000, async () => { const r = await databaseUpkeepTick(ctx); return r ? describeUpkeep(r) : 'Not due.'; }, {
      run: async () => { const r = await runDatabaseUpkeep(ctx); return r ? describeUpkeep(r) : 'Not run: maintenance began.'; },
      refuse: () => (ctx.runtime.maintenance ? 'Upkeep does not run during maintenance. It runs once maintenance ends.' : upkeepRunning(ctx) ? 'Upkeep is running now.' : null),
    }));
  }
  jobs.push(
    job('event_prune', 'Event prune', 24 * 60 * 60_000, () => { const removed = pruneEvents(ctx); if (removed) console.log(`${now()} pruned ${removed} product events past the retention window`); return `${plural(removed, 'product event')} past the retention window removed.`; }),
    job('source_prune', 'Source prune', 24 * 60 * 60_000, () => { const released = pruneSources(ctx); if (released) console.log(`${now()} released the bytes of ${released} source files past the retention window`); return `Released the bytes of ${plural(released, 'source file')} past the retention window.`; }),
    job('record_import_prune', 'Import prune', 60 * 60_000, () => { const expired = pruneStagedImports(ctx); if (expired) console.log(`${now()} released the files of ${expired} imports left waiting past ${ctx.config.recordImports.stagedHours} hours`); return `Released the files of ${plural(expired, 'import')} left waiting past ${ctx.config.recordImports.stagedHours} hours.`; }),
    // Saved forms left 90 days are removed, except under a legal hold (ADR-0030).
    job('form_drafts_expire', 'Saved draft expiry', 6 * 60 * 60_000, () => { const removed = expireFormDrafts(ctx); if (removed) console.log(`${now()} removed ${removed} saved drafts not saved again in ${DRAFT_KEPT_DAYS} days`); return `${plural(removed, 'saved draft')} not saved again in ${DRAFT_KEPT_DAYS} days removed.`; }),
    // Notices are kept 180 days, read or not, unless a legal hold keeps them (ADR-0031).
    job('notifications_expire', 'Notice expiry', 6 * 60 * 60_000, () => { const r = expireNotifications(ctx); if (r.expired) console.log(`${now()} removed ${r.expired} notices older than ${NOTICE_RETENTION_DAYS} days`); return r.blocked ? 'Nothing removed: a legal hold covers every Unit Instance.' : `${plural(r.expired, 'notice')} older than ${NOTICE_RETENTION_DAYS} days removed${r.held ? `; ${r.held} kept under a legal hold` : ''}.`; }),
    job('team_messages_expire', 'Team message expiry', 6 * 60 * 60_000, () => { const r = expireTeamMessages(ctx); if (r.expired) console.log(`${now()} removed ${r.expired} team messages older than ${TEAM_MESSAGE_RETENTION_DAYS} days`); return r.blocked ? 'Nothing removed: a legal hold covers every Unit Instance.' : `${plural(r.expired, 'team message')} older than ${TEAM_MESSAGE_RETENTION_DAYS} days removed${r.held ? `; ${r.held} kept under a legal hold` : ''}.`; }),
    job('course_catalog_prune', 'Course catalog prune', 60 * 60_000, () => { const discarded = pruneStagedCatalogs(ctx); if (discarded) console.log(`${now()} discarded ${discarded} course catalogs left waiting past ${STAGED_CATALOG_HOURS} hours`); return `${plural(discarded, 'course catalog')} left waiting past ${STAGED_CATALOG_HOURS} hours discarded.`; }),
  );
  if (ctx.config.accessMode === 'demo') jobs.push(job('demo_purge', 'Demo purge', 10 * 60_000, () => { const n = purgeExpired(ctx); if (n) console.log(`${now()} removed ${n} expired demo workspaces`); return `${plural(n, 'expired demo workspace')} removed.`; }));
  if (!ctx.config.test) {
    // By hand it fetches the feed whether or not the last fetch is fresh, as Settings' refresh does.
    const said = (r: Awaited<ReturnType<typeof syncMaradmins>>) => ('disabled' in r ? 'The MARADMIN feed is off.' : 'fresh' in r ? `Fresh: fetched ${r.fetchedAt ?? 'earlier'}.` : `${plural(r.inserted, 'new MARADMIN')} of ${r.updated} read.`);
    jobs.push(job('maradmins', 'MARADMIN refresh', 5 * 60_000, async () => said(await syncMaradmins(ctx)), { run: async () => said(await syncMaradmins(ctx, { force: true })) }, 3_000));
  }
  jobs.push(job('mail_retry', 'Mail retry', 60_000, async () => { const r = await ctx.mailer.retryQueued(); if (r.sent || r.failed) console.log(`${now()} mail retry: ${r.sent} delivered, ${r.failed} given up, ${r.waiting} waiting`); return `${r.sent} delivered, ${r.failed} given up, ${r.waiting} waiting.`; }, {}));
  if (!ctx.config.test) {
    // Each Marine's slot is one local hour. An hourly timer started at boot can step over an hour (after a deploy,
    // or by drift), and that week's digest never goes; the six-day guard keeps the more frequent ticks to one send.
    jobs.push(job('digest', 'Digest tick', 15 * 60_000, async () => {
      const wrote = (sent: number) => { if (sent) console.log(`${now()} digest: sent ${sent}`); };
      const r = await runDigestTick(ctx).catch((e: unknown) => { if (e instanceof DigestsFailed) wrote(e.sent); throw e; });
      wrote(r.sent);
      return `${plural(r.sent, 'digest')} sent${r.skipped ? `: ${r.skipped}` : ''}.`;
    }));
  }
  // Each Unit Instance's counts and the service's, day by day, for the trend graphs (ADR-0054). The first run after a start
  // fills the last 30 days from the trail.
  jobs.push(job('daily_counts', 'Daily counts', 60 * 60_000, () => { const r = countDays(ctx); return `Counted ${plural(r.days, 'day')} for the service and ${plural(r.instances, 'Unit Instance')}.`; }, {}, ctx.config.test ? undefined : 20_000));
  return jobs;
}

/** Registers the scheduled jobs without their timers: test servers, whose jobs run only when started by hand. */
export function registerJobs(ctx: AppContext) {
  return scheduledJobs(ctx).map((j) => trackedJob(ctx, j.name, j.label, j.everyMs, j.run, { byHand: j.byHand ?? null }));
}

/**
 * Starts the jobs' timers. One far apart is looked at each hour, and from a minute after a start, and runs when its last
 * saved run is old enough: so a daily job runs on a service that restarts or is released twice a day, and one that was
 * stopped for days catches up at once.
 */
export function startSchedulers(ctx: AppContext) {
  const timers: NodeJS.Timeout[] = [];
  noteJobsStarted(ctx);
  for (const j of scheduledJobs(ctx)) {
    const run = trackedJob(ctx, j.name, j.label, j.everyMs, j.run, { byHand: j.byHand ?? null });
    const far = j.everyMs >= LONG_INTERVAL_MS;
    const tick = far ? () => { void runWhenDue(ctx, j.name); } : () => { void run(); };
    const firstAfterMs = far ? 60_000 : j.firstAfterMs;
    const t = setInterval(tick, far ? 60 * 60_000 : j.everyMs); t.unref?.(); timers.push(t);
    if (firstAfterMs !== undefined) { const first = setTimeout(tick, firstAfterMs); first.unref?.(); timers.push(first); }
  }
  armMaintenanceTimer(ctx);
  if (ctx.config.search.indexNow && !ctx.config.test) {
    // Wait until this release is the one serving traffic, so the engines fetch the new page, not the old one.
    const announce = setTimeout(() => {
      const page = join(PROJECT_ROOT, 'dist', 'public.html');
      if (!existsSync(page)) return;
      announcePublicPage(ctx, readFileSync(page, 'utf8'))
        .then((result) => { if (result !== 'unchanged') console.log(`${now()} IndexNow: ${result}`); })
        .catch((e: Error) => console.warn(`IndexNow announcement failed: ${e.message}`));
    }, 5 * 60_000);
    announce.unref?.(); timers.push(announce);
  }
  return () => { timers.forEach((t) => { clearInterval(t); clearTimeout(t); }); disarmMaintenanceTimer(ctx); stopDatabaseUpkeep(ctx); };
}
