# Vantage

**Do the work once. Keep the record. Know what comes next.**

Vantage is a Marine Corps work, accountability, performance-record and career-development platform. A Marine claims work, researches and completes it, and keeps an attributed record of their part without retyping it. A leader sees workload, waiting and blockers without a roll call. The same Marine logs what happens outside a tasker, keeps goals, plans their career, and builds supported JEPES or FITREP input.

The menu is **Today** and the groups **Work · Records · Personnel · Training & Development · Evaluations & Reports · Administration · Help**. The menu, search and shortcuts all read one navigation definition, `src/config/nav.ts`. What a person sees follows their role and unit.

## What it does

- **Today**: one list of what needs you, in the order to take it: overdue, then questions and reviews, then what is due soon, what you hold and what you started. Then what is waiting on someone else, what is open to claim, what changed, and your goals. Leaders see their section's figures first (unassigned, overdue, blocked and waiting work); who holds what comes after their own list.
- **Work**: the queue of tasker items (open work, open to claim, mine), taskers and projects, tasks, and correspondence. Each item has its own page with an append-only history. Every claim, handoff, stage, wait, observation, decision, submission, funds check and verification is attributed and dated.
  - *Queue*: bring a spreadsheet in and its rows become work a team can hold: sort, filter, claim, act, and have the action write your own record. The original workbook is never modified, and reimporting the same file changes nothing.
  - *Correspondence*: the emails behind the work, linked to the work they are about. A reply, the knowledge you asked for and a closed matter are three separate facts with three separate dates. Import saved `.eml` files, or connect a Microsoft 365 mailbox read-only, in the national cloud you name.
