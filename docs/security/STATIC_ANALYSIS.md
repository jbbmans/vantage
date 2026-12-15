# Static analysis register

Every result of CodeQL's extended security queries (`security-extended`, JavaScript and TypeScript) on the main branch
at `c315f2e` (2026-12-15), and what was done about each. The results are the CodeQL workflow's `codeql-sarif` artifact
of run 49546566381. GitHub's alert list shows only the default queries, which are a subset of these.

202 results under 20 rules. 7 were changed in code. The other 195 are below, each with the reason it is not a defect
or is accepted: 177 in code the service runs, and 18 in tests, development scripts, the film tools and the build
configuration, none of which ships.

CodeQL rates each of the 20 rules between 5.0 and 9.8 on its own security-severity scale. That rating belongs to the
rule, not to what was found here.

## Changed in code

| Rule | Where | What changed | Held by |
| --- | --- | --- | --- |
| `js/polynomial-redos` | `server/auth/cac.ts:38` | A certificate that a proxy wrote on one line has its escaped line breaks restored by splitting and trimming, in time that grows with its length, instead of by a pattern that could backtrack on a run of spaces. Only a proxy that already holds the shared secret reaches this code. | `tests/server/cac.test.ts` |
| `js/double-escaping` | `server/lib/sanitizeHtml.ts:175` | When a message is turned into text, `&amp;` is decoded last, so a message that spells out `&lt;` keeps saying it instead of becoming `<`. | `tests/server/auditFixes.security.test.ts` |
| `js/missing-rate-limiting` | `server/routes/demo.ts:65` | The demonstration's governance tour (the data inventory, the case histories and the audit chain) is worked out at most once a minute and shared, so no visitor can keep the server busy redoing it. | `tests/server/demo.test.ts` |
| `js/remote-property-injection` | `server/services/personnel.ts:120` | A row of a JSON roster is read into an object without a prototype, so a key named `__proto__` is one more column and never the source of every field. | `tests/server/personnel.test.ts` |
| `js/log-injection` | `server/services/audit.ts:83` | The warning for an audit action missing from the catalogue writes the action as a JSON string, so it is one line of the log whatever it holds. The value CodeQL traced is an organization status already checked against three words. | `tests/server/auditCatalog.test.ts` |
| `js/missing-origin-check` | `public/sw.js:46` | The service worker takes "skip-waiting" only from a page of this site. A browser already delivers a worker's messages only from its own pages; the check now says so in the code. | `tests/server/serviceWorker.test.ts` |
| `js/regex/missing-regexp-anchor` | `server/lib/workbook.ts:185` | No change in behaviour. The pattern meant "queryTable anywhere, or a name ending in connections.xml" and is now written as two tests, so the anchor's reach is plain. | `tests/server/workbook.test.ts` |

## In code the service runs

### Missing rate limiting (`js/missing-rate-limiting`): 93

CodeQL looks for a known rate-limiting package in front of each route that touches the database or the file system.
Vantage counts requests in its own limiter (`server/auth/limiter.ts`), which CodeQL does not recognize.

- **61 change something** (43 POST, 10 PUT, 8 DELETE). Every change made with a session passes `requireAuth`
  (`server/auth/middleware.ts`), which counts that person's changes, 300 in 15 minutes by default
  (`changesPer15Minutes`), and answers 429 past it. The routes reached before sign-in count by connection or by
  account: sign-in, passkey and CAC sign-in, and first-run setup (`loginIp`, `loginUser`), the second factor (`mfaToken`, `mfaUser`),
  registration and new demonstration workspaces (`registerIp`), and a forgotten password (`resetIp`, and `resetUser`
  at 3 an hour). Setting a password from a reset link or an invitation looks the link up first, so a link that is no
  good costs one indexed lookup and no hash. A good link is hashed once at a time and spent by the change.
