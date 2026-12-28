# Deploying on Render

> **Legacy deployment.** This page is for the pre-MCEN public site at vantageusmc.com (`VANTAGE_DEPLOYMENT_PROFILE=legacy-public`). It is not the production target; see [deploy-mcen.md](deploy-mcen.md) and [ADR-0007](engineering/ADR/0007-mcen-enterprise-deployment-and-unit-instances.md).

The whole system is one web service with a persistent disk. Budget: the Starter plan plus a 1 GB disk, which is what the previous version cost.

## First deploy

1. `main` is the deploy branch.
2. In Render, choose **New → Blueprint**, pick the repository, and accept `render.yaml`. Render creates the `vantage` service, the `vantage-data` disk mounted at `/data`, and generates `VANTAGE_SECRET` and `VANTAGE_SETUP_TOKEN`.
3. Wait for the first build (5 to 8 minutes; it compiles `better-sqlite3` and the client).
4. Open the service's **Environment** tab and copy the value of `VANTAGE_SETUP_TOKEN`.
5. Visit the site. The setup page asks for that token, then creates the Lead Vantage Administrator account and the first unit. This only works once; afterwards the token is inert.
6. Sign in, open **Settings → Security**, add a passkey and an authenticator app.

Auto-deploy waits for CI: `render.yaml` sets `autoDeployTrigger: checksPass`, so a push to `main` is released only after every GitHub check on that commit passes (lint, typecheck, server tests, build, Docker build, and the browser tests: these run on a pull request once it is ready for review, and on the merge only when that pull request's last commit did not pass them, when its branch lacked something already on `main`, or when the push came without one, which keeps within a private repository's Actions allowance and still stops a red pull request from going live), and then only once the health check at `/api/health` passes. A red commit is never released, and failed builds never replace the running version. **Vantage Administrator console → Operations** shows the running commit and the built client's hash, so what is live can always be matched to a CI run.

Protect `main` in GitHub too (**Settings → Branches → Add rule**): require a pull request, and require the `Lint, typecheck, server tests, build`, `Browser tests (Playwright)` and `Docker image builds` checks to pass. The blueprint cannot set this itself. If a check ever has to be bypassed, record why in the pull request; do not switch the trigger back to every commit.

Changes only to `docs/`, `film/`, `tests/`, `.github/` or Markdown files do not redeploy (`buildFilter` in `render.yaml`).

## Caching

Turn on Render's edge cache: **Settings → Edge Caching → Common static files**. The application already
labels everything:

| Path | Cache-Control |
| --- | --- |
| `/assets/*` (content-hashed) | one year, immutable |
| `/videos/*?v=<hash>` | one year, immutable; the version is the file's hash, written by the film pipeline |
| `/fonts/*` | 30 days |
| `/brand/*` | 7 days |
| other static files | 1 hour |
| pages, `/sw.js` | `no-cache`, plus `CDN-Cache-Control: no-store` so the edge never holds them |
| `/api/*` | `no-store` |

A deploy purges the edge cache. To check, request a file under `/assets/` twice: the second response
should carry `cf-cache-status: HIT`.

A service with a persistent disk cannot deploy with zero downtime; Render stops the old instance before
starting the new one, so a deploy is a gap of a few seconds.

## Custom domains: one address for each face

Vantage has four faces (ADR-0006), and production gives each an address of its own:

| Address | What it serves |
| --- | --- |
| `www.vantageusmc.com` | the public page, its sitemap and `robots.txt`; nothing behind sign-in |
| `secure.vantageusmc.com` | sign-in and the app. Every link in an email points here |
| `dev.vantageusmc.com` | the Unit Manager console, a separate app for each Unit Instance's Unit Managers, Records Officers and Unit Auditors. Only they sign in, and an organization's API (`/api/orgs`) answers here and nowhere else |
| `dev.vantageusmc.com/admin`, or `admin.vantageusmc.com` with `VANTAGE_ADMIN_URL` | the Vantage Administrator console, for Vantage staff. Only staff sign in, and the platform API (`/api/platform`) answers only on its host |

The bare `vantageusmc.com` serves the public page too, and anything else that reaches it (a reset link emailed
before the move, an old bookmark) is sent on to the address that now serves it, path and all. `/login` on www goes to
secure; an old `/operator?tab=` link goes to whichever console that tab now lives in.

