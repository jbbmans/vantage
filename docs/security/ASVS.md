# OWASP ASVS 5.0.0: where Vantage stands

_Assessed 2026-10-10 against `main` plus the changes in [ADR-0013](../engineering/ADR/0013-security-audit-least-privilege.md); revised 2026-10-11 after review. Entries V7.3, V7.4, V8.3.2, V10.1, V10.2 and V15.4 revised 2026-11-18 for the security review's findings F01 to F06 ([ADR-0035](../engineering/ADR/0035-fresh-authority-across-waits.md)); entries V15.4 and V16.5.3 corrected 2026-12-28 on what a transaction covers, and V3.5, V10.1, V14.3, V16.3.2 and V16.5.2 the same day on what the build does; the rest of the assessment has not been redone since 2026-10-11._

This is a self-assessment written by the people who built Vantage, not a penetration test or a third-party
verification. Dynamic scanning (HawkScan) was not run for this assessment. Since 2026-12-15 OWASP ZAP scans the API of
the demo build, twice a month (`.github/workflows/zap.yml`).

## Source and provenance

- **Standard:** OWASP Application Security Verification Standard 5.0.0, tag `v5.0.0`.
- **File used:** `5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv`, from
  <https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv>.
- **SHA-256 of that file:** `98c8fe911b9edb403af8ee05d3ce8201ecac2659e313b053890a62847cdcf680` (345 requirements in
  17 chapters).
- **Licence:** the ASVS is © the OWASP Foundation, licensed under Creative Commons Attribution-ShareAlike 4.0
  (CC BY-SA 4.0).
- **What this document takes from it:** requirement, section and chapter identifiers, levels, and section titles.
  No requirement text is copied. Each topic below is described in our own words, so read the standard itself for
  what a requirement says. The repository's [NOTICE](../../NOTICE) records this reference.

To check the file again:

```sh
curl -sSL https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv | sha256sum
```

## How to read it

- **V8 Authorization** and **V16 Security Logging and Error Handling** are assessed one requirement per row.
  ADR-0013 is about these two.
- **Every other chapter** is assessed one section per row. The status there is the section as a whole, at every
  level: a section is Met only when each of its requirements is, Level 3 included, so one Level 3 shortfall makes
  it Partly. The gaps name the requirements that fall short, with "L3" after a Level 3 one.

| Status | Meaning |
|---|---|
| Met | The code does it. A test or a document listed as evidence shows it. |
| Partly | Some of it is done; the notes say what is missing. |
| Not met | Not done. |
| Not applicable | Vantage has no such feature, or the host provides it, not the application. |

Vantage targets Level 2. Level 3 rows are assessed too, so the gaps are on the record.

Paths are relative to the repository root. Tests named `tests/server/x` are `tests/server/x.test.ts`; browser specs
are under `tests/browser`.

## Summary

| Chapter | Assessed | Met | Partly | Not met | Not applicable |
|---|---|---|---|---|---|
| V8 Authorization (requirements) | 13 | 7 | 5 | 1 | 0 |
| V16 Security Logging and Error Handling (requirements) | 17 | 8 | 9 | 0 | 0 |
| Other 15 chapters (sections) | 71 | 34 | 26 | 1 | 10 |

## V8 Authorization