- **FMRA procedures**: twelve guided procedures. The 2-Way UMT (v0.3.0) is a validated SME workflow: one serving Financial Management Resource Analyst, the product owner, validated it. It is not an approved command SOP, and governing policy overrides it. Beside it are eight from the FMRAC training reference (OCMT, UDOU, DOU, OTO, the four-stage UMT, invoice holds, feeder rejects, interface errors) and three for what is left of an obligation (de-obligation, partial liquidation, award closeout), which the same analyst validated. Each is pinned per case, with cited steps and conditional branches. Evidence gates are shown before they refuse. Calculations are in exact cents and go stale when an input is corrected. A case resolves only on a verified outcome.
- **Reference**: the FMRA desk reference inside the app (lifecycle, purchase methods and their supporting documents, normal and abnormal conditions, roles and separation of duties, data elements, glossary, limits). Every statement is cited and labelled source, editorial or discrepancy. A balance **diagnoser** reads commitment, obligation, delivered and paid in the reference's order and opens a case with the figures already recorded.
- **Checks your work, does not do your thinking.** The balance diagnoser has a read-it-yourself-first mode that hides its reading until you name the open condition, then tells you whether you matched. A case calculation takes your own figure first and compares. Your Record lists the procedures you have worked and how many reached a verified outcome.
- **Record**: assigned work (claiming is not credit), contributions counted from the work's own history (one document counts once), your own entries, and private accomplishment drafts built only from your own cited facts.
- **Quick Log**: press `N` and type "Reconciled 30 ULOs totaling $1,118.38 in DAI yesterday". Vantage reads the date, quantity, dollars, system, category and evaluation area. It works offline: entries queue on the device and sync later.
- **Records**: filter by period, category, area and quality (missing outcome, untagged, duplicates). Edit, attach evidence files, and restore from a 30-day recycle bin.
- **Goals and Career**: measurable goals that update themselves from the log; a private plan whose next steps record where their guidance came from and whether anyone checked it; training hours, the award pipeline from recommendation to presentation, counselings with acknowledgement, and the MARADMINs that change what any of it requires.
- **Readiness**: JEPES pillars, or FITREP standing (each fitness report's relative value, worked the published way) and evidence strength by attribute, with ranked coaching on where the points are and citations to the governing orders.
- **JEPES and FITREP input**: the Section I narrative to the character limit, a bullet package by area, period-over-period comparison, and PDF and CSV export. JEPES for E-1 to E-4 and FITREP for E-5 and up, switchable.
- **Reports**: two tabs over one body of evidence.
  - *Packages*: written against the records they cite. Every save reads those records again inside the same transaction and refuses if one changed, so an exported revision is provably what was reviewed.
  - *Analysis*: what the record shows, before you claim it. The tab and its PDF compare the period with the prior period, and show run rate and pace, the monthly trend, composition by area, category, value type, system and organization, concentration of value, logging cadence, coverage and data quality, goals, the career record, the narrative and bullet package, and a full entry ledger as the appendix.
- **Views**: switch between the whole command and each team beneath it (press `V`). Leaders see a command rolled up across its teams. Marines see an overview of their team and their command, with totals from fewer than three people withheld.
- **Team**: the roster; a unit dashboard built from shared entries only and rolled up from the teams beneath a command; roles with per-unit permissions that flow down the chain of command; moving a Marine between teams in one audited step; emailing the whole team; invitations by link or email; the access log. **Personnel → Workload** shows section totals and per-person counts beside their definitions and stated limits. People are never labelled.
- **Shortcuts**: search offers what you opened recently, Today shows where you left off, any entry can be logged again as a starting point, a first-week list walks new accounts through what matters, and hours typed into an entry total with hours logged.
- **AI help on the page you are working on**, not in a separate destination. Every result says what it cost, and nothing is saved until you press save.
- **Complete export**: Settings → Your data downloads everything tied to an account as a zip: profile, rank, units and roles, every record including the recycle bin, readiness, attachments, notifications, preferences, audit trail, AI usage and email history, as one JSON file plus a CSV per dataset.
- **Configurable metrics**: the Vantage Administrator console's Metrics page renames the money metric, defines the value types that roll into the headline total, and sets the categories and unit suggestions, so sections other than a comptroller's can track what they do.
- **Usage and reliability**: the Vantage Administrator console reports whether the product is working: adoption, where captures are abandoned, import conversion, failures. It reports counts across people, never a person's row, and it cannot hold anything anyone typed.
- **CAC / PIV sign-in**: optional certificate sign-in, either with direct mTLS or behind a gateway. It binds on the EDIPI alone and counts as both factors. It is off by default. Proxy mode refuses to start without a shared secret, because a forged header would otherwise sign in as anybody. See [cac-and-records.md](docs/cac-and-records.md).
- **Authoritative personnel**: a roster extract from an upstream personnel system becomes the source for rank, unit, MOS and EAS. Those fields stop being self-editable, every change is audited field by field, a sync never deletes anybody, and an extract that would separate a large share of the roster stops and asks.
- **Records management**: retention schedules with their citation; legal holds that suspend every deletion path (scheduled disposition, the recycle-bin purge and source-file pruning) and always win; previews before anything acts; and disposition evidence for every run. Nothing is disposed of until somebody turns it on.
- **Privacy inventory**: a PIA data inventory generated from the live schema, with every table declared, so it cannot quietly stop being true. Unclassified and stale columns are reported as gaps.
- **Security**: 15-character minimum passwords (PBKDF2-HMAC-SHA256), passkeys (WebAuthn), TOTP with recovery codes, a lockout after three failures kept in the database, 15-minute idle sessions (10 for Vantage staff), the DoD Notice and Consent Banner on request, step-up confirmation for sensitive settings, a device session list, CSRF protection and rate limiting, an HMAC-chained audit log that can be copied to a SIEM as it is written, a signed hash chain over every case history, upload scanning through clamd when configured, and a secret that can be rotated. The deployment must establish validated cryptographic modules and the required scanning policy; choosing an algorithm does not certify the application. Access to a unit's work follows current membership and flows down the chain of command, never up. Leaders, Unit Managers and Vantage staff never read private records through the app. See [security.md](docs/security.md).

## Where Vantage runs: MCEN, with Unit Instances

Vantage's production target is an enterprise deployment on the Marine Corps Enterprise Network, run by Vantage Administrators for many commands ([ADR-0007](docs/engineering/ADR/0007-mcen-enterprise-deployment-and-unit-instances.md), [deploy-mcen.md](docs/deploy-mcen.md)). Commands do not install it. `VANTAGE_DEPLOYMENT_PROFILE=mcen` refuses the public-internet services and serves no public site.

The public site at vantageusmc.com on Render is the legacy deployment (`legacy-public`, [deploy-render.md](docs/deploy-render.md)). It keeps working until it is retired, and it is not the target.

The tenancy and authority model comes from [ADR-0006](docs/engineering/ADR/0006-centralized-tenancy-and-authority.md). In code, a Unit Instance is still called an organization (`organizations`, `/api/orgs`).

- **Unit Instances.** Each command or staff section is a Unit Instance: a tree of units with its own members, roles, personnel feed, retention schedules, legal holds and audit trail, kept apart from every other Unit Instance's. A deployment either shares one database among many (`VANTAGE_TOPOLOGY=shared`) or holds exactly one (`dedicated`). Vantage Administrators provision them in the Vantage Administrator console or with `node scripts/provision-instance.ts`.
- **Accounts belong to the Marine.** One account follows a person between commands. Their private entries, career plan and export stay theirs.
- **Three tiers of authority, none implying another.**

  | Tier | Who | Runs | Never |
  |---|---|---|---|
  | Platform roles | Vantage staff (owner, admin, support, auditor) | The service: organizations as containers, settings, sign-in help, email, AI, integrity, backups | An organization's data, unless it approves time-limited, read-only access |
  | Organization roles | A command's owners, administrators, records officers, auditors | Its members, units, unit roles, roster feed, retention, holds, audit trail, export, access approvals | Marines' records, unless they also hold a unit role that reads them |
  | Unit roles | The chain of command | The work and records shared with a unit, down the chain | Anything above their units, or in another organization |

- **Grants can end on a date**, and "Why can they?" names every grant behind a person's authority.
- **Two consoles**, each its own app, and the API behind each answers only its own audience:
  - The **Vantage Administrator console** (`/admin`) is for Vantage staff: Unit Instances, sign-in help for any account, Vantage staff, access requests, platform settings, metrics, AI, email, usage, the platform audit trail, platform-wide holds, backups and whole-service recovery ([ADR-0011](docs/engineering/ADR/0011-vantage-administrator-console-operations.md)).
  - The **Unit Manager console** (`/console`) is for a Unit Instance's Unit Managers, Records Officers and Unit Auditors, one Unit Instance at a time: its people and roles, units and their leaders, the personnel feed, retention and holds, Vantage access approvals, the privacy inventory, its audit trail and its exports ([ADR-0012](docs/engineering/ADR/0012-unit-manager-console.md)). From its People page, Unit Managers can email everyone their sign-in details: their username and a one-time link to choose a password, never a password itself.

## Access modes

| `VANTAGE_ACCESS_MODE` | What it is |
|---|---|
| `accounts` (default) | Real accounts: passwords, passkeys, TOTP, optional CAC. Evaluation and operation. |
| `demo` | The synthetic demonstration. No sign-in form: each visitor gets a disposable workspace of invented people and records, removed after 24 hours. Refused in production, on a database with real accounts, and alongside CAC, email, AI or outbound feeds. Its main path is automated in `tests/browser/22-demo.spec.ts`. |

```bash
# Synthetic demo on this machine
npm ci && npm run build
VANTAGE_ACCESS_MODE=demo VANTAGE_DB=:memory: VANTAGE_EMAIL_PROVIDER=none npm start   # http://localhost:8787
```

## Run it locally

```bash
npm install
cp .env.example .env
npm run dev          # API on :8787, Vite on :5173
```

Open http://localhost:5173 and create the Lead Vantage Administrator account and the first unit.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with `--watch` plus the Vite dev server |
| `npm run check` | lint (including the explicit-`any` budget in `scripts/any-budget.json` and the wording budget in `scripts/wording-budget.json`, both of which may only go down, and the commit identity check), typecheck, server tests, production build |
| `npm test` | server test suite (in-memory SQLite) |
| `npm run test:browser` | builds the client and runs the Playwright suite (desktop, phone, axe) |
| `npm run build` | production client into `dist/` |
| `npm start` | production server (`node server/index.ts`), serves `dist/` |
| `VANTAGE_RECOVERY=1 node scripts/recover-operator.ts <username>` | make an account a Lead Vantage Administrator again from the shell, by the way the instance signs in: a temporary password, its CAC (`--edipi`) or the provider (`--email`) |
| `VANTAGE_FACTORY_RESET=1 node scripts/factory-reset.ts ERASE-EVERYTHING` | delete the database; the next start runs first-time setup |
| `VANTAGE_START_OVER=1 VANTAGE_ADMIN_PASSWORD=… node scripts/start-over.ts ERASE-EVERYTHING --unit … [--roster file]` | erase everything in place, create a Lead Vantage Administrator and the first Unit Instance, and import a roster; see [operations.md](docs/operations.md#starting-over) |

Requirements: Node 22.18 or newer. The server has no build step; Node runs the TypeScript directly.

## Deploy

- **MCEN** (the production target): [deploy-mcen.md](docs/deploy-mcen.md). Open infrastructure questions are in [INFRASTRUCTURE_QUESTIONS.md](docs/engineering/INFRASTRUCTURE_QUESTIONS.md).
- **The legacy public site:** https://www.vantageusmc.com runs on a Render web service (`render.yaml`, `Dockerfile`): one Node 22 process, a persistent volume, and TLS at the edge. See [deploy-render.md](docs/deploy-render.md), [DNS: Namecheap and Cloudflare](docs/dns-namecheap.md) and [Search engines](docs/seo.md).

With the defaults, Vantage makes no outbound requests (AI, the MARADMIN feed and IndexNow are off), and the browser loads nothing from third parties. The database is SQLite today; PostgreSQL is the production target and is not yet implemented ([ADR-0003](docs/engineering/ADR/0003-postgresql-migration-path.md)).

A database from before organizations is migrated in place at boot (migration `015_organizations`): each top-level unit becomes an organization, former Instance Operators become Lead Vantage Administrators, and each organization's Lead Unit Manager is its top unit's leader.

## Configuration

Everything is an environment variable. `.env.example` lists them with defaults. The ones that matter in production:

| Variable | Purpose |
| --- | --- |
| `VANTAGE_PUBLIC_URL` | HTTPS origin of the service on one address: the public page, the app, the Unit Manager console at `/console` and the Vantage Administrator console at `/admin` |
| `VANTAGE_SITE_URL`, `VANTAGE_APP_URL`, `VANTAGE_CONSOLE_URL`, `VANTAGE_ADMIN_URL` | Give each its own address instead (for example `www.`, `secure.`, `dev.` and `admin.`): the public page, sign-in and the app, the Unit Manager console, and the Vantage Administrator console. Email links use the app's; the platform API answers only on the Vantage Administrator console's host, an organization's only on the Unit Manager console's. Each falls back to the one before it (the Vantage Administrator console to the console's host, at `/admin`), and the first to `VANTAGE_PUBLIC_URL`. See `docs/deploy-render.md` |
| `VANTAGE_RP_ID` | The domain passkeys belong to; by default the one the app and console share |
| `VANTAGE_SECRET` | 32+ random characters; signs tokens, encrypts MFA secrets, chains the audit log |
| `VANTAGE_SETUP_TOKEN` | 24+ characters; required once, to create the first Lead Vantage Administrator and Unit Instance |
| `VANTAGE_PLATFORM_OWNERS` | Comma-separated usernames made Lead Vantage Administrators at every start (`VANTAGE_OPERATOR` is the older name) |
| `VANTAGE_DB` | SQLite path on the persistent disk |
| `TRUST_PROXY` | `true` behind Render or any reverse proxy |
| `VANTAGE_EMAIL_PROVIDER` | `none`, `direct` (send from your own domain with no email service; see `docs/email.md`), `resend`, or `smtp` |
| `VANTAGE_AI_ENABLED`, `VANTAGE_GENAI_API_KEY`, `VANTAGE_GENAI_MODELS` | GenAI.mil drafting help and the model allowlist (off by default). Standard-lane models only: for Gemini, the `-withtools` ids |
| `VANTAGE_ACCESS_MODE` | `accounts` (default) or `demo` (synthetic, no sign-in; never in production) |
| `VANTAGE_DEMO_TTL_HOURS`, `VANTAGE_DEMO_MAX_WORKSPACES` | How long a demo workspace lasts, and how many may exist at once |
| `VANTAGE_MARADMIN_ENABLED` | The MARADMIN feed from marines.mil. Off by default: it is the only outbound request unless IndexNow is on |
| `VANTAGE_MARADMIN_FETCH_PAGES` | With the feed on, also reads a message's own page on the feed's host for its text when the feed carried only the title (ADR-0068). Off by default |
| `VANTAGE_INDEXNOW` | Tell Bing, Edge, DuckDuckGo, Yahoo and Yandex when a deploy changes the public page (off by default). See `docs/seo.md` |
| `VANTAGE_GOOGLE_SITE_VERIFICATION`, `VANTAGE_BING_SITE_VERIFICATION` | Ownership tokens for Google Search Console and Bing Webmaster Tools |
| `VANTAGE_M365_CLIENT_ID`, `VANTAGE_M365_CLIENT_SECRET`, `VANTAGE_M365_TENANT` | Microsoft Entra application for read-only mailbox sign-in (off until set). See `docs/deploy-render.md` |

### Email

Email is optional. With it, Vantage sends password reset links, invitations, email-change confirmation, the weekly digest and leaders' messages to their team. It can deliver its own mail straight to each recipient's mail server, DKIM-signed with a key it generates, with no email service: the Vantage Administrator console's Email page shows the DNS records to publish, checks them, tests the path out, and retries mail a receiver asks to resend later. On MCEN, mail goes only through the enterprise relay. See [email.md](docs/email.md).

## Documents

- **Product:** [vision](docs/product/VISION.md), [users](docs/product/USERS.md), [operating model](docs/product/OPERATING_MODEL.md), [information architecture](docs/product/INFORMATION_ARCHITECTURE.md), [product decisions](docs/product/PRODUCT_DECISIONS.md), [the narrative writer](docs/product/NARRATIVE_WRITER.md).
- **Domain:** [domain model](docs/domain/DOMAIN_MODEL.md), [financial lifecycle](docs/domain/FINANCIAL_LIFECYCLE.md), [procedure model](docs/domain/PROCEDURE_MODEL.md), [questions for subject-matter experts](docs/domain/SME_QUESTIONS.md).
- **Engineering:** [architecture](docs/engineering/ARCHITECTURE.md), [decision records](docs/engineering/ADR/), [migration plan](docs/engineering/MIGRATION_PLAN.md), [infrastructure questions](docs/engineering/INFRASTRUCTURE_QUESTIONS.md), [production readiness gate](docs/engineering/READINESS_GATE.md), [how big one instance can be](docs/deployment-scale.md).
- **Security:** [security model](docs/security.md), [access modes, case history and the demo](docs/security/SECURITY_MODEL.md), [OWASP ASVS self-assessment](docs/security/ASVS.md), [reporting a vulnerability](SECURITY.md).
- **Operations:** [run book](docs/operations.md), [deploying on MCEN](docs/deploy-mcen.md), [email](docs/email.md), [CAC sign-in, the personnel feed and records management](docs/cac-and-records.md).
- **Design:** [design system](docs/design/DESIGN_SYSTEM.md), [UX principles](docs/design/UX_PRINCIPLES.md), [brand](docs/brand-2026.md).

## Sources of record

Evaluations of record live on Marine Online. Point tables and orders change; Vantage cites what it relies on.

See `NOTICE` for terms.