- **32 only read.** Reads in the Vantage Administrator console and the Organization Administrator console are counted
  by `limitConsoleReads`, 1,800 in 15 minutes by default (`consoleReadsPer15Minutes`). Other reads need a session and
  are bounded: lists come a page at a time, and search takes at most 80 characters. Before sign-in, the health check
  runs `SELECT 1`, the rank list reads a table of a few dozen rows, and a reset or invitation link is looked up by the
  SHA-256 of a random 256-bit token, one indexed lookup. The organization sign-in callback refuses a state it did not
  issue after one indexed lookup. The reverse proxy in front of the service (infrastructure question I-06) can add a
  limit of its own.

Where: `server/app.ts` (2), `server/routes/auth.ts` (16), `server/routes/correspondence.ts` (4),
`server/routes/demo.ts` (3 more), `server/routes/me.ts` (14), `server/routes/misc.ts` (5), `server/routes/org.ts`
(26), `server/routes/orgs.ts` (4), `server/routes/platform.ts` (11), `server/routes/records.ts` (5),
`server/routes/work.ts` (3).

### Type confusion through parameter tampering (`js/type-confusion-through-parameter-tampering`): 31

CodeQL assumes a request body or query value could be an array where the code expects a string or a buffer. Every
flagged value is one of these: a file body read by `express.raw`, which is always a `Buffer` and is checked with
`Buffer.isBuffer` before use; a field that a zod schema has already checked as a string; or a string the code made
itself. Not a defect.

Where: `server/lib/eml.ts` (2), `server/lib/zip.ts` (5), `server/routes/work.ts` (1), `server/services/attachments.ts`
(9), `server/services/courseCatalog.ts` (3), `server/services/intake.ts` (5), `server/services/recordImport.ts` (4),
`server/services/scanner.ts` (1), `shared/metricEngine.ts` (1).

### SQL injection (`js/sql-injection`): 24

Each flagged query names its table from the request. The name is checked against a fixed list before it reaches SQL
(`isRecordTable` for record tables, `isNoticeEntity` for notifications, and typed unions elsewhere), and every value
is bound as a parameter. A name that is not on the list is refused before any query. Not a defect.

Where: `server/services/notifications.ts` (1), `server/services/recordImport.ts` (3), `server/services/recordLists.ts`
(9), `server/services/recordMoves.ts` (2), `server/services/records.ts` (9).

### Remote property injection (`js/remote-property-injection`): 13

Each one writes one level into an object under a name from the request: a counter keyed by a table name from the
fixed list, a value under a column the import already knows (`columns.get` refuses any other), an error message, a
setting the runtime schema checks next, or a spreadsheet cell's text. A key of `__proto__` with a string value is
ignored by JavaScript, and nothing here copies an object from the request into another object. Not a defect.

Where: `server/authz/scope.ts` (1), `server/services/branding.ts` (1), `server/services/intake.ts` (2),
`server/services/recordImport.ts` (6), `server/services/settingDrafts.ts` (1), `shared/csv.ts` (1),
`shared/recordTransfer.ts` (1).

### User-controlled bypass (`js/user-controlled-bypass`): 6

| Where | The condition | Why it is right |
| --- | --- | --- |
| `server/routes/org.ts:81` | A parent unit given in the request | Moving a unit under another asks for a fresh confirmation on the new parent too. A parent that is the current one is no move. |
| `server/routes/org.ts:302` | `dry_run` | A dry run of a bulk personnel change writes nothing, so it asks for no confirmation. |
| `server/services/connectors.ts:197`, `:198` | The provider's error, or a missing code | These are the failure paths of a mailbox connection, taken after the single-use state has been spent. |
| `server/services/drafts.ts:99` | The kind of draft | Each kind checks the person's authority in its own branch, and the unit asked for is used only when it is one of the units that person may act in. |
| `server/services/teamMail.ts:147` | Whether the message carries files | Files are checked when there are files. A message without them has nothing to check. |

### File system race (`js/file-system-race`): 3

`server/auth/crl.ts:15` and `:73` look at a file in the CRL directory before reading it, and
`server/db/privateCopy.ts:10` checks whether a backup file exists before making it owner-only. The CRL directory is
the operator's, and what is read there is parsed and checked as a revocation list. Backups go to directories the
service makes owner-only (mode 0700), where no other account on the host can place a file or a link between the check
and the write. Accepted.