| Req. | L | Topic | Status | Evidence | Notes |
|---|---|---|---|---|---|
| V8.1.1 | 1 | Documented rules for function and data access | Met | `docs/security.md` (Authorization, tenancy, ADR-0010, Unit Instance boundary); ADR-0006, ADR-0008, ADR-0010, ADR-0012, ADR-0013; `shared/permissions.ts` | Each permission is named in one catalogue for unit, Unit Instance and platform roles. |
| V8.1.2 | 2 | Documented rules for field-level reads and writes | Partly | `docs/security.md` (Least visibility; Exports are audited and minimal); ADR-0012 §10, §11; ADR-0013 §6 | Field rules exist feature by feature: EDIPI-derived usernames are hidden from Unit Instance trails, email recipients show only to `platform.email`, the support delivery log is reduced for unit queues, and the roster CSV leaves out EDIPI and email. No single document defines field-level access across the API. |
| V8.1.3 | 3 | Documented environmental and contextual attributes | Partly | `docs/security.md` (step-up window, idle timeouts, console hosts, consent banner, rate limits); ADR-0011 | The attributes used are the request's host (which console), the age of the last step-up, session idle time and the client IP (for rate limits and audit only). They are described but not collected in one place. |
| V8.1.4 | 3 | Documented use of context in decisions, with thresholds and outcomes | Partly | `docs/security.md` (step-up, lockout, idle limits); `server/auth/middleware.ts` | Fixed thresholds are documented: a 10-minute step-up window, 15 or 10 idle minutes, three failures to lock. There is no risk scoring. |
| V8.2.1 | 1 | Functions restricted to explicit permissions | Met | `server/auth/middleware.ts` (`requirePlatform`), `server/routes/orgs.ts` (`inOrg`), `server/authz/scope.ts`; `server/authz/privilegedRoutes.ts`; tests `roleModel` (every role of both catalogues against the console routes), `privilegedRoutes` (an ordinary member refused on every privileged route, nothing changed), `tenancy`, `unitManagerConsole`, `adminConsole` | The privileged-route manifest fails the suite when a mutating route is added without being declared. Speaking on a record (a comment, a question, a review request, an answer) takes the speaker's own access, recomputed without Vantage access (`speaks()` and `ownScope`, ADR-0031): a read-only grant reads a discussion and writes nothing. |
| V8.2.2 | 1 | Data items restricted to explicit permissions (no IDOR or BOLA) | Met | `server/authz/scope.ts`, `server/authz/records.ts`; tests `unitIsolation` ("IDs cannot be manipulated to cross boundaries", "file downloads enforce record and unit authorization"), `securityHardening`, `records`, `support`, `reportCenter` (a report about a Marine or unit of another Unit Instance is refused), `errorReports` (another Unit Instance's error report, kind or upload is refused, in the service and by the database's boundary triggers), `caseDiagnosis` (another Unit Instance's guidance is neither read nor given; an example citing another instance's case is refused by the database; an example is offered only to readers of its case), `counselingWorkflow` (a counseling draft is no such record to anyone but its counselor, on every path), `comments` (a mention never tells somebody about a record they cannot see); `server/services/notifications.ts` (`readableEntity`), `server/services/comments.ts` (`entryOn`) | Another Unit Instance's ids answer 404. Drafts, saved forms (ADR-0030) and career steps answer 404 to anyone but their owner; a saved form is sent only by its author, with the version they read, while they may still act for its Marine in its unit. A counseling draft answers 404 to anyone but its counselor, and one shared for review to anyone but its counselor and its Marine (ADR-0027). A notice about a record is checked against its reader's access each time it is read, and one about a record they can no longer open is neither shown nor counted. A comment said on a counseling before it was final answers 404 to anyone but its counselor and its Marine (ADR-0031). |
| V8.2.3 | 2 | Fields restricted to explicit permissions (no BOPLA) | Partly | zod schemas through `parse()` on every write (no mass assignment); `server/services/support.ts` (`deliveryFor`); `server/services/auditQuery.ts` (EDIPI usernames left out of instance trails); a Marine's last sign-in only to those who manage them (ADR-0040); tests `support`, `unitManagerConsole`, `adminConsole` (no record marker reaches a platform read) | Writes accept only declared fields. Reads are trimmed where a feature was reviewed, not by a general field-level model. |
| V8.2.4 | 3 | Adaptive controls from context, at sign-in and during a session | Not met | None | Step-up, idle limits and host separation are fixed rules. Nothing weighs device, location or time of day. |
| V8.3.1 | 1 | Authorization enforced at a trusted service layer | Met | Every route checks on the server (`server/routes/*`, `server/services/*`); `docs/security.md`; ADR-0013 §11 | The client hides controls for usability only. Tests drive the API directly. |
| V8.3.2 | 3 | Authorization changes take effect at once | Met | `server/authz/scope.ts` (authority computed per request, expired grants ignored at once, `seatedOrgRole`, `seatedLeader`); sessions revoked on role, membership and credential changes; work that waits (the export line, a drawn PDF, a malware scan, a backup copy, an AI provider, a mailbox page) decides again afterwards on fresh authority (`server/auth/fresh.ts`, ADR-0035); tests `tenancy` ("a role granted until a date ends on that date"), `roleModel`, `leastPrivilege`, `securityStage1` (F05: a role, session or account removed while an export waits or is drawn leaves no file and no export audit; a file drawn for a unit and a team below it does not leave once the team is no longer read; a backup, a course catalog and an AI answer likewise), `mailboxAuthorization` (a mailbox page answered after the session ended or the unit was left stores nothing) | Server sessions are database rows, not self-contained tokens, so nothing needs to wait for a token to expire. Until 2026-11-18 a queued export used the authority captured before the queue (review finding F05). A new continuation must ask again itself (ADR-0035, Consequences). |
| V8.3.3 | 3 | Access decided by the originating user, not an intermediary | Met | `server/services/ai.ts` (sends only data the caller's own authority already reached); `server/services/access.ts` (Vantage access is a read-only grant to a named person) | Vantage calls no downstream service that makes data decisions on a user's behalf. |
| V8.4.1 | 2 | Cross-tenant controls in a multi-tenant application | Met | ADR-0008; `server/authz/scope.ts` (`sameInstance`, `assertSameInstance`); database triggers from migrations 016, 020 and 038 (`comments_same_org_insert`); `server/services/comments.ts` (mentions and the person picker read only the record's Marine and its Unit Instance's members); tests `unitIsolation`, `tenancy`, `identityMembership` | The Unit Instance is the tenant. The engine refuses crossings even when code is bypassed (`cross_instance`). A discussion entry is written in its record's Unit Instance, and `instanceBoundaryViolations` counts any by someone other than the record's Marine across it (ADR-0031). |
| V8.4.2 | 3 | Several layers of protection on administrative interfaces | Partly | Separate console hosts (`hosts`); staff-only sign-in on the Vantage Administrator console's host; step-up on every call to `/api/platform` and `/api/orgs`, and on an `/api/org` change that rests on Unit Instance authority (ADR-0040); 10-minute staff idle limit; the support two-person rule (`credentialApprovals`); console read limit; `access_denied` audit | Layers of identity and session control are in place. There is no device posture or contextual risk analysis. |

## V16 Security Logging and Error Handling

| Req. | L | Topic | Status | Evidence | Notes |
|---|---|---|---|---|---|
| V16.1.1 | 2 | An inventory of logging: layers, events, formats, storage, use, access and retention | Partly | `docs/security.md` (Logs); `shared/auditCatalog.ts` (every audit action and its category); `docs/operations.md` (Audit records off the host) | The inventory names every log, its format, where it goes and who reads it. The retention of the audit log is not decided (INFRASTRUCTURE_QUESTIONS I-32). |
| V16.2.1 | 2 | Each entry says when, where, who and what | Met | `server/services/audit.ts` (`at`, `actor_id`, `ip`, `action`, `entity`, `entity_id`, `subject_id`, `unit_id`, `org_id`, `category`, `detail`); tests `auditCoverage`, `auditCatalog` | None |
| V16.2.2 | 2 | Synchronised clocks; UTC timestamps | Partly | `server/lib/ids.ts` (`now()` is ISO 8601 in UTC); RFC 5424 lines carry the same timestamp (`server/services/auditSink.ts`) | Timestamps are UTC. Vantage reads the host's clock and neither sets nor checks it; which time source keeps it synchronised is the host's to say (INFRASTRUCTURE_QUESTIONS I-33). |
| V16.2.3 | 2 | Logs go only to documented destinations | Met | `docs/security.md` (Logs); `server/services/auditSink.ts` (only `VANTAGE_AUDIT_SYSLOG` and `VANTAGE_AUDIT_STDOUT`) | None |
| V16.2.4 | 2 | Logs readable by the log processor in use | Met | One JSON line per audit record on stdout; RFC 5424 syslog with octet-counted framing over TCP and TLS; tests `auditForwarding` | The category travels in the JSON message, not as structured data (ADR-0013, Consequences). |
| V16.2.5 | 2 | Sensitive data logged according to its protection level | Partly | Passwords, tokens, codes and temporary passwords are never written; a failed sign-in for an unknown name records no name; `counseling_amended` names fields, never values; comment and request entries (`comment_added`, `request_sent`, `request_closed`) name the entry by id, never its words (ADR-0031); Unit Instance trails leave out EDIPI-derived usernames; tests `auditCoverage`, `unitManagerConsole` | The platform trail's `edipi_corrected` detail carries the EDIPI before and after. Usernames made from a card (the EDIPI) appear in the platform trail. Both are read only by holders of `platform.audit`. |
| V16.3.1 | 2 | All authentication operations logged, with the method | Partly | Each sign-in method writes its action (`AUDIT_ACTION_FAMILIES.sign_in`); `login_failed` (password, second factor), `login_lockout`, `account_unlock`, `recovery_code_used`, `cac_rejected`, `cac_step_up_refused`, `oidc_rejected`, `logout`, `password_step_up` (ADR-0040); tests `auditCoverage`, `cac` ("every certificate decision is on the audit trail"), `oidc` | A wrong password at step-up or at password change counts towards the lockout, and a failed passkey assertion only towards the per-connection sign-in limit, since a passkey still signs in to a locked account. None of the three is written one by one. A lockout they cause is. |
| V16.3.2 | 2 | Failed authorization logged (L3: every decision and sensitive access) | Partly | `access_denied` for 403s at `/api/platform`, `/api/orgs` and `/api/org` (`server/app.ts`, `auditDenial`); `cross_instance_refused`; opening or listing another person's records (`view_member`, `view_personnel`, `view_record`, `list_records`, `view_report`, `print_report`, `view_error_report`, `export_*`); tests `auditCoverage`, `reportCenter`, `errorReports` | Refusals elsewhere in the API are counted by route family in product events (`security.authorization_denied`), without the person. `access_denied` is written once in ten minutes for a repeated refusal, which keeps the trail readable but is not every decision (L3). A list read again within five minutes is written once, and a figure or a count shown without the entries behind it is not written. |
| V16.3.3 | 2 | Documented security events logged, and attempts to bypass controls | Partly | `shared/auditCatalog.ts` defines the events; `tests/server/auditCatalog` holds the code to it; `access_denied`, `cross_instance_refused`, `upload_rejected`, `console_sign_in_refused`, `self_grant` and `unproven_own_account` refusals | Validation failures (400), missing CSRF headers and rate-limit refusals (429) are answered but not audited. |
| V16.3.4 | 2 | Unexpected errors and security control failures logged | Partly | `server/app.ts` (unhandled errors to stderr and a `reliability.request_failed` event); the syslog sink keeps `lastError`, `dropped` and `queued` and the Vantage Administrator console shows them; scheduled jobs record failures and their last error (ADR-0011) | Failures of the forwarding connection are shown in the console and counted, not written to the audit trail. |
| V16.4.1 | 2 | Log encoding prevents injection | Met | `server/services/auditSink.ts` (records serialised with `JSON.stringify`; syslog header fields limited to printable ASCII); details capped at 1000 characters; tests `auditForwarding` ("a syslog line carries the action as its message id and never a control character") | None |
| V16.4.2 | 2 | Logs protected from unauthorised access and change | Met | Append-only triggers (`audit_log_no_update`, `audit_log_no_delete`, migration 021); HMAC chain under a key sealed with `VANTAGE_SECRET`; reading needs `platform.audit` or `org.audit`; tests `auditAppendOnly`, `unitIsolation` ("audit events cannot be silently rewritten…"), `org`, `secretRotation` | Someone who holds the database can drop a trigger. The chain then shows the rewrite to anyone without the secret, and the anchors kept off the host show it to anyone with it (ADR-0013 §2, §3). |
| V16.4.3 | 2 | Logs sent to a logically separate system | Partly | `VANTAGE_AUDIT_SYSLOG` (`udp`, `tcp`, `tls`), `VANTAGE_AUDIT_STDOUT`; the daily `audit_anchor` job and `POST /api/platform/integrity/verify`; tests `auditForwarding`, `auditCoverage` ("an anchor goes off the host like every entry") | Forwarding is off until a deployment names a collector. Who keeps the copy and how often it is compared is open (INFRASTRUCTURE_QUESTIONS I-08, I-30). |
| V16.5.1 | 2 | A generic message for unexpected or sensitive errors | Met | `server/app.ts` error handler ("The server could not complete that request.", code `server_error`); refusals carry a plain message and a code, never a stack, query or secret; `sourcemap: false` in `vite.config.ts` | None |
| V16.5.2 | 2 | Operating securely when an outside resource fails | Met | AI, the MARADMIN feed and mailbox connectors are optional and fail closed with a message; mail is queued and retried (`email_queue`); audit records for a `tcp://` or `tls://` collector wait in the audit table behind a saved cursor while it is away, survive a restart, and are sent at least once, and again when a connection ends in an error; tests `ai`, `directMail`, `auditForwarding` | A `udp://` collector is best effort and keeps no cursor. Syslog has no acknowledgement, so a record may arrive more than once, and one handed to a network path that is silently dead can still be missed in the cases `docs/operations.md` lists. |
| V16.5.3 | 2 | Failing securely, never open | Met | A handler that does not wait keeps its change and the audit entry that records it in one transaction (`wrap`): what it wrote before refusing is kept, a refusal's own entry among it, and any other failure, an entry that cannot be written among them, undoes the change; a handler that waits (on a password hash, a scan, a provider or the mail) puts its change and that entry in one transaction itself: a password set and what it ends or spends, an account made, linked or imported, an invitation taken, a session opened or confirmed, a passkey added, a file, message or import taken in, a mailbox connected; `useApproval` refuses unless the approval fits; `VANTAGE_SCAN_REQUIRED` refuses unscanned files; CRL checks fail closed; CAC policy OIDs fail closed; tests `requestTransaction`, `durableAuth`, `entryWithChange`, `credentialApprovals`, `securityStage1`, `oidc`, `mailboxAuthorization`, `stigControls`, `cacRevocation`, `cac` | An invitation and sign-in details are recorded once the mail has gone, since the entry says whether it went; when the entry cannot be written the link is ended, but a mail already sent is not called back. A mailbox sync writes one entry when it ends, after the messages it stored, and a refresh of MARADMINs by hand writes its entry after the messages it read. |
| V16.5.4 | 3 | A last-resort handler for unhandled exceptions | Partly | `server/app.ts` (the final Express error handler catches every request error, synchronous or asynchronous); scheduled jobs catch and record their own failures (`trackedJob`) | No process-level `uncaughtException` or `unhandledRejection` handler. An error outside a request or job ends the process, and the service manager restarts it. |

## Other chapters, by section

### V1 Encoding and Sanitization

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V1.1 Encoding and sanitization architecture | Met | Input decoded once by the JSON body parser and zod; output encoded by React and by `shared/csv.ts` at the point of use | None |
| V1.2 Injection prevention | Met | Every query is a better-sqlite3 prepared statement with bound parameters; the few built SQL fragments are made from constants (`server/db/boundary.ts`, `server/db/triggers.ts`, `server/db/common.ts`, `server/authz/scope.ts`); no shell is run with user input; CSV formula cells written as text (`shared/csv.ts`), in report files too, and workbooks written as inline strings (ADR-0019, ADR-0020) | None |
| V1.3 Sanitization | Met | `server/lib/sanitizeHtml.ts` (allowlist, re-quoted attributes); link schemes checked as a browser reads them; remote images stripped; direct mail refuses private addresses (SSRF); tests `securityHardening`, `correspondenceParsing`, `stigControls` | None |
| V1.4 Memory, string and unmanaged code | Not applicable | TypeScript on Node.js; no unmanaged code of Vantage's own | None |
| V1.5 Safe deserialization | Met | JSON only, parsed by the platform; workbooks and archives charged by their real expanded size (`server/lib/zip.ts`, `server/lib/workbook.ts`); tests `workbook`, `parserFuzz` | None |

### V2 Validation and Business Logic

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V2.1 Validation and business logic documentation | Partly | zod schemas in `shared/schemas.ts`, `shared/recordSchemas.ts`, `shared/caseSchemas.ts`; limits written into ADR-0011, ADR-0012 and ADR-0013; record timeframe rules in `shared/timeframe.ts` and ADR-0018; import and export columns and categories in `shared/recordTransfer.ts` and ADR-0019 | No single document lists every validation rule and business limit. |
| V2.2 Input validation | Met | `parse()` with zod on every route that takes input; server-side checks repeat any the client makes | None |
| V2.3 Business logic security | Partly | Steps in order: work stages, scoring versions in order, approvals before credential changes; no record ending before it starts, held by database triggers for every writer (tests `recordTimeframes`); optimistic concurrency (409 `version_conflict`); single-use codes, links and approvals; tests `cases`, `dutyScoring`, `credentialApprovals`, `invariants` | A second person approves only a support credential change on an account that holds authority. Maintenance, backups, instance restores and Vantage access a Unit Instance chose to be told of need no second person (V2.3.5, L3; ADR-0013, Consequences). |
| V2.4 Anti-automation | Partly | Rate limits per IP and per account on sign-in, registration, reset, MFA and mutations; per-person console read limit; mail caps per account; 30 questions and review requests an hour per person, and a separate limit on the person picker (`server/auth/limiter.ts`, ADR-0031); tests `auth`, `securityHardening`, `leastPrivilege` | No minimum human timing on business flows (V2.4.2, L3). |

### V3 Web Frontend Security

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V3.1 Web frontend security documentation | Met | `docs/security.md` (Transport and browser), `docs/security/SECURITY_MODEL.md` (Browser and network) | None |
| V3.2 Unintended content interpretation | Met | `Content-Disposition: attachment`, `nosniff`, a sandboxed `Content-Security-Policy` on every attachment download (ADR-0025), upload types proven by content, sanitized message HTML | None |
| V3.3 Cookie setup | Partly | `HttpOnly`, `Secure`, `SameSite=Lax` (`server/routes/auth.ts`, `server/auth/sessions.ts`); each console's cookie is its own host's | The cookies are named `vantage_session` and `vantage_signed_in`, without the `__Host-` or `__Secure-` prefix (V3.3.1, V3.3.3). |
| V3.4 Browser security mechanism headers | Partly | Strict CSP with hashed inline bootstrap and `object-src 'none'`, HSTS with preload, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`, COOP, CORP and `Origin-Agent-Cluster` (`server/app.ts`); tests `securityHardening` | The CSP sends `base-uri 'self'`, not `'none'` (V3.4.3). It names no place to report violations (V3.4.7, L3). |
| V3.5 Browser origin separation | Met | CSRF client header on every change made with a session, `SameSite`, sign-in routes that take a password or a code from a JSON body only, separate hosts for each console, each API answering only on its host; tests `auth` ("cookie sessions require the client header for writes"), `hosts` | None |
| V3.6 External resource integrity | Met | The page loads nothing from third parties; fonts are local (`docs/security/SECURITY_MODEL.md`) | None |
| V3.7 Other browser security considerations | Partly | Redirects only to the deployment's own configured hosts (`server/app.ts`, `server/lib/hosts.ts`); HSTS preload header sent | Whether the production domain is on the browsers' preload list depends on the deployment (V3.7.4, L3). No interstitial for links out of the application (V3.7.3, L3). |

### V4 API and Web Service

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V4.1 Generic web service security | Partly | JSON with its content type; `TRUST_PROXY` names the proxy whose headers count; `VANTAGE_CLIENT_IP=cloudflare` trusts the forwarded address only from Cloudflare's ranges | No per-message signatures (V4.1.5, L3). Unused methods are answered 404 by the router, not explicitly blocked (V4.1.4, L3). |
| V4.2 HTTP message structure validation | Partly | Body size limit (4 MB, 413 `too_large`), malformed JSON refused (400 `bad_json`); Node's HTTP parser | Request smuggling defences rest on Node and the reverse proxy (INFRASTRUCTURE_QUESTIONS I-06). |
| V4.3 GraphQL | Not applicable | No GraphQL | None |
| V4.4 WebSocket | Not applicable | No WebSockets | None |

### V5 File Handling

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V5.1 File handling documentation | Partly | `docs/security.md` (attachments, scanning, workbook limits); ADR-0025 §3 to §5 sets out permitted types, validation, authorization, download and audit for record attachments | Workbook and email intake are documented in their own ADRs, so there is still no single file-handling document. |
| V5.2 File upload and content | Partly | An attachment's type must be allowed, its extension must agree and its content must prove it (signature for PDF, PNG, JPEG; UTF-8 without C0 or C1 control characters for text and CSV), its filename is cleaned of control, zero-width and direction-override characters, and who may add it is decided before the body is read (whatever type the body is declared as) and again after the scan, when the sender's session must still stand and their roles are read afresh (`server/services/attachments.ts`, `server/routes/records.ts`, `server/app.ts`, ADR-0025; test `trainingEvidence`). Size limits, real expanded size charged, clamd scanning with an option to refuse unscanned files, and each file keeps its verdict (`scan_status`, ADR-0040); a cap on attachments per record and a refusal near the database's size threshold (`server/routes/records.ts`); a record import scans its file and each file in a Vantage ZIP, bounds ZIP entries and expanded bytes, and holds one file per person for a day (ADR-0019); tests `stigControls`, `workbook`, `recordTransfer` | No quota of files or bytes per person (V5.2.4, L3). An image's pixel dimensions are not checked, only its bytes (V5.2.6, L3). |
| V5.3 File storage | Met | Files stored in the database, never on a path a user names; served only through authorization checks | None |
| V5.4 File download | Met | `Content-Disposition: attachment`, `nosniff` and a sandboxed `Content-Security-Policy`, record and unit authorization on every download, and an audit entry naming the file when anyone but its owner opens it (ADR-0025; test `trainingEvidence`); a record's download reads it under the same rule as its page and is audited (`export_record`, ADR-0019); a report's file needs `EXPORT_DATA` for anyone else's records and is audited (`export_report`, ADR-0020); tests `unitIsolation` ("file downloads enforce record and unit authorization"), `recordTransfer`, `reportCenter` | None |

### V6 Authentication

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V6.1 Authentication documentation | Met | `docs/security.md` (Identities and sessions), `docs/cac-and-records.md`, ADR-0009 | None |
| V6.2 Password security | Partly | 15 characters minimum, 256 maximum, any characters, NFC-normalised, a blocked list and predictable-term check (`shared/password.ts`); PBKDF2-HMAC-SHA256 at 600,000 iterations; current password required to change it | No check against the top 3,000 or a breached-password set (V6.2.4, V6.2.12). The context-word list is in code, not documented (V6.2.11). |
| V6.3 General authentication security | Partly | Lockout after three failures kept in the database; a name with no account answers as a real one does; card-only and provider-only deployments close every password path; Vantage staff must have a second factor (`mfa_required`, `server/routes/platform.ts`); tests `auth`, `stigControls`, `cac` | A second factor is optional for an ordinary password account, so only a card-only or provider-only deployment requires more than one factor of everyone (V6.3.3). Nobody is told of a suspicious sign-in attempt (V6.3.5, L3). Support's credential changes and a Unit Instance's CAC link tell the person; a password the person changes or resets themselves, and their own second-factor and address changes, send no notice (V6.3.7, L3). |
| V6.4 Authentication factor lifecycle and recovery | Partly | Single-use reset links; recovery codes used once; a new authenticator replaces the old only once confirmed; credential changes on an account with authority need a second staff member (ADR-0013 §5); a temporary password must be changed at the next sign-in; tests `auth`, `credentialApprovals` | Support's temporary password is made by the server and shown to the staff member, who passes it on, so for a moment someone other than the person knows it (V6.4.6, L3). |
| V6.5 General multi-factor authentication | Met | TOTP with replay refusal, recovery codes, passkeys, CAC as two factors; tests `auth`, `securityHardening`, `cac` | None |
| V6.6 Out-of-band authentication | Partly | Email is used only for a reset link and sign-in details, capped and single use | No out-of-band authenticator (push or SMS) is offered. Email recovery is not assessed as an authenticator. |
| V6.7 Cryptographic authentication | Met | WebAuthn passkeys bound to the site's domain; CAC client certificates checked against the configured CAs and CRLs; tests `cac`, `cacRevocation`, `hosts` | None |
| V6.8 Authentication with an identity provider | Met | OIDC with PKCE, single-use state and nonce, signature against the provider's keys, `none` and HMAC refused, issuer, audience and expiry checked, account bound to one subject; tests `oidc` | None |

### V7 Session Management

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V7.1 Session management documentation | Met | `docs/security.md` (sessions, idle and absolute limits) | None |
| V7.2 Fundamental session management security | Met | 256-bit random tokens stored as SHA-256 digests, new token at sign-in; tests `auth` | None |
| V7.3 Session timeout | Met | 15 idle minutes (10 for staff), 12 hours absolute, a background poll not counted as activity; the same deadlines checked, without renewal, after a malware scan, a queued export or a drawn PDF (`liveSession`, ADR-0035); tests `stigControls`, `securityStage1` (F06: idle and absolute expiry during a scan keeps nothing; the deadline instant matches a request's) | Until 2026-11-18 an upload kept after its scan checked only that its session row existed (review finding F06). |
| V7.4 Session termination | Met | Sign-out deletes the session; a session that ends alone is audited once under its id (`logout`, `session_revoked`, `session_evicted`, `session_expired`, ADR-0040), and sessions ended together are in the entry for the change that ended them; password, role, membership and EDIPI changes and an administrator's MFA reset revoke other sessions and advance the account's authentication epoch, so a proof checked across the change opens nothing (ADR-0035); device list, which signs out the others on request, as after turning an authenticator on or off; tests `auth` ("password change, sudo, and session revocation"), `securityStage1` (F04) | None |
| V7.5 Defenses against session abuse | Met | Step-up within 10 minutes for sensitive changes; at most 8 sessions per person; tests `auth` ("sudo-gated actions refuse stale sessions") | None |
| V7.6 Federated re-authentication | Partly | An organization sign-in starts a Vantage session only after the person acts | A step-up cannot be done at the identity provider (INFRASTRUCTURE_QUESTIONS I-26). How the provider's session ends is not tied to Vantage's. |

### V9 Self-contained Tokens

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V9.1 Token source and integrity | Met | Vantage issues no self-contained tokens. The OIDC ID tokens it receives are verified against the provider's keys, with `none` and HMAC refused (`server/auth/oidc.ts`); tests `oidc` | None |
| V9.2 Token content | Met | Issuer, audience, expiry and nonce checked; tests `oidc` ("a forged, misdirected, expired or replayed ID token is refused") | None |

### V10 OAuth and OIDC

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V10.1 Generic OAuth and OIDC security | Partly | Tokens stay on the server; PKCE and state on every flow; an organization sign-in is bound to the browser that began it by a host-only cookie whose hash is stored with the state (ADR-0035); tests `oidc` (F03), `mailboxAuthorization` | Mailbox sign-in is off unless `VANTAGE_M365_CLIENT_ID` is set, and is tested against a stand-in for Microsoft (`docs/security.md`, Correspondence and mailboxes). |
| V10.2 OAuth client | Met | Code flow with PKCE, single-use hashed state bound to the initiating browser and console, checked before the state is spent; a start under another name for the server first moves to the configured address the provider returns to (`server/auth/oidc.ts`, `server/routes/auth.ts`, ADR-0035); tests `oidc` ("a return carried to another browser is refused before anything is spent, linked or opened, and still finishes where it began", "a sign-in begun under another name for the server moves to the configured address before anything is set or spent") | Until 2026-11-18 the callback completed in any browser that presented its URL (review finding F03). |
| V10.3 OAuth resource server | Not applicable | Vantage accepts no OAuth access tokens | None |
| V10.4 OAuth authorization server | Not applicable | Vantage is not an authorization server | None |
| V10.5 OIDC client | Met | Nonce, issuer, audience and subject binding; one subject per account; tests `oidc` | None |
| V10.6 OpenID provider | Not applicable | Vantage is not an OpenID provider | None |
| V10.7 Consent management | Not applicable | Consent belongs to the authorization server | None |

### V11 Cryptography

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V11.1 Cryptographic inventory and documentation | Partly | Algorithms and key handling described in `docs/security.md` (Identities, Integrity, Outbound email) and `docs/operations.md` (secret rotation) | No formal key-management policy, maintained inventory or post-quantum migration plan (V11.1.1, V11.1.2; V11.1.4, L3). |
| V11.2 Secure cryptography implementation | Met | Node's `crypto` module only (`server/lib/crypto.ts`); PBKDF2-HMAC-SHA256 as the FIPS 140 approved password hash | None |
| V11.3 Encryption algorithms | Met | AES-256-GCM for TOTP secrets, the DKIM key and queued mail | None |
| V11.4 Hashing and hash-based functions | Met | SHA-256 digests for sessions and tokens; HMAC-SHA256 for the audit and case chains; PBKDF2 for passwords | None |
| V11.5 Random values | Met | `crypto.randomBytes` for tokens, ids and secrets (`server/lib/ids.ts`) | None |
| V11.6 Public key cryptography | Met | WebAuthn, CAC certificate verification, OIDC signature checks, DKIM signing | None |
| V11.7 In-use data cryptography | Not met | None | Data is not protected in memory while in use (L3). |

### V12 Secure Communication

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V12.1 General TLS security guidance | Partly | Every configured address must be `https://` in production; CAC client certificates validated before use; CRLs checked in direct mode | TLS versions, ciphers, OCSP stapling and ECH are set at the reverse proxy that terminates TLS (INFRASTRUCTURE_QUESTIONS I-06). |
| V12.2 HTTPS with external-facing services | Met | HTTPS only in production, HSTS with preload, `upgrade-insecure-requests` | None |
| V12.3 Service-to-service communication | Partly | Syslog over TLS with an optional CA bundle; the SMTP relay over TLS 1.2 or later with a checked certificate on MCEN (ADR-0040); GenAI.mil over HTTPS | Direct mail uses opportunistic STARTTLS, as mail servers do. The database is a local file; a PostgreSQL connection's TLS is open (INFRASTRUCTURE_QUESTIONS I-04). |

### V13 Configuration

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V13.1 Configuration documentation | Partly | `docs/operations.md`, `docs/deploy-mcen.md`, deployment profiles (ADR-0007); the Vantage Administrator console lists every outbound connection | No single list of every external service and its expected configuration for each deployment. |
| V13.2 Backend communication configuration | Partly | Outbound connections refused by the MCEN profile unless approved; direct mail refuses private addresses | Service accounts and least privilege for backend connections are the host's (INFRASTRUCTURE_QUESTIONS I-04, I-15). |
| V13.3 Secret management | Partly | `VANTAGE_SECRET` seals stored secrets and can be rotated with `VANTAGE_SECRET_PREVIOUS`; the AI key stays on the server; tests `secretRotation` | Secrets come from the environment, not a vault or hardware module (V13.3.1; V13.3.3, L3). |
| V13.4 Unintended information leakage | Met | `x-powered-by` off; no source maps in the build; generic 500 message; no directory listings; the API answers only on its own host | None |

### V14 Data Protection

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V14.1 Data protection documentation | Met | `server/services/privacyInventory.ts` declares every table and column; `docs/security/SECURITY_MODEL.md` (Data handling) | None |
| V14.2 General data protection | Partly | Secrets never in URLs; API responses `Cache-Control: no-store`; no third-party trackers; retention schedules, legal holds and disposition (`server/services/retention.ts`); minimal exports; notices kept 180 days unless a legal hold keeps them, and carrying no one's words (`server/services/notifications.ts`, ADR-0031) | No defined retention for the audit log (INFRASTRUCTURE_QUESTIONS I-32). Metadata in uploaded files is not stripped (V14.2.8, L3). |
| V14.3 Client-side data protection | Partly | API responses not cached; the session cookie is `HttpOnly` | Local storage holds interface preferences and recent pages. Session storage holds unsaved Quick Log text, with the fields corrected in it, and the narrative studio's choices, with a hand-edited narrative and hashes of the entries it was written from (ADR-0044), until the tab closes; both are cleared at sign-out, even when the server cannot be reached (V14.3.3). An entry logged while offline waits in IndexedDB with the account it belongs to (`src/lib/outbox.ts`) until it is sent. It outlasts a session that ends by itself; the next sign-out the server answers in that browser empties the queue, whoever's entries it holds (VANTAGE-SEC-007). A form saved as a draft is kept on the server, its author's alone (ADR-0030), not in the browser. No `Clear-Site-Data` header at sign-out (V14.3.1). |

### V15 Secure Coding and Architecture

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V15.1 Secure coding and architecture documentation | Partly | ADR-0001 to ADR-0013; `docs/engineering/ARCHITECTURE.md`; `package-lock.json`; a CycloneDX SBOM of what ships, and one of the film tooling, built on every push and pull request (`.github/workflows/ci.yml`, job Dependencies and SBOM, artifact `sbom`) | The SBOM is a CI artifact; it is not yet attached to a release or delivered to the host (INFRASTRUCTURE_QUESTIONS I-11). No documented update and remediation time frames for dependencies. |
| V15.2 Security architecture and dependencies | Partly | Every push and pull request runs `npm audit --omit=dev --audit-level=high` and `npm audit --audit-level=critical` and fails on a finding (`.github/workflows/ci.yml`); Dependabot proposes updates; linear-time parsers; resource limits on uploads and workbooks; test sign-in refused in production | The audit gates on high and critical advisories in what ships and on critical ones in development tooling: a moderate or low advisory does not fail the build. Dependency confusion is mitigated only by the lockfile and the public registry (V15.2.4, L3). |
| V15.3 Defensive coding | Met | Null-prototype registries for lookups by a request's key; zod schemas against mass assignment; static tests that hold invariants (`auditCatalog`, `privilegedRoutes`, `leastPrivilege`) | None |
| V15.4 Safe concurrency | Met | One SQLite transaction around each change whose handler does not wait, and around the steps that belong together in those that do (V16.5.3 says what is left); optimistic versions (contacts too, ADR-0035); approvals used with a guarded `UPDATE` in the change's transaction; a proof that awaited commits only under the authentication epoch it began in, and a password change is a conditional update (ADR-0035); tests `securityStage1` (F02, F04, F05) | Until 2026-11-18 a sign-in, step-up or password change acted on the account as read before its password check (review finding F04). |

### V17 WebRTC

| Section | Status | Evidence | Gaps |
|---|---|---|---|
| V17.1 TURN server | Not applicable | No WebRTC | None |
| V17.2 Media | Not applicable | No WebRTC | None |
| V17.3 Signaling | Not applicable | No WebRTC | None |

## Gaps worth acting on

These are the Level 2 gaps above. Each is a candidate for later work; none is promised.

1. Check passwords against a breached-password set and the top 3,000 (V6.2.4, V6.2.12).
2. Rename the session cookie with the `__Host-` prefix (V3.3.1, V3.3.3). Everyone would have to sign in again once.
3. Audit failed passkey assertions, and wrong passwords at step-up and at password change, one by one (V16.3.1).
   Audit validation, CSRF and rate-limit refusals at the administration routes (V16.3.3).
4. Decide the audit log's retention, and who keeps and compares the off-host copy (V16.1.1, V16.4.3;
   INFRASTRUCTURE_QUESTIONS I-30, I-32).
5. Keep secrets in a vault when MCEN names one (V13.3.1), and write a key-management policy and cryptographic
   inventory (V11.1).
6. Attach the CycloneDX SBOM that CI already builds to each release, and deliver it to the host (V15.1;
   INFRASTRUCTURE_QUESTIONS I-11).
7. Send `base-uri 'none'` in the CSP (V3.4.3).
8. Require a second factor of every password account, or say that only card-only and provider-only deployments
   meet V6.3.3.