A deployment that sets only `VANTAGE_PUBLIC_URL` keeps serving everything from that one address, with the Unit
Manager console at `/console` and the Vantage Administrator console at `/admin`. That is also what happens between merging this and finishing the steps below, so the order is safe.

### Moving vantageusmc.com to three addresses

1. **Cloudflare → DNS.** Add `CNAME secure` and `CNAME dev`, each pointing to the service's `*.onrender.com`
   hostname, set to **DNS only** for now. Keep the `www` CNAME and the apex `A` record. See
   [dns-namecheap.md](dns-namecheap.md).
2. **Render → the service → Settings → Custom Domains.** Render redirects between the bare domain and `www` toward
   whichever one was added first. Make `www` the primary: if `vantageusmc.com` is listed as the primary, delete
   both, then add `www.vantageusmc.com` first (Render adds the bare domain back and redirects it to www). Add
   `secure.vantageusmc.com` and `dev.vantageusmc.com`. Wait until each shows its certificate as issued, then set
   the Cloudflare records to **Proxied**.
3. **Render → Environment**, only once steps 1 and 2 are done. Set `VANTAGE_SITE_URL=https://www.vantageusmc.com`,
   `VANTAGE_APP_URL=https://secure.vantageusmc.com`, `VANTAGE_CONSOLE_URL=https://dev.vantageusmc.com` and
   `VANTAGE_RP_ID=vantageusmc.com`. `render.yaml` names all four without values, so a merge never switches the site
   before its addresses resolve. Saving redeploys. `VANTAGE_PUBLIC_URL` can stay; the four take precedence.
4. **Microsoft Entra**, only if mailboxes are connected: change the app registration's redirect URI to
   `https://secure.vantageusmc.com/api/correspondence/connectors/callback`.
5. **Search Console** needs nothing new if its property is the *Domain* property for `vantageusmc.com`, which covers
   every subdomain. Submit `https://www.vantageusmc.com/sitemap.xml` again so it reads the new canonical address.

Afterwards everyone signs in once more at `secure.vantageusmc.com`: a session belongs to the address it was made on.
Passkeys keep working, because `VANTAGE_RP_ID` names the domain they were registered under, and it is shared by the
app and the consoles. Each console is signed in to separately; signing in to one never signs you in to another.

To give the Vantage Administrator console a host of its own, add `CNAME admin` the same way, add `admin.vantageusmc.com` as a
custom domain, and set `VANTAGE_ADMIN_URL=https://admin.vantageusmc.com`. The Unit Manager console's host then stops
answering the platform API.

## The page shown during a deploy

A deploy stops the service before the new one starts, so for 15 to 33 seconds Render answers with its own 502 page.
Vantage replaces it in two places:

- **Anyone who has opened the app before** in that browser has its service worker, which shows `public/updating.html`
  instead. The page says the site is being updated, checks `/api/health` every few seconds and reopens the address once
  it answers. Nothing to set up. It covers the app's address only: the public page and the two consoles do not
  register one, however often someone has opened them. On a deployment with one address for everything, the app's covers
  the rest too.
- **Everyone else** (a first visit to the app, and any visit to the public page or a console) has no service worker.
  Cloudflare shows the same page if you add the worker in `deploy/cloudflare/updating-worker.js`. In the Cloudflare
  dashboard: **Workers & Pages → Create → Create Worker**, name it `vantage-updating`, paste the file, **Deploy**.
  Then open the worker and, under **Settings → Domains & Routes → Add → Route**, add one route for each address in
  use, each with its failure mode set to **Fail open**:

  | Route | Covers |
  | --- | --- |
  | `vantageusmc.com/*` and `www.vantageusmc.com/*` | the public page |
  | `secure.vantageusmc.com/*` | sign-in and the app |
  | `dev.vantageusmc.com/*` | the Unit Manager console, and the Vantage Administrator console at `/admin` |
  | `admin.vantageusmc.com/*` | the Vantage Administrator console, only where `VANTAGE_ADMIN_URL` is used |

  A route sends every request for its address through the worker, API calls and files included, so covering the app and
  the consoles uses more of the free plan's daily allowance than the public page alone. With **Fail open**, requests go
  straight to Render if the allowance runs out, instead of failing.

  After adding the routes, sign in and read **Settings → Security → Signed-in devices**: this device must show your own
  address. The sign-in limits and the audit trail take each visitor's address from `CF-Connecting-IP`, and Cloudflare
  sends `2a06:98c0:3600::103` there for some requests a worker makes. If that is what the page shows, everyone counts as
  one visitor: remove the route for that address.

