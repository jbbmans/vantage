# Dynamic scan record

OWASP ZAP scans the API of the demo build on GitHub Actions on the 1st and 15th of each month, on demand, and on a pull request that
changes the scan (`.github/workflows/zap.yml`). Its first complete run, on 2026-12-15 (run 49614935149, commit
`f49fc48`), found no high-risk or medium-risk alert, no active rule raised one, and the server logged no unhandled
error.

## How it scans

- **Target:** the demo build, in memory on the runner (`scripts/scan-server.ts`), signed in as the demo Marine. Every
  request carries the session's cookie and the header the app asks of its own client. The per-person request limits
  are raised there so the scan reaches the handlers behind them; production keeps its limits.
- **Routes:** every API route the app serves (`scripts/openapi.ts`), 406 paths. Five are left out because they would end
  the scan's own session or replace its workspace: sign-out, the demo's start, persona and reset, and the session list.
- **Rules:** ZAP 2.17.1, its image pinned by digest, with the API scan's 21 active rules. They attack the query string,
  the body and each segment of the path. Passive rules read every answer.
- **Verdict:** a high-risk alert fails the job, and so does an unhandled server error in the app's own log. The rest is
  listed in the run's summary. The reports are kept for 30 days as the run's `zap-results` artifact.

## The first complete run

The active scan sent 344,101 requests over the 21 rules, all of which ran to the end, in about five minutes. No rule
raised an alert. The alerts below come from the plain requests ZAP makes when it reads the route list, and from the
passive rules.

| Risk | Alert | Instances | Verdict |
| --- | --- | --- | --- |
| Low | Unexpected Content-Type was returned | 7 | The seven file downloads: CSV, PDF and ZIP exports and the manual. The route list describes every answer as JSON. Not a defect. |
| Informational | A client error response code was returned | 401 | 181 not found (the route list's made-up ids), 171 refused (console and administration routes the demo Marine may not use, and routes the demo closes), 49 bodies refused (the route list sends an empty body, which validation refuses). As designed. |
| Informational | Non-storable content | 5 | `Cache-Control: no-store` on the health check, the rank list, the brand mark and the demo's status and governance tour. As designed. |
| Informational | Session management response identified | 1 | The word "token" in a validation message's field name (`fieldErrors.token`, from the invitation route). No session token is in the answer. Not a defect. |

The other 120 rules raised nothing. Among them are the cookie's `HttpOnly` and `SameSite` checks, the content security
policy, framing, `X-Content-Type-Options`, server banners and information leaks in answers and headers.

## What it does not cover

- **Body fields.** The route list does not describe the bodies, so ZAP sends an empty object and attacks no field
  inside one. Every write checks its body against a schema on the server (`parse()` with zod). _Next work: describe the
  bodies in the route list._
- **The deployed service.** The scan reaches the demo build over plain HTTP on the runner. TLS, HSTS, the cookie's
  `Secure` flag, the reverse proxy, CAC and the enterprise identity provider are outside it, and belong to the review on
  the MCEN host.
- **Response codes during the active scan.** ZAP's two response-code scripts are switched off while the active rules
  run, because nearly every attack is answered 400, 403 or 404 by design and each would be an alert. A server error
  during the scan is read from the app's own log instead.

## Doing it again

Each run's summary lists its alerts. A new alert is read, and either fixed or recorded here with its reason.
