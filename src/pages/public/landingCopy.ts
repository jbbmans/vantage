/**
 * What the public page says, section by section (ADR-0063). Each line describes something the application does today.
 * The names and figures in its sample screens are made up, and the page labels them where they appear.
 */

export type Tone = 'red' | 'blue' | 'yellow' | 'green' | 'orange' | 'pink' | 'gray';
export type RoleArtKind = 'analyst' | 'leads' | 'admin';
export type FeatureArtKind = 'today' | 'queue' | 'procedures' | 'gates' | 'balance' | 'log' | 'eval' | 'reports';
export type FactIconKind = 'signin' | 'sessions' | 'consent' | 'stepup' | 'audit' | 'uploads' | 'boundaries' | 'hosting';

/** Who uses it: the analysts, the people who lead them, and the people who run it. */
export const ROLES: Array<{ art: RoleArtKind; tone: Tone; label: string; lead: string; text: string }> = [
  { art: 'analyst', tone: 'blue', label: 'For 3451s', lead: 'Run each document with the procedure beside you.', text: 'Take work from the queue, follow cited steps to a verified outcome, and log what you did in one sentence. Your JEPES or FITREP input is drafted from that record.' },
  { art: 'leads', tone: 'green', label: 'For section leads', lead: 'See your section at a glance.', text: 'A leader’s Today opens on the section’s figures. Team shows who holds what, and Report Studio turns the work into reports you can send.' },
  { art: 'admin', tone: 'orange', label: 'For administrators and IT', lead: 'Set it up once for every 3451.', text: 'The Administrator console runs the deployment and its Unit Instances. Each Unit Manager console runs one command’s people, roles and records.' },
];

/** The eight features that carry most of the day, each with a small picture of it working. */
export const FEATURES: Array<{ art: FeatureArtKind; tone: Tone; group: string; title: string; text: string }> = [
  { art: 'today', tone: 'blue', group: 'Daily work', title: 'Today', text: 'Everything waiting on you, in one order. Overdue work always rises to the top.' },
  { art: 'queue', tone: 'blue', group: 'Daily work', title: 'Work queue', text: 'Import the spreadsheet you already get. Each row becomes a work item.' },
  { art: 'procedures', tone: 'green', group: 'Financial management', title: 'Guided procedures', text: 'Twelve FMRA procedures, every step cited, from the 2-Way UMT to award closeout.' },
  { art: 'gates', tone: 'green', group: 'Financial management', title: 'Evidence gates', text: 'A step says what proof it needs. Only a PASSED funds check lets you submit.' },
  { art: 'balance', tone: 'green', group: 'Financial management', title: 'Balance diagnoser', text: 'Reads commitment, obligation, delivered and paid, and names the open condition.' },
  { art: 'log', tone: 'orange', group: 'Your record', title: 'Quick Log', text: 'Press N and write one sentence. Vantage reads the date, dollars, system and area.' },
  { art: 'eval', tone: 'orange', group: 'Your record', title: 'JEPES and FITREP input', text: 'Drafted from your record: 1,000 characters for JEPES, 1,232 for FITREP.' },
  { art: 'reports', tone: 'pink', group: 'Leaders', title: 'Report Studio', text: 'Reports kept with their revisions, exported as text, CSV or PDF.' },
];

/** The rest, a line each. */
export const ALSO: Array<[string, string]> = [
  ['Correspondence', 'Mail in as .eml, or Microsoft 365 read-only.'],
  ['Command menu', 'Ctrl K opens it; N logs and V opens Views.'],
  ['Exact-cent calculations', 'Inputs shown, stale when an input changes.'],
  ['Desk reference', 'The FMRA desk reference, every entry cited.'],
  ['Second-person close', 'By default, whoever verified a document does not resolve it.'],
  ['Goals and career', 'Goals that update from your log.'],
  ['Readiness', 'By JEPES pillar or FITREP attribute.'],
  ['Views, Team and workload', 'Saved views, who holds what, and the load.'],
  ['Exports', 'Everything as a ZIP, or one category as CSV.'],
  ['AI help', 'GenAI.mil drafting help, off by default.'],
  ['Palettes, light and dark', 'Your colours and appearance, in Settings.'],
  ['Accessible PDFs', 'Tagged for screen readers, marked per page.'],
];

/** A piece of work, from the row it came in on to the record it leaves. */
export const HOW: Array<[string, string]> = [
  ['Work comes in', 'Import the spreadsheet you already get, or bring in mail. Each row becomes a work item.'],
  ['You take a document', 'Claim open work or take what is assigned. Today lists what needs you, in one order.'],
  ['A procedure guides it', 'Cited steps, branches and evidence gates, with calculations in exact cents.'],
  ['The outcome is verified', 'A document closes on a verified outcome, and by default a second person resolves it.'],
  ['Your record grows', 'Finished work and Quick Log entries feed your goals, evaluation input and reports.'],
];