A request to the API during those seconds gets the message "Vantage is being updated, so this did not go through. Try
again in a minute." in the app.

## Optional services

- **Email** (reset links, invitations, digests, team messages): the blueprint sets `VANTAGE_EMAIL_PROVIDER=resend` and sends as `Vantage <no-reply@vantageusmc.com>`, so `vantageusmc.com` must be verified in Resend, with its records in Cloudflare, and `RESEND_API_KEY` set; until then every message fails and the console's health check says so. Then send a test from **Vantage Administrator console → Email**. Direct delivery from `vantageusmc.com` itself (`direct`, no email service) or any SMTP relay also work. See [email.md](email.md#resend).
- **AI drafting needs a DoD-network host.** GenAI.mil answers every API call from outside DoD networks with a 503 "Unauthorized Access" page, whatever key is sent. Render, like every commercial host, is outside those networks, so on Render the AI features stay unavailable and the Vantage Administrator console explains why. To use AI, run Vantage on a host inside a DoD network (the same Docker image works anywhere) and then: add `VANTAGE_GENAI_API_KEY` (your GenAI.mil key) in the service's Environment tab and let Render redeploy. AI is on by default once a key exists; the Vantage Administrator console's AI page shows the key fingerprint, discovers the models the key can reach, edits the allowlist in `VANTAGE_GENAI_MODELS` (standard-lane models only: for Gemini, the ids ending in `-withtools`), and switches AI off without a redeploy. Without a key the AI pages explain what is missing.
- **Microsoft 365 mailboxes** (Correspondence reads mail from a connected mailbox, read-only): register a web application in Microsoft Entra for the cloud your mailboxes are in (commercial, GCC High or DoD). Add the redirect URI `https://<your domain>/api/correspondence/connectors/callback`, grant the delegated permissions `User.Read`, `Mail.Read` and `offline_access` and nothing broader, create a client secret, and set `VANTAGE_M365_CLIENT_ID`, `VANTAGE_M365_CLIENT_SECRET`, and optionally `VANTAGE_M365_TENANT` (a tenant id pins sign-in to one directory; the default `organizations` accepts any work account). Each person then adds their mailbox by address and authorizes it; the sign-in must match the address, a grant broader than read is refused, tokens are stored encrypted with `VANTAGE_SECRET`, and a revoked or expired grant shows on the mailbox as needing authorization. Connected mailboxes keep working when `VANTAGE_SECRET` is changed as [Changing the secret](operations.md#changing-the-secret) says, with the old value in `VANTAGE_SECRET_PREVIOUS` for one start; only a token sealed under a secret named in neither has to be authorized again.
- **Self-registration**: lets anyone with the URL create an account, which joins a unit by a join code or invitation. Outside MCEN it is on unless `VANTAGE_SELF_REGISTRATION=false` is set. `render.yaml` sets that for this service, so here leaders invite by link or email; another host has to set it for itself.
- **Organizations** (Unit Instances): Vantage staff create them in the Vantage Administrator console and name each one's first Lead Unit Manager, never themselves. Platform settings can also let a signed-in person start one of their own (self-service organizations, with a per-person limit).

## Sizing

SQLite on the Render disk handles this workload comfortably. The app refuses new records, uploads and attachments once the database reaches `VANTAGE_MAX_DB_BYTES` (default 800 MB), counting every page, what is still in the write-ahead log included, so a full disk never corrupts anything. Attachments count toward that; Vantage staff can turn them off in the Vantage Administrator console. The service checks the database for damage, refreshes its query statistics and empties its write-ahead log on its own every `VANTAGE_DB_UPKEEP_HOURS` (default 24; [operations.md](operations.md#scheduled-upkeep)).

## Upgrades

Push to `main`. Schema migrations run automatically at boot inside a transaction. When a release note says to take a backup first, open the `vantage` service → **Shell** and run, in `/app`, `node scripts/backup.ts /data/vantage-$(date +%F).db`: the copy goes on the disk, since the rest of the host is replaced at each release, and is checked and recorded. **Vantage Administrator console → Database → Backups and drills** then shows it. Before the push, move it off the host as the data's classification allows and delete it from the disk with its `.sha256`, unless the disk still has room for one more copy of the database: a start that migrates keeps its own copy there first, and stops when there is no room for it. The organizations migration (`015_organizations`) runs once on the first boot of this release: each top-level unit becomes an organization, former operators become Lead Vantage Administrators, and each organization's Lead Unit Manager is its top unit's leader.

## Restoring a backup

[Restoring from a backup](operations.md#restoring-from-a-backup) stops the service and then runs a command on its disk.
Here the **Shell** belongs to the running service, so stopping it may take the Shell away. Restore into a new file on
the disk instead, with the service running, and then have the service start on that file.

**Rehearse this on a throwaway service first**, with invented data. The restore into a new file beside a running service
is tested; Render's side of it, the Shell and the switch of `VANTAGE_DB`, has not been tried. It also needs a service
that is up: a database too damaged for Vantage to start on may leave no Shell to work from.

What it does not do, because it replaces no file: it cannot list what is undone, it does not notice a backup of another
Vantage database, it does not carry over maintenance started after the backup, and the restored database shows this
host's history of backups, upgrades and drills as the backup had it. Everything saved since the backup is lost from the
service, and stays only in the old file. Everyone signs in again.

1. **Shell**, in `/app`: `ls /data/backups` for the copies the service took, then drill the one to restore:
   `node scripts/restore.ts DRILL --from /data/backups/<copy>.db`. Where the damaged database can still be read, the
   drill says what a restore would undo. Check with `df -h /data` that the disk has room for one more copy,
   and for two when the backup is from an earlier release: the start that upgrades it keeps a copy of it first.
2. **Vantage Administrator console → Maintenance → Start maintenance**, so nobody saves work that will be left behind.
3. **Shell** again, naming a file that is not there yet:
   ```sh
   VANTAGE_DB=/data/vantage-restored-$(date +%F).db VANTAGE_RESTORE=1 node scripts/restore.ts REPLACE-DATABASE \
     --from /data/backups/<copy>.db --by <your username> --reason "<why>"
   ```
   `--by` names an active Lead Vantage Administrator as the backup has them: with no database at the new path yet, that
   is where the command looks.

   It must say that it replaces nothing readable at the new path, and then "Restored". If `VANTAGE_LINEAGE_FILE` is set,
   which this guide does not do, give the restored database a new one in the same command, for example
   `VANTAGE_LINEAGE_FILE=/data/vantage-restored.lineage`: the running service goes on writing the one it has, and the next
   start would report the restored database as put there by hand.
4. **Environment**: note the values of `VANTAGE_DB` and, if it is set, `VANTAGE_LINEAGE_FILE`, then set `VANTAGE_DB` to
   the new file, with `VANTAGE_LINEAGE_FILE` where step 3 named one, and save. Render restarts the service on it.
5. The service opens as soon as it is up, unless the backup was taken in maintenance. Sign in at once and start
   maintenance again, then check it: the records, **Backup and restore → Restores** and **Operations**. If it is not
   right, set `VANTAGE_DB` back to the value you noted, and `VANTAGE_LINEAGE_FILE` with it where you changed it: each
   database is started with its own.
6. **End maintenance.** Keep the old file until nobody needs what it holds, then delete it with the `-wal`, `-shm` and
   `.lineage` files beside it, or the lineage file you noted. Until then the disk holds both databases and the scheduled
   copies.

## If Render goes away

The Vantage Administrator console exports the whole service as JSON (organizations, accounts, credentials, units, roles, records, attachments, the audit trail), once `VANTAGE_BROWSER_BACKUPS=true` is set for the export. A fresh Vantage on another host, under the same `VANTAGE_SECRET`, imports it, up to 512 MB. An archive from before organizations is adopted the way the migration would. Take the steps in the order [Moving the service to another host](operations.md#moving-the-service-to-another-host) gives: the new host is set up under a temporary address, because a service with an address for each part answers only at those.