### The rest: 7

| Rule | Where | Verdict |
| --- | --- | --- |
| `js/polynomial-redos` | `server/services/comments.ts:152` | The pattern runs on a name the mention pattern has already cut to 64 characters. Not a defect. |
| `js/polynomial-redos` | `shared/errorReports.ts:21` | The step before it turns every run of other characters, dashes included, into one dash, so the pattern never meets a run to backtrack on. Not a defect. |
| `js/disabling-certificate-validation` | `server/index.ts:36` | In CAC direct mode the server asks for a card's certificate (`requestCert`) but does not end the connection when there is none or it is bad, so the person sees why. No certificate is trusted unless TLS accepted it: `server/auth/cac.ts:135` refuses any connection where `socket.authorized` is not true. By design. |
| `js/missing-token-validation` | `server/app.ts:401` | Changes made with a session must carry the `x-vantage-client` header, which a page on another site cannot set without a CORS grant this server never gives, and the session cookie is `SameSite=Lax`. A sign-in route that takes a password or a code reads it only from a JSON body, which another site's page cannot send without the same grant. CAC sign-in reads the card itself, so a page elsewhere could at most sign a person in to their own account. Not a defect. |
| `js/insufficient-password-hash` | `server/services/ai.ts:531` | Not a password: the first 10 hex characters of the AI key's SHA-256, shown to Vantage staff so they can tell which key is set. The key itself is never shown. Not a defect. |
| `js/path-injection` | `server/services/auditSink.ts:92` | The path is the operator's CA file for the syslog connection (`VANTAGE_SYSLOG_CA`), read when the service starts. The request values CodeQL traced do not reach it. Not a defect. |
| `js/insecure-temporary-file` | `server/db/copies.ts:20` | The file is made in the temporary directory by `scripts/scale-check.ts`, a development script. The service never calls it that way. Not a defect in the service. |

## Not shipped: 18

| Rule | Where |
| --- | --- |
| `js/file-system-race` (7) | `film/tools/score.mjs:223`, `scripts/prerender.mjs:48`, `scripts/wording.ts:190`, `tests/server/leastPrivilege.test.ts:109`, `tests/server/readinessGateDefects.test.ts:1035`, `vite.config.ts:34`, `vite.config.ts:44` |
| `js/incomplete-sanitization` (3) | `film/tools/shots.mjs:653`, `tests/browser/02-records.spec.ts:26`, `tests/browser/17-navigation.spec.ts:37` |
| `js/bad-tag-filter` (2) | `tests/browser/20-public-site.spec.ts:145`, `tests/server/signInMail.test.ts:129` |
| `js/file-access-to-http` (2) | `tests/server/cacRevocation.test.ts:30`, `tests/server/publicSeo.test.ts:177` |
| `js/incomplete-multi-character-sanitization` (1) | `tests/browser/20-public-site.spec.ts:144` |
| `js/double-escaping` (1) | `tests/server/publicSeo.test.ts:134` |
| `js/disabling-certificate-validation` (1) | `tests/server/cacRevocation.test.ts:19` |
| `js/insecure-temporary-file` (1) | `tests/server/pdfParity.test.ts:202` |

These run on a developer's machine or in CI against test data. They read what a test wrote, or what a page under test
showed, and send nothing anywhere else.

## Doing it again

While the repository is public, each CodeQL run on GitHub keeps its results as the `codeql-sarif` artifact for 30
days. Compare a run's results with this register by rule and file. A result that is new, or that moved to another
file, is read and either fixed or added here with its reason. Line numbers above are those at `c315f2e`.

On 2026-12-15 the owner decided to make the repository private. From then on the CodeQL workflow skips its analysis
unless GitHub Code Security is enabled, since CodeQL is free only for public repositories, so this register stays as
it was at `c315f2e` until a scan runs again.

Dismissing an alert in GitHub's list is the repository owner's to do, and this register gives each one its reason.
Once the repository is private, GitHub shows no code-scanning alerts without Code Security, and this register is the
record.