/** The job, how a workbook does it, and how Vantage does it. */
export const COMPARE: Array<[string, string, string]> = [
  ['Taking in the work', 'Rows copied between workbooks by hand.', 'Import the workbook you already get. Each row becomes a work item, and the workbook is never changed.'],
  ['Knowing the next step', 'Kept in someone’s head, or in a separate checklist.', 'A cited procedure sits beside each document, with its branches and evidence gates.'],
  ['Doing the math', 'Formulas that can be overwritten without anyone noticing.', 'Exact-cent calculations that show their inputs and go stale when an input is corrected.'],
  ['Closing the work', 'Marked done by whoever did it.', 'Closed on a verified outcome, and by default resolved by a second person.'],
  ['Proving what happened', 'A file’s version history, at best.', 'An HMAC-chained audit trail and a signed hash chain over each document history, which can be sent on to your SIEM.'],
  ['Handing off at turnover', 'Files on a shared drive and an email explaining them.', 'Each document keeps its steps, evidence and history in the unit’s instance, where the next analyst picks it up.'],
  ['Writing evaluation input', 'Rebuilt from memory when marking time comes.', 'Drafted from your record, within the JEPES and FITREP limits.'],
  ['Seeing the section', 'Status meetings and roll-ups built by hand.', 'Team, Views and Report Studio, all from the same records.'],
];

/** Security and hosting, as a reviewer would ask about them. The trust pages say the rest. */
export const FACTS: Array<{ icon: FactIconKind; title: string; text: string }> = [
  { icon: 'signin', title: 'Sign-in', text: 'CAC or PIV on the EDIPI, OpenID Connect, passkeys and authenticator codes.' },
  { icon: 'sessions', title: 'Sessions', text: '256-bit tokens stored only as hashes, and signed out after 15 idle minutes.' },
  { icon: 'consent', title: 'Notice and consent', text: 'The DoD Notice and Consent Banner, accepted before any session starts.' },
  { icon: 'stepup', title: 'Step-up', text: 'Sensitive changes ask again for your password or your CAC.' },
  { icon: 'audit', title: 'Audit trail', text: 'HMAC-chained, sent on over syslog with TLS, and resumed after an outage.' },
  { icon: 'uploads', title: 'Uploads', text: 'On MCEN, every upload and roster file is scanned with clamd before it is stored.' },
  { icon: 'boundaries', title: 'Boundaries', text: 'Each Unit Instance answers only for itself. Vantage staff see inside one only on a request its Lead Unit Managers grant, for a day at most.' },
  { icon: 'hosting', title: 'Hosting', text: 'One container and one SQLite file, the MCEN mail relay, backup and restore.' },
];

/** The eight connections: what each is, the setting or route that names it, and what it carries. */
export const API: Array<[string, string, string]> = [
  ['Sign-in', 'VANTAGE_OIDC_ISSUER', 'CAC or PIV on the EDIPI, and OpenID Connect.'],
  ['Personnel feed', 'POST …/personnel/sync', 'A roster extract keeps people, ranks and units current.'],
  ['Audit trail out', 'VANTAGE_AUDIT_SYSLOG', 'RFC 5424 lines with a JSON body, over TLS.'],
  ['Microsoft 365 mail', 'Mail.Read', 'Read-only, in Commercial, GCC High and DoD clouds.'],
  ['AI help', 'VANTAGE_GENAI_BASE_URL', 'GenAI.mil only, off until it is turned on.'],
  ['Exports', 'GET /api/me/export', 'A ZIP, JSON, a workbook, or one category as CSV.'],
  ['Upload scanning', 'VANTAGE_CLAMD', 'A clamd scan before anything is stored.'],
  ['Health check', 'GET /api/health', 'For load balancers and monitors.'],
];

export const API_NOTES: Array<[string, string]> = [
  ['Signed-in sessions', 'A call runs as a signed-in account. There are no separate API keys.'],
  ['A client header on writes', 'POST, PUT, PATCH and DELETE carry X-Vantage-Client.'],
  ['Typed contracts', 'Fourteen TypeScript modules shared by the server and the app.'],
  ['Plan, then apply', 'A feed run that would separate much of the roster needs confirm_separations=1.'],
];

/** How a person gets in. None of it is a sign-up. */
export const ACCESS: Array<[string, string]> = [
  ['Your command sets it up', 'A command that uses Vantage has its own Unit Instance, run by its Unit Managers. Its people, units and audit trail are kept apart from every other command’s.'],
  ['Your leader brings you in', 'A leader or Unit Manager sends you an invitation link that works once, or gives your formation a join code. Where your command uses CAC sign-in, your card signs you in to the account your unit holds for you.'],
  ['You sign in', 'Use the address your command gave you, or Sign in at the top of this page.'],
];
